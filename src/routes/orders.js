import express from "express";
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
      await client.query(
        `INSERT INTO order_items (order_id, product_id, title, image, price, quantity, color, size, material)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          order.id,
          it.product_id || null,
          it.title || "Item",
          it.image || "",
          Number(it.price || 0),
          qty,
          it.color || "",
          it.size || "",
          it.material || "",
        ]
      );

      if (it.product_id) {
        if (it.color) {
          await client.query(
            `UPDATE product_variants
             SET stock_quantity = GREATEST(0, stock_quantity - $1)
             WHERE product_id = $2 AND LOWER(color) = LOWER($3) AND stock_quantity IS NOT NULL`,
            [qty, it.product_id, it.color]
          );
        }
        await client.query(
          `UPDATE products
           SET stock_quantity = GREATEST(0, stock_quantity - $1)
           WHERE id = $2 AND stock_quantity IS NOT NULL`,
          [qty, it.product_id]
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

// POST /api/orders/:id/send-invoice-email/
router.post("/orders/:id/send-invoice-email", requireAdmin, async (req, res) => {
  res.json({ success: true, message: "Invoice email queued", order_id: req.params.id });
});

// GET /api/invoice/:id/
router.get("/invoice/:id", requireAdmin, async (req, res) => {
  try {
    const orderRes = await pool.query("SELECT * FROM orders WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!orderRes.rows[0]) return res.status(404).send("Order not found");
    const [order] = await hydrateOrders(orderRes.rows);

    const itemsHtml = order.items
      .map(
        (it) =>
          `<tr><td style="padding:8px;border-bottom:1px solid #e2e8f0">${it.title}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${it.quantity}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0">₹${it.price}</td></tr>`
      )
      .join("");

    res.setHeader("Content-Type", "text/html");
    res.send(`<!doctype html><html><head><title>Invoice #${order.order_number || order.id}</title></head><body style="font-family:sans-serif;max-width:720px;margin:40px auto;color:#0f172a">
      <h1 style="margin-bottom:4px">LBC MOTO — Tax Invoice</h1>
      <p style="color:#64748b">Order #${order.order_number || order.id} &bull; ${new Date(order.created_at).toLocaleDateString()}</p>
      <hr/>
      <p><strong>Billed To:</strong> ${order.full_name} (${order.email})<br/>${order.address}, ${order.city}, ${order.state} ${order.pincode}</p>
      <table style="width:100%;border-collapse:collapse;margin-top:20px">
        <thead><tr style="background:#f8fafc;text-align:left"><th style="padding:8px">Item</th><th style="padding:8px">Qty</th><th style="padding:8px">Price</th></tr></thead>
        <tbody>${itemsHtml}</tbody>
      </table>
      <h2 style="text-align:right;margin-top:24px">Total: ₹${order.total_price}</h2>
      <script>window.print()</script>
    </body></html>`);
  } catch (err) {
    console.error("Invoice error:", err);
    res.status(500).send("Error generating invoice");
  }
});

export default router;
