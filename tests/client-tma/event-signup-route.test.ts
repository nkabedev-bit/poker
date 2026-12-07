import { beforeEach, describe, expect, it, vi } from "vitest";
import { mapEventRow } from "@/lib/events/types";

const mocks = vi.hoisted(() => ({
  countActiveSignups: vi.fn(),
  getEvent: vi.fn(),
  getUserSignups: vi.fn(),
  loadPassHolds: vi.fn(),
  notifyClientUser: vi.fn(),
  offerFreedSeats: vi.fn(),
  readSeasonTopPlace: vi.fn(),
  readSignupDebt: vi.fn(),
  requireClientTmaAuth: vi.fn(),
  syncCancellationsSheet: vi.fn(),
}));

vi.mock("@/lib/client-tma/require-auth", () => ({
  requireClientTmaAuth: mocks.requireClientTmaAuth,
}));

// The passes a player promised to other games are read from the database; counting what
// is left of them stays real.
vi.mock("@/lib/free-entries/holds", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/free-entries/holds")>()),
  loadPassHolds: mocks.loadPassHolds,
}));

vi.mock("@/lib/events/store", () => ({
  countActiveSignups: mocks.countActiveSignups,
  getEvent: mocks.getEvent,
  getUserSignups: mocks.getUserSignups,
}));

// Whether the player owes for an evening is the debts' own test; here it is a yes or no.
vi.mock("@/lib/debts/store", () => ({
  readSignupDebt: mocks.readSignupDebt,
}));

// Where the player stands in the season is the rating's own test; here it is a place or none.
vi.mock("@/lib/events/season-top", () => ({
  readSeasonTopPlace: mocks.readSeasonTopPlace,
}));

vi.mock("@/lib/client-bot/notify", () => ({
  notifyClientUser: mocks.notifyClientUser,
}));

// A seat given back moves the queue; which of the waiting gets it is the queue's own test.
vi.mock("@/lib/events/waitlist-offers", () => ({
  offerFreedSeats: mocks.offerFreedSeats,
}));

// The club's cancellations tab lives in Google Sheets; what it is rewritten to is the
// sheet's own test.
vi.mock("@/lib/google-sheets", () => ({
  syncCancellationsSheet: mocks.syncCancellationsSheet,
}));

vi.mock("next/server", () => ({
  // The bot is told after the sign-up stands; the tests want to see what it was told.
  after: (task: () => Promise<void>) => task(),
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
  },
}));

const FUTURE_EVENT = mapEventRow({
  buy_in: 1500,
  id: "event-1",
  is_published: true,
  late_entry_until: "2999-01-01T19:00:00.000Z",
  max_players: 2,
  starts_at: "2999-01-01T16:00:00.000Z",
  title: "ONE SHOT KNOCKOUT",
});

const DUO_EVENT = mapEventRow({
  buy_in: 1250,
  duo_buy_in: 2000,
  id: "event-1",
  is_published: true,
  late_entry_until: "2999-01-01T19:00:00.000Z",
  max_duo_tickets: 1,
  max_players: 25,
  starts_at: "2999-01-01T16:00:00.000Z",
  title: "ЧЕТВЕРГОВЫЙ",
});

function taken({ duo = 0, regular = 0 }: { duo?: number; regular?: number } = {}) {
  return new Map([["event-1", { duo, regular, total: regular + duo * 2 }]]);
}

/**
 * A stand-in for the tables this route writes to: sign-ups are upserted, and looking a
 * partner up by nickname reads the accounts.
 */
/** An account read that answers with a ban running until the given moment. */
function bannedAccounts(until: string) {
  const chain = {
    eq: vi.fn(() => chain),
    limit: vi.fn(async () => ({ data: [], error: null })),
    maybeSingle: vi.fn(async () => ({ data: { signup_banned_until: until }, error: null })),
    select: vi.fn(() => chain),
  };

  return chain;
}

