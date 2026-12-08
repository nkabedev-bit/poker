import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLinkToken } from "@/lib/auth/link-token";

const SECRET = "player-session-secret-for-send-tests";

const mocks = vi.hoisted(() => ({
  accountRow: null as { id: string; chat_id: number | null } | null,
  secret: "player-session-secret-for-send-tests" as string | undefined,
  sentMessages: [] as Array<{ chatId: number; text: string; options: Record<string, unknown> }>,
  storedHashes: [] as Array<Record<string, unknown>>,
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

vi.mock("@/lib/client-bot/broadcast", () => ({
  getClientBot: () => ({
    api: {
      sendMessage: async (chatId: number, text: string, options: Record<string, unknown>) => {
        mocks.sentMessages.push({ chatId, text, options });
      },
    },
  }),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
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
      if (table === "client_login_codes") {
        return {
          upsert: async (payload: Record<string, unknown>) => {
            mocks.storedHashes.push(payload);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  }),
}));

const { POST } = await import("@/app/api/auth/code/send/route");

function requestSend(link: string) {
  return POST(
    new Request("https://club.test/api/auth/code/send", {
      body: JSON.stringify({ link }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }),
  );
}

describe("POST /api/auth/code/send", () => {
  beforeEach(() => {
    mocks.secret = SECRET;
    mocks.accountRow = { id: "account-1", chat_id: 777001 };
    mocks.sentMessages.length = 0;
    mocks.storedHashes.length = 0;
  });

  it("sends a freshly generated password directly to the player's Telegram chat", async () => {
    const token = createLinkToken("account-1", SECRET);
    const response = await requestSend(token);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ sent: true });
    expect(mocks.storedHashes).toHaveLength(1);
    expect(mocks.sentMessages).toHaveLength(1);
    expect(mocks.sentMessages[0].chatId).toBe(777001);
    expect(mocks.sentMessages[0].text).toMatch(
      /<code>[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}<\/code>/,
    );
  });

  it("rejects an invalid or tampered link token", async () => {
    const response = await requestSend("tampered.token");

    expect(response.status).toBe(401);
    expect(mocks.sentMessages).toHaveLength(0);
  });

  it("returns 404 when the account has no Telegram chat_id", async () => {
    mocks.accountRow = { id: "account-2", chat_id: null };
    const token = createLinkToken("account-2", SECRET);
    const response = await requestSend(token);

    expect(response.status).toBe(404);
    expect(mocks.sentMessages).toHaveLength(0);
  });
});
