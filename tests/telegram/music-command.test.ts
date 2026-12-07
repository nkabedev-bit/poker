import { Bot } from "grammy";
import type { Update } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const jobs = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => jobs.push(task) }));
const catalog = vi.hoisted(() => ({ search: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/music/yandex-catalog", () => ({
  hasYandexMusicToken: () => Boolean(process.env.YANDEX_MUSIC_TOKEN),
  searchYandexCatalog: catalog.search,
  downloadYandexTrack: catalog.download,
}));

const { registerMusicCommand } = await import("@/lib/client-bot/music-command");
const tracks = [
  { id: "00000000-0000-4000-8000-000000000010", title: "Группа крови", artist: "КИНО", yandex_track_id: "10", in_playlist: true },
  { id: "00000000-0000-4000-8000-000000000020", title: "Группа крови (Live)", artist: "КИНО", yandex_track_id: "20", in_playlist: true },
];
const testers = [511564749, 384428007];
const winner = 12345678;
const botInfo = {
  id: 100, is_bot: true as const, username: "test_bot", first_name: "Bot",
  can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
  can_manage_bots: false, can_connect_to_business: false, has_main_web_app: false,
  has_topics_enabled: false, allows_users_to_create_topics: false,
};

function setup() {
  const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
  const db = fakeSupabase({
    client_bot_users: [...testers, winner].map((id) => ({ id: "club-" + id, telegram_id: id })),
    music_track_prizes: [],
    music_audio_tracks: tracks.map((track) => ({ ...track })),
    music_catalog_tracks: tracks.map((track) => ({ ...track })),
  });
  const bot = new Bot("100:unit-test", { botInfo });
  bot.api.config.use(async (_previous, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: method === "getFile" ? { file_path: "music/file_1.mp3" } : true } as never;
  });
  const upload = vi.fn(async () => ({ error: null }));
  Object.defineProperty(db.client, "storage", { value: { from: () => ({ upload }) } });
  Object.defineProperty(db.client, "rpc", { value: vi.fn(async (_name, args) => {
    const prizes = db.tables.music_track_prizes;
    if (prizes.some((row) => row.account_id === args.p_account && row.submission_id === args.p_submission)) {
      return { data: true, error: null };
    }
    const prize = prizes.find((row) => row.account_id === args.p_account && row.lucky_wheel_draw_id && !row.submitted_at);
    if (prize) {
      Object.assign(prize, { submission_id: args.p_submission, submitted_at: "now", audio_track_id: args.p_track });
    }
    return { data: Boolean(prize), error: null };
  }) });
  registerMusicCommand(bot, () => db.client);

  let sequence = 0;
  function chat(id: number) {
    return { type: "private" as const, id, first_name: "Player" };
  }
  function user(id: number) {
    return { id, is_bot: false, first_name: "Player" };
  }
  function botMessage(id: number, messageId: number, text: string) {
    return { message_id: messageId, date: 1796250000, chat: chat(id), from: botInfo, text, reply_to_message: undefined };
  }
  function send(id: number, text: string, replyTo?: ReturnType<typeof botMessage>) {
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
  async function click(id: number, data: string, messageId = 50) {
    await bot.handleUpdate({
      update_id: ++sequence,
      callback_query: {
        id: "callback-" + sequence, chat_instance: "test", from: user(id), data,
        message: botMessage(id, messageId, "Какой трек поставить?"),
      },
    });
    for (const job of jobs.splice(0)) await job();
  }
  function lastReply() {
    return calls.filter(({ method }) => method === "sendMessage").at(-1)?.payload;
  }
  function choices() {
    const keyboard = lastReply()?.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
    return keyboard.inline_keyboard.flat().map((button) => button.callback_data);
  }

  async function sendAudio(id: number, replyTo: ReturnType<typeof botMessage>) {
    sequence++;
    await bot.handleUpdate({
      update_id: sequence,
      message: { message_id: sequence, date: 1796250000, chat: chat(id), from: user(id), reply_to_message: replyTo,
        audio: { file_id: "audio-id", file_unique_id: "unique-id", title: "Заказ-файл", performer: "Игрок",
          duration: 60, file_name: "request.mp3", mime_type: "audio/mpeg", file_size: 20 },
      },
    });
    for (const job of jobs.splice(0)) await job();
  }
  return { db, calls, send, click, botMessage, lastReply, choices, sendAudio, upload };
}

