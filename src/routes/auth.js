import express from "express";
import pool from "../db/pool.js";
import { hashPassword, requireAdmin } from "../utils/helpers.js";

const router = express.Router();

// POST /api/admin-login/
router.post("/admin-login", async (req, res) => {
  try {
    const { username = "", password = "" } = req.body || {};
    const identifier = username.trim().toLowerCase();

    const result = await pool.query(
      "SELECT id, email, username, password_hash, role FROM admin_users WHERE LOWER(email) = $1 OR LOWER(username) = $1 LIMIT 1",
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
      pool.query("SELECT COUNT(*)::int AS cnt FROM collections"),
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

export default router;
