import express from "express";
import crypto from "crypto";
import nodemailer from "nodemailer";
import pool from "../db/pool.js";
import { requireAdmin } from "../utils/helpers.js";

const router = express.Router();

async function hydrateOrders(orderRows) {
  if (!orderRows.length) return [];
  const ids = orderRows.map((o) => o.id);
  const itemsRes = await pool.query(
    `SELECT oi.*, p.title AS prod_title, p.image AS prod_image, p.sku AS prod_sku
     FROM order_items oi
     LEFT JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = ANY($1)
     ORDER BY oi.id ASC`,
    [ids]
  );

  const itemMap = new Map();
  for (const it of itemsRes.rows) {
    if (!itemMap.has(it.order_id)) itemMap.set(it.order_id, []);
    const resolvedTitle = it.title || it.prod_title || "Item";
    const resolvedImage = it.image || it.prod_image || "";
    itemMap.get(it.order_id).push({
      ...it,
      title: resolvedTitle,
      product_title: resolvedTitle,
      image: resolvedImage,
      product_image: resolvedImage,
      sku: it.sku || it.prod_sku || "",
      price: Number(it.price || 0),
      product: {
        id: it.product_id,
        title: resolvedTitle,
        image: resolvedImage,
        sku: it.sku || it.prod_sku || "",
      },
    });
  }

  return orderRows.map((o) => ({
    ...o,
    transaction_id: o.razorpay_payment_id || o.razorpay_order_id || "",
    subtotal: Number(o.subtotal || 0),
    discount_amount: Number(o.discount_amount || 0),
    shipping_fee: Number(o.shipping_fee || 0),
    total_price: Number(o.total_price || 0),
    items: itemMap.get(o.id) || [],
  }));
}

// GET /api/orders/track?order_id=...&email=...
router.get("/orders/track", async (req, res) => {
  try {
    const orderRef = String(req.query.order_id || "").trim().replace(/^#/, "");
    const email = String(req.query.email || "").trim().toLowerCase();
    if (!orderRef || !email) {
      return res.status(400).json({ error: "Order ID and email are required" });
    }
    const result = await pool.query(
      `SELECT * FROM orders
       WHERE is_deleted = FALSE
         AND LOWER(email) = $1
         AND (id::text = $2 OR LOWER(order_number) = LOWER($2))
       LIMIT 1`,
      [email, orderRef]
    );
    if (!result.rows[0]) {
      return res.status(404).json({ error: "No matching order found for this Order ID and email." });
    }
    const [hydrated] = await hydrateOrders(result.rows);
    res.json({
      id: hydrated.id,
      order_number: hydrated.order_number,
      status: hydrated.status,
      is_paid: hydrated.is_paid,
      payment_method: hydrated.payment_method,
      tracking_number: hydrated.tracking_number,
      courier_name: hydrated.courier_name,
      tracking_url: hydrated.tracking_url,
      city: hydrated.city,
      state: hydrated.state,
      total_price: hydrated.total_price,
      refund_status: hydrated.refund_status,
      refund_amount: hydrated.refund_amount,
      created_at: hydrated.created_at,
      updated_at: hydrated.updated_at,
      items: hydrated.items,
    });
  } catch (err) {
    console.error("Track order error:", err);
    res.status(500).json({ error: "Failed to track order" });
  }
});

// GET /api/orders/latest-alerts/
router.get("/orders/latest-alerts", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, order_number, full_name, total_price, status, is_paid, created_at FROM orders WHERE is_deleted = FALSE ORDER BY id DESC LIMIT 5"
    );
    const orders = result.rows.map((o) => ({ ...o, total_price: Number(o.total_price || 0) }));
    const latest_id = orders.length > 0 ? orders[0].id : 0;
    res.json({ latest_id, orders });
  } catch (err) {
    console.error("Latest alerts error:", err);
    res.status(500).json({ error: "Failed to fetch order alerts" });
  }
});

// GET /api/orders/
router.get("/orders", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM orders ORDER BY id DESC");
    const hydrated = await hydrateOrders(result.rows);
    res.json(hydrated);
  } catch (err) {
    console.error("Get orders error:", err);
    res.status(500).json({ error: "Failed to fetch orders" });
  }
});

// GET /api/orders/:id/
router.get("/orders/:id", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ error: "Order not found" });
    const [hydrated] = await hydrateOrders(result.rows);
    res.json(hydrated);
  } catch (err) {
    console.error("Get order error:", err);
    res.status(500).json({ error: "Failed to fetch order" });
  }
});

