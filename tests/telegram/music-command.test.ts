import { Bot } from "grammy";
import type { Message, Update } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const catalog = vi.hoisted(() => ({ search: vi.fn(), resolve: vi.fn() }));
vi.mock("@/lib/music/yandex-catalog", () => ({
  searchYandexTracks: catalog.search,
  resolveYandexTrack: catalog.resolve,
}));

const { registerMusicCommand } = await import("@/lib/client-bot/music-command");
const tracks = [
  { title: "Группа крови", artist: "КИНО", url: "https://music.yandex.ru/album/1/track/10" },
  { title: "Группа крови (Live)", artist: "КИНО", url: "https://music.yandex.ru/album/2/track/20" },
];
const testers = [511564749, 384428007];
type BotMessage = Message.TextMessage & { reply_to_message: undefined };
const botInfo = {
  id: 100, is_bot: true as const, username: "test_bot", first_name: "Bot",
  can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
  can_manage_bots: false, can_connect_to_business: false, has_main_web_app: false,
  has_topics_enabled: false, allows_users_to_create_topics: false,
};

function setup() {
  const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
  const db = fakeSupabase({
    client_bot_users: testers.map((id) => ({ id: "club-" + id, telegram_id: id })),
    music_track_prizes: [],
  });
  const bot = new Bot("100:unit-test", { botInfo });
  bot.api.config.use(async (_previous, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true } as never;
  });
  registerMusicCommand(bot, () => db.client);

  let sequence = 0;
  function chat(id: number) {
    return { type: "private" as const, id, first_name: "Player" };
  }
  function user(id: number) {
    return { id, is_bot: false, first_name: "Player" };
  }
  function botMessage(id: number, messageId: number, text: string): BotMessage {
    return { message_id: messageId, date: 1796250000, chat: chat(id), from: botInfo, text, reply_to_message: undefined };
  }
  function send(id: number, text: string, replyTo?: BotMessage) {
    const command = /^\/music\b/.test(text);
    const update: Update = {
      update_id: ++sequence,
      message: {
        ...botMessage(id, sequence, text), from: user(id), reply_to_message: replyTo,
        entities: command ? [{ type: "bot_command", offset: 0, length: 6 }] : undefined,
      },
    };
    return bot.handleUpdate(update);
  }
  function click(id: number, data: string, messageId = 50) {
    return bot.handleUpdate({
      update_id: ++sequence,
      callback_query: {
        id: "callback-" + sequence, chat_instance: "test", from: user(id), data,
        message: botMessage(id, messageId, "Какой трек поставить?"),
      },
    });
  }
  function lastReply() {
    return calls.filter(({ method }) => method === "sendMessage").at(-1)?.payload;
  }
  function choices() {
    const keyboard = lastReply()?.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
    return keyboard.inline_keyboard.flat().map((button) => button.callback_data);
  }

  return { db, calls, send, click, botMessage, lastReply, choices };
}

describe("Telegram /music", () => {
  beforeEach(() => {
    vi.stubEnv("CLIENT_TELEGRAM_WEBHOOK_SECRET", "test-webhook-secret");
    catalog.search.mockReset().mockResolvedValue(tracks);
    catalog.resolve.mockReset().mockImplementation(async (url: string) => tracks.find((track) => track.url === url) ?? null);
  });

  afterEach(() => vi.unstubAllEnvs());

  it("prompts for a track, shows matches, and saves only the confirmed result once", async () => {
    const tester = testers[0];
    const { db, calls, send, click, botMessage, lastReply, choices } = setup();
    await send(tester, "/music");
    const prompt = lastReply();
    expect(prompt?.reply_markup).toMatchObject({ force_reply: true });
    await send(tester, "Кино Группа крови", botMessage(tester, 99, String(prompt?.text)));
    expect(catalog.search).toHaveBeenCalledWith("Кино Группа крови");
    expect(lastReply()?.text).toContain("2. КИНО — Группа крови (Live)");
    expect(db.tables.music_track_prizes).toHaveLength(0);

    const data = choices()[1];
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    await click(tester, data);
    await click(tester, data);
    expect(db.tables.music_track_prizes).toHaveLength(1);
    expect(db.tables.music_track_prizes[0]).toMatchObject({ account_id: "club-" + tester, track_url: tracks[1].url });
    expect(calls.at(-1)).toMatchObject({ method: "editMessageText", payload: { text: expect.stringContaining("в очередь клуба") } });
  });

  it("accepts multiple direct requests from the second tester", async () => {
    const tester = testers[1];
    const { db, send, click, choices } = setup();
    for (const [index, track] of tracks.entries()) {
      await send(tester, "/music " + track.url);
      await click(tester, choices()[0], 50 + index);
    }
    expect(catalog.search).not.toHaveBeenCalled();
    expect(db.tables.music_track_prizes.map((row) => row.track_url)).toEqual(tracks.map((track) => track.url));
  });

  it("ignores unsolicited titles and rejects unauthorized or forwarded choices", async () => {
    const { db, calls, send, click, choices } = setup();
    await send(22, "/music Кино");
    await send(testers[0], "Кино Группа крови");
    expect(calls).toHaveLength(0);
    expect(catalog.search).not.toHaveBeenCalled();

    await send(testers[0], "/music Кино");
    const data = choices()[0];
    await click(22, data);
    await click(testers[1], data);
    await click(testers[0], data.slice(0, -1) + (data.endsWith("a") ? "b" : "a"));
    expect(db.tables.music_track_prizes).toHaveLength(0);
  });
});
