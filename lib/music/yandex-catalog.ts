import "server-only";

import { execFile } from "node:child_process";
import { z } from "zod";
import { readMusicBytes } from "@/lib/music/audio";

const catalogTrack = z.object({
  id: z.string().regex(/^\d{1,20}$/),
  title: z.string().trim().min(1).max(300),
  artist: z.string().max(300).nullable(),
});
const catalogAudio = catalogTrack.extend({ url: z.url() }).nullable();
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

type CatalogRequest = { operation: "search"; query: string } | { operation: "lookup" | "audio"; trackId: string };

export function hasYandexMusicToken() {
  return Boolean(process.env.YANDEX_MUSIC_TOKEN?.trim());
}

async function requestCatalog(input: CatalogRequest) {
  const token = process.env.YANDEX_MUSIC_TOKEN?.trim();
  if (!token) throw new Error("Yandex Music is not configured");
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = execFile("python3", ["lib/music/yandex-catalog.py"], {
      env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, YANDEX_MUSIC_TOKEN: token },
      timeout: input.operation === "audio" ? 14_000 : 6_000,
      maxBuffer: 64 * 1024,
      encoding: "utf8",
    }, (error, output) => {
      if (error) reject(new Error("Yandex Music catalog request failed"));
      else resolve(output);
    });
    child.stdin?.on("error", () => { /* An early child exit is reported by execFile. */ });
    child.stdin?.end(JSON.stringify(input));
  });
  return JSON.parse(stdout) as unknown;
}

export async function searchYandexCatalog(input: { query: string } | { trackId: string }) {
  const result = await requestCatalog("query" in input
    ? { operation: "search", query: input.query }
    : { operation: "lookup", trackId: input.trackId });
  return z.array(catalogTrack).max(10).parse(result);
}

export async function downloadYandexTrack(trackId: string) {
  const track = catalogAudio.parse(await requestCatalog({ operation: "audio", trackId }));
  if (!track) return null;
  if (track.id !== trackId) throw new Error("Unexpected Yandex Music track");

  let url = new URL(track.url);
  const signal = AbortSignal.timeout(20_000);
  for (let redirects = 0; ; redirects++) {
    if (url.protocol !== "https:" || url.port || url.username || url.password
      || !/\.yandex\.(net|ru)$/.test(url.hostname)) throw new Error("Unexpected Yandex Music download");
    const response = await fetch(url, { cache: "no-store", redirect: "manual", signal })
      .catch(() => { throw new Error("Yandex Music download failed"); });
    if (response.status === 200) {
      const bytes = await readMusicBytes(response);
      return { track: { id: track.id, title: track.title, artist: track.artist }, bytes };
    }

    await response.body?.cancel();
    const location = response.headers.get("location");
    if (!location || !redirectStatuses.has(response.status) || redirects === 3) {
      throw new Error(`Yandex Music download returned ${response.status}`);
    }
    const destination = URL.parse(location, url);
    if (!destination) throw new Error("Unexpected Yandex Music download redirect");
    url = destination;
  }
}
