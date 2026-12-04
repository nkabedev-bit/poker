import "server-only";

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/supabase/read-all-pages";

export const musicBucket = "club-music";
export const maxMusicBytes = 20_000_000;

export type MusicTrack = {
  id: string;
  title: string;
  artist: string | null;
  yandex_track_id: string | null;
};

export class MusicFileError extends Error {}

export function musicId(key: string) {
  const digest = createHash("sha256").update(key).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
}

export function yandexMusicAssetId(trackId: string) {
  return musicId(`yandex:music:${trackId}`);
}

export async function readMusicBytes(response: Response) {
  if (!response.body) throw new Error("Missing audio response body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxMusicBytes) {
        await reader.cancel();
        throw new MusicFileError("Файл должен быть до 20 МБ.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export function readMusicFormat(bytes: Buffer, name: string) {
  if (bytes.length < 12 || bytes.length > maxMusicBytes) {
    throw new MusicFileError("Загрузите аудиофайл размером до 20 МБ.");
  }

  if (/\.mp3$/i.test(name) && (
    bytes.subarray(0, 3).toString() === "ID3" ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 6) !== 0)
  )) return { extension: "mp3", contentType: "audio/mpeg" };

  if (/\.m4a$/i.test(name) && bytes.subarray(4, 8).toString() === "ftyp"
    && /^(M4A |isom|mp4[12])$/.test(bytes.subarray(8, 12).toString())) {
    return { extension: "m4a", contentType: "audio/mp4" };
  }

  throw new MusicFileError("Поддерживаются аудиофайлы MP3 и M4A.");
}

export async function saveMusicAudio(supabase: SupabaseClient, input: {
  id: string;
  bytes: Buffer;
  name: string;
  title?: string;
  artist?: string;
  inPlaylist: boolean;
  yandexTrackId?: string;
}) {
  const format = readMusicFormat(input.bytes, input.name);
  const objectPath = `${input.id}.${format.extension}`;
  const bucket = supabase.storage.from(musicBucket);
  const upload = await bucket.upload(objectPath, input.bytes, { contentType: format.contentType, upsert: true });
  if (upload.error) throw upload.error;

  const title = input.title?.trim() || input.name.replace(/\.(mp3|m4a)$/i, "").trim() || "Аудиофайл";
  const { error } = await supabase.from("music_audio_tracks").upsert({
    id: input.id,
    object_path: objectPath,
    title: title.slice(0, 300),
    artist: input.artist?.trim().slice(0, 300) || null,
    in_playlist: input.inPlaylist,
    yandex_track_id: input.yandexTrackId ?? null,
  }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
}

export function readMusicPlaylist(supabase: SupabaseClient) {
  return readAllPages<MusicTrack>((from, to) => supabase.from("music_audio_tracks")
    .select("id, title, artist, yandex_track_id")
    .eq("in_playlist", true).order("created_at").order("id").range(from, to));
}
