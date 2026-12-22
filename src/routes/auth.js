import express from "express";
import crypto from "crypto";
import nodemailer from "nodemailer";
import pool from "../db/pool.js";
import { hashPassword, requireAdmin } from "../utils/helpers.js";

const router = express.Router();

// POST /api/admin-login/
router.post("/admin-login", async (req, res) => {
  try {
    const { username = "", password = "" } = req.body || {};
    const identifier = username.trim().toLowerCase();

    const result = await pool.query(
      "SELECT id, email, username, password_hash, role, permissions FROM admin_users WHERE LOWER(email) = $1 OR LOWER(username) = $1 LIMIT 1",
      [identifier]
    );

    const user = result.rows[0];
    const isDefaultAlias = identifier === "support" && password === (process.env.ADMIN_PASSWORD || "Admin@123");

    if (user && (user.password_hash === hashPassword(password) || isDefaultAlias)) {
      const token = `lbc_admin_token_${Date.now()}`;
      return res.json({
        token,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          permissions: Array.isArray(user.permissions) ? user.permissions : null,
        },
      });
    }

    // Fallback check against env credentials
    const envEmail = (process.env.ADMIN_EMAIL || "support@lbcmoto.com").toLowerCase();
    const envPass = process.env.ADMIN_PASSWORD || "Admin@123";
    if ((identifier === envEmail || identifier === "support") && password === envPass) {
      return res.json({
        token: `lbc_admin_token_${Date.now()}`,
        user: { username: "LBC Admin", email: envEmail, role: "Super Admin" },
      });
    }

    return res.status(401).json({ error: "Invalid Credentials" });
  } catch (err) {
    console.error("Admin login error:", err);
    return res.status(500).json({ error: "Server error" });
  }
});

// GET /api/dashboard-stats/
router.get("/dashboard-stats", requireAdmin, async (_req, res) => {
  try {
    const [
      ordersAgg,
      fulfilledAgg,
      productsCnt,
      collectionsCnt,
      customersCnt,
      couponsCnt,
      blogsCnt,
      faqsCnt,
      salesChart,
      topProducts,
    ] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS cnt, COALESCE(SUM(total_price), 0)::numeric AS total FROM orders WHERE is_deleted = FALSE"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM orders WHERE is_deleted = FALSE AND LOWER(status) = 'delivered'"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM products"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM collections WHERE slug != 'top-selling-items'"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM customers"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM coupons"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM blog_posts"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM faqs"),
      pool.query(`
        SELECT DATE(created_at) AS date, COALESCE(SUM(total_price), 0)::numeric AS sales
        FROM orders
        WHERE is_deleted = FALSE
        GROUP BY DATE(created_at)
        ORDER BY DATE(created_at) ASC
        LIMIT 30
      `),
      pool.query(`
        SELECT
          COALESCE(oi.title, p.title, 'Product') AS product__title,
          SUM(oi.quantity)::int AS total_sold,
          SUM(oi.price * oi.quantity)::numeric AS revenue
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE o.is_deleted = FALSE
        GROUP BY COALESCE(oi.title, p.title, 'Product')
        ORDER BY revenue DESC
        LIMIT 5
      `),
    ]);

    const ordersCount = ordersAgg.rows[0].cnt;
    const deliveredCount = fulfilledAgg.rows[0].cnt;
    const fulfilledRate = ordersCount > 0 ? `${Math.round((deliveredCount / ordersCount) * 100)}%` : "0%";

    res.json({
      summary: {
        gross_sales: Number(ordersAgg.rows[0].total || 0),
        orders_count: ordersCount,
        customers_count: customersCnt.rows[0].cnt,
        fulfilled_rate: fulfilledRate,
        products_count: productsCnt.rows[0].cnt,
        collections_count: collectionsCnt.rows[0].cnt,
        coupons_count: couponsCnt.rows[0].cnt,
        blogs_count: blogsCnt.rows[0].cnt,
        faqs_count: faqsCnt.rows[0].cnt,
      },
      sales_chart: salesChart.rows.map((r) => ({
        date: r.date,
        sales: Number(r.sales || 0),
      })),
      top_products: topProducts.rows.map((r) => ({
        product__title: r.product__title,
        total_sold: r.total_sold,
        revenue: Number(r.revenue || 0),
      })),
    });
  } catch (err) {
    console.error("Dashboard stats error:", err);
    res.status(500).json({ error: "Failed to load dashboard stats" });
  }
});

