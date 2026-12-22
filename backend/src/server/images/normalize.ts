import sharp, { Sharp } from "sharp";

/** Allowed input formats (MIME sniffing, not extension-based). */
export type InputFormat = "jpeg" | "png" | "webp" | "heic";

const ACCEPTED_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

const MAX_PROVIDER_BYTES = 3.5 * 1024 * 1024; // margin under 4 MB provider limit
const MAX_LONGEST_EDGE = 2048;
const THUMB_SIZE = 400;

/** Detect image format from buffer magic numbers. Returns null if not an accepted image. */
export function detectFormat(buffer: Buffer): InputFormat | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }

  // PNG: 89 50 4E 47
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "png";
  }

  // WebP: RIFF .... WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "webp";
  }

  // HEIC / HEIF: ftyp at offset 4
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") {
    const brand = buffer.toString("ascii", 8, 12);
    if (["heic", "heix", "hevc", "hevx"].includes(brand)) {
      return "heic";
    }
  }

  return null;
}

/** Validate that a buffer is an accepted image format. Throws if not. */
export function validateImage(buffer: Buffer): InputFormat {
  const fmt = detectFormat(buffer);
  if (!fmt) {
    throw new Error(`Unsupported image format. Accepted: JPEG, PNG, WebP, HEIC.`);
  }
  return fmt;
}

/** Provider-ready rendition: fix EXIF orientation, resize, convert, step quality down until < 3.5 MB. */
export async function normalizeForProvider(buffer: Buffer): Promise<{
  bytes: Buffer;
  contentType: string;
  format: InputFormat;
}> {
  const inputFormat = validateImage(buffer);

  let pipeline: Sharp = sharp(buffer, { failOnError: false });

  // Fix EXIF orientation
  pipeline = pipeline.rotate();

  // Resize longest edge to max 2048
  pipeline = pipeline.resize({
    width: MAX_LONGEST_EDGE,
    height: MAX_LONGEST_EDGE,
    fit: "inside",
    withoutEnlargement: true,
  });

  // Determine output format: preserve PNG if input had transparency, else JPEG
  // Sharp can't easily detect alpha before processing, so default to JPEG;
  // PNG is used as fallback if JPEG output fails or for HEIC with alpha.
  let output: Buffer;
  let contentType: string;

  try {
    output = await pipeline.jpeg({ quality: 90 }).toBuffer();
    contentType = "image/jpeg";
  } catch {
    output = await pipeline.png({ quality: 90 }).toBuffer();
    contentType = "image/png";
  }

  // Step quality down until under 3.5 MB
  let quality = 85;
  while (output.length > MAX_PROVIDER_BYTES && quality > 40) {
    quality -= 5;
    output = await pipeline.clone().jpeg({ quality }).toBuffer();
    contentType = "image/jpeg";
  }

  if (output.length > MAX_PROVIDER_BYTES) {
    throw new Error(`Could not compress image under ${MAX_PROVIDER_BYTES / 1024 / 1024} MB`);
  }

  return { bytes: output, contentType, format: inputFormat };
}

/** Create a 400 px WebP thumbnail. */
export async function createThumbnail(buffer: Buffer): Promise<{
  bytes: Buffer;
  contentType: string;
}> {
  validateImage(buffer);

  const bytes = await sharp(buffer, { failOnError: false })
    .rotate()
    .resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();

  return { bytes, contentType: "image/webp" };
}
