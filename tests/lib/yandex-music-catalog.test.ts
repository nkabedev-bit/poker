import { afterEach, beforeEach, expect, it, vi } from "vitest";

const catalogTrack = vi.hoisted(() => ({
  id: "38633712",
  title: "Группа крови",
  artist: "КИНО",
  url: "https://api.music.yandex.net/get-mp3/test",
}));
vi.mock("node:child_process", () => ({
  execFile: (_file: unknown, _args: unknown, _options: unknown, callback: (error: null, output: string) => void) => {
    return { stdin: { on: () => undefined, end: () => callback(null, JSON.stringify(catalogTrack)) } };
  },
}));

const { downloadYandexTrack } = await import("@/lib/music/yandex-catalog");

beforeEach(() => vi.stubEnv("YANDEX_MUSIC_TOKEN", "test-token"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("retrieves a full MP3 after Yandex redirects to its audio host", async () => {
  const cdn = "https://strm-test.strm.yandex.net/get-mp3/test";
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 308, headers: { Location: cdn } }))
    .mockResolvedValueOnce(new Response("ID3test-music"));
  vi.stubGlobal("fetch", fetch);
  const result = await downloadYandexTrack(catalogTrack.id);
  expect(result?.track).toEqual({ id: catalogTrack.id, title: catalogTrack.title, artist: catalogTrack.artist });
  expect(result?.bytes.toString()).toBe("ID3test-music");
  expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([catalogTrack.url, cdn]);
});

it("rejects a redirect to a host outside Yandex", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, {
    status: 308, headers: { Location: "https://other.example/get-mp3" },
  }));
  vi.stubGlobal("fetch", fetch);
  await expect(downloadYandexTrack(catalogTrack.id)).rejects.toThrow("Unexpected Yandex Music download");
  expect(fetch).toHaveBeenCalledTimes(1);
});
