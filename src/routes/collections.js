import express from "express";
import pool from "../db/pool.js";
import { fileToMediaUrl, parseBool, requireAdmin, slugify, upload } from "../utils/helpers.js";

const router = express.Router();

// GET /api/collections/
router.get("/", async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        c.*,
        COALESCE(agg.product_count, 0)::int AS product_count,
        agg.first_product_image
      FROM collections c
      LEFT JOIN (
        SELECT
          col_id,
          COUNT(DISTINCT pid)::int AS product_count,
          MAX(NULLIF(pimg, '')) AS first_product_image
        FROM (
          SELECT pc.collection_id AS col_id, p.id AS pid, p.image AS pimg
          FROM product_collections pc
          JOIN products p ON p.id = pc.product_id
          UNION
          SELECT c2.id AS col_id, p2.id AS pid, p2.image AS pimg
          FROM collections c2
          JOIN products p2 ON LOWER(TRIM(p2.category)) = LOWER(TRIM(c2.title))
        ) combined
        GROUP BY col_id
      ) agg ON agg.col_id = c.id
      WHERE c.slug NOT LIKE 'top-selling-items%' AND LOWER(TRIM(c.title)) != 'top selling items'
      ORDER BY c.id ASC
    `);
    res.json(result.rows);
  } catch (err) {
    console.error("Get collections error:", err);
    res.status(500).json({ error: "Failed to fetch collections" });
  }
});

// GET /api/collections/:id/
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query("SELECT * FROM collections WHERE id = $1 LIMIT 1", [id]);
    if (!result.rows[0]) return res.status(404).json({ error: "Collection not found" });
    const col = result.rows[0];
    const prodsRes = await pool.query(
      `SELECT DISTINCT p.*
       FROM products p
       LEFT JOIN product_collections pc ON pc.product_id = p.id
       WHERE pc.collection_id = $1 OR LOWER(TRIM(p.category)) = LOWER(TRIM($2))
       ORDER BY COALESCE(p.sort_order, 0) ASC, p.id DESC`,
      [col.id, col.title]
    );
    res.json({
      ...col,
      product_count: prodsRes.rows.length,
      products: prodsRes.rows,
    });
  } catch (err) {
    console.error("Get collection error:", err);
    res.status(500).json({ error: "Failed to fetch collection" });
  }
});

// POST /api/collections/
router.post("/", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const { title, category = "Accessories & Touring", description = "", badge = "", is_bestseller = false } = req.body || {};
    if (!title || !title.trim()) {
      return res.status(400).json({ error: "Title is required", errors: { title: "Category title is required" } });
    }
    const slug = `${slugify(title)}-${Date.now().toString().slice(-4)}`;
    const image = req.file ? fileToMediaUrl(req.file) : req.body.image || "";

    const result = await pool.query(
      `INSERT INTO collections (title, slug, category, description, image, badge, is_bestseller)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [title, slug, category, description, image, String(badge || "").trim(), parseBool(is_bestseller, false)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Create collection error:", err);
    res.status(500).json({ error: "Failed to create collection" });
  }
});

// PATCH / PUT /api/collections/:id/
router.patch("/:id", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await pool.query("SELECT * FROM collections WHERE id = $1", [id]);
    if (!existing.rows[0]) return res.status(404).json({ error: "Collection not found" });

    const cur = existing.rows[0];
    const title = req.body.title !== undefined ? req.body.title : cur.title;
    const category = req.body.category !== undefined ? req.body.category : cur.category;
    const description = req.body.description !== undefined ? req.body.description : cur.description;
    const badge = req.body.badge !== undefined ? String(req.body.badge || "").trim() : (cur.badge || "");
    const is_bestseller = req.body.is_bestseller !== undefined ? parseBool(req.body.is_bestseller, false) : Boolean(cur.is_bestseller);
    const image = req.file ? fileToMediaUrl(req.file) : req.body.image !== undefined ? req.body.image : cur.image;

    const result = await pool.query(
      `UPDATE collections
       SET title = $1, category = $2, description = $3, image = $4, badge = $5, is_bestseller = $6, updated_at = NOW()
       WHERE id = $7 RETURNING *`,
      [title, category, description, image, badge, is_bestseller, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update collection error:", err);
    res.status(500).json({ error: "Failed to update collection" });
  }
});

router.put("/:id", requireAdmin, upload.single("image"), (req, res, next) => {
  req.method = "PATCH";
  router.handle(req, res, next);
});

// DELETE /api/collections/:id/
router.delete("/:id", requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM collections WHERE id = $1", [id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete collection error:", err);
    res.status(500).json({ error: "Failed to delete collection" });
  }
});

export default router;