function upsertSpy({
  eventFull = false,
  members = [] as Array<{ display_name: string; id: string; telegram_id: number | null }>,
  partnerTaken = false,
  passHeld = false,
} = {}) {
  const upsert = vi.fn<(row: unknown, options?: unknown) => Promise<{ error: null }>>(
    async () => ({ error: null }),
  );
  // Only the cancellation log inserts: a ticket given back is written down on its own line.
  const insert = vi.fn(async () => ({ error: null }));
  const update = vi.fn(() => {
    const chain = {
      eq: vi.fn(() => chain),
      neq: vi.fn(async () => ({ error: null })),
      then: undefined,
    };
    return chain;
  });

  const accounts = {
    eq: vi.fn(() => accounts),
    limit: vi.fn(async () => ({ data: members, error: null })),
    // Whether the club has barred this player from signing up; nobody here is barred.
    maybeSingle: vi.fn(async () => ({ data: { signup_banned_until: null }, error: null })),
    select: vi.fn(() => accounts),
  };

  // Reading the sign-ups back answers one question: is somebody else already bringing
  // this player. Writing them is the upsert above.
  const signups = {
    eq: vi.fn(() => signups),
    limit: vi.fn(async () => ({
      data: partnerTaken ? [{ telegram_id: 111 }] : [],
      error: null,
    })),
    insert,
    neq: vi.fn(() => signups),
    select: vi.fn(() => signups),
    update,
    upsert,
  };

  // Stands in for claim_event_signup: the database counts the room under the poster's
  // row lock and writes the row itself, so the fake writes it too — the assertions below
  // describe what lands in the table either way.
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (fn !== "claim_event_signup") return { data: null, error: null };
    if (eventFull) return { data: null, error: { message: "Event is full" } };
    if (passHeld) return { data: null, error: { message: "Free pass already held" } };

    await upsert(
      {
        duo_confirmed_at: args.p_duo_confirmed_at,
        duo_invite_token: args.p_duo_invite_token,
        duo_partner_name: args.p_duo_partner_name,
        duo_partner_user_id: args.p_duo_partner_user_id,
        event_id: args.p_event_id,
        status: args.p_status,
        telegram_id: args.p_telegram_id,
        ticket_type: args.p_ticket_type,
        use_pass: args.p_use_pass,
        user_id: args.p_user_id,
      },
      { onConflict: "event_id,user_id" },
    );

    return { data: {}, error: null };
  });

  return {
    insert,
    rpc,
    supabase: {
      from: vi.fn((table: string) => (table === "client_bot_users" ? accounts : signups)),
      rpc,
    },
    update,
    upsert,
  };
}

function authWith({
  freeEntries = 0,
  gender = null,
  profileSubmitted = true,
  supabase = upsertSpy().supabase,
}: {
  freeEntries?: number;
  gender?: "female" | "male" | null;
  profileSubmitted?: boolean;
  supabase?: unknown;
} = {}) {
  return {
    supabase,
    user: {
      display_name: "Ace High",
      free_entries: freeEntries,
      gender,
      id: "account-host",
      profile_submitted_at: profileSubmitted ? "2026-08-01T00:00:00.000Z" : null,
      telegram_id: 555,
    },
  };
}

async function postSignup(body?: Record<string, unknown>) {
  const { POST } = await import("@/app/api/client-tma/events/[id]/signup/route");
  return POST(
    new Request("http://localhost/api/client-tma/events/event-1/signup", {
      body: body ? JSON.stringify(body) : undefined,
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }),
    { params: Promise.resolve({ id: "event-1" }) },
  );
}

async function cancelSignup() {
  const { DELETE } = await import("@/app/api/client-tma/events/[id]/signup/route");
  return DELETE(
    new Request("http://localhost/api/client-tma/events/event-1/signup", { method: "DELETE" }),
    { params: Promise.resolve({ id: "event-1" }) },
  );
}

