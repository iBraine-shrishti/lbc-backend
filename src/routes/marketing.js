import express from "express";
import pool from "../db/pool.js";
import { fileToMediaUrl, parseBool, requireAdmin, slugify, upload } from "../utils/helpers.js";

const router = express.Router();

// --- COUPONS ---
router.get("/coupons", async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM coupons ORDER BY id DESC");
    res.json(
      result.rows.map((c) => ({
        ...c,
        discount_percentage: Number(c.discount_percentage || 0),
        minimum_purchase_amount: Number(c.minimum_purchase_amount || 0),
      }))
    );
  } catch (err) {
    console.error("Get coupons error:", err);
    res.status(500).json({ error: "Failed to fetch coupons" });
  }
});

router.get("/coupons/:id", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM coupons WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ error: "Coupon not found" });
    const c = result.rows[0];
    res.json({
      ...c,
      discount_percentage: Number(c.discount_percentage || 0),
      minimum_purchase_amount: Number(c.minimum_purchase_amount || 0),
    });
  } catch (err) {
    console.error("Get coupon error:", err);
    res.status(500).json({ error: "Failed to fetch coupon" });
  }
});

router.post("/coupons", requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const result = await pool.query(
      `INSERT INTO coupons (code, discount_percentage, valid_from, valid_to, minimum_purchase_amount, applies_to, products, categories, collections, variants)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        (b.code || "").toUpperCase().trim(),
        Number(b.discount_percentage) || 0,
        b.valid_from || null,
        b.valid_to || null,
        Number(b.minimum_purchase_amount) || 0,
        b.applies_to || "all",
        JSON.stringify(b.products || []),
        JSON.stringify(b.categories || []),
        JSON.stringify(b.collections || []),
        JSON.stringify(b.variants || []),
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create coupon error:", err);
    res.status(500).json({ error: "Failed to create coupon" });
  }
});

router.patch("/coupons/:id", requireAdmin, async (req, res) => {
  try {
    const existing = await pool.query("SELECT * FROM coupons WHERE id = $1", [req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "Coupon not found" });
    const cur = existing.rows[0];
    const b = req.body || {};

    const result = await pool.query(
      `UPDATE coupons SET
        code = $1, discount_percentage = $2, valid_from = $3, valid_to = $4,
        minimum_purchase_amount = $5, applies_to = $6, products = $7,
        categories = $8, collections = $9, variants = $10
       WHERE id = $11 RETURNING *`,
      [
        b.code !== undefined ? b.code.toUpperCase().trim() : cur.code,
        b.discount_percentage !== undefined ? Number(b.discount_percentage) : Number(cur.discount_percentage),
        b.valid_from !== undefined ? (b.valid_from || null) : cur.valid_from,
        b.valid_to !== undefined ? (b.valid_to || null) : cur.valid_to,
        b.minimum_purchase_amount !== undefined ? Number(b.minimum_purchase_amount) : Number(cur.minimum_purchase_amount),
        b.applies_to !== undefined ? b.applies_to : cur.applies_to,
        JSON.stringify(b.products !== undefined ? b.products : cur.products),
        JSON.stringify(b.categories !== undefined ? b.categories : cur.categories),
        JSON.stringify(b.collections !== undefined ? b.collections : cur.collections),
        JSON.stringify(b.variants !== undefined ? b.variants : cur.variants),
        req.params.id,
      ]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update coupon error:", err);
    res.status(500).json({ error: "Failed to update coupon" });
  }
});

router.put("/coupons/:id", requireAdmin, (req, res, next) => {
  req.method = "PATCH";
  router.handle(req, res, next);
});

router.delete("/coupons/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM coupons WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete coupon error:", err);
    res.status(500).json({ error: "Failed to delete coupon" });
  }
});

// --- FAQS ---
router.get("/faqs", async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT f.*, p.title AS product_title
      FROM faqs f
      LEFT JOIN products p ON p.id = f.product_id
      ORDER BY f.sort_order ASC, f.id ASC
    `);
    res.json(result.rows.map((r) => ({ ...r, product: r.product_id })));
  } catch (err) {
    console.error("Get FAQs error:", err);
    res.status(500).json({ error: "Failed to fetch FAQs" });
  }
});

