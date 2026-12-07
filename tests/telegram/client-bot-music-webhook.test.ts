import { Bot } from "grammy";
import type { Update } from "grammy/types";
import { afterEach, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const mocks = vi.hoisted(() => ({
  createBot: vi.fn(),
  createClient: vi.fn(),
  jobs: [] as Array<() => Promise<void>>,
}));
vi.mock("@/lib/telegram/bot-client", () => ({
  createBot: mocks.createBot,
  telegramApiRoot: () => "https://api.telegram.org",
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => mocks.jobs.push(task) }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("handles /music and its audio reply before the general welcome handler", async () => {
  const secret = "test-client-webhook";
  const tester = 511564749;
  vi.stubEnv("CLIENT_TELEGRAM_WEBHOOK_SECRET", secret);
  vi.stubEnv("CLIENT_TELEGRAM_BOT_TOKEN", "100:test");
  vi.stubEnv("YANDEX_MUSIC_TOKEN", "");
  const botInfo = {
    id: 100, is_bot: true as const, username: "test_bot", first_name: "Bot",
    can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
    can_manage_bots: false, can_connect_to_business: false, has_main_web_app: false,
    has_topics_enabled: false, allows_users_to_create_topics: false,
  };
  const bot = new Bot("100:test", { botInfo });
  const replies: Array<{ text: string; reply_markup?: unknown }> = [];
  bot.api.config.use(async (_previous, method, payload) => {
    if (method === "sendMessage") replies.push(payload as typeof replies[number]);
    return { ok: true, result: method === "getFile" ? { file_path: "music/test.mp3" } : true } as never;
  });
  mocks.createBot.mockReturnValue(bot);
  const db = fakeSupabase({
    client_bot_users: [{ id: "club-account", telegram_id: tester, avatar_is_custom: true }],
    music_track_prizes: [],
    music_audio_tracks: [],
  });
  const upload = vi.fn(async () => ({ error: null }));
  Object.defineProperty(db.client, "storage", { value: { from: () => ({ upload }) } });
  Object.defineProperty(db.client, "rpc", { value: vi.fn().mockResolvedValue({ data: false, error: null }) });
  mocks.createClient.mockReturnValue(db.client);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(Uint8Array.from([73, 68, 51, ...Array(17).fill(0)]))));

  const { POST } = await import("@/app/api/client-bot/webhook/route");
  const chat = { type: "private" as const, id: tester, first_name: "Player" };
  const from = { id: tester, is_bot: false, first_name: "Player" };
  const date = 1796250000;
  async function deliver(update: Update) {
    const response = await POST(new Request("https://pokerptz.ru/api/client-bot/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
      body: JSON.stringify(update),
    }));
    expect(response.status).toBe(200);
    for (const job of mocks.jobs.splice(0)) await job();
  }

  await deliver({
    update_id: 1,
    message: { message_id: 1, date, chat, from, text: "/music", entities: [{ type: "bot_command", offset: 0, length: 6 }] },
  });
  expect(replies[0]?.reply_markup).toMatchObject({ force_reply: true });

  await deliver({
    update_id: 2,
    message: {
      message_id: 2, date, chat, from,
      reply_to_message: { message_id: 10, date, chat, from: botInfo, text: replies[0].text, reply_to_message: undefined },
      audio: { file_id: "file", file_unique_id: "unique", duration: 60, file_name: "track.mp3", title: "Свой трек" },
    },
  });
  expect(upload).toHaveBeenCalledTimes(1);
  expect(db.tables.music_track_prizes).toHaveLength(1);
  expect(replies.at(-1)?.text).toContain("Трек добавлен в очередь клуба");

  await deliver({ update_id: 3, message: { message_id: 3, date, chat, from, text: "Привет" } });
  expect(replies.at(-1)?.text).toContain("Добро пожаловать");
});