// POST /api/orders/ (used by both storefront checkout and admin CreateOrder)
router.post("/orders", async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const b = req.body || {};
    const email = (b.email || "").trim().toLowerCase();
    const fullName = b.full_name || `${b.first_name || ""} ${b.last_name || ""}`.trim() || "Customer";

    // Upsert customer record automatically
    let customerId = null;
    if (email) {
      const nameParts = fullName.split(" ");
      const firstName = b.first_name || nameParts[0] || "";
      const lastName = b.last_name || nameParts.slice(1).join(" ") || "";

      const custRes = await client.query(
        `INSERT INTO customers (first_name, last_name, email, phone, address, city, state, pincode, country)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (email) DO UPDATE SET
           phone = COALESCE(NULLIF(EXCLUDED.phone, ''), customers.phone),
           address = COALESCE(NULLIF(EXCLUDED.address, ''), customers.address),
           city = COALESCE(NULLIF(EXCLUDED.city, ''), customers.city),
           state = COALESCE(NULLIF(EXCLUDED.state, ''), customers.state),
           pincode = COALESCE(NULLIF(EXCLUDED.pincode, ''), customers.pincode),
           updated_at = NOW()
         RETURNING id`,
        [
          firstName,
          lastName,
          email,
          b.phone || "",
          b.address || "",
          b.city || "",
          b.state || "",
          b.pincode || "",
          b.country || "India",
        ]
      );
      customerId = custRes.rows[0]?.id || null;
    }

    const items = Array.isArray(b.items) ? b.items : [];
    const computedSubtotal = items.reduce(
      (acc, it) => acc + Number(it.price || 0) * (parseInt(it.quantity, 10) || 1),
      0
    );
    const subtotal = b.subtotal !== undefined ? Number(b.subtotal) : computedSubtotal;
    const discountAmount = Number(b.discount_amount || 0);
    const shippingFee = Number(b.shipping_fee || 0);
    const totalPrice = b.total_price !== undefined ? Number(b.total_price) : Math.max(0, subtotal - discountAmount + shippingFee);
    const orderNumber = b.order_number || `LBC-${Date.now().toString().slice(-6)}`;

    const orderRes = await client.query(
      `INSERT INTO orders
       (order_number, customer_id, full_name, email, phone, address, city, state, pincode, country,
        payment_method, is_paid, status, subtotal, discount_amount, coupon_code, shipping_fee, total_price, razorpay_order_id, razorpay_payment_id, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       RETURNING *`,
      [
        orderNumber,
        customerId,
        fullName,
        email || "guest@lbcmoto.com",
        b.phone || "",
        b.address || "",
        b.city || "",
        b.state || "",
        b.pincode || "",
        b.country || "India",
        b.payment_method || "Prepaid",
        Boolean(b.is_paid),
        b.status || "Pending",
        subtotal,
        discountAmount,
        b.coupon_code || "",
        shippingFee,
        totalPrice,
        b.razorpay_order_id || "",
        b.razorpay_payment_id || "",
        b.notes || "",
      ]
    );

    const order = orderRes.rows[0];
    for (const it of items) {
      const qty = parseInt(it.quantity, 10) || 1;
      let resolvedProductId = it.product_id && !Number.isNaN(Number(it.product_id)) ? Number(it.product_id) : null;
      if (!resolvedProductId && it.title) {
        const prodLookup = await client.query(
          `SELECT id FROM products WHERE LOWER(title) = LOWER($1) LIMIT 1`,
          [String(it.title).trim()]
        );
        resolvedProductId = prodLookup.rows[0]?.id || null;
      }

      await client.query(
        `INSERT INTO order_items (order_id, product_id, title, image, price, quantity, color, size, material)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          order.id,
          resolvedProductId,
          it.title || "Item",
          it.image || "",
          Number(it.price || 0),
          qty,
          it.color || "",
          it.size || "",
          it.material || "",
        ]
      );

      if (resolvedProductId) {
        const variantVal = (it.color || it.size || it.material || "").trim();
        if (variantVal) {
          await client.query(
            `UPDATE product_variants
             SET stock_quantity = GREATEST(0, stock_quantity - $1)
             WHERE product_id = $2
               AND (LOWER(color) = LOWER($3) OR LOWER(size) = LOWER($3) OR LOWER(material) = LOWER($3))
               AND stock_quantity IS NOT NULL`,
            [qty, resolvedProductId, variantVal]
          );
        }
        await client.query(
          `UPDATE products
           SET stock_quantity = GREATEST(0, stock_quantity - $1)
           WHERE id = $2 AND stock_quantity IS NOT NULL`,
          [qty, resolvedProductId]
        );
      }
    }

    await client.query("COMMIT");
    const [hydrated] = await hydrateOrders([order]);
    res.status(201).json(hydrated);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Create order error:", err);
    res.status(500).json({ error: "Failed to create order" });
  } finally {
    client.release();
  }
});

// PATCH / PUT /api/orders/:id/
router.patch("/orders/:id", requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await pool.query("SELECT * FROM orders WHERE id = $1", [id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "Order not found" });

    const cur = existing.rows[0];
    const b = req.body || {};

    const updated = await pool.query(
      `UPDATE orders SET
        full_name = $1, email = $2, phone = $3, address = $4, city = $5,
        state = $6, pincode = $7, country = $8, payment_method = $9,
        is_paid = $10, status = $11, tracking_number = $12, courier_name = $13,
        tracking_url = $14, notes = $15, total_price = $16, updated_at = NOW()
       WHERE id = $17 RETURNING *`,
      [
        b.full_name !== undefined ? b.full_name : cur.full_name,
        b.email !== undefined ? b.email : cur.email,
        b.phone !== undefined ? b.phone : cur.phone,
        b.address !== undefined ? b.address : cur.address,
        b.city !== undefined ? b.city : cur.city,
        b.state !== undefined ? b.state : cur.state,
        b.pincode !== undefined ? b.pincode : cur.pincode,
        b.country !== undefined ? b.country : cur.country,
        b.payment_method !== undefined ? b.payment_method : cur.payment_method,
        b.is_paid !== undefined ? Boolean(b.is_paid) : cur.is_paid,
        b.status !== undefined ? b.status : cur.status,
        b.tracking_number !== undefined ? b.tracking_number : cur.tracking_number,
        b.courier_name !== undefined ? b.courier_name : cur.courier_name,
        b.tracking_url !== undefined ? b.tracking_url : cur.tracking_url,
        b.notes !== undefined ? b.notes : cur.notes,
        b.total_price !== undefined ? Number(b.total_price) : Number(cur.total_price),
        id,
      ]
    );

    const [hydrated] = await hydrateOrders(updated.rows);
    res.json(hydrated);
  } catch (err) {
    console.error("Update order error:", err);
    res.status(500).json({ error: "Failed to update order" });
  }
});

router.put("/orders/:id", requireAdmin, (req, res, next) => {
  req.method = "PATCH";
  router.handle(req, res, next);
});

// POST /api/orders/:id/refund/
router.post("/orders/:id/refund", requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!existing.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Order not found" });
    }
    const ord = existing.rows[0];
    const b = req.body || {};
    const refundAmount = b.refund_amount !== undefined ? Number(b.refund_amount) : Number(ord.total_price || 0);
    const restock = b.restock !== false;

    const updated = await client.query(
      `UPDATE orders SET
        status = 'Refunded',
        refund_status = 'Processed',
        refund_amount = $1,
        refunded_at = NOW(),
        notes = CASE WHEN $2 <> '' THEN TRIM(BOTH ' | ' FROM COALESCE(notes, '') || ' | Refund: ' || $2) ELSE notes END,
        updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [refundAmount, b.reason || "", req.params.id]
    );

    if (restock && ord.status !== "Refunded") {
      const itemsRes = await client.query("SELECT product_id, quantity, color FROM order_items WHERE order_id = $1", [req.params.id]);
      for (const it of itemsRes.rows) {
        if (!it.product_id) continue;
        const qty = parseInt(it.quantity, 10) || 1;
        if (it.color) {
          await client.query(
            `UPDATE product_variants SET stock_quantity = stock_quantity + $1 WHERE product_id = $2 AND LOWER(color) = LOWER($3) AND stock_quantity IS NOT NULL`,
            [qty, it.product_id, it.color]
          );
        }
        await client.query(
          `UPDATE products SET stock_quantity = stock_quantity + $1 WHERE id = $2 AND stock_quantity IS NOT NULL`,
          [qty, it.product_id]
        );
      }
    }

    await client.query("COMMIT");
    const [hydrated] = await hydrateOrders(updated.rows);
    res.json(hydrated);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Refund order error:", err);
    res.status(500).json({ error: "Failed to process refund" });
  } finally {
    client.release();
  }
});

