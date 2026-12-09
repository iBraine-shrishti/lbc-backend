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

export default router;
