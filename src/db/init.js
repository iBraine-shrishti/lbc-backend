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
        "carpuride-w702pro-bs",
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
    const exists = await pool.query("SELECT id FROM collections WHERE slug = $1 LIMIT 1", [c.slug]);
    if (exists.rows.length === 0) {
      await pool.query(
        `INSERT INTO collections (title, slug, category, description, image)
         VALUES ($1, $2, $3, $4, $5)`,
        [c.title, c.slug, c.category, c.description, c.image]
      );
    }
  }

  // 3. Seed Blog Categories & Sample FAQ if empty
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
       ('Do you provide warranty on LBC Moto, Carpuride & Aoocci electronics?', 'Every unit includes an official 1-year warranty with pan-India support.', 2)`
    );
  }

  // 4. Seed Official Brands if empty
  const brandsCheck = await pool.query("SELECT COUNT(*)::int AS cnt FROM brands");
  if (brandsCheck.rows[0].cnt === 0) {
    const defaultBrands = [
      "LBC MOTO",
      "CARPURIDE",
      "AOOCCI",
      "ASMAX",
      "KEYWIG",
      "XPLORER PRO",
      "NovaX",
      "AnchiLex",
      "HyperKool",
      "LDNIO",
      "TUYU",
    ];
    for (let i = 0; i < defaultBrands.length; i++) {
      await pool.query(
        "INSERT INTO brands (name, sort_order, is_active) VALUES ($1, $2, TRUE)",
        [defaultBrands[i], i + 1]
      );
    }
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