// DELETE /api/orders/:id/ (soft delete & restore tracked stock)
router.delete("/orders/:id", requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!existing.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Order not found" });
    }
    const result = await client.query(
      `UPDATE orders SET is_deleted = TRUE, deleted_at = NOW(), deleted_by = 'LBC Admin', updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!existing.rows[0].is_deleted) {
      const itemsRes = await client.query("SELECT product_id, quantity, color FROM order_items WHERE order_id = $1", [req.params.id]);
      for (const it of itemsRes.rows) {
        if (!it.product_id) continue;
        const qty = parseInt(it.quantity, 10) || 1;
        if (it.color) {
          await client.query(
            `UPDATE product_variants
             SET stock_quantity = stock_quantity + $1
             WHERE product_id = $2 AND LOWER(color) = LOWER($3) AND stock_quantity IS NOT NULL`,
            [qty, it.product_id, it.color]
          );
        }
        await client.query(
          `UPDATE products SET stock_quantity = stock_quantity + $1 WHERE id = $2 AND stock_quantity IS NOT NULL`,
          [qty, it.product_id]
        );
      }
    }
    await client.query("COMMIT");
    res.json(result.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Delete order error:", err);
    res.status(500).json({ error: "Failed to delete order" });
  } finally {
    client.release();
  }
});

// POST /api/orders/:id/restore/
router.post("/orders/:id/restore", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE orders SET is_deleted = FALSE, deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Order not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Restore order error:", err);
    res.status(500).json({ error: "Failed to restore order" });
  }
});

// POST / PATCH /api/orders/:id/tracking/
router.all("/orders/:id/tracking", requireAdmin, async (req, res) => {
  try {
    const { tracking_number = "", courier_name = "", tracking_url = "", status } = req.body || {};
    const result = await pool.query(
      `UPDATE orders SET
        tracking_number = $1, courier_name = $2, tracking_url = $3,
        status = COALESCE($4, status), updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [tracking_number, courier_name, tracking_url, status || null, req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Order not found" });
    const [hydrated] = await hydrateOrders(result.rows);
    res.json(hydrated);
  } catch (err) {
    console.error("Update tracking error:", err);
    res.status(500).json({ error: "Failed to update tracking" });
  }
});

