import express from "express";
import pool from "../db/pool.js";
import { fileToMediaUrl, parseBool, requireAdmin, slugify, upload } from "../utils/helpers.js";

const router = express.Router();

async function hydrateProducts(productRows) {
  if (!productRows.length) return [];
  const ids = productRows.map((p) => p.id);

  const [colRes, imgRes, varRes] = await Promise.all([
    pool.query("SELECT product_id, collection_id FROM product_collections WHERE product_id = ANY($1)", [ids]),
    pool.query("SELECT * FROM product_images WHERE product_id = ANY($1) ORDER BY sort_order ASC, id ASC", [ids]),
    pool.query("SELECT * FROM product_variants WHERE product_id = ANY($1) ORDER BY id ASC", [ids]),
  ]);

  const colMap = new Map();
  for (const r of colRes.rows) {
    if (!colMap.has(r.product_id)) colMap.set(r.product_id, []);
    colMap.get(r.product_id).push(r.collection_id);
  }

  const imgMap = new Map();
  for (const r of imgRes.rows) {
    if (!imgMap.has(r.product_id)) imgMap.set(r.product_id, []);
    imgMap.get(r.product_id).push(r);
  }

  const varMap = new Map();
  for (const r of varRes.rows) {
    if (!varMap.has(r.product_id)) varMap.set(r.product_id, []);
    varMap.get(r.product_id).push({
      ...r,
      price: r.price !== null ? Number(r.price) : null,
    });
  }

  return productRows.map((p) => ({
    ...p,
    price: Number(p.price || 0),
    old_price: p.old_price !== null ? Number(p.old_price) : null,
    rating: Number(p.rating || 0),
    collections: colMap.get(p.id) || [],
    images: imgMap.get(p.id) || [],
    gallery_images: imgMap.get(p.id) || [],
    variants: varMap.get(p.id) || [],
  }));
}

