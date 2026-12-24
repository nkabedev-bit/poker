import { Bot } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET_PASSWORD_CALLBACK_DATA } from "@/lib/client-bot/registration";

const mocks = vi.hoisted(() => ({
  apiCalls: [] as Array<{ method: string; payload: Record<string, unknown> }>,
  upsertedUser: false,
  storedHashes: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/server", () => ({
  after: () => {},
}));

vi.mock("@/lib/telegram/bot-client", () => ({
  createBot: (token: string) => {
    const bot = new Bot(token, {
      botInfo: {
        allows_users_to_create_topics: false,
        can_connect_to_business: false,
        can_join_groups: true,
        can_read_all_group_messages: false,
        can_manage_bots: false,
        first_name: "Majestic",
        has_main_web_app: false,
        has_topics_enabled: false,
        id: 1,
        is_bot: true,
        supports_inline_queries: false,
        username: "majestic_test_bot",
      },
    });
    bot.api.config.use(async (_prev, method, payload) => {
      mocks.apiCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === "sendMessage") {
        return { ok: true, result: { message_id: 1, date: 0, chat: { id: 1, type: "private" }, text: "" } } as never;
      }
      return { ok: true, result: true } as never;
    });
    return bot;
  },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === "client_bot_users") {
        return {
          upsert: async () => {
            mocks.upsertedUser = true;
            return { error: null };
          },
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: "account-1", avatar_is_custom: true, avatar_synced_at: null },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "client_login_codes" || table === "client_login_links") {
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

const { POST } = await import("@/app/api/client-bot/webhook/route");

function postUpdate(update: Record<string, unknown>) {
  return POST(
    new Request("https://club.test/api/client-bot/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(update),
    }),
  );
}

describe("client bot webhook: get password button, /password & /start password", () => {
  beforeEach(() => {
    mocks.apiCalls.length = 0;
    mocks.upsertedUser = false;
    mocks.storedHashes.length = 0;
    vi.stubEnv("SESSION_SECRET", "client-bot-session-secret");
    vi.stubEnv("CLIENT_TMA_URL", "https://pokerptz.ru/client");
  });

  it.each(["private", "supergroup"])("issues a link only in a private /start chat (%s)", async (type) => {
    await postUpdate({
      update_id: 8,
      message: {
        message_id: 42, date: 0,
        chat: { id: type === "private" ? 555 : -555, type },
        from: { id: 555, is_bot: false, first_name: "Иван" },
        text: "/start",
        entities: [{ offset: 0, length: 6, type: "bot_command" }],
      },
    });
    if (type !== "private") {
      expect(mocks.apiCalls).toHaveLength(0);
      expect(mocks.storedHashes).toHaveLength(0);
      return;
    }
    const sent = mocks.apiCalls[0].payload;
    const buttons = (sent.reply_markup as { inline_keyboard: { url?: string }[][] }).inline_keyboard.flat();
    const link = buttons.find(button => button.url);
    expect(sent.protect_content).toBe(true);
    expect(link?.url).toMatch(/^https:\/\/pokerptz\.ru\/enter#[\w-]{43}$/);
    expect(mocks.storedHashes).toEqual([expect.objectContaining({
      account_id: "account-1", token_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    })]);
  });

  it("answers the callback and sends a password when the user taps Получить пароль", async () => {
    const res = await postUpdate({
      update_id: 1,
      callback_query: {
        id: "cb-1",
        from: { id: 555, is_bot: false, first_name: "Иван" },
        chat_instance: "inst-1",
        data: GET_PASSWORD_CALLBACK_DATA,
        message: {
          message_id: 10,
          date: 0,
          chat: { id: 555, type: "private" },
          text: "Добро пожаловать!",
        },
      },
    });

    expect(res.status).toBe(200);
    expect(mocks.upsertedUser).toBe(true);
    expect(mocks.storedHashes).toHaveLength(1);
    expect(mocks.apiCalls.map((call) => call.method)).toEqual(["answerCallbackQuery", "sendMessage"]);
    const sent = mocks.apiCalls[1].payload;
    expect(sent.chat_id).toBe(555);
    expect(sent.parse_mode).toBe("HTML");
    expect(String(sent.text)).toMatch(/<code>[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}<\/code>/);
  });

  it("immediately sends a password on /start password deep link", async () => {
    const res = await postUpdate({
      update_id: 2,
      message: {
        message_id: 12,
        date: 0,
        chat: { id: 555, type: "private" },
        from: { id: 555, is_bot: false, first_name: "Иван" },
        text: "/start password",
        entities: [{ offset: 0, length: 6, type: "bot_command" }],
      },
    });

    expect(res.status).toBe(200);
    expect(mocks.storedHashes).toHaveLength(1);
    expect(mocks.apiCalls).toHaveLength(1);
    expect(mocks.apiCalls[0].method).toBe("sendMessage");
    expect(String(mocks.apiCalls[0].payload.text)).toMatch(
      /<code>[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}<\/code>/,
    );
  });

  it("refuses to issue a password in a group chat", async () => {
    const res = await postUpdate({
      update_id: 3,
      callback_query: {
        id: "cb-2",
        from: { id: 555, is_bot: false, first_name: "Иван" },
        chat_instance: "inst-2",
        data: GET_PASSWORD_CALLBACK_DATA,
        message: {
          message_id: 11,
          date: 0,
          chat: { id: -100123, type: "supergroup", title: "Club Chat" },
          text: "msg",
        },
      },
    });

    expect(res.status).toBe(200);
    expect(mocks.upsertedUser).toBe(false);
    expect(mocks.storedHashes).toHaveLength(0);
    expect(mocks.apiCalls.map((call) => call.method)).toEqual(["answerCallbackQuery", "sendMessage"]);
    expect(String(mocks.apiCalls[1].payload.text)).toContain("личные сообщения");
  });
});