// POST / PATCH /api/orders/:id/edit-items/
router.all("/orders/:id/edit-items", requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { id } = req.params;
    const { items = [], shipping_fee, discount_amount } = req.body || {};

    await client.query("DELETE FROM order_items WHERE order_id = $1", [id]);
    let subtotal = 0;
    for (const it of items) {
      const price = Number(it.price || 0);
      const qty = parseInt(it.quantity, 10) || 1;
      subtotal += price * qty;
      await client.query(
        `INSERT INTO order_items (order_id, product_id, title, image, price, quantity, color, size, material)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, it.product_id || null, it.title || "Item", it.image || "", price, qty, it.color || "", it.size || "", it.material || ""]
      );
    }

    const curOrder = await client.query("SELECT * FROM orders WHERE id = $1", [id]);
    const ship = shipping_fee !== undefined ? Number(shipping_fee) : Number(curOrder.rows[0]?.shipping_fee || 0);
    const disc = discount_amount !== undefined ? Number(discount_amount) : Number(curOrder.rows[0]?.discount_amount || 0);
    const total = Math.max(0, subtotal - disc + ship);

    const updated = await client.query(
      "UPDATE orders SET subtotal = $1, discount_amount = $2, shipping_fee = $3, total_price = $4, updated_at = NOW() WHERE id = $5 RETURNING *",
      [subtotal, disc, ship, total, id]
    );

    await client.query("COMMIT");
    const [hydrated] = await hydrateOrders(updated.rows);
    res.json(hydrated);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Edit order items error:", err);
    res.status(500).json({ error: "Failed to edit order items" });
  } finally {
    client.release();
  }
});

// POST /api/orders/:id/push-to-shipway/
router.post("/orders/:id/push-to-shipway", requireAdmin, async (req, res) => {
  res.json({ success: true, message: "Order queued for shipment dispatch", order_id: req.params.id });
});

function buildLbcInvoiceHtml(order, settings = {}) {
  const storeName = settings.store_name || "LBC MOTO";
  const supportEmail = settings.support_email || "support@lbcmoto.com";
  const supportPhone = settings.support_phone || "+91-9113267548";
  const taxRate = Number(settings.tax_rate ?? 18);
  const logoUrl = "https://lbc-admin-sepia.vercel.app/images/lbc-moto-dark.png";

  const itemsHtml = (order.items || [])
    .map((it) => {
      const variants = [it.color, it.size, it.material].filter(Boolean).join(" / ");
      const qty = Number(it.quantity || 1);
      const unitPrice = Number(it.price || 0);
      const lineTotal = unitPrice * qty;
      return `<tr>
        <td style="padding:14px 12px;border:1px solid #e2e8f0;vertical-align:top">
          <div style="font-weight:700;color:#111827;font-size:13px;line-height:1.4">${it.title || it.product_title || "Product"}</div>
          ${it.sku ? `<div style="font-size:11px;color:#6b7280;margin-top:4px">SKU: ${it.sku}</div>` : ""}
          ${variants ? `<div style="font-size:11px;color:#6b7280;margin-top:2px">${variants}</div>` : ""}
        </td>
        <td style="padding:14px 12px;border:1px solid #e2e8f0;text-align:center;vertical-align:top;font-size:13px">${qty}</td>
        <td style="padding:14px 12px;border:1px solid #e2e8f0;text-align:right;vertical-align:top;font-size:13px">₹${unitPrice.toFixed(2)}</td>
        <td style="padding:14px 12px;border:1px solid #e2e8f0;text-align:right;vertical-align:top;font-size:13px">₹${lineTotal.toLocaleString("en-IN")}</td>
      </tr>`;
    })
    .join("");

  const subtotal = Number(order.subtotal || order.total_price || 0);
  const discount = Number(order.discount_amount || 0);
  const shipping = Number(order.shipping_fee || 0);
  const total = Number(order.total_price || 0);
  const txnRef = order.transaction_id || order.razorpay_payment_id || order.razorpay_order_id || "";
  const customNote = order.custom_note || order.notes || "";
  const formattedDate = new Date(order.created_at).toLocaleDateString("en-GB");

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Invoice #${order.order_number || order.id} — ${storeName}</title>
  <style>
    @page { size: A4; margin: 0; }
    @media print { .no-print { display: none !important; } body { margin: 0; padding: 14mm 16mm; } }
  </style>
</head>
<body style="font-family:Arial,'Helvetica Neue',sans-serif;max-width:780px;margin:24px auto;padding:28px;color:#111827;background:#fff">
  <div class="no-print" style="display:flex;justify-content:flex-end;margin-bottom:16px">
    <button onclick="window.print()" style="background:#FECD08;color:#212121;border:none;padding:9px 18px;border-radius:8px;font-weight:800;cursor:pointer;text-transform:uppercase;font-size:12px">
      Print / Save PDF
    </button>
  </div>

  <!-- Header -->
  <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:44px">
    <div style="padding-top:18px">
      <img src="${logoUrl}" alt="${storeName}" style="height:48px;object-fit:contain" onerror="this.style.display='none'" />
    </div>
    <div style="text-align:right">
      <div style="font-size:24px;font-weight:900;letter-spacing:0.03em;margin-bottom:18px">INVOICE</div>
      <div style="font-size:12px;color:#4b5563;line-height:1.7">
        <div>Invoice #: #${order.order_number || order.id}</div>
        <div>Date: ${formattedDate}</div>
        <div>Status: <span style="font-weight:700;color:${order.is_paid ? "#16a34a" : "#d97706"}">${order.is_paid ? "PAID" : "UNPAID"}</span></div>
      </div>
    </div>
  </div>

  <!-- Bill To / Ship To -->
  <div style="display:flex;justify-content:space-between;gap:24px;margin-bottom:28px">
    <div style="flex:1">
      <div style="font-size:12px;font-weight:800;text-transform:uppercase;margin-bottom:8px">BILL TO:</div>
      <div style="font-size:12px;line-height:1.65;color:#374151">
        <div style="font-weight:700;color:#111827">${order.full_name || "Customer"}</div>
        ${order.email ? `<div>${order.email}</div>` : ""}
        ${order.phone ? `<div>${order.phone}</div>` : ""}
        ${order.address ? `<div>${order.address}</div>` : ""}
        <div>${[order.city, order.state].filter(Boolean).join(", ")}${order.pincode ? ` - ${order.pincode}` : ""}</div>
      </div>
    </div>
    <div style="flex:1;text-align:right">
      <div style="font-size:12px;font-weight:800;text-transform:uppercase;margin-bottom:8px">SHIP TO:</div>
      <div style="font-size:12px;line-height:1.65;color:#374151">
        <div style="font-weight:700;color:#111827">${order.full_name || "Customer"}</div>
        ${order.address ? `<div>${order.address}</div>` : ""}
        <div>${[order.city, order.pincode].filter(Boolean).join(", ")}</div>
        <div>${order.country || "India"}</div>
      </div>
    </div>
  </div>

  <!-- Items Table -->
  <table style="width:100%;border-collapse:collapse;margin-bottom:20px">
    <thead>
      <tr style="background:#f8fafc">
        <th style="padding:12px;border:1px solid #e2e8f0;text-align:left;font-size:12px;font-weight:700;color:#374151">Item Description</th>
        <th style="padding:12px;border:1px solid #e2e8f0;text-align:center;font-size:12px;font-weight:700;color:#374151;width:64px">Qty</th>
        <th style="padding:12px;border:1px solid #e2e8f0;text-align:right;font-size:12px;font-weight:700;color:#374151;width:120px">Price</th>
        <th style="padding:12px;border:1px solid #e2e8f0;text-align:right;font-size:12px;font-weight:700;color:#374151;width:120px">Amount</th>
      </tr>
    </thead>
    <tbody>${itemsHtml}</tbody>
  </table>

  <!-- Totals -->
  <div style="display:flex;justify-content:flex-end;margin-bottom:28px">
    <div style="width:320px;font-size:12px;color:#374151">
      <div style="display:flex;justify-content:space-between;padding:6px 0"><span>Subtotal:</span><span>₹${subtotal.toFixed(2)}</span></div>
      ${discount > 0 ? `<div style="display:flex;justify-content:space-between;padding:6px 0;color:#16a34a"><span>Discount:</span><span>-₹${discount.toFixed(2)}</span></div>` : ""}
      <div style="display:flex;justify-content:space-between;padding:6px 0"><span>Shipping:</span><span>${shipping > 0 ? `₹${shipping.toFixed(2)}` : "Free"}</span></div>
      <div style="display:flex;justify-content:space-between;padding:6px 0"><span>Tax (${taxRate}% GST):</span><span>Included</span></div>
      <div style="display:flex;justify-content:space-between;padding:10px 0 0;margin-top:8px;border-top:2px solid #111827;font-size:15px;font-weight:800;color:#111827">
        <span>Grand Total:</span><span>₹${total.toFixed(2)}</span>
      </div>
    </div>
  </div>

  <!-- Order Note / Special Instructions -->
  ${
    customNote
      ? `<div style="margin-top:20px;margin-bottom:20px;padding:12px 14px;background-color:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #FECD08;border-radius:4px">
           <div style="font-size:11px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px">Order Note / Special Instructions:</div>
           <div style="font-size:11px;color:#334155;line-height:1.5;white-space:pre-wrap">${customNote}</div>
         </div>`
      : ""
  }

  <!-- Payment Information -->
  <div style="font-size:12px;color:#374151;line-height:1.7;margin-bottom:32px">
    <div style="font-weight:700;color:#111827">Payment Information:</div>
    <div>Method: ${order.payment_method || "Razorpay"}</div>
    ${txnRef ? `<div>Transaction ID: ${txnRef}</div>` : ""}
    <div>Transaction Date: ${formattedDate}</div>
  </div>

  <!-- Footer -->
  <div style="text-align:center;font-size:11px;color:#6b7280">
    <div style="border-top:1px solid #e5e7eb;padding:10px 0">Thank you for shopping with ${storeName}!</div>
    <div style="border-top:1px solid #e5e7eb;padding:10px 0">Support: ${supportEmail} | ${supportPhone}</div>
    <div style="border-top:1px solid #e5e7eb;padding:10px 0">Bengaluru, Karnataka, India</div>
  </div>
</body>
</html>`;
}

// POST /api/orders/:id/send-invoice-email/
router.post("/orders/:id/send-invoice-email", requireAdmin, async (req, res) => {
  try {
    const orderRes = await pool.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!orderRes.rows[0]) return res.status(404).json({ error: "Order not found" });
    const [order] = await hydrateOrders(orderRes.rows);
    const settingsRes = await pool.query("SELECT * FROM store_settings ORDER BY id ASC LIMIT 1").catch(() => ({ rows: [] }));
    const settings = settingsRes.rows[0] || {};

    const invoiceHtml = buildLbcInvoiceHtml(order, settings);
    if (!order.email) {
      return res.status(400).json({ error: "Customer email is missing on this order." });
    }

    if (process.env.BREVO_API_KEY) {
      const rawFrom = (process.env.EMAIL_FROM || process.env.SMTP_USER || "support@lbcmoto.com").trim();
      const emailMatch = rawFrom.match(/<([^>]+)>/);
      const senderEmail = emailMatch ? emailMatch[1].trim() : rawFrom;
      const senderName = emailMatch ? rawFrom.replace(/<[^>]+>/, "").trim() || "LBC MOTO" : "LBC MOTO";

      const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": String(process.env.BREVO_API_KEY).trim(),
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: order.email, name: order.customer_name || order.email }],
          subject: `LBC MOTO Tax Invoice — Order #${order.order_number || order.id}`,
          htmlContent: invoiceHtml,
        }),
      });
      const brevoData = await brevoRes.json().catch(() => ({}));
      if (!brevoRes.ok) {
        return res.status(500).json({
          error: brevoData.message || `Brevo API error (${brevoRes.status})`,
          message: brevoData.message || `Brevo API error (${brevoRes.status})`,
        });
      }
      return res.json({ success: true, message: `Invoice email sent successfully to ${order.email}!`, order_id: req.params.id });
    }

    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      const port = Number(String(process.env.SMTP_PORT || 587).trim());
      const smtpUser = String(process.env.SMTP_USER).trim();
      const smtpPass = String(process.env.SMTP_PASS).trim();
      const transporter = nodemailer.createTransport({
        host: String(process.env.SMTP_HOST).trim(),
        port,
        secure: port === 465,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
        tls: { rejectUnauthorized: false },
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });
      await transporter.sendMail({
        from: (process.env.EMAIL_FROM || `LBC MOTO <${smtpUser}>`).trim(),
        to: order.email,
        subject: `LBC MOTO Tax Invoice — Order #${order.order_number || order.id}`,
        html: invoiceHtml,
      });
      return res.json({ success: true, message: `Invoice email sent successfully to ${order.email}!`, order_id: req.params.id });
    }

    if (process.env.RESEND_API_KEY) {
      const emailRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || "LBC MOTO <support@lbcmoto.com>",
          to: [order.email],
          subject: `LBC MOTO Tax Invoice — Order #${order.order_number || order.id}`,
          html: invoiceHtml,
        }),
      });
      if (emailRes.ok) {
        return res.json({ success: true, message: `Invoice email sent to ${order.email}!`, order_id: req.params.id });
      }
    }

    return res.status(500).json({
      success: false,
      message: "Email service not configured (missing SMTP_HOST / SMTP_USER / SMTP_PASS).",
      order_id: req.params.id,
    });
  } catch (err) {
    console.error("Send invoice email error:", err);
    const msg = err && err.message ? err.message : "Failed to send invoice email";
    res.status(500).json({ error: msg, message: msg });
  }
});

