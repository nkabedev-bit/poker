import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PLAYER_STATS, getAchievements, type PlayerStats } from "@/lib/client/achievements";

const mocks = vi.hoisted(() => ({
  buildPlayerStats: vi.fn(),
  readLastNicknameChange: vi.fn(),
  requireClientTmaAuth: vi.fn(),
  readExpirations: vi.fn(),
}));

vi.mock("@/lib/client-tma/require-auth", () => ({
  requireClientTmaAuth: mocks.requireClientTmaAuth,
}));
vi.mock("@/lib/client-bot/server", () => ({ loadCurrentTournamentContext: async () => null }));
vi.mock("@/lib/battle-pass/ludoplate", () => ({ readLudoplateExpirations: mocks.readExpirations }));
vi.mock("@/lib/events/store", () => ({ getUserSignupsWithEvents: async () => [] }));
vi.mock("@/lib/free-entries/holds", () => ({
  countFreePasses: () => ({ heldFor: [], regular: 0 }),
  loadPassHolds: async () => [],
}));
vi.mock("@/lib/players/medal-counts", () => ({
  countMedalsFromResults: async () => ({}),
  readArchiveMedals: async () => ({}),
}));
vi.mock("@/lib/players/nickname-change", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/players/nickname-change")>()),
  readLastNicknameChange: mocks.readLastNicknameChange,
}));
vi.mock("@/lib/players/profile", () => ({
  buildPlayerStats: mocks.buildPlayerStats,
  readPlayerGames: async () => [],
}));
vi.mock("next/server", () => ({
  NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
}));

const { GET } = await import("@/app/api/client-tma/me/route");

/** The accounts table, asked only for the medal counters kept on the account. */
const supabase = {
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
  }),
};

// Every counter different from the others, so a field sent under the wrong name shows.
const COUNTED: PlayerStats = {
  bestAttendanceStreak: 9,
  bestChipLeadBreakStreak: 3,
  bestFinalsInWeek: 2,
  bestMissStreak: 5,
  bestTop9Streak: 3,
  bestTopTenSeasonStreak: 4,
  bestTournamentBounty: 8.5,
  bestWinStreak: 11,
  chipLeadTournaments: 10,
  cleanPodiums: 1,
  cleanWins: 13,
  comebackWins: 2,
  eliminations: 20,
  firstSeated: 14,
  games: 30,
  invitedFinalists: 15,
  invitedPlayers: 16,
  invitedRegulars: 17,
  knockoutGames: 18,
  lastPlace: 4,
  podiumPlaces: 19,
  reentryWins: 21,
  top3: 6,
  top9: 12,
  wins: 7,
};

async function openOwnProfile() {
  const response = await GET(new Request("http://localhost/api/client-tma/me"));
  return (await response.json()) as { stats: PlayerStats };
}

