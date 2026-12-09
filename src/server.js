import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

import pool from "./db/pool.js";
import { initDatabase } from "./db/init.js";
import { UPLOADS_DIR } from "./utils/helpers.js";
import authRoutes from "./routes/auth.js";
import productsRoutes from "./routes/products.js";
import collectionsRoutes from "./routes/collections.js";
import ordersRoutes from "./routes/orders.js";
import customersRoutes from "./routes/customers.js";
import marketingRoutes from "./routes/marketing.js";
import paymentsRoutes from "./routes/payments.js";
import settingsRoutes from "./routes/settings.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 8000;

app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));

// Static media serving for uploaded images & frontend product assets
app.use("/uploads", express.static(UPLOADS_DIR));
app.use("/images", express.static(path.resolve(__dirname, "../public/images")));

let dbInitialized = false;
app.use(async (_req, _res, next) => {
  if (!dbInitialized) {
    try {
      await initDatabase();
      dbInitialized = true;
    } catch (err) {
      console.error("Lazy DB init error:", err);
    }
  }
  next();
});

// Root & Health Check
app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "lbc-backend", engine: "postgresql" });
});

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: process.env.PGDATABASE || "defaultdb", engine: "postgresql" });
  } catch (err) {
    res.status(500).json({ status: "error", error: err.message });
  }
});

// Mount API Routes
app.use("/api", authRoutes);
app.use("/api", productsRoutes);
app.use("/api/collections", collectionsRoutes);
app.use("/api", ordersRoutes);
app.use("/api/customers", customersRoutes);
app.use("/api", marketingRoutes);
app.use("/api", paymentsRoutes);
app.use("/api", settingsRoutes);

if (process.env.VERCEL !== "1") {
  initDatabase()
    .then(() => {
      dbInitialized = true;
      app.listen(PORT, () => {
        console.log(`LBC Moto Backend running on http://localhost:${PORT}`);
        console.log(
          `PostgreSQL Database: ${process.env.PGDATABASE || "lbcmoto"} on ${process.env.PGHOST || "localhost"}:${process.env.PGPORT || 5432}`
        );
      });
    })
    .catch((err) => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}

export default app;