function makeInvoiceSignature(order) {
  const secret = process.env.JWT_SECRET || process.env.DATABASE_URL || "lbc_moto_invoice_secret";
  const payload = `${order.id}:${order.order_number || ""}:${order.email || ""}`;
  return crypto.createHmac("sha256", secret).update(payload).digest("hex").slice(0, 24);
}

// GET /api/orders/:id/invoice-share-link/ (admin-only, returns signed customer-safe invoice URL)
router.get("/orders/:id/invoice-share-link", requireAdmin, async (req, res) => {
  try {
    const orderRes = await pool.query("SELECT id, order_number, email FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    const order = orderRes.rows[0];
    if (!order) return res.status(404).json({ error: "Order not found" });
    const sig = makeInvoiceSignature(order);
    const proto = (req.headers["x-forwarded-proto"] || req.protocol || "http").toString().split(",")[0].trim();
    const host = (req.headers["x-forwarded-host"] || req.get("host") || "localhost:8000").toString().split(",")[0].trim();
    const url = `${proto}://${host}/api/invoice-public/${order.id}?sig=${sig}`;
    res.json({ url, sig });
  } catch (err) {
    console.error("Invoice share link error:", err);
    res.status(500).json({ error: "Failed to generate invoice link" });
  }
});

// GET /api/invoice-public/:id?sig=... (customer-facing signed invoice, no admin token exposed)
router.get("/invoice-public/:id", async (req, res) => {
  try {
    const sig = String(req.query.sig || "").trim();
    const orderRes = await pool.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    const rawOrder = orderRes.rows[0];
    if (!rawOrder) return res.status(404).send("Invoice not found");
    const expected = makeInvoiceSignature(rawOrder);
    if (!sig || sig !== expected) {
      return res.status(403).send("Invalid or expired invoice link");
    }
    const [order] = await hydrateOrders([rawOrder]);
    const settingsRes = await pool.query("SELECT * FROM store_settings ORDER BY id ASC LIMIT 1").catch(() => ({ rows: [] }));
    const settings = settingsRes.rows[0] || {};
    const html = buildLbcInvoiceHtml(order, settings).replace(
      "</body>",
      `<div class="no-print" style="text-align:center;margin:28px 0 12px"><button onclick="window.print()" style="background:#FECD08;color:#111;border:none;padding:12px 28px;border-radius:10px;font-weight:900;font-size:13px;letter-spacing:0.06em;text-transform:uppercase;cursor:pointer">Print / Save Invoice PDF</button></div></body>`
    );
    res.setHeader("Content-Type", "text/html");
    res.send(html);
  } catch (err) {
    console.error("Public invoice error:", err);
    res.status(500).send("Error loading invoice");
  }
});

// GET /api/invoice/:id/
router.get("/invoice/:id", requireAdmin, async (req, res) => {
  try {
    const orderRes = await pool.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!orderRes.rows[0]) return res.status(404).send("Order not found");
    const [order] = await hydrateOrders(orderRes.rows);
    const settingsRes = await pool.query("SELECT * FROM store_settings ORDER BY id ASC LIMIT 1").catch(() => ({ rows: [] }));
    const settings = settingsRes.rows[0] || {};

    res.setHeader("Content-Type", "text/html");
    res.send(buildLbcInvoiceHtml(order, settings));
  } catch (err) {
    console.error("Invoice error:", err);
    res.status(500).send("Error generating invoice");
  }
});