describe("client sign-up route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mocks.loadPassHolds.mockResolvedValue([]);
    mocks.getEvent.mockResolvedValue(FUTURE_EVENT);
    mocks.countActiveSignups.mockResolvedValue(taken());
    mocks.getUserSignups.mockResolvedValue([]);
    mocks.notifyClientUser.mockResolvedValue(true);
    mocks.readSignupDebt.mockResolvedValue(null);
  });

  // An evening left unpaid closes sign-ups — the waiting list too — until it is settled.
  it("turns away a player who owes for an evening, and says whom to write to", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.readSignupDebt.mockResolvedValue(
      "За игру 29.09 не оплачено 2 500 ₽. Пока долг не закрыт, запись на турниры недоступна. Напишите, пожалуйста, @markvasilyevv",
    );

    const response = await postSignup({ waitlist: true });
    const payload = await response.json();

    expect(response.status).toBe(403);
    expect(payload.error).toBe("signup_debt");
    expect(payload.message).toContain("@markvasilyevv");
    expect(mocks.readSignupDebt).toHaveBeenCalledWith(supabase, "account-host");
    expect(upsert).not.toHaveBeenCalled();
  });

  // The room is read and then written to a moment later. Two players tapping together
  // both used to read "one place left" and both took it, so the club sold one more seat
  // than it opened. The database counts again inside the write and refuses the loser.
  it("refuses the player who lost the race for the last place", async () => {
    const { supabase, upsert } = upsertSpy({ eventFull: true });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup();
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error).toBe("full");
    expect(upsert).not.toHaveBeenCalled();
  });

  // Barred for a week after holding seats and giving them back late.
  it("turns away a player the club has barred from signing up", async () => {
    const { supabase, upsert } = upsertSpy();
    const banned = {
      ...supabase,
      from: vi.fn((table: string) =>
        table === "client_bot_users"
          ? bannedAccounts("2099-01-01T00:00:00.000Z")
          : (supabase as { from: (table: string) => unknown }).from(table),
      ),
    };
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase: banned }));

    const response = await postSignup();
    const payload = await response.json();

    expect(response.status).toBe(403);
    expect(payload.error).toBe("signup_banned");
    expect(payload.message).toContain("часто отменяли запись");
    expect(payload.message).toContain("живой очереди");
    expect(upsert).not.toHaveBeenCalled();
  });

  // The waiting list is a seat too, and leaving it open would make the ban a formality.
  it("keeps a barred player out of the waiting list as well", async () => {
    const { supabase, upsert } = upsertSpy({ eventFull: true });
    const banned = {
      ...supabase,
      from: vi.fn((table: string) =>
        table === "client_bot_users"
          ? bannedAccounts("2099-01-01T00:00:00.000Z")
          : (supabase as { from: (table: string) => unknown }).from(table),
      ),
    };
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase: banned }));

    const response = await postSignup({ waitlist: true });

    expect(response.status).toBe(403);
    expect(upsert).not.toHaveBeenCalled();
  });

  // A ban whose date has passed is no ban.
  it("lets a player sign up once the ban has run out", async () => {
    const { supabase, upsert } = upsertSpy();
    const expired = {
      ...supabase,
      from: vi.fn((table: string) =>
        table === "client_bot_users"
          ? bannedAccounts("2020-01-01T00:00:00.000Z")
          : (supabase as { from: (table: string) => unknown }).from(table),
      ),
    };
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase: expired }));

    const response = await postSignup();

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalled();
  });

  it("records a sign-up for a player who filled in the questionnaire", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup();

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      {
        duo_confirmed_at: null,
        duo_invite_token: null,
        duo_partner_name: null,
        duo_partner_user_id: null,
        event_id: "event-1",
        status: "signed_up",
        telegram_id: 555,
        ticket_type: "regular",
        use_pass: "none",
        user_id: "account-host",
      },
      { onConflict: "event_id,user_id" },
    );
  });

  it("remembers the free entry the player chose to pay with", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 2, supabase }));

    const response = await postSignup({ usePass: "regular" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ usePass: "regular" });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ use_pass: "regular" }),
      { onConflict: "event_id,user_id" },
    );
  });

  it.each([
    { buyIn: 0, freeEntryForWomen: false, gender: "male" },
    { buyIn: 1500, freeEntryForWomen: true, gender: "female" },
  ] as const)("saves a free signup without attaching a requested pass (%j)", async ({
    buyIn, freeEntryForWomen, gender,
  }) => {
    const { supabase, upsert } = upsertSpy();
    mocks.getEvent.mockResolvedValue({ ...FUTURE_EVENT, buyIn, freeEntryForWomen });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 2, gender, supabase }));

    const response = await postSignup({ usePass: "regular" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ signedUp: true, usePass: "none" });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ use_pass: "none" }),
      { onConflict: "event_id,user_id" },
    );
  });

  // The club sells a regular seat and a "1+1": any other ticket asked for is a regular one.
  it("signs up on a regular ticket when asked for one the club does not sell", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ ticketType: "gold" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ ticket_type: "regular" }),
      { onConflict: "event_id,user_id" },
    );
  });

  it("refuses a regular seat once the regular seats are spoken for", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.countActiveSignups.mockResolvedValue(taken({ regular: 2 }));

    const response = await postSignup({ ticketType: "regular" });

    expect(response.status).toBe(409);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("ignores a pass of a kind the club does not hand out", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 3, supabase }));

    const response = await postSignup({ usePass: "gold" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ use_pass: "none" }),
      { onConflict: "event_id,user_id" },
    );
  });

  // One pass, one game: the same pass written down for a second evening would leave the
  // player paying at the door of one of them.
  it("refuses a pass already promised to another game", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 1, supabase }));
    mocks.loadPassHolds.mockResolvedValue([
      { eventId: "event-2", startsAt: "2999-01-02T16:00:00.000Z", title: "Phoenix" },
    ]);

    const response = await postSignup({ usePass: "regular" });
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error).toBe("pass_held");
    expect(payload.message).toContain("Phoenix");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("keeps the pass a sign-up sent again is already holding", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 1, supabase }));
    mocks.loadPassHolds.mockResolvedValue([
      {
        eventId: "event-1",
        startsAt: "2999-01-01T16:00:00.000Z",
        title: "ONE SHOT KNOCKOUT",
      },
    ]);

    const response = await postSignup({ usePass: "regular" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ use_pass: "regular" }),
      { onConflict: "event_id,user_id" },
    );
  });

  it("spends a second pass on a second game", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 2, supabase }));
    mocks.loadPassHolds.mockResolvedValue([
      { eventId: "event-2", startsAt: "2999-01-02T16:00:00.000Z", title: "Phoenix" },
    ]);

    const response = await postSignup({ usePass: "regular" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ use_pass: "regular" }),
      { onConflict: "event_id,user_id" },
    );
  });

  // Quietly signing them up without it would send the player to the door expecting a
  // free seat.
  it("tells a player with no pass left to sign up without one", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ usePass: "regular" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "no_pass" });
    expect(upsert).not.toHaveBeenCalled();
  });

  // Two sign-ups sent together with one pass both read it as free; the database counts
  // again under the player's row lock and refuses the second.
  it("refuses the sign-up that lost the race for the pass", async () => {
    const { supabase, upsert } = upsertSpy({ passHeld: true });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 1, supabase }));

    const response = await postSignup({ usePass: "regular" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "pass_held" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("sends a player without a questionnaire to fill it in first", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ profileSubmitted: false, supabase }));

    const response = await postSignup();
    const data = await response.json();

    expect(response.status).toBe(403);
    expect(data.error).toBe("profile_required");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses a sign-up once every seat is taken", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.countActiveSignups.mockResolvedValue(taken({ regular: 2 }));

    const response = await postSignup();

    expect(response.status).toBe(409);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses a sign-up when late entry has already closed", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue(
      mapEventRow({
        id: "event-1",
        is_published: true,
        late_entry_until: "2020-01-01T19:00:00.000Z",
        starts_at: "2020-01-01T16:00:00.000Z",
        title: "Прошедший турнир",
      }),
    );

    const response = await postSignup();

    expect(response.status).toBe(409);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("hides an unpublished event from players", async () => {
    mocks.requireClientTmaAuth.mockResolvedValue(authWith());
    mocks.getEvent.mockResolvedValue({ ...FUTURE_EVENT, isPublished: false });

    const response = await postSignup();

    expect(response.status).toBe(404);
  });
});

