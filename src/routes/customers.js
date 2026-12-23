import express from "express";
import pool from "../db/pool.js";
import { requireAdmin } from "../utils/helpers.js";

const router = express.Router();

// GET /api/customers/
router.get("/", requireAdmin, async (req, res) => {
  try {
    const search = (req.query.search || "").trim().toLowerCase();
    const result = await pool.query(`
      SELECT
        c.id,
        c.first_name,
        c.last_name,
        c.email,
        c.phone,
        c.address,
        c.city,
        c.state,
        c.pincode,
        c.created_at,
        COALESCE(NULLIF(c.city, ''), MAX(o.city), '') AS city,
        COALESCE(NULLIF(c.state, ''), MAX(o.state), '') AS state,
        COUNT(o.id) FILTER (WHERE o.is_deleted = FALSE)::int AS orders_count,
        COALESCE(SUM(o.total_price) FILTER (WHERE o.is_deleted = FALSE), 0)::numeric AS total_spent
      FROM customers c
      LEFT JOIN orders o ON LOWER(o.email) = LOWER(c.email)
      GROUP BY c.id, c.first_name, c.last_name, c.email, c.phone, c.address, c.city, c.state, c.pincode, c.created_at
      ORDER BY c.created_at DESC
    `);

    let rows = result.rows.map(({ password_hash: _ph, ...r }) => ({
      ...r,
      total_spent: Number(r.total_spent || 0),
    }));

    if (search) {
      rows = rows.filter(
        (c) =>
          `${c.first_name} ${c.last_name}`.toLowerCase().includes(search) ||
          (c.email || "").toLowerCase().includes(search) ||
          (c.phone || "").includes(search)
      );
    }

    res.json(rows);
  } catch (err) {
    console.error("Get customers error:", err);
    res.status(500).json({ error: "Failed to fetch customers" });
  }
});

// DELETE /api/customers/delete/:email/
router.delete("/delete/:email", requireAdmin, async (req, res) => {
  try {
    const email = decodeURIComponent(req.params.email);
    await pool.query("DELETE FROM customers WHERE LOWER(email) = LOWER($1)", [email]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete customer error:", err);
    res.status(500).json({ error: "Failed to delete customer" });
  }
});

export default router;
