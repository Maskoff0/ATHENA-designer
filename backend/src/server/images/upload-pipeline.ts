import { storage } from "../storage/local";
import {
  validateImage,
  detectFormat,
  normalizeForProvider,
  createThumbnail,
} from "./normalize";

/** File variant within a storage key. */
export type Variant = "original" | "provider" | "thumb" | "result";

/** Extension for a variant. */
function variantExt(variant: Variant, contentType?: string): string {
  switch (variant) {
    case "thumb":
      return "webp";
    case "provider":
      return contentType === "image/png" ? "png" : "jpg";
    case "original":
      return contentType === "image/png" ? "png" : "jpg";
    default:
      return "jpg";
  }
}

/** Build a storage key: {userId}/{type}/{id}/{variant}.ext */
export function buildKey(
  userId: string,
  type: "garments" | "models" | "results",
  id: string,
  variant: Variant,
  contentType?: string
): string {
  return `${userId}/${type}/${id}/${variant}.${variantExt(variant, contentType)}`;
}

/** Run the full upload pipeline for a garment or model image.
 *
 * Steps:
 * 1. Validate MIME (magic numbers, not extension)
 * 2. Store untouched original
 * 3. Create provider-ready rendition (<=3.5 MB JPEG/PNG)
 * 4. Create 400px WebP thumbnail
 * 5. Return all keys
 */
export async function uploadImagePipeline({
  buffer,
  userId,
  type,
  id,
  originalContentType,
}: {
  buffer: Buffer;
  userId: string;
  type: "garments" | "models";
  id: string;
  originalContentType?: string;
}): Promise<{
  originalKey: string;
  providerKey: string;
  thumbKey: string;
  providerContentType: string;
  originalSize: number;
  providerSize: number;
  thumbSize: number;
}> {
  // 1. Validate
  const inputFormat = validateImage(buffer);
  const originalSize = buffer.length;

  // 2. Store untouched original
  const originalKey = buildKey(userId, type, id, "original", originalContentType);
  await storage.put(originalKey, buffer, originalContentType ?? "application/octet-stream");

  // 3. Provider-ready rendition
  const { bytes: providerBytes, contentType: providerContentType } =
    await normalizeForProvider(buffer);
  const providerSize = providerBytes.length;
  const providerKey = buildKey(userId, type, id, "provider", providerContentType);
  await storage.put(providerKey, providerBytes, providerContentType);

  // 4. Thumbnail
  const { bytes: thumbBytes, contentType: thumbContentType } = await createThumbnail(buffer);
  const thumbSize = thumbBytes.length;
  const thumbKey = buildKey(userId, type, id, "thumb", thumbContentType);
  await storage.put(thumbKey, thumbBytes, thumbContentType);

  return {
    originalKey,
    providerKey,
    thumbKey,
    providerContentType,
    originalSize,
    providerSize,
    thumbSize,
  };
}

/** Result image handling: store original bytes untouched + thumbnail.
 *
 * Results are downloaded from the provider's resultUrl (24h expiry) and stored
 * immediately. The original bytes are NOT re-encoded (preserves AI label metadata).
 */
export async function storeResultImage({
  resultBytes,
  userId,
  tryonId,
}: {
  resultBytes: Buffer;
  userId: string;
  tryonId: string;
}): Promise<{
  resultKey: string;
  thumbKey: string;
  resultSize: number;
  thumbSize: number;
}> {
  // Detect format for extension
  const fmt = detectFormat(resultBytes);
  const resultKey = buildKey(userId, "results", tryonId, "result", fmt ? `image/${fmt}` : undefined);
  await storage.put(resultKey, resultBytes, fmt ? `image/${fmt}` : "application/octet-stream");
  const resultSize = resultBytes.length;

  // Thumbnail (it's fine to re-encode the thumbnail)
  const { bytes: thumbBytes } = await createThumbnail(resultBytes);
  const thumbKey = buildKey(userId, "results", tryonId, "thumb", "image/webp");
  await storage.put(thumbKey, thumbBytes, "image/webp");
  const thumbSize = thumbBytes.length;

  return { resultKey, thumbKey, resultSize, thumbSize };
}
