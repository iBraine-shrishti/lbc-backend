import express from "express";
import pool from "../db/pool.js";
import { fileToMediaUrl, parseBool, requireAdmin, upload } from "../utils/helpers.js";

const router = express.Router();

// --- STORE SETTINGS ---
router.get("/settings", async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM store_settings ORDER BY id ASC LIMIT 1");
    res.json(result.rows[0] || {});
  } catch (err) {
    console.error("Get settings error:", err);
    res.status(500).json({ error: "Failed to load settings" });
  }
});

router.put("/settings", requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const result = await pool.query(
      `UPDATE store_settings SET
        store_name = COALESCE($1, store_name),
        support_email = COALESCE($2, support_email),
        support_phone = COALESCE($3, support_phone),
        currency_symbol = COALESCE($4, currency_symbol),
        shipping_fee = COALESCE($5, shipping_fee),
        free_shipping_threshold = COALESCE($6, free_shipping_threshold),
        tax_rate = COALESCE($7, tax_rate),
        razorpay_mode = COALESCE($8, razorpay_mode),
        updated_at = NOW()
       WHERE id = 1 RETURNING *`,
      [
        b.store_name,
        b.support_email,
        b.support_phone,
        b.currency_symbol,
        b.shipping_fee !== undefined ? Number(b.shipping_fee) : null,
        b.free_shipping_threshold !== undefined ? Number(b.free_shipping_threshold) : null,
        b.tax_rate !== undefined ? Number(b.tax_rate) : null,
        b.razorpay_mode,
      ]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update settings error:", err);
    res.status(500).json({ error: "Failed to update settings" });
  }
});

// --- HOMEPAGE BANNERS ---
router.get("/banners", async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM homepage_banners ORDER BY sort_order ASC, id DESC");
    res.json(result.rows);
  } catch (err) {
    console.error("Get banners error:", err);
    res.status(500).json({ error: "Failed to fetch banners" });
  }
});

