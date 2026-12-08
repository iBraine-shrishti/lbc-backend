import fs from "fs";
import pool from "./pool.js";

const products = JSON.parse(fs.readFileSync("D:/lbcmoto/lbcmoto-products-formatted.json", "utf8"));

async function runImport() {
  const client = await pool.connect();
  try {
    const colRes = await client.query("SELECT id, title FROM collections");
    const colMap = new Map(colRes.rows.map((c) => [c.title.toLowerCase(), c.id]));

    let imported = 0;
    for (const p of products) {
      await client.query("BEGIN");
      const res = await client.query(
        `INSERT INTO products (
          title, slug, category, sku, vendor, model_number,
          price, old_price, is_sale, rating, stock_quantity,
          description, long_description, features, tech_chips,
          specifications, in_the_box, image, show_warranty_disclaimer, tab_visibility
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
        ON CONFLICT (slug) DO UPDATE SET
          title = EXCLUDED.title,
          category = EXCLUDED.category,
          sku = EXCLUDED.sku,
          vendor = EXCLUDED.vendor,
          model_number = EXCLUDED.model_number,
          price = EXCLUDED.price,
          old_price = EXCLUDED.old_price,
          is_sale = EXCLUDED.is_sale,
          stock_quantity = EXCLUDED.stock_quantity,
          description = EXCLUDED.description,
          long_description = EXCLUDED.long_description,
          features = EXCLUDED.features,
          tech_chips = EXCLUDED.tech_chips,
          specifications = EXCLUDED.specifications,
          in_the_box = EXCLUDED.in_the_box,
          image = EXCLUDED.image,
          show_warranty_disclaimer = EXCLUDED.show_warranty_disclaimer,
          tab_visibility = EXCLUDED.tab_visibility,
          updated_at = NOW()
        RETURNING id`,
        [
          p.title,
          p.slug,
          p.category,
          p.sku || "",
          p.vendor || "LBC MOTO",
          p.model_number || "",
          Number(p.price) || 0,
          p.old_price ? Number(p.old_price) : null,
          Boolean(p.is_sale),
          Number(p.rating) || 5.0,
          parseInt(p.stock_quantity, 10) || 0,
          p.description || "",
          p.long_description || "",
          JSON.stringify(p.features || []),
          JSON.stringify(p.tech_chips || []),
          p.specifications || "",
          JSON.stringify(p.in_the_box || []),
          p.image || "",
          p.show_warranty_disclaimer !== false,
          JSON.stringify(p.tab_visibility || { features: true, specs: true, inTheBox: true, reviews: true }),
        ]
      );

      const prodId = res.rows[0].id;

      // Link to matching Category Collection
      const colId = colMap.get((p.category || "").toLowerCase());
      if (colId) {
        await client.query(
          "INSERT INTO product_collections (product_id, collection_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [prodId, colId]
        );
      }

      // Sync gallery images
      await client.query("DELETE FROM product_images WHERE product_id = $1", [prodId]);
      const gImgs = Array.isArray(p.gallery_images) ? p.gallery_images : [];
      for (let i = 0; i < gImgs.length; i++) {
        await client.query(
          "INSERT INTO product_images (product_id, image, sort_order) VALUES ($1, $2, $3)",
          [prodId, gImgs[i], i]
        );
      }

      // Sync variants
      await client.query("DELETE FROM product_variants WHERE product_id = $1", [prodId]);
      const vars = Array.isArray(p.variants) ? p.variants : [];
      for (const v of vars) {
        await client.query(
          `INSERT INTO product_variants (product_id, color, color_code, price, stock_quantity, sku, image)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            prodId,
            v.color || "Standard",
            v.color_code || null,
            v.price ? Number(v.price) : Number(p.price),
            parseInt(v.stock_quantity, 10) || 0,
            v.sku || "",
            v.image || p.image || "",
          ]
        );
      }

      await client.query("COMMIT");
      imported++;
    }

    const totalRes = await client.query("SELECT COUNT(*)::int AS cnt FROM products");
    console.log(`Imported/updated ${imported} products. Total products in Aiven PostgreSQL: ${totalRes.rows[0].cnt}`);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Import error:", err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

runImport();