describe("the 1+1 ticket", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mocks.getEvent.mockResolvedValue(DUO_EVENT);
    mocks.countActiveSignups.mockResolvedValue(taken());
    mocks.getUserSignups.mockResolvedValue([]);
    mocks.notifyClientUser.mockResolvedValue(true);
    mocks.readSignupDebt.mockResolvedValue(null);
  });

  it("records who the buyer is bringing", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerName: "  Дима   Б ", ticketType: "duo" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ duo_partner_name: "Дима Б", ticket_type: "duo" }),
      { onConflict: "event_id,user_id" },
    );
  });

  // A member typed by hand instead of picked from the list used to become a guest: no
  // invitation reached them, nothing appeared in their app, and the club recorded the
  // evening against a name rather than their account.
  it("refuses a club member written in as a guest", async () => {
    const { supabase, upsert } = upsertSpy({
      members: [{ display_name: "Sokur", id: "account-sokur", telegram_id: 909 }],
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerName: "Sokur", ticketType: "duo" });
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload.error).toBe("partner_required");
    expect(payload.message).toContain("есть в клубе");
    expect(payload.message).toContain("Sokur");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("still takes a guest the club has never heard of", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerName: "Дядя Вова", ticketType: "duo" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ duo_partner_name: "Дядя Вова", duo_partner_user_id: null }),
      { onConflict: "event_id,user_id" },
    );
  });

  // The whole point of the ticket is that the club expects two people by name.
  it("refuses a pair without a second player", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ ticketType: "duo" });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "partner_required" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses once the evening's pairs are sold, with regular seats still open", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.countActiveSignups.mockResolvedValue(taken({ duo: 1 }));

    const response = await postSignup({ partnerName: "Дима", ticketType: "duo" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "full" });
    expect(upsert).not.toHaveBeenCalled();
  });

  // A pass buys one ticket; the pair already has a price of its own for the two of them.
  it("never spends a free pass on a pair", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ freeEntries: 3, supabase }));

    const response = await postSignup({
      partnerName: "Дима",
      ticketType: "duo",
      usePass: "regular",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ usePass: "none" });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ ticket_type: "duo", use_pass: "none" }),
      { onConflict: "event_id,user_id" },
    );
  });

  it("forgets the partner when the player switches back to a single ticket", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    await postSignup({ partnerName: "Дима", ticketType: "regular" });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ duo_partner_name: null, ticket_type: "regular" }),
      { onConflict: "event_id,user_id" },
    );
  });

  it("invites a member of the club by nickname and tells them in the bot", async () => {
    const { supabase, upsert } = upsertSpy({
      members: [{ display_name: "TitAn", id: "account-titan", telegram_id: 777 }],
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerKey: "titan", ticketType: "duo" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        duo_partner_name: "TitAn",
        duo_partner_user_id: "account-titan",
        ticket_type: "duo",
      }),
      { onConflict: "event_id,user_id" },
    );
    expect(mocks.notifyClientUser).toHaveBeenCalledWith(
      supabase,
      "account-titan",
      expect.stringContaining("Ace High"),
    );
  });

  // Two accounts under one nickname: guessing between them would invite the wrong player.
  it("refuses a nickname shared by several accounts", async () => {
    const { supabase, upsert } = upsertSpy({
      members: [
        { display_name: "TitAn", id: "account-titan", telegram_id: 777 },
        { display_name: "titan", id: "account-other", telegram_id: 888 },
      ],
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerKey: "titan", ticketType: "duo" });

    expect(response.status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
    expect(mocks.notifyClientUser).not.toHaveBeenCalled();
  });

  it("lets nobody bring themselves", async () => {
    const { supabase, upsert } = upsertSpy({
      members: [{ display_name: "Ace High", id: "account-host", telegram_id: 555 }],
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerKey: "acehigh", ticketType: "duo" });

    expect(response.status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });

  // The buyer keeps the only pair ticket of the evening while naming somebody else.
  it("lets the buyer swap the partner without losing their own ticket", async () => {
    const { supabase, update, upsert } = upsertSpy({
      members: [{ display_name: "Secret", id: "account-secret", telegram_id: 999 }],
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.countActiveSignups.mockResolvedValue(taken({ duo: 1 }));
    mocks.getUserSignups.mockResolvedValue([
      {
        duoConfirmedAt: null,
        duoHostUserId: null,
        duoPartnerName: "TitAn",
        duoPartnerUserId: "account-titan",
        eventId: "event-1",
        ticketType: "duo",
        userId: "account-host",
      },
    ]);

    const response = await postSignup({ partnerKey: "secret", ticketType: "duo" });

    expect(response.status).toBe(200);
    // The player who was asked before is withdrawn, and told the pair is off.
    expect(update).toHaveBeenCalledWith({ status: "cancelled" });
    expect(mocks.notifyClientUser).toHaveBeenCalledWith(
      supabase,
      "account-titan",
      expect.any(String),
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ duo_partner_user_id: "account-secret" }),
      { onConflict: "event_id,user_id" },
    );
  });

  it("sells no pair when the poster prices none", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue(FUTURE_EVENT);

    const response = await postSignup({ partnerName: "Дима", ticketType: "duo" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ticketType: "regular" });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ duo_partner_name: null, ticket_type: "regular" }),
      { onConflict: "event_id,user_id" },
    );
  });
  // A member comes as the +1 of one ticket only: two buyers naming the same person
  // leaves one of them with a partner who cannot come.
  it("refuses a partner somebody else is already bringing", async () => {
    const { supabase, upsert } = upsertSpy({
      members: [{ display_name: "TitAn", id: "account-titan", telegram_id: 777 }],
      partnerTaken: true,
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerKey: "titan", ticketType: "duo" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "partner_taken" });
    expect(upsert).not.toHaveBeenCalled();
    expect(mocks.notifyClientUser).not.toHaveBeenCalled();
  });

  // Naming the same partner again asks them nothing new: un-answering them would strand
  // the pair, because the half of the ticket they already hold hides the question.
  it("leaves the partner's answer standing when the buyer names them again", async () => {
    const { supabase, upsert } = upsertSpy({
      members: [{ display_name: "TitAn", id: "account-titan", telegram_id: 777 }],
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.countActiveSignups.mockResolvedValue(taken({ duo: 1 }));
    mocks.getUserSignups.mockResolvedValue([
      {
        duoConfirmedAt: "2026-08-02T00:00:00.000Z",
        duoHostUserId: null,
        duoPartnerName: "TitAn",
        duoPartnerUserId: "account-titan",
        eventId: "event-1",
        ticketType: "duo",
        userId: "account-host",
      },
    ]);

    const response = await postSignup({ partnerKey: "titan", ticketType: "duo" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        duo_confirmed_at: "2026-08-02T00:00:00.000Z",
        duo_partner_user_id: "account-titan",
      }),
      { onConflict: "event_id,user_id" },
    );
    expect(mocks.notifyClientUser).not.toHaveBeenCalled();
  });

  // Until they answer, asking again is a nudge rather than a lie: the question is still
  // on their screen, so the invitation is sent a second time.
  it("asks a partner who has not answered yet again", async () => {
    const { supabase, upsert } = upsertSpy({
      members: [{ display_name: "TitAn", id: "account-titan", telegram_id: 777 }],
    });
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.countActiveSignups.mockResolvedValue(taken({ duo: 1 }));
    mocks.getUserSignups.mockResolvedValue([
      {
        duoConfirmedAt: null,
        duoHostUserId: null,
        duoPartnerName: "TitAn",
        duoPartnerUserId: "account-titan",
        eventId: "event-1",
        ticketType: "duo",
        userId: "account-host",
      },
    ]);

    const response = await postSignup({ partnerKey: "titan", ticketType: "duo" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ duo_confirmed_at: null }),
      { onConflict: "event_id,user_id" },
    );
    expect(mocks.notifyClientUser).toHaveBeenCalledWith(
      supabase,
      "account-titan",
      expect.any(String),
    );
  });
  // The friend worth bringing is often the one who has not joined the club yet.
  it("mints a link when the buyer is inviting somebody new", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerMode: "invite", ticketType: "duo" });
    const saved = await response.json();

    expect(response.status).toBe(200);
    expect(saved.inviteToken).toEqual(expect.any(String));
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        duo_invite_token: saved.inviteToken,
        duo_partner_name: null,
        duo_partner_user_id: null,
        ticket_type: "duo",
      }),
      { onConflict: "event_id,user_id" },
    );
  });

  // A link already sent out has to keep working: opening the ticket again must not
  // break the one the friend is holding.
  it("keeps the link it already gave out", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.countActiveSignups.mockResolvedValue(taken({ duo: 1 }));
    mocks.getUserSignups.mockResolvedValue([
      {
        duoConfirmedAt: null,
        duoHostUserId: null,
        duoInviteToken: "already-sent",
        duoPartnerName: null,
        duoPartnerUserId: null,
        eventId: "event-1",
        ticketType: "duo",
        userId: "account-host",
      },
    ]);

    await postSignup({ partnerMode: "invite", ticketType: "duo" });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ duo_invite_token: "already-sent" }),
      { onConflict: "event_id,user_id" },
    );
  });

  it("asks for nobody's name when a link is being sent", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await postSignup({ partnerMode: "invite", ticketType: "duo" });

    // The nickname route refuses an empty partner; the link route is the partner.
    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalled();
  });
});