// GET /api/products/
router.get("/products", async (req, res) => {
  try {
    const search = (req.query.search || "").trim().toLowerCase();
    const category = (req.query.category || "").trim().toLowerCase();
    const conditions = [];
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(
        `(LOWER(title) LIKE $${params.length} OR LOWER(slug) LIKE $${params.length} OR LOWER(sku) LIKE $${params.length} OR LOWER(category) LIKE $${params.length})`
      );
    }

    if (category && category !== "all") {
      params.push(`%${category}%`);
      conditions.push(`LOWER(category) LIKE $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await pool.query(`SELECT * FROM products ${where} ORDER BY COALESCE(sort_order, 0) ASC, id DESC`, params);
    const hydrated = await hydrateProducts(result.rows);
    res.json(hydrated);
  } catch (err) {
    console.error("Get products error:", err);
    res.status(500).json({ error: "Failed to fetch products" });
  }
});

// GET /api/products/:slug/
router.get("/products/:slug", async (req, res) => {
  try {
    const { slug } = req.params;
    const result = await pool.query(
      "SELECT * FROM products WHERE slug = $1 OR id::text = $1 LIMIT 1",
      [slug]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Product not found" });
    const [hydrated] = await hydrateProducts(result.rows);
    res.json(hydrated);
  } catch (err) {
    console.error("Get product error:", err);
    res.status(500).json({ error: "Failed to fetch product" });
  }
});

function safeJsonParse(val, fallback) {
  if (Array.isArray(val)) return val;
  if (typeof val === "string" && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function safeJsonObject(val, fallback) {
  if (val && typeof val === "object" && !Array.isArray(val)) return val;
  if (typeof val === "string" && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

// POST /api/products/
router.post("/products", requireAdmin, upload.any(), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const body = req.body || {};
    const files = req.files || [];

    const title = (body.title || "").trim();
    const numPrice = Number(body.price);
    const category = (body.category || "").trim();
    const description = (body.description || "").trim();
    const longDescriptionText = String(body.long_description || "").replace(/<[^>]+>/g, "").trim();
    const modelNumber = (body.model_number || "").trim();
    const mainFile = files.find((f) => f.fieldname === "image");
    const mainImage = mainFile ? fileToMediaUrl(mainFile) : (body.image || "").trim();

    const errors = {};
    if (!title) errors.title = "Product title is required";
    if (!Number.isFinite(numPrice) || numPrice <= 0) errors.price = "Valid price greater than 0 is required";
    if (!category) errors.category = "Category is required";
    if (!description) errors.description = "Short Summary is required";
    if (!longDescriptionText) errors.long_description = "Big Description is required";
    if (!mainImage) errors.image = "Main Image is required";
    if (!modelNumber) errors.model_number = "SKU / Model Number is required";
    if (Object.keys(errors).length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: Object.values(errors).join(". "), errors });
    }

    const baseSlug = body.slug ? slugify(body.slug) : slugify(title);
    const slugCheck = await client.query("SELECT id FROM products WHERE slug = $1", [baseSlug]);
    const finalSlug = slugCheck.rows.length > 0 ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const featuresJson = JSON.stringify(safeJsonParse(body.features, []));
    const techChipsJson = JSON.stringify(safeJsonParse(body.tech_chips, []));
    const bundlesJson = JSON.stringify(safeJsonParse(body.bundles, []));
    const inTheBoxJson = JSON.stringify(safeJsonParse(body.in_the_box, []));
    const showWarranty = parseBool(body.show_warranty_disclaimer, true);
    const tabVisibilityJson = JSON.stringify(
      safeJsonObject(body.tab_visibility, { features: true, specs: true, inTheBox: true, reviews: true })
    );

    const insertRes = await client.query(
      `INSERT INTO products
       (title, slug, weight, category, description, long_description, price, old_price, rating, is_sale, is_new_model, is_top_seller, stock_quantity, sku, video_url, instagram_reel, color, material, size, vendor, model_number, feature, features, tech_chips, bundles, in_the_box, show_warranty_disclaimer, tab_visibility, specifications, image)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)
       RETURNING *`,
      [
        title,
        finalSlug,
        body.weight || "",
        body.category || "",
        body.description || "",
        body.long_description || "",
        Number(body.price) || 0,
        body.old_price ? Number(body.old_price) : null,
        Number(body.rating) || 0,
        parseBool(body.is_sale, false),
        parseBool(body.is_new_model, false),
        parseBool(body.is_top_seller, false),
        body.stock_quantity !== undefined && body.stock_quantity !== "" && Number.isFinite(Number(body.stock_quantity))
          ? parseInt(body.stock_quantity, 10)
          : 0,
        body.sku || "",
        body.video_url || "",
        body.instagram_reel || "",
        body.color || "",
        body.material || "",
        body.size || "",
        body.vendor || "lbcmoto.com",
        body.model_number || "",
        body.feature || "",
        featuresJson,
        techChipsJson,
        bundlesJson,
        inTheBoxJson,
        showWarranty,
        tabVisibilityJson,
        body.specifications || "",
        mainImage,
      ]
    );
    const product = insertRes.rows[0];

    // Collections
    const rawCols = body.collections;
    const colIds = Array.isArray(rawCols)
      ? rawCols.map((c) => parseInt(c, 10)).filter(Boolean)
      : rawCols
      ? [parseInt(rawCols, 10)].filter(Boolean)
      : [];
    for (const cid of colIds) {
      await client.query(
        "INSERT INTO product_collections (product_id, collection_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [product.id, cid]
      );
    }

    // Gallery images
    const galleryFiles = files.filter((f) => f.fieldname === "gallery_images");
    for (let i = 0; i < galleryFiles.length; i++) {
      await client.query(
        "INSERT INTO product_images (product_id, image, sort_order) VALUES ($1, $2, $3)",
        [product.id, fileToMediaUrl(galleryFiles[i]), i]
      );
    }

    // Variants
    if (body.variants_data) {
      const variants = JSON.parse(body.variants_data);
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        const vFile = files.find((f) => f.fieldname === `variant_image_${i}`);
        const vImg = vFile ? fileToMediaUrl(vFile) : v.image_url || v.image || null;
        await client.query(
          `INSERT INTO product_variants (product_id, color, color_code, price, stock_quantity, sku, image)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            product.id,
            v.color || `Option ${i + 1}`,
            v.color_code || null,
            v.price !== null && v.price !== "" ? Number(v.price) : null,
            parseInt(v.stock_quantity, 10) || 0,
            v.sku || null,
            vImg,
          ]
        );
      }
    }

    await client.query("COMMIT");
    const [hydrated] = await hydrateProducts([product]);
    res.status(201).json(hydrated);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Create product error:", err);
    res.status(500).json({ error: "Failed to create product" });
  } finally {
    client.release();
  }
});

