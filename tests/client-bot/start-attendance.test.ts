import { beforeEach, expect, it, vi } from "vitest";
import { answerStartAttendance, parseStartAttendance, scheduleStartAttendance } from "@/lib/events/start-attendance";

const mocks = vi.hoisted(() => ({
  tasks: [] as Array<() => Promise<void>>,
  rpc: vi.fn(),
  send: vi.fn(),
  offer: vi.fn(),
  announce: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => mocks.tasks.push(task) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/client-bot/broadcast", () => ({
  getClientBot: () => ({ api: { sendMessage: mocks.send } }),
  sendToChats: (ids: number[], send: (id: number) => Promise<void>) => Promise.all(ids.map(send)),
}));
vi.mock("@/lib/events/store", () => ({ getEvent: async () => ({ id: "poster" }) }));
vi.mock("@/lib/events/waitlist-offers", () => ({
  offerFreedSeats: mocks.offer, announceWaitlistOffer: mocks.announce,
}));
vi.mock("@/lib/google-sheets", () => ({ syncCancellationsSheet: mocks.sync }));

const token = "12345678-1234-1234-1234-123456789abc";
const db = { rpc: mocks.rpc } as unknown as Parameters<typeof answerStartAttendance>[0];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tasks.length = 0;
});

it("sends a tournament-specific question with two valid Telegram buttons after start", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: [{ token, chat_id: 555, title: "Турбо" }] });
  scheduleStartAttendance("game");
  expect(mocks.send).not.toHaveBeenCalled();
  await mocks.tasks[0]();
  expect(mocks.rpc).toHaveBeenCalledWith("claim_start_attendance", { p_game: "game" });
  const [id, message, options] = mocks.send.mock.calls[0];
  expect(id).toBe(555);
  expect(message).toContain("Мы начали! Подскажите, пожалуйста, придёте ли вы на турнир «Турбо»?");
  const [yes, no] = options.reply_markup.inline_keyboard[0];
  expect([yes.text, no.text]).toEqual(["Да", "Нет"]);
  expect(parseStartAttendance(yes.callback_data)).toEqual({ token, coming: true });
  expect(parseStartAttendance(no.callback_data)).toEqual({ token, coming: false });
  expect(parseStartAttendance("arrival:no:invalid")).toBeNull();
});

it("keeps the seat on yes and ignores a stale no", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: "poster" }).mockResolvedValueOnce({ data: null });
  expect(await answerStartAttendance(db, 555, { token, coming: true })).toContain("Место за вами");
  expect(await answerStartAttendance(db, 555, { token, coming: false })).toBeNull();
  expect(mocks.tasks).toHaveLength(0);
});

it("passes a released seat to the queue only after a successful no", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: "poster" });
  mocks.offer.mockResolvedValueOnce([{ userId: "next" }]);
  expect(await answerStartAttendance(db, 555, { token, coming: false })).toContain("Бронь отменена");
  expect(mocks.rpc).toHaveBeenCalledWith("answer_start_attendance", {
    p_token: token, p_telegram: 555, p_coming: false,
  });
  await Promise.all(mocks.tasks.map(task => task()));
  expect(mocks.announce).toHaveBeenCalledWith(db, { id: "poster" }, { userId: "next" });
  expect(mocks.sync).toHaveBeenCalledOnce();
});