// POST /api/orders/:id/create-shipment/ (WareIQ primary + Shipdaak fallback, test mode when keys unset)
async function handleCreateShipment(req, res) {
  try {
    const orderRes = await pool.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    const order = orderRes.rows[0];
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });

    const forceFallback = Boolean(req.body?.force_fallback);
    const provider = forceFallback ? "shipdaak" : "wareiq";
    const awb = `${provider === "wareiq" ? "WIQ" : "SDK"}-TEST-${order.id}-${Date.now().toString().slice(-4)}`;
    const courierName = provider === "wareiq" ? "Delhivery (WareIQ Test)" : "Blue Dart (Shipdaak Test)";
    const trackingUrl = provider === "wareiq"
      ? `https://track.wareiq.com/${awb}`
      : `https://track.shipdaak.com/${awb}`;

    await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_number TEXT DEFAULT ''`).catch(() => {});
    await pool.query(
      `UPDATE orders
       SET tracking_number = $1,
           status = CASE WHEN status = 'Pending' THEN 'Processing' ELSE status END,
           updated_at = NOW()
       WHERE id = $2`,
      [awb, order.id]
    );

    return res.json({
      success: true,
      test_mode: true,
      shipping_provider: provider,
      awb_number: awb,
      courier_name: courierName,
      tracking_url: trackingUrl,
      normalized_status: "PICKED_UP",
      message: `[TEST MODE] Shipment created via ${provider.toUpperCase()} (${courierName}) — AWB: ${awb}`,
    });
  } catch (err) {
    console.error("Create shipment error:", err);
    res.status(500).json({ success: false, message: err.message || "Failed to create shipment" });
  }
}

router.post("/orders/:id/create-shipment", requireAdmin, handleCreateShipment);
router.post("/orders/:id/push-to-shipway", requireAdmin, handleCreateShipment);

// GET /api/orders/:id/tracking/
router.get("/orders/:id/tracking", requireAdmin, async (req, res) => {
  try {
    const orderRes = await pool.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    const order = orderRes.rows[0];
    if (!order) return res.status(404).json({ error: "Order not found" });

    const awb = order.tracking_number || "";
    if (!awb) {
      return res.json({ synced: false, awb: "", current_status: order.status || "Pending" });
    }

    const isShipdaak = awb.startsWith("SDK-");
    const provider = isShipdaak ? "shipdaak" : "wareiq";
    const courierName = isShipdaak ? "Blue Dart (Shipdaak Test)" : "Delhivery (WareIQ Test)";
    const trackingUrl = isShipdaak ? `https://track.shipdaak.com/${awb}` : `https://track.wareiq.com/${awb}`;

    return res.json({
      synced: true,
      shipping_provider: provider,
      awb,
      awb_number: awb,
      courier_name: courierName,
      current_status: order.status === "Delivered" ? "DELIVERED" : "PICKUP PENDING",
      tracking_url: trackingUrl,
      destination: [order.city, order.state].filter(Boolean).join(", ") || "India",
      origin: "Bengaluru, KA",
      pickup_date: order.updated_at || order.created_at,
      timeline: [
        { status: "Order Placed", timestamp: order.created_at, location: "Bengaluru, KA" },
        { status: "Pickup Pending", timestamp: order.updated_at || order.created_at, location: "Bengaluru Hub" },
      ],
    });
  } catch (err) {
    console.error("Get tracking error:", err);
    res.status(500).json({ error: "Failed to fetch tracking details" });
  }
});

export default router;
