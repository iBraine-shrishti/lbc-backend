import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import pool from "./pool.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

export async function initDatabase() {
  const schemaPath = path.join(__dirname, "schema.sql");
  const schemaSql = fs.readFileSync(schemaPath, "utf8");
  await pool.query(schemaSql);

  // 1. Seed single Admin User
  const adminEmail = process.env.ADMIN_EMAIL || "support@lbcmoto.com";
  const adminPassword = process.env.ADMIN_PASSWORD || "Admin@123";
  await pool.query(
    `INSERT INTO admin_users (email, username, password_hash, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING`,
    [adminEmail, "LBC Admin", hashPassword(adminPassword), "Super Admin"]
  );

  // 2. Seed all 15 LBC Moto Categories / Collections + Top Selling Items
  const seedCollections = [
    {
      title: "Top Selling Items",
      slug: "top-selling-items",
      category: "LBC MOTO Navigation & Radar",
      description: JSON.stringify([
        "garmin-zumo-xt2",
        "bmw-bm6-dashcam-series",
        "bmw-s5-pro-display",
        "b3-elite-dashcam-radar"
      ]),
      image: "/images/LBC-MOTO.webp",
    },
    {
      title: "LBC MOTO Navigation & Radar",
      slug: "lbc-moto-navigation-radar",
      category: "LBC MOTO Navigation & Radar",
      description: "Integrated HUD, Realtime TPMS & Dual Blind-Spot Radar Systems",
      image: "/images/LBC-MOTO.webp",
    },
    {
      title: "CARPURIDE Navigation",
      slug: "carpuride-navigation",
      category: "CARPURIDE Navigation",
      description: "Wireless Apple CarPlay & Android Auto Motorcycle Screens (W502 / W702)",
      image: "/images/Carpuride.webp",
    },
    {
      title: "AOOCCI Navigation",
      slug: "aoocci-navigation",
      category: "AOOCCI Navigation",
      description: "Dual 4K Sony Sensor Recording Cockpit Displays & GPS Dashcams",
      image: "/images/Aoocci.webp",
    },
    {
      title: "Navigation Accessories & Spares",
      slug: "navigation-accessories-spares",
      category: "Navigation Accessories & Spares",
      description: "Vibration-damped handlebar mounts, quick docks, sunshades & harnesses",
      image: "/images/products/quad-lock-mount.webp",
    },
    {
      title: "ASMAX Intercoms and Chin Mounts",
      slug: "asmax-intercoms-chin-mounts",
      category: "ASMAX Intercoms and Chin Mounts",
      description: "Dynamic 10-rider voice mesh communication, ENC audio & aerodynamic chin docks",
      image: "/images/INTERCOMS.webp",
    },
    {
      title: "Auxiliary Lights / Fog Lights",
      slug: "auxiliary-lights-fog-lights",
      category: "Auxiliary Lights / Fog Lights",
      description: "High-intensity dual LED projectors, amber fog pods & smart wiring relays",
      image: "/images/Auxiliary-Lights.webp",
    },
    {
      title: "Motorcycle Bags & Covers",
      slug: "motorcycle-bags-covers",
      category: "Motorcycle Bags & Covers",
      description: "Heavy-duty 45L aluminium panniers, waterproof tail packs & all-weather bike covers",
      image: "/images/Motorcycle-Bags.webp",
    },
    {
      title: "Charging Accessories",
      slug: "charging-accessories",
      category: "Charging Accessories",
      description: "Dual USB Type-C handlebar fast chargers, magnetic docks & battery monitors",
      image: "/images/Charging-Accessories.webp",
    },
    {
      title: "Motorcycle Spares",
      slug: "motorcycle-spares",
      category: "Motorcycle Spares",
      description: "High-friction brake pads, CNC levers, clutch cables & track master kits",
      image: "/images/Motorcycle-Spares.webp",
    },
    {
      title: "Riding Jersey & Balaclavas",
      slug: "riding-jersey-balaclavas",
      category: "Riding Jersey & Balaclavas",
      description: "Aerodynamic UV-shielded riding jerseys, thermal balaclavas & neck gaiters",
      image: "/images/categories/riding-jerseys.webp",
    },
    {
      title: "Men T-shirts",
      slug: "men-tshirts",
      category: "Men T-shirts",
      description: "Signature compass graphic tees, bio-washed combed cotton rider lifestyle tees",
      image: "/images/T-shirts.webp",
    },
    {
      title: "Women T-shirts",
      slug: "women-tshirts",
      category: "Women T-shirts",
      description: "Tailored comfort fit adventure tees for women motorcyclists & explorers",
      image: "/images/categories/Women-T-shirts.jpg",
    },
    {
      title: "Plus & Oversized T-shirts",
      slug: "plus-oversized-tshirts",
      category: "Plus & Oversized T-shirts",
      description: "Relaxed drop-shoulder heavyweight 240 GSM street & ride graphic tees",
      image: "/images/categories/Plus-&-Oversized.jpg",
    },
    {
      title: "JACKETS & PULLOVERS",
      slug: "jackets-pullovers",
      category: "JACKETS & PULLOVERS",
      description: "Heavyweight adventure riding hoodies, insulated softshell windbreakers & pullovers",
      image: "/images/categories/JACKETS-&-PULLOVERS.jpg",
    },
    {
      title: "Caps | Badges | More",
      slug: "caps-badges-more",
      category: "Caps | Badges | More",
      description: "Curved snapback caps, embroidered iron-on adventure patches, keychains & badges",
      image: "/images/categories/Caps-Badges-More.jpg",
    },
  ];

  for (const c of seedCollections) {
    await pool.query(
      `INSERT INTO collections (title, slug, category, description, image)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (slug) DO NOTHING`,
      [c.title, c.slug, c.category, c.description, c.image]
    );
  }

  // 3. Seed Products if empty
  const prodCheck = await pool.query("SELECT COUNT(*)::int AS cnt FROM products");
  if (prodCheck.rows[0].cnt === 0) {
    const topColRes = await pool.query(
      "SELECT id FROM collections WHERE slug = 'top-selling-items' LIMIT 1"
    );
    const navColRes = await pool.query(
      "SELECT id FROM collections WHERE slug = 'lbc-moto-navigation-radar' LIMIT 1"
    );
    const topColId = topColRes.rows[0]?.id;
    const navColId = navColRes.rows[0]?.id;

    const seedProducts = [
      {
        title: 'Garmin zūmo XT2 Motorcycle GPS Navigator',
        slug: 'garmin-zumo-xt2',
        category: 'Navigation & Radar',
        sku: 'GRM-ZXT2-IN-01',
        price: 53999,
        old_price: 62999,
        rating: 5.0,
        is_sale: true,
        stock_quantity: 18,
        vendor: 'GARMIN',
        model_number: 'zūmo XT2',
        description: 'Ultrabright 6" Display • Adventurous Routing™ • IPX7 Weatherproof',
        long_description: '<p>Crisp 1280x720 sunlight-readable display operable with riding gloves in rain or bright glare. Rugged build passes MIL-STD-810 vibration tests.</p>',
        image: '/images/products/garmin-zumo-xt2.webp',
        variants: [
          { color: 'Standard Motorcycle Kit', price: 53999, stock_quantity: 12, sku: 'GRM-ZXT2-STD', image: '/images/products/garmin-zumo-xt2.webp' },
          { color: 'Touring Pro Bundle', price: 57498, stock_quantity: 6, sku: 'GRM-ZXT2-PRO', image: '/images/products/garmin-zumo-xt2.webp' },
        ],
      },
      {
        title: 'BMW - BM6 6" & Dashcam Series',
        slug: 'bmw-bm6-dashcam-series',
        category: 'Navigation & Radar',
        sku: 'LBC-BM6-01',
        price: 28999,
        old_price: 34999,
        rating: 5.0,
        is_sale: true,
        stock_quantity: 22,
        vendor: 'LBC MOTO',
        model_number: 'BM6',
        description: 'BMW Series 6" Navigation Display & Dual 4K Dashcam',
        long_description: '<p>Plug-and-play BMW cradle integration with wireless Apple CarPlay, Android Auto, and dual 4K dashcam recording.</p>',
        image: '/images/products/bmw-bm6-navigation.webp',
        variants: [
          { color: 'BM6 Display Only', price: 28999, stock_quantity: 10, sku: 'LBC-BM6-DISP', image: '/images/products/bmw-bm6-navigation.webp' },
          { color: 'With Dual 4K Dashcam', price: 32999, stock_quantity: 12, sku: 'LBC-BM6-4K', image: '/images/products/bmw-bm6-navigation.webp' },
        ],
      },
      {
        title: 'BMW - S5 PRO 5.5" Display Dashcam Series with BMW Bracket',
        slug: 'bmw-s5-pro-display',
        category: 'Navigation & Radar',
        sku: 'LBC-S5P-01',
        price: 32998,
        old_price: 38999,
        rating: 5.0,
        is_sale: true,
        stock_quantity: 15,
        vendor: 'LBC MOTO',
        model_number: 'S5 PRO',
        description: '5.5" Ultra-bright Display with Dedicated BMW Bracket & Dashcam',
        long_description: '<p>Complete BMW navigation cockpit kit with dedicated bracket and high-brightness display.</p>',
        image: '/images/products/lbc-s5-pro-display.webp',
        variants: [
          { color: 'Complete BMW Kit with Bracket', price: 32998, stock_quantity: 10, sku: 'LBC-S5P-KIT', image: '/images/products/lbc-s5-pro-display.webp' },
          { color: 'Display Unit Only', price: 27999, stock_quantity: 5, sku: 'LBC-S5P-UNIT', image: '/images/products/lbc-s5-pro-display.webp' },
        ],
      },
      {
        title: 'B3 Elite Dashcam Series with Blind Spot detection',
        slug: 'b3-elite-dashcam-radar',
        category: 'Navigation & Radar',
        sku: 'LBC-B3E-01',
        price: 25999,
        old_price: 29999,
        rating: 5.0,
        is_sale: true,
        stock_quantity: 14,
        vendor: 'LBC MOTO',
        model_number: 'B3 Elite',
        description: 'Dual Blind Spot Radar + Dashcam Complete Kit',
        long_description: '<p>77GHz millimeter-wave blind spot detection radar paired with front & rear HD recording.</p>',
        image: '/images/products/b3-elite-dashcam.webp',
        variants: [
          { color: 'Dual Radar + Dashcam Complete Kit', price: 25999, stock_quantity: 14, sku: 'LBC-B3E-KIT', image: '/images/products/b3-elite-dashcam.webp' },
        ],
      },
      {
        title: 'ASMAX F1 Pro Mesh Helmet Intercom',
        slug: 'asmax-intercom-f1',
        category: 'Audio & Comms',
        sku: 'ASM-F1P-01',
        price: 14999,
        old_price: 17999,
        rating: 4.9,
        is_sale: false,
        stock_quantity: 30,
        vendor: 'ASMAX',
        model_number: 'F1 Pro',
        description: 'Dynamic 10-rider voice mesh communication & ENC audio',
        long_description: '<p>Crystal clear 10-rider mesh intercom with AI environmental noise cancellation and fast magnetic charging.</p>',
        image: '/images/products/asmax-intercom.webp',
        variants: [
          { color: 'Matte Black', color_code: '#18181b', price: 14999, stock_quantity: 30, sku: 'ASM-F1P-BLK', image: '/images/products/asmax-intercom.webp' },
        ],
      },
      {
        title: 'LBC Aux Light Pro Dual Beam LED Pods',
        slug: 'lbc-aux-light-pro',
        category: 'Lighting & Safety',
        sku: 'LBC-AUX-PRO',
        price: 11999,
        old_price: 14999,
        rating: 4.9,
        is_sale: true,
        stock_quantity: 25,
        vendor: 'LBC MOTO',
        model_number: 'AUX-PRO',
        description: 'High-intensity dual LED projectors with amber fog mode',
        long_description: '<p>IP68 waterproof CNC aluminum auxiliary lights with smart wireless handlebar switch and relay harness.</p>',
        image: '/images/products/lbc-aux-light-pro.webp',
        variants: [
          { color: 'Black Anodized', color_code: '#111111', price: 11999, stock_quantity: 25, sku: 'LBC-AUX-BLK', image: '/images/products/lbc-aux-light-pro.webp' },
        ],
      },
    ];

    for (const p of seedProducts) {
      const res = await pool.query(
        `INSERT INTO products
         (title, slug, category, sku, price, old_price, rating, is_sale, stock_quantity, vendor, model_number, description, long_description, image)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (slug) DO NOTHING
         RETURNING id`,
        [
          p.title, p.slug, p.category, p.sku, p.price, p.old_price,
          p.rating, p.is_sale, p.stock_quantity, p.vendor, p.model_number,
          p.description, p.long_description, p.image,
        ]
      );
      const prodId = res.rows[0]?.id;
      if (prodId) {
        if (topColId && ['garmin-zumo-xt2', 'bmw-bm6-dashcam-series', 'bmw-s5-pro-display', 'b3-elite-dashcam-radar'].includes(p.slug)) {
          await pool.query(
            `INSERT INTO product_collections (product_id, collection_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [prodId, topColId]
          );
        }
        if (navColId && p.category === 'Navigation & Radar') {
          await pool.query(
            `INSERT INTO product_collections (product_id, collection_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [prodId, navColId]
          );
        }
        for (const v of p.variants) {
          await pool.query(
            `INSERT INTO product_variants (product_id, color, color_code, price, stock_quantity, sku, image)
             VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [prodId, v.color, v.color_code || null, v.price, v.stock_quantity, v.sku, v.image]
          );
        }
      }
    }
  }

  // 4. Seed Blog Categories & Sample FAQ if empty
  const catCheck = await pool.query("SELECT COUNT(*)::int AS cnt FROM blog_categories");
  if (catCheck.rows[0].cnt === 0) {
    await pool.query(
      `INSERT INTO blog_categories (name, slug) VALUES
       ('Riding Tech', 'riding-tech'),
       ('Expeditions', 'expeditions'),
       ('Gear Guides', 'gear-guides')
       ON CONFLICT DO NOTHING`
    );
  }

  const faqCheck = await pool.query("SELECT COUNT(*)::int AS cnt FROM faqs");
  if (faqCheck.rows[0].cnt === 0) {
    await pool.query(
      `INSERT INTO faqs (question, answer, sort_order) VALUES
       ('Are LBC Moto navigation displays waterproof?', 'Yes, all our cockpit displays and dashcam units are IPX7/IP67 rated for heavy monsoon riding.', 1),
       ('Do you provide warranty on Garmin & LBC Moto electronics?', 'Every unit includes an official 1-year warranty with pan-India support.', 2)`
    );
  }

  console.log("PostgreSQL schema & seed data initialized successfully.");
}

// Run directly when executed via `npm run db:init`
if (process.argv[1] && process.argv[1].endsWith("init.js")) {
  initDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("DB init failed:", err);
      process.exit(1);
    });
}