router.post("/faqs", requireAdmin, async (req, res) => {
  try {
    const { question, answer, product, product_id, sort_order = 0 } = req.body || {};
    const pid = product_id || product || null;
    const result = await pool.query(
      "INSERT INTO faqs (question, answer, product_id, sort_order) VALUES ($1,$2,$3,$4) RETURNING *",
      [question, answer, pid ? parseInt(pid, 10) : null, parseInt(sort_order, 10) || 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create FAQ error:", err);
    res.status(500).json({ error: "Failed to create FAQ" });
  }
});

router.patch("/faqs/:id", requireAdmin, async (req, res) => {
  try {
    const existing = await pool.query("SELECT * FROM faqs WHERE id = $1", [req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "FAQ not found" });
    const cur = existing.rows[0];
    const b = req.body || {};
    const pid = b.product_id !== undefined ? b.product_id : b.product !== undefined ? b.product : cur.product_id;

    const result = await pool.query(
      "UPDATE faqs SET question = $1, answer = $2, product_id = $3, sort_order = $4 WHERE id = $5 RETURNING *",
      [
        b.question !== undefined ? b.question : cur.question,
        b.answer !== undefined ? b.answer : cur.answer,
        pid ? parseInt(pid, 10) : null,
        b.sort_order !== undefined ? parseInt(b.sort_order, 10) : cur.sort_order,
        req.params.id,
      ]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update FAQ error:", err);
    res.status(500).json({ error: "Failed to update FAQ" });
  }
});

router.put("/faqs/:id", requireAdmin, (req, res, next) => {
  req.method = "PATCH";
  router.handle(req, res, next);
});

router.delete("/faqs/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM faqs WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete FAQ error:", err);
    res.status(500).json({ error: "Failed to delete FAQ" });
  }
});

// --- BLOG CATEGORIES ---
router.get("/blog-categories", async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM blog_categories ORDER BY id ASC");
    res.json(result.rows);
  } catch (err) {
    console.error("Get blog categories error:", err);
    res.status(500).json({ error: "Failed to fetch blog categories" });
  }
});

router.post("/blog-categories", requireAdmin, async (req, res) => {
  try {
    const { name } = req.body || {};
    if (!name) return res.status(400).json({ error: "Name is required" });
    const result = await pool.query(
      "INSERT INTO blog_categories (name, slug) VALUES ($1, $2) RETURNING *",
      [name.trim(), slugify(name)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create blog category error:", err);
    res.status(500).json({ error: "Failed to create blog category" });
  }
});

router.delete("/blog-categories/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM blog_categories WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete blog category error:", err);
    res.status(500).json({ error: "Failed to delete blog category" });
  }
});

// --- BLOG POSTS ---
router.get("/blog", async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT bp.*, bc.name AS category_name
      FROM blog_posts bp
      LEFT JOIN blog_categories bc ON bc.id = bp.category_id
      ORDER BY bp.created_at DESC
    `);
    res.json(result.rows.map((r) => ({ ...r, category: r.category_id })));
  } catch (err) {
    console.error("Get blogs error:", err);
    res.status(500).json({ error: "Failed to fetch blogs" });
  }
});

router.get("/blog/:id", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM blog_posts WHERE id = $1 LIMIT 1", [req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ error: "Blog post not found" });
    const r = result.rows[0];
    res.json({ ...r, category: r.category_id });
  } catch (err) {
    console.error("Get blog error:", err);
    res.status(500).json({ error: "Failed to fetch blog post" });
  }
});

router.post("/blog", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const b = req.body || {};
    const title = String(b.title || "").trim();
    if (!title) {
      return res.status(400).json({ error: "Blog title is required" });
    }
    const slug = `${slugify(title)}-${Date.now().toString().slice(-4)}`;
    const image = req.file ? fileToMediaUrl(req.file) : b.image || "";
    const catId = b.category ? parseInt(b.category, 10) : null;

    const result = await pool.query(
      `INSERT INTO blog_posts (title, slug, content, image, category_id, is_published)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [title, slug, b.content || "", image, catId, parseBool(b.is_published, true)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create blog error:", err);
    res.status(500).json({ error: "Failed to create blog post" });
  }
});

