import { afterEach, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn(), notify: vi.fn(), createBot: vi.fn() }));
vi.mock("@/lib/telegram/bot-client", () => ({ createBot: mocks.createBot }));
vi.mock("@/lib/client-bot/notify", () => ({ notifyClientUser: mocks.notify }));

const { sendWheelPrizeNotices } = await import("@/lib/battle-pass/prize-notices");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("alerts the head admin about physical prizes and gives the track winner music instructions", async () => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  mocks.createBot.mockReturnValue({ api: { sendMessage: mocks.sendMessage } });
  mocks.notify.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const notices = [
    { draw_id: "cards", recipient: "admin", attempts: 1, account_id: "first", player_name: "Джокер", prize: "deck" },
    { draw_id: "cards", recipient: "player", attempts: 1, account_id: "first", prize: "deck" },
    { draw_id: "music", recipient: "player", attempts: 1, account_id: "second", prize: "track" },
  ];
  const { client, tables } = fakeSupabase({ lucky_wheel_notices: notices.map((notice) => ({ ...notice })) });
  Object.defineProperty(client, "rpc", { value: vi.fn().mockResolvedValue({ data: notices, error: null }) });

  await sendWheelPrizeNotices(client);

  expect(mocks.createBot).toHaveBeenCalledWith("test-token");
  expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith(384428007, expect.stringMatching(/Джокер.*колода карт/));
  expect(mocks.notify).toHaveBeenNthCalledWith(1, client, "first", expect.stringContaining("колода карт"));
  expect(mocks.notify).toHaveBeenNthCalledWith(2, client, "second", expect.stringMatching(/\/music.*флору/));
  expect(tables.lucky_wheel_notices.map((row) => Boolean(row.sent_at))).toEqual([true, true, false]);
});