describe("client mini-app API: свой профиль", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireClientTmaAuth.mockResolvedValue({
      supabase,
      user: { display_name: "Kabedev", id: "me", telegram_id: 7 },
    });
    mocks.buildPlayerStats.mockResolvedValue(COUNTED);
    mocks.readLastNicknameChange.mockResolvedValue(null);
    mocks.readExpirations.mockResolvedValue(new Map());
  });

  // 05.09.2026 "Без страховки" and "Возвращение" were added to the achievements but not to
  // this answer, and a player's own screen kept both at 0 while everyone else's showed them.
  it("sends every counter the achievements are read from", async () => {
    const { stats } = await openOwnProfile();

    expect(Object.keys(stats).sort()).toEqual(Object.keys(EMPTY_PLAYER_STATS).sort());
    expect(stats).toEqual(COUNTED);
  });

  it("lights up podium, comeback and chip-leader achievements on the player's own screen", async () => {
    const { stats } = await openOwnProfile();
    const earned = getAchievements({ ...EMPTY_PLAYER_STATS, ...stats })
      .filter((achievement) => achievement.earned)
      .map((achievement) => achievement.id);

    expect(earned).toEqual(expect.arrayContaining(["no-insurance", "comeback", "held-the-crown", "leader-ten"]));
  });

  // The avatar wears it everywhere, the player's own profile first.
  it("sends the two cards the player picked as their hand", async () => {
    mocks.requireClientTmaAuth.mockResolvedValue({
      supabase: {
        from: () => ({
          select: (columns: string) => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: columns === "favorite_hand" ? { favorite_hand: "QsTs" } : null,
                error: null,
              }),
            }),
          }),
        }),
      },
      user: { display_name: "Kabedev", id: "me", telegram_id: 7 },
    });

    const response = await GET(new Request("http://localhost/api/client-tma/me"));

    expect(await response.json()).toMatchObject({ favoriteHand: "QsTs" });
  });

  // The settings show the plate picked for the hall, and Secret alone sees second place.
  it("sends the plate the player picked and the plates given to them by name", async () => {
    mocks.requireClientTmaAuth.mockResolvedValue({
      supabase: {
        from: () => ({
          select: (columns: string) => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: columns === "plate_form, plate_color" ? { plate_color: null, plate_form: "apc_second" } : null,
                error: null,
              }),
            }),
          }),
        }),
      },
      user: { display_name: "Secret", id: "866d67e0-aa90-4170-a1f2-3bb16e344ec9", telegram_id: 6209948318 },
    });

    const response = await GET(new Request("http://localhost/api/client-tma/me"));

    expect(await response.json()).toMatchObject({
      honorPlates: ["apc", "apc_second"],
      plate: { color: null, form: "apc_second" },
    });
  });

  it("gives an ordinary player no plates by name", async () => {
    mocks.requireClientTmaAuth.mockResolvedValue({
      supabase,
      user: { display_name: "Kabedev", id: "me", telegram_id: 7 },
    });

    const response = await GET(new Request("http://localhost/api/client-tma/me"));

    expect(await response.json()).toMatchObject({ honorPlates: [], plate: null });
  });

  it("only exposes a saved wheel plate while the prize is available", async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    mocks.readExpirations.mockResolvedValueOnce(new Map([["me", expiresAt]]));
    mocks.requireClientTmaAuth.mockResolvedValue({
      supabase: {
        from: () => ({
          select: (columns: string) => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: columns === "plate_form, plate_color" ? { plate_color: null, plate_form: "ludoplate" } : null,
                error: null,
              }),
            }),
          }),
        }),
      },
      user: { display_name: "Player", id: "me", telegram_id: 7 },
    });

    const request = new Request("http://localhost/api/client-tma/me");
    expect(await (await GET(request)).json()).toMatchObject({
      honorPlates: ["ludoplate", "ludoplate_gold", "ludoplate_fire", "ludoplate_neon", "ludoplate_goblin"],
      plate: { color: null, form: "ludoplate" }, ludoplateExpiresAt: expiresAt,
    });
    expect(await (await GET(request)).json()).toMatchObject({ honorPlates: [], plate: null, ludoplateExpiresAt: null });
  });

  // A player who never answered has refused nothing and gets the broadcasts.
  it("says the broadcasts are on unless the player said no", async () => {
    const response = await GET(new Request("http://localhost/api/client-tma/me"));

    expect(await response.json()).toMatchObject({ botNotifications: true });
  });

  it("says the broadcasts are off for a player who said no", async () => {
    mocks.requireClientTmaAuth.mockResolvedValue({
      supabase: {
        from: () => ({
          select: (columns: string) => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: columns.includes("notificationsConsent") ? { consent: false } : null,
                error: null,
              }),
            }),
          }),
        }),
      },
      user: { display_name: "Kabedev", id: "me", telegram_id: 7 },
    });

    const response = await GET(new Request("http://localhost/api/client-tma/me"));

    expect(await response.json()).toMatchObject({ botNotifications: false });
  });

  // Without Telegram the bot has nowhere to write, and the settings show no switch.
  it("has no broadcasts to switch for a player who signed in on the web", async () => {
    mocks.requireClientTmaAuth.mockResolvedValue({
      supabase,
      user: { display_name: "Kabedev", id: "me", telegram_id: null },
    });

    const response = await GET(new Request("http://localhost/api/client-tma/me"));

    expect(await response.json()).toMatchObject({ botNotifications: null });
  });

  it("says the nickname may be changed when the player never changed it", async () => {
    const response = await GET(new Request("http://localhost/api/client-tma/me"));

    expect(await response.json()).toMatchObject({ nicknameChangeAvailableAt: null });
  });

  it("says when the nickname may be changed again after a recent change", async () => {
    vi.useFakeTimers({ now: new Date("2026-10-20T00:00:00.000Z"), toFake: ["Date"] });
    mocks.readLastNicknameChange.mockResolvedValue({
      changedAt: "2026-10-09T10:00:00.000Z",
      oldName: "Mr.Fish",
    });

    const response = await GET(new Request("http://localhost/api/client-tma/me"));
    vi.useRealTimers();

    expect(await response.json()).toMatchObject({
      nicknameChangeAvailableAt: "2026-11-08T10:00:00.000Z",
    });
  });
});