router.patch("/blog/:id", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const existing = await pool.query("SELECT * FROM blog_posts WHERE id = $1", [req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "Blog post not found" });
    const cur = existing.rows[0];
    const b = req.body || {};

    const image = req.file ? fileToMediaUrl(req.file) : b.image !== undefined ? b.image : cur.image;
    const catId = b.category !== undefined ? (b.category ? parseInt(b.category, 10) : null) : cur.category_id;

    const result = await pool.query(
      `UPDATE blog_posts SET
        title = $1, content = $2, image = $3, category_id = $4, is_published = $5, updated_at = NOW()
       WHERE id = $6 RETURNING *`,
      [
        b.title !== undefined ? b.title : cur.title,
        b.content !== undefined ? b.content : cur.content,
        image,
        catId,
        b.is_published !== undefined ? parseBool(b.is_published) : cur.is_published,
        req.params.id,
      ]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update blog error:", err);
    res.status(500).json({ error: "Failed to update blog post" });
  }
});

router.put("/blog/:id", requireAdmin, upload.single("image"), (req, res, next) => {
  req.method = "PATCH";
  router.handle(req, res, next);
});

router.delete("/blog/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM blog_posts WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete blog error:", err);
    res.status(500).json({ error: "Failed to delete blog post" });
  }
});

// --- NEWSLETTER ---
router.get("/newsletter", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM newsletter_subscribers ORDER BY id DESC");
    res.json(result.rows);
  } catch (err) {
    console.error("Get newsletter error:", err);
    res.status(500).json({ error: "Failed to fetch subscribers" });
  }
});

router.post("/newsletter", async (req, res) => {
  try {
    const email = (req.body?.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      return res.status(400).json({ error: "Valid email is required" });
    }
    await pool.query(
      "INSERT INTO newsletter_subscribers (email) VALUES ($1) ON CONFLICT (email) DO NOTHING",
      [email]
    );
    res.status(201).json({ success: true, email });
  } catch (err) {
    console.error("Newsletter error:", err);
    res.status(500).json({ error: "Failed to subscribe" });
  }
});

// --- CONTACT INQUIRIES ---
router.get("/contact", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM contact_inquiries ORDER BY id DESC");
    res.json(result.rows);
  } catch (err) {
    console.error("Get contact inquiries error:", err);
    res.status(500).json({ error: "Failed to fetch contact inquiries" });
  }
});

router.post("/contact", async (req, res) => {
  try {
    const { name = "", email = "", phone = "", bikeModel = "", subject = "", message = "" } = req.body || {};
    if (!name.trim() || !email.trim() || !message.trim()) {
      return res.status(400).json({ error: "Name, email, and message are required" });
    }
    const result = await pool.query(
      `INSERT INTO contact_inquiries (name, email, phone, bike_model, subject, message)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [name.trim(), email.trim(), phone.trim(), bikeModel.trim(), subject.trim(), message.trim()]
    );
    res.status(201).json({ success: true, inquiry: result.rows[0] });
  } catch (err) {
    console.error("Contact inquiry error:", err);
    res.status(500).json({ error: "Failed to submit inquiry" });
  }
});

// --- STOCK ALERTS (NOTIFY ME) ---
router.post("/stock-alerts", async (req, res) => {
  try {
    const { product_id, email } = req.body || {};
    if (!product_id || !email || !String(email).includes("@")) {
      return res.status(400).json({ error: "Valid product_id and email are required" });
    }
    await pool.query(`
      CREATE TABLE IF NOT EXISTS stock_alerts (
        id SERIAL PRIMARY KEY,
        product_id TEXT NOT NULL,
        email TEXT NOT NULL,
        notified BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(
      `INSERT INTO stock_alerts (product_id, email) VALUES ($1, $2)`,
      [String(product_id), String(email).trim().toLowerCase()]
    );
    res.status(201).json({ success: true, message: "You will be notified when this item is back in stock." });
  } catch (err) {
    console.error("Stock alert error:", err);
    res.status(500).json({ error: "Failed to save stock alert" });
  }
});

export default router;