// --- CUSTOMER AUTH & PROFILE ---
const makeCustomerToken = (customerId, email) =>
  `lbc_cust_${customerId}_${hashPassword(`${customerId}:${email}`).slice(0, 16)}`;

const parseCustomerAuth = async (req) => {
  const auth = req.headers.authorization || "";
  const token = auth.replace(/^Token\s+/i, "").replace(/^Bearer\s+/i, "").trim();
  const match = token.match(/^lbc_cust_(\d+)_([a-f0-9]+)$/);
  if (!match) return null;
  const id = parseInt(match[1], 10);
  const res = await pool.query("SELECT * FROM customers WHERE id = $1 LIMIT 1", [id]);
  const cust = res.rows[0];
  if (!cust) return null;
  const expected = hashPassword(`${cust.id}:${cust.email}`).slice(0, 16);
  if (match[2] !== expected) return null;
  return cust;
};

// POST /api/customer/register/
router.post("/customer/register", async (req, res) => {
  try {
    const { first_name = "", last_name = "", email = "", phone = "", password = "" } = req.body || {};
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    const existing = await pool.query("SELECT * FROM customers WHERE LOWER(email) = $1 LIMIT 1", [cleanEmail]);
    let cust;
    if (existing.rows[0]) {
      if (existing.rows[0].password_hash) {
        return res.status(400).json({ error: "An account with this email already exists. Please sign in." });
      }
      const updated = await pool.query(
        `UPDATE customers
         SET first_name = COALESCE(NULLIF($1, ''), first_name),
             last_name = COALESCE(NULLIF($2, ''), last_name),
             phone = COALESCE(NULLIF($3, ''), phone),
             password_hash = $4,
             updated_at = NOW()
         WHERE id = $5 RETURNING id, first_name, last_name, email, phone, address, city, state, pincode, country, created_at`,
        [first_name, last_name, phone, hashPassword(password), existing.rows[0].id]
      );
      cust = updated.rows[0];
    } else {
      const inserted = await pool.query(
        `INSERT INTO customers (first_name, last_name, email, phone, password_hash)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING id, first_name, last_name, email, phone, address, city, state, pincode, country, created_at`,
        [first_name, last_name, cleanEmail, phone, hashPassword(password)]
      );
      cust = inserted.rows[0];
    }
    const token = makeCustomerToken(cust.id, cust.email);
    res.status(201).json({ token, user: cust });
  } catch (err) {
    console.error("Customer register error:", err);
    res.status(500).json({ error: "Registration failed" });
  }
});

// POST /api/customer/login/
router.post("/customer/login", async (req, res) => {
  try {
    const { email = "", password = "" } = req.body || {};
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    const result = await pool.query("SELECT * FROM customers WHERE LOWER(email) = $1 LIMIT 1", [cleanEmail]);
    const cust = result.rows[0];
    if (!cust || !cust.password_hash || cust.password_hash !== hashPassword(password)) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    const { password_hash: _ph, ...safeUser } = cust;
    const token = makeCustomerToken(cust.id, cust.email);
    res.json({ token, user: safeUser });
  } catch (err) {
    console.error("Customer login error:", err);
    res.status(500).json({ error: "Login failed" });
  }
});