// PATCH / PUT /api/products/:slug/
router.patch("/products/:slug", requireAdmin, upload.any(), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { slug } = req.params;
    const existingRes = await client.query(
      "SELECT * FROM products WHERE slug = $1 OR id::text = $1 LIMIT 1",
      [slug]
    );
    if (!existingRes.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Product not found" });
    }
    const cur = existingRes.rows[0];
    const body = req.body || {};
    const files = req.files || [];

    const mainFile = files.find((f) => f.fieldname === "image");
    const mainImage = mainFile ? fileToMediaUrl(mainFile) : body.image !== undefined ? body.image : cur.image;

    const featuresJson = body.features !== undefined ? JSON.stringify(safeJsonParse(body.features, [])) : JSON.stringify(cur.features || []);
    const techChipsJson = body.tech_chips !== undefined ? JSON.stringify(safeJsonParse(body.tech_chips, [])) : JSON.stringify(cur.tech_chips || []);
    const bundlesJson = body.bundles !== undefined ? JSON.stringify(safeJsonParse(body.bundles, [])) : JSON.stringify(cur.bundles || []);
    const inTheBoxJson = body.in_the_box !== undefined ? JSON.stringify(safeJsonParse(body.in_the_box, [])) : JSON.stringify(cur.in_the_box || []);
    const showWarranty = body.show_warranty_disclaimer !== undefined ? parseBool(body.show_warranty_disclaimer) : (cur.show_warranty_disclaimer !== false);
    const tabVisibilityJson = body.tab_visibility !== undefined
      ? JSON.stringify(safeJsonObject(body.tab_visibility, { features: true, specs: true, inTheBox: true, reviews: true }))
      : JSON.stringify(cur.tab_visibility || { features: true, specs: true, inTheBox: true, reviews: true });

    const updatedRes = await client.query(
      `UPDATE products SET
        title = $1, weight = $2, category = $3, description = $4, long_description = $5,
        price = $6, old_price = $7, rating = $8, is_sale = $9, is_new_model = $10, is_top_seller = $11,
        stock_quantity = $12, sku = $13, video_url = $14, instagram_reel = $15, color = $16,
        material = $17, size = $18, vendor = $19, model_number = $20, feature = $21,
        features = $22, tech_chips = $23, bundles = $24, in_the_box = $25, show_warranty_disclaimer = $26,
        tab_visibility = $27, specifications = $28, image = $29, updated_at = NOW()
       WHERE id = $30 RETURNING *`,
      [
        body.title !== undefined ? body.title : cur.title,
        body.weight !== undefined ? body.weight : cur.weight,
        body.category !== undefined ? body.category : cur.category,
        body.description !== undefined ? body.description : cur.description,
        body.long_description !== undefined ? body.long_description : cur.long_description,
        body.price !== undefined ? Number(body.price) : Number(cur.price),
        body.old_price !== undefined ? (body.old_price ? Number(body.old_price) : null) : cur.old_price,
        body.rating !== undefined ? Number(body.rating) : Number(cur.rating),
        body.is_sale !== undefined ? parseBool(body.is_sale) : cur.is_sale,
        body.is_new_model !== undefined ? parseBool(body.is_new_model) : Boolean(cur.is_new_model),
        body.is_top_seller !== undefined ? parseBool(body.is_top_seller) : Boolean(cur.is_top_seller),
        body.stock_quantity !== undefined ? parseInt(body.stock_quantity, 10) : cur.stock_quantity,
        body.sku !== undefined ? body.sku : cur.sku,
        body.video_url !== undefined ? body.video_url : cur.video_url,
        body.instagram_reel !== undefined ? body.instagram_reel : cur.instagram_reel,
        body.color !== undefined ? body.color : cur.color,
        body.material !== undefined ? body.material : cur.material,
        body.size !== undefined ? body.size : cur.size,
        body.vendor !== undefined ? body.vendor : cur.vendor,
        body.model_number !== undefined ? body.model_number : cur.model_number,
        body.feature !== undefined ? body.feature : cur.feature,
        featuresJson,
        techChipsJson,
        bundlesJson,
        inTheBoxJson,
        showWarranty,
        tabVisibilityJson,
        body.specifications !== undefined ? body.specifications : cur.specifications,
        mainImage,
        cur.id,
      ]
    );

    if (body.collections !== undefined) {
      await client.query("DELETE FROM product_collections WHERE product_id = $1", [cur.id]);
      const rawCols = body.collections;
      const colIds = Array.isArray(rawCols)
        ? rawCols.map((c) => parseInt(c, 10)).filter(Boolean)
        : rawCols
        ? [parseInt(rawCols, 10)].filter(Boolean)
        : [];
      for (const cid of colIds) {
        await client.query(
          "INSERT INTO product_collections (product_id, collection_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [cur.id, cid]
        );
      }
    }

    if (body.reordered_image_ids) {
      const ids = JSON.parse(body.reordered_image_ids);
      for (let i = 0; i < ids.length; i++) {
        await client.query("UPDATE product_images SET sort_order = $1 WHERE id = $2 AND product_id = $3", [i, ids[i], cur.id]);
      }
    }

    const galleryFiles = files.filter((f) => f.fieldname === "gallery_images");
    for (let i = 0; i < galleryFiles.length; i++) {
      await client.query(
        "INSERT INTO product_images (product_id, image, sort_order) VALUES ($1, $2, $3)",
        [cur.id, fileToMediaUrl(galleryFiles[i]), 100 + i]
      );
    }

    if (body.variants_data !== undefined) {
      await client.query("DELETE FROM product_variants WHERE product_id = $1", [cur.id]);
      const variants = JSON.parse(body.variants_data);
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        const vFile = files.find((f) => f.fieldname === `variant_image_${i}`);
        const vImg = vFile ? fileToMediaUrl(vFile) : v.image_url || v.image || null;
        await client.query(
          `INSERT INTO product_variants (product_id, color, color_code, price, stock_quantity, sku, image)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            cur.id,
            v.color || `Option ${i + 1}`,
            v.color_code || null,
            v.price !== null && v.price !== "" ? Number(v.price) : null,
            parseInt(v.stock_quantity, 10) || 0,
            v.sku || null,
            vImg,
          ]
        );
      }
    }

    await client.query("COMMIT");
    const [hydrated] = await hydrateProducts([updatedRes.rows[0]]);
    if (Number(hydrated?.stock_quantity || 0) > 0 && process.env.BREVO_API_KEY) {
      pool.query(
        `SELECT id, email FROM stock_alerts WHERE (product_id = $1 OR product_id = $2) AND notified = FALSE`,
        [String(hydrated.id), String(hydrated.slug || "")]
      ).then(async (alertsRes) => {
        for (const alert of alertsRes.rows) {
          await fetch("https://api.brevo.com/v3/smtp/email", {
            method: "POST",
            headers: {
              "api-key": String(process.env.BREVO_API_KEY).trim(),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              sender: {
                name: "LBC MOTO",
                email: (process.env.EMAIL_FROM || process.env.SMTP_USER || "support@lbcmoto.com").replace(/.*<([^>]+)>.*/, "$1").trim(),
              },
              to: [{ email: alert.email }],
              subject: `${hydrated.title} is Back in Stock!`,
              htmlContent: `
                <style>@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Rajdhani:wght@700;800&display=swap');</style>
                <div style="font-family:'Inter','Segoe UI',system-ui,-apple-system,sans-serif;background:#f4f4f5;padding:32px 16px;color:#111827;">
                  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
                    <div style="padding:20px 24px;text-align:center;background:#ffffff;">
                      <img src="https://lbc-admin-sepia.vercel.app/images/lbc-moto-dark.png" alt="LBC MOTO" style="height:40px;object-fit:contain;" />
                    </div>
                    <div style="background:#dc2626;color:#ffffff;text-align:center;padding:28px 20px;">
                      <div style="width:42px;height:42px;line-height:42px;border-radius:50%;background:#ffffff;color:#dc2626;font-size:24px;font-weight:900;margin:0 auto 12px;">!</div>
                      <div style="font-size:30px;font-weight:900;letter-spacing:2px;text-transform:uppercase;margin:0;">BACK IN STOCK</div>
                      <div style="font-size:14px;margin-top:6px;opacity:0.95;">your product is now available for purchase</div>
                    </div>
                    <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 24px;background:#ffffff;">
                      <tr>
                        <td width="42%" style="vertical-align:top;padding-right:18px;">
                          <img src="${hydrated.image ? (hydrated.image.startsWith('http') ? hydrated.image : 'https://lbcmoto.vercel.app' + hydrated.image) : ''}" alt="${hydrated.title}" style="width:100%;max-width:210px;border-radius:8px;border:1px solid #e5e7eb;object-fit:cover;" />
                        </td>
                        <td width="58%" style="vertical-align:middle;">
                          <h2 style="margin:0 0 10px;font-size:18px;line-height:1.35;color:#111827;text-transform:uppercase;">${hydrated.title}</h2>
                          <div style="font-size:22px;font-weight:900;color:#111827;margin-bottom:14px;">₹${Number(hydrated.price || 0).toLocaleString("en-IN")}</div>
                          <a href="https://lbcmoto.vercel.app/product/${hydrated.slug || hydrated.id}" style="display:inline-block;background:#FECD08;color:#111111;font-weight:800;font-size:13px;text-transform:uppercase;letter-spacing:1px;padding:12px 22px;border-radius:8px;text-decoration:none;">
                            SHOP NOW &#9654;
                          </a>
                        </td>
                      </tr>
                    </table>
                    <div style="border-top:3px solid #dc2626;margin:0 24px;"></div>
                    <div style="padding:18px 24px;background:#ffffff;font-size:11px;color:#6b7280;text-align:center;">
                      LBC MOTO • Live by Compass. Not by Time. • support@lbcmoto.com
                    </div>
                  </div>
                </div>
              `,
            }),
          }).catch(() => {});
          await pool.query("UPDATE stock_alerts SET notified = TRUE WHERE id = $1", [alert.id]).catch(() => {});
        }
      }).catch(() => {});
    }
    res.json(hydrated);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Update product error:", err);
    res.status(500).json({ error: "Failed to update product" });
  } finally {
    client.release();
  }
});

router.put("/products/:slug", requireAdmin, upload.any(), (req, res, next) => {
  req.method = "PATCH";
  router.handle(req, res, next);
});

// POST /api/products/:slug/duplicate
router.post("/products/:slug/duplicate", requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const srcRes = await client.query("SELECT * FROM products WHERE slug = $1 OR id::text = $1 LIMIT 1", [req.params.slug]);
    if (!srcRes.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Product not found" });
    }
    const src = srcRes.rows[0];
    const newTitle = `${src.title} (Copy)`;
    const newSlug = `${src.slug}-copy-${Date.now().toString().slice(-4)}`;
    const ins = await client.query(
      `INSERT INTO products
       (title, slug, weight, category, description, long_description, price, old_price, rating, is_sale, is_new_model, is_top_seller, stock_quantity, sku, video_url, instagram_reel, color, material, size, vendor, model_number, feature, features, tech_chips, bundles, in_the_box, show_warranty_disclaimer, tab_visibility, specifications, image, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,0)
       RETURNING *`,
      [
        newTitle, newSlug, src.weight, src.category, src.description, src.long_description,
        src.price, src.old_price, src.rating, src.is_sale, Boolean(src.is_new_model), Boolean(src.is_top_seller), src.stock_quantity,
        src.sku ? `${src.sku}-COPY` : "", src.video_url, src.instagram_reel, src.color,
        src.material, src.size, src.vendor, src.model_number, src.feature,
        JSON.stringify(src.features || []), JSON.stringify(src.tech_chips || []),
        JSON.stringify(src.bundles || []), JSON.stringify(src.in_the_box || []),
        src.show_warranty_disclaimer, JSON.stringify(src.tab_visibility || {}),
        src.specifications, src.image,
      ]
    );
    const created = ins.rows[0];
    const cols = await client.query("SELECT collection_id FROM product_collections WHERE product_id = $1", [src.id]);
    for (const c of cols.rows) {
      await client.query("INSERT INTO product_collections (product_id, collection_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [created.id, c.collection_id]);
    }
    const imgs = await client.query("SELECT image, sort_order FROM product_images WHERE product_id = $1 ORDER BY sort_order ASC", [src.id]);
    for (const im of imgs.rows) {
      await client.query("INSERT INTO product_images (product_id, image, sort_order) VALUES ($1,$2,$3)", [created.id, im.image, im.sort_order]);
    }
    const vars = await client.query("SELECT color, color_code, price, stock_quantity, sku, image FROM product_variants WHERE product_id = $1", [src.id]);
    for (const v of vars.rows) {
      await client.query(
        "INSERT INTO product_variants (product_id, color, color_code, price, stock_quantity, sku, image) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [created.id, v.color, v.color_code, v.price, v.stock_quantity, v.sku, v.image]
      );
    }
    await client.query("COMMIT");
    const [hydrated] = await hydrateProducts([created]);
    res.status(201).json(hydrated);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Duplicate product error:", err);
    res.status(500).json({ error: "Failed to duplicate product" });
  } finally {
    client.release();
  }
});

// POST /api/products/bulk
router.post("/products/bulk", requireAdmin, async (req, res) => {
  try {
    const { action, ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: "No products selected" });
    }
    const numIds = ids.map((x) => parseInt(x, 10)).filter(Boolean);
    if (action === "delete") {
      await pool.query("DELETE FROM products WHERE id = ANY($1)", [numIds]);
      return res.json({ success: true, affected: numIds.length });
    }
    if (action === "out_of_stock") {
      await pool.query("UPDATE products SET stock_quantity = 0, updated_at = NOW() WHERE id = ANY($1)", [numIds]);
      return res.json({ success: true, affected: numIds.length });
    }
    return res.status(400).json({ error: "Invalid bulk action" });
  } catch (err) {
    console.error("Bulk product action error:", err);
    res.status(500).json({ error: "Bulk action failed" });
  }
});

// DELETE /api/products/:slug/
router.delete("/products/:slug", requireAdmin, async (req, res) => {
  try {
    const { slug } = req.params;
    await pool.query("DELETE FROM products WHERE slug = $1 OR id::text = $1", [slug]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete product error:", err);
    res.status(500).json({ error: "Failed to delete product" });
  }
});

// PATCH /api/product-images/:id/
router.patch("/product-images/:id", requireAdmin, async (req, res) => {
  try {
    const { color = null, sort_order } = req.body || {};
    const result = await pool.query(
      `UPDATE product_images
       SET color = COALESCE($1, color), sort_order = COALESCE($2, sort_order)
       WHERE id = $3 RETURNING *`,
      [color, sort_order !== undefined ? parseInt(sort_order, 10) : null, req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Image not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update product image error:", err);
    res.status(500).json({ error: "Failed to update image" });
  }
});

// DELETE /api/product-images/:id/
router.delete("/product-images/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM product_images WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete product image error:", err);
    res.status(500).json({ error: "Failed to delete image" });
  }
});

// GET /api/reviews/?product=...&include_all=true
router.get("/reviews", async (req, res) => {
  try {
    const productId = req.query.product;
    const includeAll = req.query.include_all === "true";
    const conditions = [];
    const params = [];

    if (productId) {
      params.push(productId);
      conditions.push(`r.product_id = $${params.length}`);
    }
    if (!includeAll) {
      conditions.push(`COALESCE(r.status, 'pending') = 'approved'`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await pool.query(
      `SELECT r.*, p.title AS product_title, p.slug AS product_slug, p.image AS product_image
       FROM reviews r
       LEFT JOIN products p ON p.id = r.product_id
       ${where}
       ORDER BY r.created_at DESC`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Get reviews error:", err);
    res.status(500).json({ error: "Failed to fetch reviews" });
  }
});

// POST /api/reviews/
router.post(
  "/reviews",
  upload.fields([
    { name: "images", maxCount: 5 },
    { name: "video", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const b = req.body || {};
      const pid = b.product_id || b.product;
      const author = (b.author || "").trim();
      if (!pid || !author) {
        return res.status(400).json({ error: "Product and author are required" });
      }

      const uploadedImgs = (req.files?.images || []).slice(0, 5).map(fileToMediaUrl);
      const jsonImgs = safeJsonParse(b.images, []);
      const finalImages = (uploadedImgs.length > 0 ? uploadedImgs : Array.isArray(jsonImgs) ? jsonImgs : []).slice(0, 5);

      const uploadedVid = req.files?.video?.[0] ? fileToMediaUrl(req.files.video[0]) : "";
      const finalVideo = uploadedVid || (b.video || "").trim();

      const result = await pool.query(
        `INSERT INTO reviews (product_id, author, bike, rating, title, comment, images, video, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,'pending') RETURNING *`,
        [
          pid,
          author,
          b.bike || "",
          Math.max(1, Math.min(5, parseInt(b.rating, 10) || 5)),
          b.title || "",
          b.comment || "",
          JSON.stringify(finalImages),
          finalVideo,
        ]
      );
      res.status(201).json(result.rows[0]);
    } catch (err) {
      console.error("Create review error:", err);
      res.status(500).json({ error: "Failed to create review" });
    }
  }
);

// PATCH /api/reviews/:id/
router.patch("/reviews/:id", requireAdmin, async (req, res) => {
  try {
    const { status } = req.body || {};
    if (!["pending", "approved", "rejected"].includes(status)) {
      return res.status(400).json({ error: "Invalid status. Must be pending, approved, or rejected." });
    }
    const result = await pool.query(
      "UPDATE reviews SET status = $1 WHERE id = $2 RETURNING *",
      [status, req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Review not found" });

    const prodId = result.rows[0].product_id;
    const avgRes = await pool.query(
      "SELECT COALESCE(ROUND(AVG(rating)::numeric, 1), 5) AS avg_rating FROM reviews WHERE product_id = $1 AND status = 'approved'",
      [prodId]
    );
    const countRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM reviews WHERE product_id = $1 AND status = 'approved'",
      [prodId]
    );
    if (countRes.rows[0].cnt > 0) {
      await pool.query("UPDATE products SET rating = $1 WHERE id = $2", [Number(avgRes.rows[0].avg_rating), prodId]);
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Update review status error:", err);
    res.status(500).json({ error: "Failed to update review status" });
  }
});

// DELETE /api/reviews/:id/
router.delete("/reviews/:id", requireAdmin, async (req, res) => {
  try {
    await pool.query("DELETE FROM reviews WHERE id = $1", [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    console.error("Delete review error:", err);
    res.status(500).json({ error: "Failed to delete review" });
  }
});

export default router;