describe("giving a ticket back", () => {
  // Tonight's game, whose cards went in the air before the test ran.
  const STARTED_EVENT = mapEventRow({
    buy_in: 1250,
    id: "event-1",
    is_published: true,
    starts_at: "2020-01-01T16:00:00.000Z",
    title: "DEEP STACK",
  });

  const mySignup = (status: string) => ({
    duoConfirmedAt: null,
    duoHostUserId: null,
    duoPartnerName: null,
    duoPartnerUserId: null,
    eventId: "event-1",
    status,
    ticketType: "regular",
    userId: "account-host",
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mocks.getEvent.mockResolvedValue(FUTURE_EVENT);
    mocks.getUserSignups.mockResolvedValue([mySignup("signed_up")]);
    mocks.notifyClientUser.mockResolvedValue(true);
    mocks.offerFreedSeats.mockResolvedValue([]);
    mocks.syncCancellationsSheet.mockResolvedValue({
      playerCount: 1,
      sheetName: "отмены",
      skipped: null,
    });
  });

  it("lets a ticket go back before the game begins", async () => {
    const { insert, supabase, update } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    const response = await cancelSignup();

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ status: "cancelled" });
    // Written down against the player, and the freed seat goes to the queue.
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ event_title: "ONE SHOT KNOCKOUT", user_id: "account-host" }),
    );
    expect(mocks.offerFreedSeats).toHaveBeenCalledWith(supabase, FUTURE_EVENT);
  });

  // The club decides bans from that tab, so it grows the moment a ticket is given back
  // rather than waiting for the finish.
  it("rewrites the club's cancellations tab once the ticket is given back", async () => {
    const { supabase } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));

    await cancelSignup();

    await vi.waitFor(() => expect(mocks.syncCancellationsSheet).toHaveBeenCalledWith(supabase));
  });

  it("keeps the cancellation when the spreadsheet cannot be written", async () => {
    const { supabase, update } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.syncCancellationsSheet.mockRejectedValue(new Error("quota exceeded"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await cancelSignup();

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ status: "cancelled" });
    await vi.waitFor(() =>
      expect(logged).toHaveBeenCalledWith(
        "Failed to rewrite the cancellations sheet",
        expect.any(Error),
      ),
    );
    logged.mockRestore();
  });

  // Stuck on the road with the cards already in the air: the seat goes back to the room
  // and, while late entry is open, to the queue.
  it("still lets a player nobody has sat down yet give it back mid-game", async () => {
    const { insert, supabase, update } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue(STARTED_EVENT);

    const response = await cancelSignup();

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ status: "cancelled" });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ event_title: "DEEP STACK" }));
    expect(mocks.offerFreedSeats).toHaveBeenCalledWith(supabase, STARTED_EVENT);
  });

  // A player who busted at ten was offered "Отменить запись" under the tables, and taking
  // it would have logged a late cancellation and offered the queue a chair nobody left.
  it("refuses a player the desk has sat down — at a table or out already", async () => {
    const { insert, supabase, update } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue(STARTED_EVENT);
    mocks.getUserSignups.mockResolvedValue([mySignup("seated")]);

    const response = await cancelSignup();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "already_seated" });
    expect(update).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(mocks.offerFreedSeats).not.toHaveBeenCalled();
    expect(mocks.syncCancellationsSheet).not.toHaveBeenCalled();
  });

  it("refuses them whatever the clock says, even before the start", async () => {
    const { supabase, update } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getUserSignups.mockResolvedValue([mySignup("seated")]);

    const response = await cancelSignup();

    expect(response.status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });

  // Stepping out of the queue takes nothing from the room and stays open all evening.
  it("still lets a player leave the queue once the game has begun", async () => {
    const { insert, supabase, update } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue(STARTED_EVENT);
    mocks.getUserSignups.mockResolvedValue([mySignup("waitlist")]);

    const response = await cancelSignup();

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ status: "cancelled" });
    // Leaving the queue is not a cancellation the club counts, so the tab stays as it is.
    expect(insert).not.toHaveBeenCalled();
    expect(mocks.syncCancellationsSheet).not.toHaveBeenCalled();
  });
});