// GET /api/customer/profile/
router.get("/customer/profile", async (req, res) => {
  try {
    const cust = await parseCustomerAuth(req);
    if (!cust) return res.status(401).json({ error: "Unauthorized" });
    const { password_hash: _ph, ...safeUser } = cust;

    const ordersRes = await pool.query(
      `SELECT * FROM orders
       WHERE is_deleted = FALSE AND (customer_id = $1 OR LOWER(email) = $2)
       ORDER BY id DESC`,
      [cust.id, cust.email.toLowerCase()]
    );
    const orders = ordersRes.rows;
    let itemsByOrder = new Map();
    if (orders.length > 0) {
      const ids = orders.map((o) => o.id);
      const itemsRes = await pool.query("SELECT * FROM order_items WHERE order_id = ANY($1) ORDER BY id ASC", [ids]);
      for (const it of itemsRes.rows) {
        if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
        itemsByOrder.get(it.order_id).push({ ...it, price: Number(it.price || 0) });
      }
    }
    const hydratedOrders = orders.map((o) => ({
      ...o,
      total_price: Number(o.total_price || 0),
      subtotal: Number(o.subtotal || 0),
      discount_amount: Number(o.discount_amount || 0),
      shipping_fee: Number(o.shipping_fee || 0),
      items: itemsByOrder.get(o.id) || [],
    }));
    res.json({ user: safeUser, orders: hydratedOrders });
  } catch (err) {
    console.error("Customer profile error:", err);
    res.status(500).json({ error: "Failed to load profile" });
  }
});

// PATCH /api/customer/profile/
router.patch("/customer/profile", async (req, res) => {
  try {
    const cust = await parseCustomerAuth(req);
    if (!cust) return res.status(401).json({ error: "Unauthorized" });
    const b = req.body || {};
    const updated = await pool.query(
      `UPDATE customers SET
        first_name = $1, last_name = $2, phone = $3, address = $4,
        city = $5, state = $6, pincode = $7, country = $8, updated_at = NOW()
       WHERE id = $9
       RETURNING id, first_name, last_name, email, phone, address, city, state, pincode, country, created_at`,
      [
        b.first_name !== undefined ? b.first_name : cust.first_name,
        b.last_name !== undefined ? b.last_name : cust.last_name,
        b.phone !== undefined ? b.phone : cust.phone,
        b.address !== undefined ? b.address : cust.address,
        b.city !== undefined ? b.city : cust.city,
        b.state !== undefined ? b.state : cust.state,
        b.pincode !== undefined ? b.pincode : cust.pincode,
        b.country !== undefined ? b.country : cust.country,
        cust.id,
      ]
    );
    res.json({ user: updated.rows[0] });
  } catch (err) {
    console.error("Update customer profile error:", err);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

// --- ADMIN USERS & ROLES ---
router.get("/admin-users", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, username, email, role, permissions, created_at FROM admin_users ORDER BY id ASC"
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Get admin users error:", err);
    res.status(500).json({ error: "Failed to fetch admin users" });
  }
});

router.post("/admin-users", requireAdmin, async (req, res) => {
  try {
    const { username = "", email = "", password = "", role = "manager", permissions = null } = req.body || {};
    if (!username.trim() || !email.trim() || !password) {
      return res.status(400).json({ error: "Username, email, and password are required" });
    }
    const permJson = Array.isArray(permissions) ? JSON.stringify(permissions) : null;
    const result = await pool.query(
      `INSERT INTO admin_users (username, email, password_hash, role, permissions)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING id, username, email, role, permissions, created_at`,
      [username.trim(), email.trim().toLowerCase(), hashPassword(password), role, permJson]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create admin user error:", err);
    res.status(500).json({ error: err.code === "23505" ? "Email or username already exists" : "Failed to create admin user" });
  }
});

router.patch("/admin-users/:id", requireAdmin, async (req, res) => {
  try {
    const { role, password, permissions } = req.body || {};
    if (password) {
      await pool.query("UPDATE admin_users SET password_hash = $1 WHERE id = $2", [hashPassword(password), req.params.id]);
    }
    if (role) {
      await pool.query("UPDATE admin_users SET role = $1 WHERE id = $2", [role, req.params.id]);
    }
    if (permissions !== undefined) {
      const permJson = Array.isArray(permissions) ? JSON.stringify(permissions) : null;
      await pool.query("UPDATE admin_users SET permissions = $1::jsonb WHERE id = $2", [permJson, req.params.id]);
    }
    const updated = await pool.query("SELECT id, username, email, role, permissions, created_at FROM admin_users WHERE id = $1", [req.params.id]);
    res.json(updated.rows[0]);
  } catch (err) {
    console.error("Update admin user error:", err);
    res.status(500).json({ error: "Failed to update admin user" });
  }
});

router.delete("/admin-users/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM admin_users WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete admin user error:", err);
    res.status(500).json({ error: "Failed to delete admin user" });
  }
});

