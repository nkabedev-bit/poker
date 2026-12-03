import "server-only";

import { z } from "zod";
import { parseYandexTrackUrl, type YandexTrack } from "./yandex-tracks";

const catalogUrl = "https://api.music.yandex.ru";
const id = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,20}$/));
const trackSchema = z.object({
  id,
  title: z.string().min(1),
  version: z.string().nullish(),
  available: z.boolean().optional(),
  artists: z.array(z.object({ name: z.string() })).optional(),
  albums: z.array(z.object({ id })).optional(),
});

const searchSchema = z.object({ result: z.object({ tracks: z.object({ results: z.array(z.unknown()) }).nullish() }) });
const detailsSchema = z.object({ result: z.array(z.unknown()) });

async function fetchCatalog(path: string) {
  const response = await fetch(`${catalogUrl}${path}`, {
    signal: AbortSignal.timeout(4500),
    redirect: "error",
    next: { revalidate: 300 },
  });
  if (!response.ok) throw new Error(`Yandex catalog returned ${response.status}`);
  return response.json();
}

function readTrack(value: unknown): YandexTrack | null {
  const parsed = trackSchema.safeParse(value);
  if (!parsed.success || parsed.data.available === false) return null;
  const track = parsed.data;
  const albumId = track.albums?.[0]?.id;
  return {
    url: `https://music.yandex.ru${albumId ? `/album/${albumId}` : ""}/track/${track.id}`,
    title: [track.title, track.version].filter(Boolean).join(" · ").slice(0, 300),
    artist: track.artists?.map(({ name }) => name).join(", ").slice(0, 300) || null,
  };
}

export async function searchYandexTracks(query: string) {
  const params = new URLSearchParams({ text: query, type: "track", page: "0" });
  const search = searchSchema.parse(await fetchCatalog(`/search?${params}`));
  return (search.result.tracks?.results ?? [])
    .map(readTrack)
    .filter((track) => track !== null)
    .slice(0, 5);
}

export async function resolveYandexTrack(input: string): Promise<YandexTrack | null> {
  const parsedUrl = parseYandexTrackUrl(input);
  if (!parsedUrl) return null;

  try {
    const details = detailsSchema.parse(await fetchCatalog(`/tracks/${parsedUrl.trackId}`));
    const track = readTrack(details.result[0]);
    return track ? { ...track, url: parsedUrl.url } : null;
  } catch {
    return { url: parsedUrl.url, title: null, artist: null };
  }
}