describe("client sign-up route: a satellite's sign-ups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mocks.loadPassHolds.mockResolvedValue([]);
    mocks.getEvent.mockResolvedValue(FUTURE_EVENT);
    mocks.countActiveSignups.mockResolvedValue(taken());
    mocks.getUserSignups.mockResolvedValue([]);
    mocks.notifyClientUser.mockResolvedValue(true);
    mocks.readSignupDebt.mockResolvedValue(null);
    mocks.readSeasonTopPlace.mockResolvedValue(null);
  });

  // The poster goes up days ahead, and the club opens sign-ups at an hour of its own.
  it("keeps sign-ups and the queue shut until the hour they open, and says when", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue({ ...FUTURE_EVENT, signupOpensAt: "2998-12-26T09:00:00.000Z" });

    const signup = await postSignup();
    const queue = await postSignup({ waitlist: true });
    const payload = await signup.json();

    expect(signup.status).toBe(409);
    expect(queue.status).toBe(409);
    expect(payload.error).toBe("signup_not_open");
    expect(payload.message).toBe("Запись откроется в среду, 26 декабря, в 12:00.");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("takes the sign-up once the hour has come", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue({ ...FUTURE_EVENT, signupOpensAt: "2020-01-01T09:00:00.000Z" });

    const response = await postSignup();

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalled();
  });

  it("keeps public registration and the queue closed even when there are free seats", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue({ ...FUTURE_EVENT, inviteOnly: true });

    for (const body of [{}, { waitlist: true }]) {
      const response = await postSignup(body);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: "invite_only" });
    }
    expect(upsert).not.toHaveBeenCalled();
  });

  it("confirms the reserved ticket without allowing the player to change its kind", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue({ ...DUO_EVENT, inviteOnly: true });
    mocks.getUserSignups.mockResolvedValue([
      { eventId: "event-1", status: "reserved", ticketType: "regular", userId: "account-host" },
    ]);

    const response = await postSignup({ ticketType: "duo" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "signed_up", ticket_type: "regular" }),
      { onConflict: "event_id,user_id" },
    );
  });

  // The admin put the seat aside: neither the hour nor the rating takes it back.
  it("lets a player confirm the ticket the club holds for them before sign-ups open", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue({
      ...FUTURE_EVENT,
      seasonTopExcluded: 9,
      signupOpensAt: "2998-12-26T09:00:00.000Z",
    });
    mocks.readSeasonTopPlace.mockResolvedValue(3);
    mocks.getUserSignups.mockResolvedValue([
      { eventId: "event-1", status: "reserved", ticketType: "regular", userId: "account-host" },
    ]);

    const response = await postSignup({ ticketType: "regular" });

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "signed_up" }),
      { onConflict: "event_id,user_id" },
    );
  });

  // The players who reach the final on points do not play the satellite to it.
  it("turns away a player in the top of the season's rating, naming their place", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue({ ...FUTURE_EVENT, seasonTopExcluded: 9 });
    mocks.readSeasonTopPlace.mockResolvedValue(4);

    const signup = await postSignup();
    const queue = await postSignup({ waitlist: true });
    const payload = await signup.json();

    expect(signup.status).toBe(403);
    expect(queue.status).toBe(403);
    expect(payload.error).toBe("season_top");
    expect(payload.message).toContain("вне топ-9");
    expect(payload.message).toContain("на 4-м месте");
    expect(mocks.readSeasonTopPlace).toHaveBeenCalledWith(supabase, {
      nickname: "Ace High",
      telegramId: 555,
      top: 9,
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("lets in a player outside the top", async () => {
    const { supabase, upsert } = upsertSpy();
    mocks.requireClientTmaAuth.mockResolvedValue(authWith({ supabase }));
    mocks.getEvent.mockResolvedValue({ ...FUTURE_EVENT, seasonTopExcluded: 9 });

    const response = await postSignup();

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalled();
  });

  it("does not read the rating for a game open to everybody", async () => {
    mocks.requireClientTmaAuth.mockResolvedValue(authWith());

    await postSignup();

    expect(mocks.readSeasonTopPlace).not.toHaveBeenCalled();
  });
});
