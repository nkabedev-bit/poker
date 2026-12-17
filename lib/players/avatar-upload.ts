import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Metadata } from "sharp";
import { z } from "zod";
import { AVATAR_BUCKET, AVATAR_PIXEL_SIZE, AVATAR_THUMB_PIXEL_SIZE } from "@/lib/client-bot/avatar-policy";
import { parseAvatarDataUrl } from "@/lib/players/avatar-data-url";
import { ANIMATION_MARKER, canUploadGif, GIF_LOCK, MAX_GIF_BYTES, MAX_GIF_SECONDS } from "./photo";
import type { PlayerTier } from "./tier";

export const MAX_AVATAR_BYTES = 8 * 1024 * 1024;
const MAX_ANIMATION_BYTES = 500 * 1024;
const MAX_GIF_PIXELS = 32_000_000;
const MAX_GIF_FRAMES = 90;

export class AvatarUploadError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const cropSchema = z.object({
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  side: z.number().positive(),
});

// Metadata is read with the default single page, so height is one frame's height.
// Check the total work before asking libvips to decode all the frames.
function gifOptions({ width, height, pages = 1, delay }: Metadata, crop: unknown) {
  if (pages > MAX_GIF_FRAMES || width * height * pages > MAX_GIF_PIXELS || Math.max(width, height) > 2048) {
    throw new AvatarUploadError("В GIF слишком много кадров или слишком большое разрешение. Выберите GIF поменьше.");
  }
  // Browsers treat a missing or very short frame delay as 100 ms.
  const delays = Array.from({ length: pages }, (_, i) => {
    const ms = delay?.[i] ?? 100;
    return ms <= 10 ? 100 : ms;
  });
  if (delays.reduce((sum, ms) => sum + ms, 0) > MAX_GIF_SECONDS * 1000) {
    throw new AvatarUploadError(`Выберите GIF длительностью до ${MAX_GIF_SECONDS} секунд.`);
  }

  const side = Math.min(width, height);
  const rect = cropSchema.safeParse(crop ?? { side, x: (width - side) / 2, y: (height - side) / 2 });
  if (!rect.success || rect.data.x + rect.data.side > width + 0.001 || rect.data.y + rect.data.side > height + 0.001) {
    throw new AvatarUploadError("Выберите область GIF заново.");
  }
  const size = Math.max(1, Math.round(rect.data.side));
  return {
    delays,
    region: {
      left: Math.min(width - size, Math.round(rect.data.x)),
      top: Math.min(height - size, Math.round(rect.data.y)),
      width: size,
      height: size,
    },
  };
}

type AvatarInput = {
  dataUrl: string;
  owner: string;
  crop?: unknown;
  getTier: () => Promise<PlayerTier | null>;
};

async function encodeAvatar(parsed: Buffer, { crop, getTier }: AvatarInput) {
  const sharp = (await import("sharp")).default;
  const source = sharp(parsed);
  const metadata = await source.metadata().catch(() => null);
  if (!metadata) throw new AvatarUploadError("Не удалось прочитать изображение");

  // The decoder identifies the format even when a client supplies a false MIME type.
  if (metadata.format === "gif") {
    if (parsed.length > MAX_GIF_BYTES) throw new AvatarUploadError("Выберите GIF до 3 МБ.");
    if (!canUploadGif(await getTier())) throw new AvatarUploadError(GIF_LOCK, 403);
    const { delays, region } = gifOptions(metadata, crop);
    try {
      const encode = (side: number, quality: number) =>
        sharp(parsed, { animated: true, limitInputPixels: MAX_GIF_PIXELS })
          .extract(region)
          .resize(side, side)
          .webp({ delay: delays, loop: 0, quality, effort: 3 })
          .toBuffer();
      let bytes = await encode(192, 75);
      if (bytes.length > MAX_ANIMATION_BYTES) bytes = await encode(144, 55);
      if (bytes.length > MAX_ANIMATION_BYTES) {
        throw new AvatarUploadError("После сжатия GIF больше 500 КБ. Выберите более короткую анимацию.");
      }
      const thumbBytes = await source
        .extract(region)
        .resize(AVATAR_THUMB_PIXEL_SIZE, AVATAR_THUMB_PIXEL_SIZE)
        .webp({ quality: 78 })
        .toBuffer();
      return { bytes, thumbBytes, animated: delays.length > 1 };
    } catch (error) {
      if (error instanceof AvatarUploadError) throw error;
      throw new AvatarUploadError("Не удалось обработать GIF. Выберите другой файл.");
    }
  }

  source.rotate();
  const [bytes, thumbBytes] = await Promise.all([
    source.clone()
      .resize(AVATAR_PIXEL_SIZE, AVATAR_PIXEL_SIZE, { fit: "cover", position: "attention" })
      .webp({ quality: 88 })
      .toBuffer(),
    source.clone()
      .resize(AVATAR_THUMB_PIXEL_SIZE, AVATAR_THUMB_PIXEL_SIZE, {
        fit: "cover",
        position: "attention",
      })
      .webp({ quality: 78 })
      .toBuffer(),
  ]);
  return { bytes, thumbBytes, animated: false };
}

/**
 * Stores the photo a player chose and returns its public URLs.
 *
 * The picture is squared off and shrunk here rather than trusted as sent: a phone
 * photo is several megabytes and the profile shows it 40 pixels across. A thumbnail
 * goes with it for the lists, which draw the same face far smaller and many at a time.
 */
export async function uploadPlayerAvatar(
  supabase: SupabaseClient,
  input: AvatarInput,
) {
  const { dataUrl, owner } = input;
  const parsed = parseAvatarDataUrl(dataUrl);
  if (!parsed) throw new AvatarUploadError("Не удалось прочитать изображение");

  if (parsed.byteLength > MAX_AVATAR_BYTES) {
    throw new AvatarUploadError("Фото больше 8 МБ — выберите другое");
  }

  const { bytes, thumbBytes, animated } = await encodeAvatar(parsed, input);

  // One path per player, overwritten: an old photo should not linger in the bucket.
  const path = `custom/${owner}.webp`;
  const thumbPath = `custom/thumbs/${owner}.webp`;
  const [{ error }, { error: thumbError }] = await Promise.all([
    supabase.storage
      .from(AVATAR_BUCKET)
      .upload(path, bytes, { contentType: "image/webp", upsert: true }),
    supabase.storage
      .from(AVATAR_BUCKET)
      .upload(thumbPath, thumbBytes, { contentType: "image/webp", upsert: true }),
  ]);

  if (error) throw error;
  if (thumbError) throw thumbError;

  const { data } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);
  const { data: thumbData } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(thumbPath);

  // The bucket caches by path, so a new photo at the same path needs a fresh query.
  const version = Date.now();
  return {
    thumbUrl: `${thumbData.publicUrl}?v=${version}`,
    url: `${data.publicUrl}?v=${version}${animated ? ANIMATION_MARKER : ""}`,
  };
}