describe("Telegram /music", () => {
  beforeEach(() => {
    vi.stubEnv("CLIENT_TELEGRAM_WEBHOOK_SECRET", "test-webhook-secret");
    vi.stubEnv("CLIENT_TELEGRAM_BOT_TOKEN", "test-bot-token");
    vi.stubEnv("YANDEX_MUSIC_TOKEN", "");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(Uint8Array.from([73, 68, 51, ...Array(17).fill(0)]))));
    catalog.search.mockReset();
    catalog.download.mockReset();
    jobs.length = 0;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("prompts for a track, shows matches, and saves only the confirmed result once", async () => {
    const tester = testers[0];
    const { db, calls, send, click, botMessage, lastReply, choices } = setup();
    await send(tester, "/music");
    const prompt = lastReply();
    expect(prompt?.reply_markup).toMatchObject({ force_reply: true });
    await send(tester, "Кино Группа крови", botMessage(tester, 99, String(prompt?.text)));
    expect(lastReply()?.text).toContain("2. КИНО — Группа крови (Live)");
    expect(db.tables.music_track_prizes).toHaveLength(0);

    const data = choices()[1];
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    await click(tester, data);
    await click(tester, data);
    expect(db.tables.music_track_prizes).toHaveLength(1);
    expect(db.tables.music_track_prizes[0]).toMatchObject({ account_id: "club-" + tester, audio_track_id: tracks[1].id });
    expect(calls.at(-1)).toMatchObject({ method: "editMessageText", payload: { text: expect.stringContaining("в очередь клуба") } });
  });

  it("accepts multiple direct requests from the second tester", async () => {
    const tester = testers[1];
    const { db, send, click, choices } = setup();
    for (const [index, track] of tracks.entries()) {
      await send(tester, "/music https://music.yandex.ru/track/" + track.yandex_track_id);
      await click(tester, choices()[0], 50 + index);
    }
    expect(db.tables.music_track_prizes.map((row) => row.audio_track_id)).toEqual(tracks.map((track) => track.id));
  });

  it("queues a file from Telegram even when no Yandex track is available", async () => {
    const tester = testers[0];
    const { db, send, lastReply, sendAudio, botMessage, upload } = setup();
    await send(tester, "/music Неизвестный трек");
    const prompt = String(lastReply()?.text);
    expect(prompt).toContain("нет аудиофайла");
    await sendAudio(tester, botMessage(tester, 99, prompt));
    expect(upload).toHaveBeenCalledWith(expect.stringMatching(/\.mp3$/), expect.any(Buffer), { contentType: "audio/mpeg", upsert: true });
    const asset = db.tables.music_audio_tracks.find((row) => row.title === "Заказ-файл");
    expect(asset).toMatchObject({ in_playlist: false, artist: "Игрок" });
    expect(db.tables.music_track_prizes[0]).toMatchObject({ audio_track_id: asset?.id, account_id: "club-" + tester });
    expect(lastReply()?.text).toContain("в очередь клуба");
  });

  it("downloads a confirmed Yandex result once and reuses it for later orders", async () => {
    vi.stubEnv("YANDEX_MUSIC_TOKEN", "test-music-token");
    const track = { id: "98765", title: "Зелёные волны", artist: "Zivert" };
    const bytes = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(17)]);
    catalog.search.mockResolvedValue([track]);
    catalog.download.mockResolvedValue({ track, bytes });
    const { db, send, click, choices, lastReply, upload } = setup();
    await send(testers[0], "/music Zivert Зелёные волны");
    expect(catalog.search).toHaveBeenLastCalledWith({ query: "Zivert Зелёные волны" });
    expect(lastReply()?.text).toContain("Zivert — Зелёные волны");
    expect(catalog.download).not.toHaveBeenCalled();

    const [choice] = choices();
    expect(Buffer.byteLength(choice)).toBeLessThanOrEqual(64);
    await click(testers[1], choice);
    expect(catalog.download).not.toHaveBeenCalled();
    await click(testers[0], choice);
    await click(testers[0], choice);
    expect(db.tables.music_track_prizes).toHaveLength(1);
    expect(catalog.download).toHaveBeenCalledExactlyOnceWith(track.id);
    const asset = db.tables.music_audio_tracks.find((row) => row.yandex_track_id === track.id);
    expect(asset).toMatchObject({ title: track.title, artist: track.artist, in_playlist: false });
    expect(db.tables.music_track_prizes[0]).toMatchObject({ audio_track_id: asset?.id });

    await send(testers[1], "/music https://music.yandex.ru/album/42/track/98765");
    expect(catalog.search).toHaveBeenLastCalledWith({ trackId: track.id });
    await click(testers[1], choices()[0]);
    expect(db.tables.music_track_prizes).toHaveLength(2);
    expect(catalog.download).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("offers a file upload when the Yandex result has no full MP3", async () => {
    vi.stubEnv("YANDEX_MUSIC_TOKEN", "test-music-token");
    catalog.search.mockResolvedValue([{ id: "456", title: "Трек", artist: null }]);
    catalog.download.mockResolvedValue(null);
    const { db, send, click, choices, lastReply, upload } = setup();
    await send(testers[0], "/music https://music.yandex.ru/track/456");
    await click(testers[0], choices()[0]);
    expect(lastReply()?.text).toContain("Пришлите аудиофайл");
    expect(db.tables.music_track_prizes).toHaveLength(0);
    expect(upload).not.toHaveBeenCalled();
  });

  it("ignores unsolicited titles and rejects unauthorized or forwarded choices", async () => {
    const { db, calls, send, click, choices } = setup();
    await send(22, "/music Кино");
    await send(testers[0], "Кино Группа крови");
    expect(calls).toHaveLength(1);
    expect(calls[0].payload.text).toContain("нет доступного приза");

    await send(testers[0], "/music Кино");
    const data = choices()[0];
    await click(22, data);
    await click(testers[1], data);
    await click(testers[0], data.slice(0, -1) + (data.endsWith("a") ? "b" : "a"));
    expect(db.tables.music_track_prizes).toHaveLength(0);
  });
  it("allows a wheel winner to confirm one track per prize", async () => {
    const { db, calls, send, click, choices, lastReply } = setup();
    db.tables.music_track_prizes.push({ account_id: "club-" + winner, lucky_wheel_draw_id: "draw" });
    await send(winner, "/music Кино");
    const [first, second] = choices();
    await click(winner, first, 50);
    await click(winner, first, 50);
    await click(winner, second, 51);
    expect(db.tables.music_track_prizes).toHaveLength(1);
    expect(db.tables.music_track_prizes[0]).toMatchObject({ audio_track_id: tracks[0].id });
    expect(calls.at(-1)?.payload.text).toContain("нет доступного приза");
    await send(winner, "/music");
    expect(lastReply()?.text).toContain("нет доступного приза");
  });
});