// --- CUSTOMER FORGOT / RESET PASSWORD ---
router.post("/customer/forgot-password", async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    const custRes = await pool.query(
      "SELECT id, email, first_name FROM customers WHERE LOWER(email) = $1 LIMIT 1",
      [cleanEmail]
    );
    const cust = custRes.rows[0];
    if (!cust) {
      return res.status(404).json({ error: "No account found with this email address." });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = hashPassword(code);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    await pool.query(
      "UPDATE password_reset_tokens SET used = TRUE WHERE LOWER(email) = $1 AND used = FALSE",
      [cleanEmail]
    );
    await pool.query(
      `INSERT INTO password_reset_tokens (customer_id, email, code_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [cust.id, cleanEmail, codeHash, expiresAt]
    );

    let emailSent = false;
    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: cleanEmail,
        subject: "LBC Moto Password Reset Code",
        html: `
          <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;background:#0A0C10;color:#fff;border-radius:12px;">
            <h2 style="color:#FECD08;margin:0 0 12px;">LBC MOTO Password Reset</h2>
            <p style="color:#d4d4d8;font-size:14px;">Hi ${cust.first_name || "Rider"}, use the 6-digit code below to reset your password. It expires in 30 minutes.</p>
            <div style="font-size:32px;font-weight:900;letter-spacing:8px;color:#FECD08;background:#11151E;padding:16px;text-align:center;border-radius:10px;margin:20px 0;">${code}</div>
            <p style="color:#a1a1aa;font-size:12px;">If you did not request this, you can safely ignore this email.</p>
          </div>
        `,
      });
      emailSent = true;
    } else {
      console.log(`[PASSWORD RESET] ${cleanEmail} -> code: ${code}`);
    }

    return res.json({
      success: true,
      email_sent: emailSent,
      message: emailSent
        ? "A 6-digit reset code has been sent to your email."
        : "Reset code generated (configure SMTP env vars to send real emails).",
      ...(emailSent ? {} : { dev_code: code }),
    });
  } catch (err) {
    console.error("Forgot password error:", err);
    return res.status(500).json({ error: "Failed to initiate password reset." });
  }
});

router.post("/customer/reset-password", async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
    const code = String(req.body?.code || "").trim();
    const newPassword = String(req.body?.new_password || "");

    if (!cleanEmail || !code || newPassword.length < 6) {
      return res.status(400).json({
        error: "Valid email, 6-digit code, and new password (min 6 chars) are required.",
      });
    }

    const tokenRes = await pool.query(
      `SELECT id, customer_id, code_hash, expires_at
       FROM password_reset_tokens
       WHERE LOWER(email) = $1 AND used = FALSE
       ORDER BY id DESC LIMIT 1`,
      [cleanEmail]
    );
    const tokenRow = tokenRes.rows[0];
    if (!tokenRow) {
      return res.status(400).json({ error: "No active reset request found. Please request a new code." });
    }
    if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ error: "Reset code has expired. Please request a new code." });
    }
    if (tokenRow.code_hash !== hashPassword(code)) {
      return res.status(400).json({ error: "Invalid 6-digit reset code." });
    }

    await pool.query("UPDATE customers SET password_hash = $1 WHERE id = $2", [
      hashPassword(newPassword),
      tokenRow.customer_id,
    ]);
    await pool.query("UPDATE password_reset_tokens SET used = TRUE WHERE id = $1", [tokenRow.id]);

    return res.json({ success: true, message: "Password updated successfully. You can now sign in." });
  } catch (err) {
    console.error("Reset password error:", err);
    return res.status(500).json({ error: "Failed to reset password." });
  }
});

export default router;