router.post("/banners", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.title || !b.title.trim()) {
      return res.status(400).json({ error: "Banner title is required", errors: { title: "Banner title is required" } });
    }
    const image = req.file ? fileToMediaUrl(req.file) : b.image || "";
    const result = await pool.query(
      `INSERT INTO homepage_banners (title, subtitle, badge, image, cta_text, cta_link, sort_order, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        b.title.trim(),
        b.subtitle || "",
        b.badge || "",
        image,
        b.cta_text || "SHOP NOW",
        b.cta_link || "#products",
        parseInt(b.sort_order, 10) || 0,
        parseBool(b.is_active, true),
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create banner error:", err);
    res.status(500).json({ error: "Failed to create banner" });
  }
});

router.patch("/banners/:id", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const existing = await pool.query("SELECT * FROM homepage_banners WHERE id = $1", [req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "Banner not found" });
    const cur = existing.rows[0];
    const b = req.body || {};
    const image = req.file ? fileToMediaUrl(req.file) : b.image !== undefined ? b.image : cur.image;
    const result = await pool.query(
      `UPDATE homepage_banners SET
        title = $1, subtitle = $2, badge = $3, image = $4,
        cta_text = $5, cta_link = $6, sort_order = $7, is_active = $8
       WHERE id = $9 RETURNING *`,
      [
        b.title !== undefined ? b.title.trim() : cur.title,
        b.subtitle !== undefined ? b.subtitle : cur.subtitle,
        b.badge !== undefined ? b.badge : cur.badge,
        image,
        b.cta_text !== undefined ? b.cta_text : cur.cta_text,
        b.cta_link !== undefined ? b.cta_link : cur.cta_link,
        b.sort_order !== undefined ? parseInt(b.sort_order, 10) || 0 : cur.sort_order,
        b.is_active !== undefined ? parseBool(b.is_active, true) : cur.is_active,
        req.params.id,
      ]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update banner error:", err);
    res.status(500).json({ error: "Failed to update banner" });
  }
});

router.delete("/banners/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM homepage_banners WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete banner error:", err);
    res.status(500).json({ error: "Failed to delete banner" });
  }
});

// --- WARRANTY REGISTRATIONS ---
router.get("/warranty-registrations", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM warranty_registrations ORDER BY created_at DESC");
    res.json(result.rows);
  } catch (err) {
    console.error("List warranty registrations error:", err);
    res.status(500).json({ error: "Failed to load warranty registrations" });
  }
});

router.post("/warranty-registrations", upload.single("invoice"), async (req, res) => {
  try {
    const b = req.body || {};
    const email = String(b.email || "").trim();
    const product_purchased = String(b.product_purchased || "").trim();
    const other_product_name = String(b.other_product_name || "NA").trim() || "NA";
    const store_name = String(b.store_name || "").trim();
    const store_location = String(b.store_location || "").trim();
    const purchase_date = String(b.purchase_date || "").trim();
    const accepted_disclaimer = parseBool(b.accepted_disclaimer, false);

    if (!email || !product_purchased || !store_name || !store_location || !purchase_date) {
      return res.status(400).json({ error: "Please fill in all required fields." });
    }
    if (!accepted_disclaimer) {
      return res.status(400).json({ error: "Please accept the warranty disclaimer to continue." });
    }
    if (!req.file) {
      return res.status(400).json({ error: "Please upload your Invoice/Bill (PDF or image, max 1 MB)." });
    }
    if (req.file.size > 1024 * 1024) {
      return res.status(400).json({ error: "Invoice/Bill file size must be 1 MB or smaller." });
    }

    const invoice_url = fileToMediaUrl(req.file);
    const invoice_filename = req.file.originalname || "invoice";

    const result = await pool.query(
      `INSERT INTO warranty_registrations
        (email, product_purchased, other_product_name, store_name, store_location, purchase_date, accepted_disclaimer, invoice_url, invoice_filename)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, email, product_purchased, other_product_name, store_name, store_location, purchase_date, invoice_filename, created_at`,
      [
        email,
        product_purchased,
        other_product_name,
        store_name,
        store_location,
        purchase_date,
        accepted_disclaimer,
        invoice_url,
        invoice_filename,
      ]
    );

    res.status(201).json({
      success: true,
      registration: result.rows[0],
    });
  } catch (err) {
    console.error("Create warranty registration error:", err);
    res.status(500).json({ error: "Failed to submit warranty registration." });
  }
});

router.delete("/warranty-registrations/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM warranty_registrations WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete warranty registration error:", err);
    res.status(500).json({ error: "Failed to delete warranty registration" });
  }
});

// --- OFFICIAL BRANDS ---
router.get("/brands", async (req, res) => {
  try {
    const includeInactive = req.query.all === "1" || req.query.all === "true";
    const result = await pool.query(
      includeInactive
        ? "SELECT * FROM brands ORDER BY sort_order ASC, id ASC"
        : "SELECT * FROM brands WHERE is_active = TRUE ORDER BY sort_order ASC, id ASC"
    );
    res.json(result.rows);
  } catch (err) {
    console.error("List brands error:", err);
    res.status(500).json({ error: "Failed to load brands" });
  }
});

router.post("/brands", requireAdmin, upload.single("logo"), async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) {
      return res.status(400).json({ error: "Brand name is required" });
    }
    const logo_url = req.file ? fileToMediaUrl(req.file) : String(req.body?.logo_url || "").trim();
    const sort_order = Number.isFinite(Number(req.body?.sort_order))
      ? parseInt(req.body.sort_order, 10)
      : 0;
    const is_active = req.body?.is_active !== undefined ? parseBool(req.body.is_active, true) : true;

    const result = await pool.query(
      "INSERT INTO brands (name, logo_url, sort_order, is_active) VALUES ($1, $2, $3, $4) RETURNING *",
      [name, logo_url, sort_order, is_active]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create brand error:", err);
    res.status(500).json({ error: "Failed to add brand" });
  }
});

router.patch("/brands/:id", requireAdmin, upload.single("logo"), async (req, res) => {
  try {
    const existing = await pool.query("SELECT * FROM brands WHERE id = $1", [req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "Brand not found" });
    const cur = existing.rows[0];

    const name = req.body?.name !== undefined ? String(req.body.name).trim() || cur.name : cur.name;
    const logo_url = req.file
      ? fileToMediaUrl(req.file)
      : req.body?.logo_url !== undefined
      ? String(req.body.logo_url).trim()
      : cur.logo_url;
    const sort_order =
      req.body?.sort_order !== undefined && Number.isFinite(Number(req.body.sort_order))
        ? parseInt(req.body.sort_order, 10)
        : cur.sort_order;
    const is_active =
      req.body?.is_active !== undefined ? parseBool(req.body.is_active, cur.is_active) : cur.is_active;

    const result = await pool.query(
      "UPDATE brands SET name = $1, logo_url = $2, sort_order = $3, is_active = $4 WHERE id = $5 RETURNING *",
      [name, logo_url, sort_order, is_active, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update brand error:", err);
    res.status(500).json({ error: "Failed to update brand" });
  }
});

router.delete("/brands/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM brands WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete brand error:", err);
    res.status(500).json({ error: "Failed to delete brand" });
  }
});

// --- BUILD YOUR RIDE CONFIG ---
async function ensureRideBuilderColumn() {
  await pool.query(
    "ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS ride_builder_config JSONB DEFAULT '{}'::jsonb"
  );
}

router.get("/ride-builder", async (_req, res) => {
  try {
    await ensureRideBuilderColumn();
    const result = await pool.query(
      "SELECT ride_builder_config FROM store_settings ORDER BY id ASC LIMIT 1"
    );
    const raw = result.rows[0]?.ride_builder_config || {};
    res.json({
      max_items: Number(raw.max_items) > 0 ? Math.min(20, Number(raw.max_items)) : 6,
      config: raw.config && typeof raw.config === "object" ? raw.config : {},
    });
  } catch (err) {
    console.error("Get ride builder config error:", err);
    res.status(500).json({ error: "Failed to load Build Your Ride config" });
  }
});

router.put("/ride-builder", requireAdmin, async (req, res) => {
  try {
    await ensureRideBuilderColumn();
    const maxItems = Math.max(1, Math.min(20, parseInt(req.body?.max_items, 10) || 6));
    const config =
      req.body?.config && typeof req.body.config === "object" ? req.body.config : {};
    const payload = JSON.stringify({ max_items: maxItems, config });
    const result = await pool.query(
      `UPDATE store_settings
       SET ride_builder_config = $1::jsonb, updated_at = NOW()
       WHERE id = (SELECT id FROM store_settings ORDER BY id ASC LIMIT 1)
       RETURNING ride_builder_config`,
      [payload]
    );
    res.json(result.rows[0]?.ride_builder_config || { max_items: maxItems, config });
  } catch (err) {
    console.error("Update ride builder config error:", err);
    res.status(500).json({ error: "Failed to save Build Your Ride config" });
  }
});

export default router;
