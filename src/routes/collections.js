import express from "express";
import pool from "../db/pool.js";
import { fileToMediaUrl, requireAdmin, slugify, upload } from "../utils/helpers.js";

const router = express.Router();

// GET /api/collections/
router.get("/", async (_req, res) => {
  try {
    const result = await pool.query("SELECT * FROM collections ORDER BY id ASC");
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
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Get collection error:", err);
    res.status(500).json({ error: "Failed to fetch collection" });
  }
});

// POST /api/collections/
router.post("/", requireAdmin, upload.single("image"), async (req, res) => {
  try {
    const { title, category = "Accessories", description = "" } = req.body || {};
    if (!title) return res.status(400).json({ error: "Title is required" });
    const slug = `${slugify(title)}-${Date.now().toString().slice(-4)}`;
    const image = req.file ? fileToMediaUrl(req.file) : req.body.image || "";

    const result = await pool.query(
      `INSERT INTO collections (title, slug, category, description, image)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [title, slug, category, description, image]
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
    const image = req.file ? fileToMediaUrl(req.file) : req.body.image !== undefined ? req.body.image : cur.image;

    const result = await pool.query(
      `UPDATE collections
       SET title = $1, category = $2, description = $3, image = $4, updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [title, category, description, image, id]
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
