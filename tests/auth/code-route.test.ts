import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashLoginCode } from "@/lib/auth/login-code";
import { readSessionToken } from "@/lib/auth/session";

const SECRET = "player-session-secret-for-tests";

const mocks = vi.hoisted(() => ({
  accountRow: null as { id: string; profile_submitted_at: string | null } | null,
  codeRows: new Map<string, string>(),
  secret: "player-session-secret-for-tests" as string | undefined,
}));

vi.mock("@/lib/env", () => ({
  getServerEnv: () => ({
    ADMIN_EMAIL: "admin@club.test",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    NEXT_PUBLIC_SUPABASE_URL: "https://db.test",
    SESSION_SECRET: mocks.secret,
    SUPABASE_SERVICE_ROLE_KEY: "service",
  }),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === "client_login_codes") {
        return {
          select: () => ({
            eq: (_col: string, hash: string) => ({
              maybeSingle: async () => {
                const accountId = mocks.codeRows.get(hash);
                return { data: accountId ? { account_id: accountId } : null, error: null };
              },
            }),
          }),
        };
      }

      if (table === "client_bot_users") {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              maybeSingle: async () => ({
                data: mocks.accountRow?.id === id ? mocks.accountRow : null,
                error: null,
              }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  }),
}));

const { POST } = await import("@/app/api/auth/code/route");

function signIn(code: string, address: string) {
  return POST(
    new Request("https://club.test/api/auth/code", {
      body: JSON.stringify({ code }),
      headers: { "Content-Type": "application/json", "x-forwarded-for": address },
      method: "POST",
    }),
  );
}

function sessionCookie(response: Response) {
  const header = response.headers.get("set-cookie") ?? "";
  return header.match(/club_session=([^;]*)/)?.[1] ?? "";
}

describe("POST /api/auth/code", () => {
  beforeEach(() => {
    mocks.secret = SECRET;
    mocks.codeRows.clear();
    mocks.codeRows.set(hashLoginCode("K7M3-P9WQ", SECRET), "account-1");
    mocks.accountRow = { id: "account-1", profile_submitted_at: "2026-10-01T12:00:00Z" };
  });

  it("signs in a returning player regardless of case, spaces or missing hyphen", async () => {
    const response = await signIn(" k7m3 p9wq ", "10.1.0.1");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ redirect: "/client" });
    expect(readSessionToken(sessionCookie(response), SECRET)).toBe("account-1");

    const header = response.headers.get("set-cookie") ?? "";
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=lax/i);
    expect(header).toMatch(/Secure/i);
  });

  it("sends a player without a submitted questionnaire to onboarding", async () => {
    mocks.accountRow = { id: "account-1", profile_submitted_at: null };

    const response = await signIn("K7M3-P9WQ", "10.1.0.2");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ redirect: "/client/onboarding" });
  });

  it("keeps the password working on a second sign-in (e.g. from an installed PWA)", async () => {
    const first = await signIn("K7M3-P9WQ", "10.1.0.3");
    const second = await signIn("K7M3-P9WQ", "10.1.0.4");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(readSessionToken(sessionCookie(second), SECRET)).toBe("account-1");
  });

  it("refuses a wrong password without setting a cookie", async () => {
    const response = await signIn("WRNG-CODE", "10.1.0.5");

    expect(response.status).toBe(401);
    expect(sessionCookie(response)).toBe("");
  });

  it("reminds about Latin layout when Cyrillic characters are entered", async () => {
    const response = await signIn("К7М3-Р9WQ", "10.1.0.6");

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringMatching(/латинск/i),
    });
  });

  it("locks out an address after ten wrong guesses, without affecting other addresses", async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await signIn(`BAD0-000${attempt}`, "10.1.0.7");
    }

    const blocked = await signIn("K7M3-P9WQ", "10.1.0.7");
    expect(blocked.status).toBe(429);

    const otherIp = await signIn("K7M3-P9WQ", "10.1.0.8");
    expect(otherIp.status).toBe(200);
  });

  it("returns 503 when SESSION_SECRET is not configured", async () => {
    mocks.secret = undefined;

    const response = await signIn("K7M3-P9WQ", "10.1.0.9");

    expect(response.status).toBe(503);
  });
});
