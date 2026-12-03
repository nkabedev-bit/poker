import { createHmac, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  adminUser: vi.fn(),
  adminClient: vi.fn(),
}));

vi.mock("@/lib/client-tma/require-auth", () => ({ requireClientTmaAuth: mocks.auth }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: () => ({ auth: { getUser: mocks.adminUser } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: mocks.adminClient }));
vi.mock("@/lib/env", () => ({ hasPublicEnv: () => true }));

const player = await import("@/app/api/client-tma/music-prizes/route");
const admin = await import("@/app/admin/music/queue/route");

const telegramId = 511564749;
const botToken = "local-test-client-bot";
const accountId = randomUUID();
const trackUrl = "https://music.yandex.ru/album/35654/track/354357";
const catalogTrack = { id: 354357, title: "One More Time", artists: [{ name: "Daft Punk" }], albums: [{ id: 35654 }] };

function clientRequest(body?: unknown, signedId?: number) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (signedId !== undefined) {
    const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: signedId }) });
    const key = createHmac("sha256", "WebAppData").update(botToken).digest();
    params.set("hash", createHmac("sha256", key).update([...params].map(([key, value]) => `${key}=${value}`).join("\n")).digest("hex"));
    headers.set("X-Telegram-Init-Data", params.toString());
  }
  return new Request("https://club.example/api/client-tma/music-prizes", body === undefined
    ? { headers }
    : { method: "POST", headers, body: JSON.stringify(body) });
}

function adminRequest(body: unknown) {
  return new Request("https://club.example/admin/music/queue", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

function setUp(telegram: number | null) {
  const account = { id: accountId, telegram_id: telegram, display_name: "Старый ник", nickname_key: "старыйник" };
  const db = fakeSupabase({ client_bot_users: [account], music_track_prizes: [] });
  mocks.auth.mockResolvedValue({ supabase: db.client, userId: accountId, user: account });
  mocks.adminClient.mockReturnValue(db.client);
  return { account, db };
}

describe("music prizes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CLIENT_TELEGRAM_BOT_TOKEN", botToken);
    vi.stubEnv("ADMIN_EMAIL", "floor@example.com");
    mocks.adminUser.mockResolvedValue({ data: { user: { email: "floor@example.com", email_confirmed_at: "2026-12-03", app_metadata: {} } }, error: null });
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(Response.json({ result: url.includes("/search?")
      ? { tracks: { results: [catalogTrack] } }
      : [catalogTrack] }))));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps a no-Telegram player's prize after a nickname change and redeems the prize just once", async () => {
    const { account, db } = setUp(null);
    const prizeId = randomUUID();
    expect(await (await admin.POST(adminRequest({ action: "grant", nickname: "Старый Ник", id: prizeId }))).json())
      .toEqual({ nickname: "Старый ник" });
    account.display_name = "Новый ник";
    account.nickname_key = "новыйник";
    expect(await (await player.GET(clientRequest())).json()).toEqual({ unlimited: false, prizeId });

    const search = await player.POST(clientRequest({ action: "search", query: "Daft Punk One More Time" }));
    expect(await search.json()).toEqual({ tracks: [{ url: trackUrl, title: "One More Time", artist: "Daft Punk" }] });
    const submission = { action: "submit", url: trackUrl, prizeId, submissionId: randomUUID() };
    expect((await player.POST(clientRequest(submission))).status).toBe(200);
    expect((await player.POST(clientRequest(submission))).status).toBe(200);
    expect((await player.POST(clientRequest({ ...submission, submissionId: randomUUID() }))).status).toBe(403);
    expect(db.tables.music_track_prizes).toHaveLength(1);
    expect(db.tables.music_track_prizes[0]).toMatchObject({ account_id: accountId, track_url: trackUrl });
  });

  it.each([telegramId, 384428007])("honors unlimited access only with the verified Telegram launch of %s", async (testerId) => {
    const { db } = setUp(testerId);
    expect(await (await player.GET(clientRequest())).json()).toEqual({ unlimited: false, prizeId: null });
    const otherTesterId = testerId === telegramId ? 384428007 : telegramId;
    expect(await (await player.GET(clientRequest(undefined, otherTesterId))).json()).toEqual({ unlimited: false, prizeId: null });
    expect(await (await player.GET(clientRequest(undefined, testerId))).json()).toEqual({ unlimited: true, prizeId: null });

    const resolve = await player.POST(clientRequest({ action: "resolve", url: `${trackUrl}?utm_medium=copy_link` }, testerId));
    expect(await resolve.json()).toEqual({ track: { url: trackUrl, title: "One More Time", artist: "Daft Punk" } });
    for (let i = 0; i < 2; i++) {
      const request = clientRequest({ action: "submit", url: trackUrl, prizeId: null, submissionId: randomUUID() }, testerId);
      expect((await player.POST(request)).status).toBe(200);
    }
    expect(db.tables.music_track_prizes).toHaveLength(2);
  });

  it("rejects off-site links and prevents a regular Supabase user from granting a prize", async () => {
    setUp(telegramId);
    const invalid = await player.POST(clientRequest({ action: "resolve", url: "https://music.yandex.ru.example/track/1" }, telegramId));
    expect(invalid.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();

    mocks.adminUser.mockResolvedValue({ data: { user: { email: "player@example.com", email_confirmed_at: "2026-12-03", app_metadata: {} } }, error: null });
    const grant = await admin.POST(adminRequest({ action: "grant", nickname: "Старый ник", id: randomUUID() }));
    expect(grant.status).toBe(401);
    expect(mocks.adminClient).not.toHaveBeenCalled();
  });
});
