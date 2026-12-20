import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/auth/yandex/callback/route";
import { OAUTH_STATE_COOKIE } from "@/lib/auth/yandex";

vi.mock("@/lib/env", () => ({
  getServerEnv: () => ({
    YANDEX_CLIENT_ID: "client",
    YANDEX_CLIENT_SECRET: "secret",
    SESSION_SECRET: "session-secret-for-tests",
  }),
}));

const findAccount = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: findAccount }) }) }),
  }),
}));

const callback = "https://0.0.0.0:3000/api/auth/yandex/callback";
const site = "https://club.example";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Yandex callback behind a reverse proxy", () => {
  it("returns to the public site after cancellation", async () => {
    vi.stubEnv("YANDEX_REDIRECT_URI", site + "/api/auth/yandex/callback");
    const response = await GET(new Request(callback + "?error=access_denied"));
    expect(response.headers.get("location")).toBe(site + "/client");
  });

  it.each([
    [null, "/client/link"],
    ["2026-01-01", "/client"],
  ] as const)("uses the public site for profile date %s", async (date, path) => {
    vi.stubEnv("YANDEX_REDIRECT_URI", site + "/api/auth/yandex/callback");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: "token" }))
      .mockResolvedValueOnce(Response.json({ id: "42" })));
    findAccount.mockResolvedValueOnce({ data: { id: "player", profile_submitted_at: date } });

    const response = await GET(new Request(callback + "?code=test&state=test", {
      headers: { cookie: OAUTH_STATE_COOKIE + "=test" },
    }));
    expect(response.headers.get("location")).toBe(site + path);
  });
});
