import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR =
  process.env.VERCEL === "1"
    ? "/tmp/uploads"
    : path.resolve(__dirname, "../../uploads");

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
});

export function fileToMediaUrl(file) {
  if (!file) return "";
  if (file.buffer) {
    const mime = file.mimetype || "image/png";
    return `data:${mime};base64,${file.buffer.toString("base64")}`;
  }
  return file.filename ? `/uploads/${file.filename}` : "";
}

export function slugify(text = "") {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

export function parseBool(val, fallback = false) {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    return ["true", "1", "yes", "on"].includes(val.toLowerCase());
  }
  return fallback;
}

export function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const queryToken = req.query.token || "";
  const token =
    authHeader.replace(/^Token\s+/i, "").replace(/^Bearer\s+/i, "").trim() ||
    queryToken;
  if (!token) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  req.adminToken = token;
  next();
}
