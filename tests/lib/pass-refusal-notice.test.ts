import { beforeEach, describe, expect, it, vi } from "vitest";
import { mapEventRow, type EventSignup } from "@/lib/events/types";

const mocks = vi.hoisted(() => ({
  announceWaitlistOffer: vi.fn(),
  getEvent: vi.fn(),
  getUserSignups: vi.fn(),
  offerFreedSeats: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock("@/lib/events/store", () => ({
  getEvent: mocks.getEvent,
  getUserSignups: mocks.getUserSignups,
}));
vi.mock("@/lib/events/waitlist-offers", () => ({
  announceWaitlistOffer: mocks.announceWaitlistOffer,
  offerFreedSeats: mocks.offerFreedSeats,
}));
vi.mock("@/lib/client-bot/broadcast", () => ({
  getClientBot: () => ({ api: { sendMessage: mocks.sendMessage } }),
  sendToChats: async (chats: number[], send: (chatId: number) => Promise<unknown>) => {
    for (const chatId of chats) await send(chatId);
    return { failed: 0, sent: chats.length };
  },
}));

import {
  answerPassRefusalNotice,
  buildPassRefusalKeyboard,
  findPassRefusalNotice,
  parsePassRefusalCallback,
  passRefusalAnswerText,
  sendPassRefusalNotice,
} from "@/lib/events/pass-refusal-notice";

const SIDE_EVENT_ID = "f19ed0c0-7f36-49a9-a57e-d3129aa5b7a8";
const NOW = new Date("2026-11-25T07:00:00.000Z");

const SIDE_EVENT = mapEventRow({
  buy_in: 2500,
  free_pass_excluded: true,
  id: SIDE_EVENT_ID,
  is_published: true,
  max_players: 30,
  starts_at: "2026-11-28T14:00:00.000Z",
  title: "AUTUMN GRAND FINAL (side-event)",
});

function signup(overrides: Partial<EventSignup> = {}): EventSignup {
  return {
    createdAt: "2026-11-24T20:20:00.000Z",
    duoConfirmedAt: null,
    duoHostUserId: null,
    duoInviteToken: null,
    duoPartnerName: null,
    duoPartnerUserId: null,
    eventId: SIDE_EVENT_ID,
    id: "signup-1",
    notifiedAt: null,
    status: "signed_up",
    telegramId: 555,
    ticketType: "regular",
    userId: "user-1",
    usePass: "none",
    waitlistOfferExpiresAt: null,
    waitlistOfferedAt: null,
    ...overrides,
  } as EventSignup;
}

type Write = { filters: Array<[string, unknown]>; patch: Record<string, unknown> };

/**
 * Answers the account read and the pass holders read, and records every write to the
 * sign-ups in order. A write that asks for its rows back gets one row unless `stale`
 * names the player — the pass was already gone by the time it was taken off.
 */
function fakeSupabase({
  holders = [] as Array<Record<string, unknown>>,
  stale = [] as string[],
} = {}) {
  const writes: Write[] = [];
  const reads: Array<Array<[string, unknown]>> = [];

  const accounts = {
    eq: () => accounts,
    maybeSingle: async () => ({ data: { id: "user-1" }, error: null }),
    select: () => accounts,
  };

  function signupRead() {
    const filters: Array<[string, unknown]> = [];
    reads.push(filters);
    const chain = {
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      },
      neq: (column: string, value: unknown) => {
        filters.push([`not ${column}`, value]);
        return chain;
      },
      then: (resolve: (result: { data: unknown; error: null }) => unknown) =>
        resolve({ data: holders, error: null }),
    };
    return chain;
  }

  function signupWrite(patch: Record<string, unknown>) {
    const write: Write = { filters: [], patch };
    writes.push(write);
    let wantsRows = false;

    const chain = {
      eq: (column: string, value: unknown) => {
        write.filters.push([column, value]);
        return chain;
      },
      neq: (column: string, value: unknown) => {
        write.filters.push([`not ${column}`, value]);
        return chain;
      },
      select: () => {
        wantsRows = true;
        return chain;
      },
      then: (resolve: (result: { data: unknown; error: null }) => unknown) => {
        const userId = write.filters.find(([column]) => column === "user_id")?.[1];
        const rows = wantsRows && !stale.includes(String(userId)) ? [{ user_id: userId }] : null;
        return resolve({ data: rows, error: null });
      },
    };
    return chain;
  }

  const supabase = {
    from: (table: string) =>
      table === "client_bot_users"
        ? accounts
        : { select: () => signupRead(), update: signupWrite },
  } as never;

  return { reads, supabase, writes };
}

function holder(userId: string, name: string, chatId: number | null) {
  return { client_bot_users: { chat_id: chatId, display_name: name }, user_id: userId };
}

function answer(accept: boolean) {
  return { answer: { accept, eventId: SIDE_EVENT_ID }, telegramId: 555 };
}

const TAKE_PASS_OFF = (userId: string): Write => ({
  filters: [
    ["event_id", SIDE_EVENT_ID],
    ["user_id", userId],
    ["status", "signed_up"],
    ["not use_pass", "none"],
  ],
  patch: { use_pass: "none" },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getEvent.mockResolvedValue(SIDE_EVENT);
  mocks.offerFreedSeats.mockResolvedValue([]);
  mocks.sendMessage.mockResolvedValue({});
});

describe("the pass refusal buttons", () => {
  it("carries the game in both answers and reads them back", () => {
    const [yes, no] = buildPassRefusalKeyboard(SIDE_EVENT_ID).inline_keyboard[0] as Array<{
      callback_data: string;
      text: string;
    }>;

    expect([yes.text, no.text]).toEqual(["Да", "Нет"]);
    expect(parsePassRefusalCallback(yes.callback_data)).toEqual({ accept: true, eventId: SIDE_EVENT_ID });
    expect(parsePassRefusalCallback(no.callback_data)).toEqual({ accept: false, eventId: SIDE_EVENT_ID });
    // Telegram refuses callback data over 64 bytes.
    expect(new TextEncoder().encode(yes.callback_data).length).toBeLessThanOrEqual(64);
  });

  it("leaves every other button to its own handler", () => {
    expect(parsePassRefusalCallback(`resched:yes:${SIDE_EVENT_ID}`)).toBeNull();
    expect(parsePassRefusalCallback(undefined)).toBeNull();
  });

  it("asks in the club's own words and adds what came of the tap", () => {
    const notice = findPassRefusalNotice(SIDE_EVENT_ID)!;

    expect(notice.text).toBe(
      "Извините, но записаться на субботнее событие по проходке нельзя. " +
        "Напоминаем, стоимость 2500 рублей, оставить ли запись за вами?",
    );
    expect(passRefusalAnswerText(notice, { kind: "kept" })).toBe(
      `${notice.text}\n\n✅ Запись остаётся за вами, оплата на месте. Ждём вас!`,
    );
    expect(findPassRefusalNotice("other-event")).toBeNull();
  });
});

describe("sendPassRefusalNotice", () => {
  it("only lists the pass holders on a dry run, touching nothing", async () => {
    const { reads, supabase, writes } = fakeSupabase({
      holders: [holder("user-1", "Sick boy", 111), holder("user-2", "Гость с сайта", null)],
    });

    await expect(sendPassRefusalNotice(supabase, SIDE_EVENT_ID, { dryRun: true })).resolves.toEqual({
      failed: 0,
      noChat: ["Гость с сайта"],
      recipients: ["Sick boy"],
      sent: 0,
    });
    // Only a seat held on a pass and not yet sat down at is asked about.
    expect(reads).toEqual([
      [["event_id", SIDE_EVENT_ID], ["status", "signed_up"], ["not use_pass", "none"]],
    ]);
    expect(writes).toEqual([]);
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it("takes every pass off, then asks each player with a chat", async () => {
    const { supabase, writes } = fakeSupabase({
      holders: [holder("user-1", "Sick boy", 111), holder("user-2", "Саймон", 222), holder("user-3", "Веб", null)],
    });

    const report = await sendPassRefusalNotice(supabase, SIDE_EVENT_ID, { dryRun: false });

    expect(writes).toEqual([TAKE_PASS_OFF("user-1"), TAKE_PASS_OFF("user-2"), TAKE_PASS_OFF("user-3")]);
    expect(mocks.sendMessage.mock.calls.map(([chatId]) => chatId)).toEqual([111, 222]);
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      111,
      findPassRefusalNotice(SIDE_EVENT_ID)!.text,
      { reply_markup: buildPassRefusalKeyboard(SIDE_EVENT_ID) },
    );
    expect(report).toMatchObject({ noChat: ["Веб"], sent: 2 });
  });

  it("does not ask a player whose pass was gone by the time it was taken off", async () => {
    const { supabase } = fakeSupabase({
      holders: [holder("user-1", "Sick boy", 111), holder("user-2", "Саймон", 222)],
      stale: ["user-2"],
    });

    await sendPassRefusalNotice(supabase, SIDE_EVENT_ID, { dryRun: false });

    expect(mocks.sendMessage.mock.calls.map(([chatId]) => chatId)).toEqual([111]);
  });

  it("refuses a game with no notice set", async () => {
    const { supabase } = fakeSupabase();

    await expect(sendPassRefusalNotice(supabase, "other-event", { dryRun: true })).rejects.toThrow(
      "No pass refusal notice",
    );
  });
});

describe("a player's answer", () => {
  it("keeps the seat, paid at the door, on yes", async () => {
    mocks.getUserSignups.mockResolvedValue([signup()]);
    const { supabase, writes } = fakeSupabase();

    await expect(answerPassRefusalNotice(supabase, answer(true), NOW)).resolves.toEqual({ kind: "kept" });
    expect(writes).toEqual([TAKE_PASS_OFF("user-1")]);
    expect(mocks.offerFreedSeats).not.toHaveBeenCalled();
  });

  it("gives the seat back on no and offers it to the queue", async () => {
    mocks.getUserSignups.mockResolvedValue([signup()]);
    const offer = { expiresAt: new Date(), ticketType: "regular", userId: "queue-1" };
    mocks.offerFreedSeats.mockResolvedValue([offer]);
    const { supabase, writes } = fakeSupabase();

    await expect(answerPassRefusalNotice(supabase, answer(false), NOW)).resolves.toEqual({
      kind: "released",
    });
    expect(writes).toEqual([
      {
        filters: [["event_id", SIDE_EVENT_ID], ["user_id", "user-1"], ["status", "signed_up"]],
        patch: { status: "cancelled", use_pass: "none" },
      },
    ]);
    expect(mocks.announceWaitlistOffer).toHaveBeenCalledWith(supabase, SIDE_EVENT, offer);
  });

  it("changes nothing for a seat already gone or sat down at", async () => {
    for (const status of ["cancelled", "seated", "waitlist"] as const) {
      mocks.getUserSignups.mockResolvedValue([signup({ status })]);
      const { supabase, writes } = fakeSupabase();

      await expect(answerPassRefusalNotice(supabase, answer(false), NOW)).resolves.toEqual({
        kind: "no_signup",
      });
      expect(writes).toEqual([]);
    }
  });

  it("changes nothing once the game is over", async () => {
    mocks.getUserSignups.mockResolvedValue([signup()]);
    const { supabase, writes } = fakeSupabase();

    await expect(
      answerPassRefusalNotice(supabase, answer(false), new Date("2026-11-29T00:00:00.000Z")),
    ).resolves.toEqual({ kind: "closed" });
    expect(writes).toEqual([]);
  });

  it("knows nothing about a game with no notice", async () => {
    const { supabase } = fakeSupabase();

    await expect(
      answerPassRefusalNotice(supabase, { answer: { accept: false, eventId: "other" }, telegramId: 555 }, NOW),
    ).resolves.toBeNull();
  });
});
