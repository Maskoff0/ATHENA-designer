import { Router } from "express";
import crypto from "node:crypto";
import { authMiddleware } from "../middleware/auth";
import { storage } from "../server/storage";

const router = Router();

/** Validate HMAC signature on signed URL. */
function validateSignature(key: string, expiry: number, sig: string): boolean {
  const secret = process.env.FILE_SIGNING_SECRET ?? "change-me";
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${key}:${expiry}`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

/** GET /api/files/:key — authenticated file serving with signed URL validation. */
router.get("/:key*", authMiddleware, (req, res) => {
  const key = decodeURIComponent(req.params.key) + (req.params[0] ?? "");
  const expiry = req.query.expiry ? Number(req.query.expiry) : 0;
  const sig = req.query.sig as string | undefined;

  if (!expiry || !sig) {
    res.status(401).json({ error: "Missing signature" });
    return;
  }

  if (Date.now() > expiry) {
    res.status(401).json({ error: "Expired signature" });
    return;
  }

  if (!validateSignature(key, expiry, sig)) {
    res.status(401).json({ error: "Invalid signature" });
    return;
  }

  // Stream the file
  storage
    .get(key)
    .then((bytes) => {
      // Guess content type from extension
      const ext = key.split(".").pop()?.toLowerCase();
      const contentTypes: Record<string, string> = {
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
        webp: "image/webp",
        heic: "image/heic",
      };
      res.setHeader("Content-Type", contentTypes[ext ?? ""] ?? "application/octet-stream");
      res.send(bytes);
    })
    .catch(() => {
      res.status(404).json({ error: "File not found" });
    });
});

export default router;
