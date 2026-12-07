import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import dotenv from "dotenv";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { Pool } = pg;

function buildSslConfig() {
  const useSsl =
    process.env.PGSSLMODE === "require" ||
    Boolean(process.env.DATABASE_URL?.includes("sslmode=require")) ||
    Boolean(process.env.PGHOST?.includes("aivencloud.com"));

  if (!useSsl) return false;

  if (process.env.PGSSL_CA) {
    return {
      rejectUnauthorized: true,
      ca: process.env.PGSSL_CA.replace(/\\n/g, "\n"),
    };
  }

  const caPath = path.join(__dirname, "ca.pem");
  if (fs.existsSync(caPath)) {
    return {
      rejectUnauthorized: true,
      ca: fs.readFileSync(caPath, "utf8"),
    };
  }

  return { rejectUnauthorized: false };
}

const poolConfig = process.env.DATABASE_URL
  ? {
      connectionString: process.env.DATABASE_URL,
      ssl: buildSslConfig(),
    }
  : {
      host: process.env.PGHOST || "localhost",
      port: Number(process.env.PGPORT) || 5432,
      user: process.env.PGUSER || "postgres",
      password: process.env.PGPASSWORD || "123456",
      database: process.env.PGDATABASE || "lbcmoto",
      ssl: buildSslConfig(),
    };

export const pool = new Pool(poolConfig);

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL pool error:", err);
});

export default pool;
