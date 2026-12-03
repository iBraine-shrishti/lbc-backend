import multer from "multer";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR = path.resolve(__dirname, "../../uploads");

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || ".png");
    const unique = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`;
    cb(null, unique);
  },
});

export const upload = multer({ storage });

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
  const token = authHeader.replace(/^Token\s+/i, "").replace(/^Bearer\s+/i, "").trim() || queryToken;
  if (!token) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  req.adminToken = token;
  next();
}
