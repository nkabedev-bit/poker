import { afterEach, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn(), notify: vi.fn(), createBot: vi.fn() }));
vi.mock("@/lib/telegram/bot-client", () => ({ createBot: mocks.createBot }));
vi.mock("@/lib/client-bot/notify", () => ({ notifyClientUser: mocks.notify }));

const { formatWheelAdminDigest, sendWheelAdminDigest, sendWheelPrizeNotices } = await import(
  "@/lib/battle-pass/prize-notices"
);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("sends only player notices on individual wins and never messages the head admin per win", async () => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  mocks.createBot.mockReturnValue({ api: { sendMessage: mocks.sendMessage } });
  mocks.notify.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const notices = [
    { draw_id: "cards", recipient: "admin", attempts: 1, account_id: "first", player_name: "Джокер", prize: "deck" },
    { draw_id: "cards", recipient: "player", attempts: 1, account_id: "first", player_name: "Джокер", prize: "deck" },
    { draw_id: "music", recipient: "player", attempts: 1, account_id: "second", player_name: "Алекса", prize: "track" },
  ];
  const { client, tables } = fakeSupabase({ lucky_wheel_notices: notices.map((notice) => ({ ...notice })) });
  Object.defineProperty(client, "rpc", { value: vi.fn().mockResolvedValue({ data: notices, error: null }) });

  await sendWheelPrizeNotices(client);

  expect(mocks.createBot).not.toHaveBeenCalled();
  expect(mocks.sendMessage).not.toHaveBeenCalled();
  expect(mocks.notify).toHaveBeenNthCalledWith(1, client, "first", expect.stringContaining("колода карт"));
  expect(mocks.notify).toHaveBeenNthCalledWith(2, client, "second", expect.stringMatching(/\/music.*флору/));
  expect(tables.lucky_wheel_notices.map((row) => Boolean(row.sent_at))).toEqual([false, true, false]);
});

it("formats a single daily digest grouped by physical prize", () => {
  const text = formatWheelAdminDigest({
    period_start: "2026-12-07T09:00:00Z",
    period_end: "2026-12-08T09:00:00Z",
    prizes: [
      { draw_id: "1", player_name: "Джокер", prize: "deck" },
      { draw_id: "2", player_name: "Алекса", prize: "socks" },
      { draw_id: "3", player_name: "Алекса", prize: "socks" },
      { draw_id: "4", player_name: "  ", prize: "shirt" },
      { draw_id: "5", player_name: "Ривер", prize: "hoodie" },
    ],
  });

  expect(text).toBe([
    "Колесо удачи — призы к выдаче (07.12 12:00 – 08.12 12:00)",
    "",
    "Клубные носки (2):",
    "• Алекса ×2",
    "",
    "Клубная футболка (1):",
    "• Игрок без ника",
    "",
    "Именная толстовка (1):",
    "• Ривер",
    "",
    "Колода карт (1):",
    "• Джокер",
  ].join("\n"));
});

it("sends the daily physical prize digest to the head admin and marks it sent", async () => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  mocks.createBot.mockReturnValue({ api: { sendMessage: mocks.sendMessage } });
  const digest = {
    period_start: "2026-12-07T09:00:00Z",
    period_end: "2026-12-08T09:00:00Z",
    attempts: 1,
    prizes: [
      { draw_id: "1", player_name: "Джокер", prize: "deck" },
      { draw_id: "2", player_name: "Алекса", prize: "socks" },
    ],
  };
  const { client, tables } = fakeSupabase({
    lucky_wheel_admin_digests: [{ period_end: digest.period_end, attempts: 1, sent_at: null }],
  });
  Object.defineProperty(client, "rpc", { value: vi.fn().mockResolvedValue({ data: [digest], error: null }) });

  const sent = await sendWheelAdminDigest(client);

  expect(sent).toBe(true);
  expect(mocks.createBot).toHaveBeenCalledWith("test-token");
  expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith(
    384428007,
    expect.stringMatching(/07\.12 12:00 – 08\.12 12:00[\s\S]*Клубные носки \(1\):[\s\S]*Алекса[\s\S]*Колода карт \(1\):[\s\S]*Джокер/),
  );
  expect(Boolean(tables.lucky_wheel_admin_digests[0].sent_at)).toBe(true);
});

it("skips sending when there is no pending daily digest", async () => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  const { client } = fakeSupabase({ lucky_wheel_admin_digests: [] });
  Object.defineProperty(client, "rpc", { value: vi.fn().mockResolvedValue({ data: [], error: null }) });

  const sent = await sendWheelAdminDigest(client);

  expect(sent).toBe(false);
  expect(mocks.createBot).not.toHaveBeenCalled();
  expect(mocks.sendMessage).not.toHaveBeenCalled();
});

it("leaves sent_at unset if Telegram delivery fails so the cron retries later", async () => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  mocks.sendMessage.mockRejectedValueOnce(new Error("network"));
  mocks.createBot.mockReturnValue({ api: { sendMessage: mocks.sendMessage } });
  const digest = {
    period_start: "2026-12-07T09:00:00Z",
    period_end: "2026-12-08T09:00:00Z",
    attempts: 1,
    prizes: [{ draw_id: "1", player_name: "Джокер", prize: "deck" }],
  };
  const { client, tables } = fakeSupabase({
    lucky_wheel_admin_digests: [{ period_end: digest.period_end, attempts: 1, sent_at: null }],
  });
  Object.defineProperty(client, "rpc", { value: vi.fn().mockResolvedValue({ data: [digest], error: null }) });
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const sent = await sendWheelAdminDigest(client);

  expect(sent).toBe(false);
  expect(tables.lucky_wheel_admin_digests[0].sent_at).toBeNull();
  consoleSpy.mockRestore();
});
