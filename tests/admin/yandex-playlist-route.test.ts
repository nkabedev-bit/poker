import { beforeEach, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const mocks = vi.hoisted(() => ({
  hasSession: vi.fn(),
  hasToken: vi.fn(),
  readPlaylist: vi.fn(),
  download: vi.fn(),
  createSupabase: vi.fn(),
}));
vi.mock("@/lib/music/admin-session", () => ({ hasMusicAdminSession: mocks.hasSession }));
vi.mock("@/lib/music/yandex-catalog", () => ({
  hasYandexMusicToken: mocks.hasToken,
  readYandexPlaylist: mocks.readPlaylist,
  downloadYandexTrack: mocks.download,
}));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: mocks.createSupabase }));

const { POST } = await import("@/app/api/admin/music/yandex-playlist/route");
const { POST: updateQueue } = await import("@/app/admin/music/queue/route");
const { yandexMusicAssetId } = await import("@/lib/music/audio");

function request(input: object, site = "same-origin") {
  return new Request("https://pokerptz.ru/api/admin/music/yandex-playlist", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site },
    body: JSON.stringify(input),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.hasSession.mockResolvedValue(true);
  mocks.hasToken.mockReturnValue(true);
});

it("reads personal and shared Yandex playlists only for a club admin", async () => {
  const playlist = { title: "Музыка клуба", trackIds: ["11", "22"] };
  mocks.readPlaylist.mockResolvedValue(playlist);
  const shared = { action: "read", url: "https://music.yandex.ru/playlists/lk.12345-abcde?utm_source=share" };
  expect(await (await POST(request(shared))).json()).toEqual(playlist);
  expect(mocks.readPlaylist).toHaveBeenLastCalledWith({ uuid: "lk.12345-abcde" });

  const personal = { action: "read", url: "https://music.yandex.ru/users/test-owner/playlists/1033" };
  expect((await POST(request(personal))).status).toBe(200);
  expect(mocks.readPlaylist).toHaveBeenLastCalledWith({ owner: "test-owner", kind: "1033" });
  expect((await POST(request({ ...personal, url: "https://music.yandex.ru/track/1" }))).status).toBe(400);
  expect((await POST(request(shared, "cross-site"))).status).toBe(403);
  mocks.hasSession.mockResolvedValue(false);
  expect((await POST(request(shared))).status).toBe(401);
  expect(mocks.readPlaylist).toHaveBeenCalledTimes(2);
});

it("reads editorial playlists shared from music.yandex.com and ignores referral parameters", async () => {
  const uuid = "ed.62a7da43-182d-be78-7d94-dfd279dad42d";
  const url = `https://music.yandex.com/playlists/${uuid}?ref_id=30879934-004F`;
  const playlist = { title: "Deep House", trackIds: ["11"] };
  mocks.readPlaylist.mockResolvedValue(playlist);

  const response = await POST(request({ action: "read", url }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(playlist);
  expect(mocks.readPlaylist).toHaveBeenCalledWith({ uuid });
});

it("rejects lookalike domains before contacting Yandex", async () => {
  const url = "https://music.yandex.com.example.org/playlists/ed.test";
  expect((await POST(request({ action: "read", url }))).status).toBe(400);
  expect(mocks.readPlaylist).not.toHaveBeenCalled();
});

it("adds tracks in order, reuses cached audio and can retry a partial import", async () => {
  const playlistId = "00000000-0000-4000-8000-000000000001";
  const otherPlaylistId = "00000000-0000-4000-8000-000000000002";
  const db = fakeSupabase({
    music_playlists: [{ id: playlistId }, { id: otherPlaylistId }],
    music_audio_tracks: [{ id: yandexMusicAssetId("22"), yandex_track_id: "22" }],
    music_playlist_tracks: [],
  });
  const upload = vi.fn(async () => ({ error: null }));
  Object.defineProperty(db.client, "storage", { value: { from: () => ({ upload }) } });
  mocks.createSupabase.mockReturnValue(db.client);
  mocks.download.mockImplementation(async (id: string) => id === "33" ? null : {
    bytes: Buffer.from("ID3example-mp3"),
    track: { id, title: "Трек", artist: null },
  });
  const batch = { action: "add", trackIds: ["11", "22", "33"], playlistId };
  expect(await (await POST(request(batch))).json()).toEqual({ added: 2, existing: 0, unavailable: 1, failed: 0 });
  expect(mocks.download.mock.calls.map(([id]) => id)).toEqual(["11", "33"]);
  expect(db.tables.music_playlist_tracks.map((row) => row.track_id)).toEqual([
    yandexMusicAssetId("11"), yandexMusicAssetId("22"),
  ]);

  expect(await (await POST(request(batch))).json()).toEqual({ added: 0, existing: 2, unavailable: 1, failed: 0 });
  expect(await (await POST(request({ ...batch, trackIds: ["11"], playlistId: otherPlaylistId }))).json())
    .toEqual({ added: 1, existing: 0, unavailable: 0, failed: 0 });
  expect(upload).toHaveBeenCalledTimes(1);
  expect((await updateQueue(request({ action: "remove", id: yandexMusicAssetId("11"), playlistId }))).status).toBe(200);
  expect(db.tables.music_playlist_tracks).toMatchObject([
    { playlist_id: playlistId, track_id: yandexMusicAssetId("22") },
    { playlist_id: otherPlaylistId, track_id: yandexMusicAssetId("11") },
  ]);
});
