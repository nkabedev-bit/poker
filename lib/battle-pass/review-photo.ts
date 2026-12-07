import "server-only";

import { createHash } from "node:crypto";
import sharp from "sharp";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const formats = new Set(["jpeg", "png", "webp"]);

export async function readReviewPhoto(input: FormDataEntryValue | null) {
  if (!(input instanceof File) || input.size === 0 || input.size > MAX_UPLOAD_BYTES) return null;

  try {
    const source = sharp(Buffer.from(await input.arrayBuffer()), { limitInputPixels: 25_000_000 });
    const { format, pages, width, height } = await source.metadata();
    if (!format || !formats.has(format) || (pages ?? 1) > 1 || !width || !height) return null;
    if (Math.max(width / height, height / width) > 20) return null;

    const bytes = await source.rotate().resize(1800, 1800, {
      fit: "inside", withoutEnlargement: true,
    }).flatten({ background: "white" }).jpeg({ quality: 87 }).toBuffer();
    const image = bytes.toString("base64");
    if (image.length > 2_000_000) return null;

    return { image, hash: createHash("sha256").update(bytes).digest("hex") };
  } catch {
    return null;
  }
}
