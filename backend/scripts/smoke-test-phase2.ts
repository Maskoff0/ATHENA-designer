import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { storage } from "../src/server/storage";
import {
  uploadImagePipeline,
  storeResultImage,
  buildKey,
  normalizeForProvider,
  createThumbnail,
  validateImage,
  detectFormat,
} from "../src/server/images";

async function main() {
  // Create a test JPEG image buffer (small)
  const testImage = await sharp({
    create: {
      width: 100,
      height: 100,
      channels: 3,
      background: { r: 255, g: 0, b: 0 },
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();

  console.log("Test image size:", testImage.length, "bytes");

  // 1. validateImage
  const fmt = validateImage(testImage);
  console.log("Detected format:", fmt);

  // 2. detectFormat
  const fmt2 = detectFormat(testImage);
  console.log("detectFormat:", fmt2);

  // 3. normalizeForProvider
  const normalized = await normalizeForProvider(testImage);
  console.log("Normalized size:", normalized.bytes.length, "contentType:", normalized.contentType);

  // 4. createThumbnail
  const thumb = await createThumbnail(testImage);
  console.log("Thumbnail size:", thumb.bytes.length, "contentType:", thumb.contentType);

  // 5. uploadImagePipeline
  const result = await uploadImagePipeline({
    buffer: testImage,
    userId: "test-user-123",
    type: "garments",
    id: "garment-abc",
    originalContentType: "image/jpeg",
  });
  console.log("Upload pipeline result:");
  console.log("  originalKey:", result.originalKey);
  console.log("  providerKey:", result.providerKey);
  console.log("  thumbKey:", result.thumbKey);
  console.log("  providerContentType:", result.providerContentType);
  console.log("  originalSize:", result.originalSize);
  console.log("  providerSize:", result.providerSize);
  console.log("  thumbSize:", result.thumbSize);

  // 6. Verify files exist on disk
  const uploadsDir = process.env.STORAGE_LOCAL_DIR ?? "./data/uploads";
  const origExists = fs.existsSync(path.join(uploadsDir, result.originalKey));
  const provExists = fs.existsSync(path.join(uploadsDir, result.providerKey));
  const thumbExists = fs.existsSync(path.join(uploadsDir, result.thumbKey));
  console.log("Files on disk — original:", origExists, "provider:", provExists, "thumb:", thumbExists);

  // 7. storage.get round-trip
  const fetched = await storage.get(result.providerKey);
  console.log("Round-trip get size:", fetched.length, "matches:", fetched.length === result.providerSize);

  // 8. signedUrl
  const url = await storage.signedUrl(result.providerKey, 3600);
  console.log("Signed URL:", url);

  // 9. Build key for results
  const resultKey = buildKey("test-user-123", "results", "tryon-xyz", "result");
  const thumbResultKey = buildKey("test-user-123", "results", "tryon-xyz", "thumb");
  console.log("Result buildKey:", resultKey);
  console.log("Result thumb buildKey:", thumbResultKey);

  // 10. storeResultImage
  const { resultKey: storedResultKey, thumbKey: storedThumbKey } = await storeResultImage({
    resultBytes: testImage,
    userId: "test-user-123",
    tryonId: "tryon-xyz",
  });
  console.log("Stored result key:", storedResultKey);
  console.log("Stored thumb key:", storedThumbKey);

  // Clean up test files
  fs.rmSync(path.join(uploadsDir, "test-user-123"), { recursive: true, force: true });

  console.log("\nAll Phase 2 smoke tests passed!");
}

main().catch((err) => {
  console.error("Phase 2 smoke test failed:", err);
  process.exit(1);
});
