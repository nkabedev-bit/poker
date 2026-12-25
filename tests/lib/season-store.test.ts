import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { mapSeasonRow } from "@/lib/seasons/season";
import {
  computeSeasonStandings,
  freezeAndCloseSeason,
  getOpenRegularSeason,
  readSeasonLines,
  SeasonNameClashError,
  writeSeasonSnapshot,
} from "@/lib/seasons/store";

type Filter = [operator: string, column: string, value: unknown];
type Rows = Array<Record<string, unknown>>;

type Answer = { data: Rows | null; error: unknown };

type QuerySpy = {
  eq(column: string, value: unknown): QuerySpy;
  gte(column: string, value: unknown): QuerySpy;
  in(column: string, values: unknown[]): QuerySpy;
  lte(column: string, value: unknown): QuerySpy;
  order(column: string): QuerySpy;
  range(from: number, to: number): QuerySpy;
  select(columns: string): QuerySpy;
  then<T>(resolve: (result: Answer) => T): Promise<T>;
};

/** A table that answers with what it is given and tells `record` how it was asked. */
function tableSpy(answer: Answer, record: (step: Filter) => void) {
  const query: QuerySpy = {
    eq(column, value) {
      record(["eq", column, value]);
      return query;
    },
    gte(column, value) {
      record(["gte", column, value]);
      return query;
    },
    in(column, values) {
      record(["in", column, values]);
      return query;
    },
    lte(column, value) {
      record(["lte", column, value]);
      return query;
    },
    order(column) {
      record(["order", column, undefined]);
      return query;
    },
    // One page holds everything these tests store; the reader stops at a short page.
    range() {
      return query;
    },
    select() {
      return query;
    },
    then(resolve) {
      return Promise.resolve(answer).then(resolve);
    },
  };

  return query;
}

/**
 * The games table answers with `rows` and remembers how it was filtered; the accounts
 * table answers with `accounts`, for the nicknames the lines are named by.
 */
function supabaseSpy(
  rows: Rows,
  { accounts = [], accountsError = null, bonuses = [] }: {
    accounts?: Rows;
    accountsError?: unknown;
    bonuses?: Rows;
  } = {},
) {
  const filters: Filter[] = [];
  const orderedBy: string[] = [];
  const accountLookups: unknown[] = [];

  const games = tableSpy({ data: rows, error: null }, ([operator, column, value]) => {
    if (operator === "order") orderedBy.push(column);
    else filters.push([operator, column, value]);
  });
  const accountsTable = tableSpy(
    accountsError ? { data: null, error: accountsError } : { data: accounts, error: null },
    ([operator, , value]) => {
      if (operator === "in") accountLookups.push(value);
    },
  );
  const bonusFilters: Filter[] = [];
  const bonusesTable = tableSpy({ data: bonuses, error: null }, (filter) => {
    if (filter[0] !== "order") bonusFilters.push(filter);
  });

  return {
    accountLookups,
    bonusFilters,
    filters,
    orderedBy,
    supabase: {
      from: (table: string) => {
        if (table === "client_bot_users") return accountsTable;
        if (table === "battle_pass_rewards") return bonusesTable;
        return games;
      },
    } as unknown as SupabaseClient,
  };
}

const apc = mapSeasonRow({
  counted_games: null,
  ends_on: "2026-10-06",
  id: "apc",
  parallel: true,
  starts_on: "2026-09-15",
  status: "open",
  title: "Отбор на кубок APC",
});

const autumn = mapSeasonRow({
  counted_games: null,
  ends_on: null,
  id: "autumn",
  parallel: false,
  starts_on: "2026-09-01",
  status: "open",
  title: "Autumn Series",
});

describe("computeSeasonStandings", () => {
  it("adds Battle Pass points outside the limit on counted games", async () => {
    const { supabase } = supabaseSpy([
      { knockouts: 1, player_name: "Alice", points: 90, telegram_id: 7 },
      { knockouts: 0, player_name: "Alice", points: 1, telegram_id: 7 },
      { knockouts: 2, player_name: "Bob", points: 100, telegram_id: 8 },
    ], { bonuses: [{ player_name: "Old nickname", telegram_id: 7 }] });

    const standings = await computeSeasonStandings(supabase, { ...autumn, countedGames: 1 });
    expect(standings.map(({ playerName, points }) => [playerName, points])).toEqual([["Alice", 105], ["Bob", 100]]);
  });

  it("attaches repeat rewards to the same player and keeps bonus-only players", async () => {
    const { supabase } = supabaseSpy([
      { knockouts: 1, player_name: "Alice", points: 90, telegram_id: 7 },
    ], { bonuses: [
      { player_name: "Alice", telegram_id: 7 },
      { player_name: "Old nickname", telegram_id: 7 },
      { player_name: "Bob", telegram_id: 8 },
    ] });

    expect(await readSeasonLines(supabase, autumn)).toMatchObject([
      { name: "Alice", battlePassPoints: 30, rows: [{ points: 90 }] },
      { name: "Bob", battlePassPoints: 15, rows: [] },
    ]);
  });

  it("counts a tournament's points alone in the parallel season even if the player earned a Battle Pass bonus", async () => {
    const { supabase } = supabaseSpy([
      { knockouts: 1, player_name: "Alice", points: 90, telegram_id: 7 },
    ], { bonuses: [{ player_name: "Alice", telegram_id: 7 }] });

    expect(await computeSeasonStandings(supabase, apc)).toMatchObject([{ playerName: "Alice", points: 90 }]);
  });

  it("counts all Winter games and December Battle Pass rewards in the linked side season", async () => {
    const december = mapSeasonRow({
      id: "dec", parallel: true, rating_source_id: "winter",
      starts_on: "2026-12-01", ends_on: "2026-12-31", counted_games: null,
    });
    const { filters, bonusFilters, supabase } = supabaseSpy(
      Array.from({ length: 11 }, () => ({ player_name: "Alice", telegram_id: 7, points: 10 })),
      { bonuses: [{ player_name: "Alice", telegram_id: 7 }] },
    );
    expect(await computeSeasonStandings(supabase, december)).toMatchObject([{ games: 11, points: 125 }]);
    expect(filters).toEqual([
      ["eq", "counts_for_rating", true],
      ["eq", "season_id", "winter"],
      ["gte", "played_on", "2026-12-01"],
      ["lte", "played_on", "2026-12-31"],
    ]);
    expect(bonusFilters).toEqual([
      ["eq", "season_id", "winter"],
      ["eq", "milestone", 6],
      ["gte", "created_at", "2026-12-01T00:00:00+03:00"],
      ["lte", "created_at", "2026-12-31T23:59:59.999999+03:00"],
    ]);
  });

  // The qualifier's games are stamped with the regular season, so it has to find them by
  // the day they were played.
  it("counts the rating games inside a parallel season's dates", async () => {
    const { filters, supabase } = supabaseSpy([
      { knockouts: 1, player_name: "kabedev", points: 100, telegram_id: 7 },
      { knockouts: 2, player_name: "kabedev", points: 50, telegram_id: 7 },
    ]);

    const standings = await computeSeasonStandings(supabase, apc);

    expect(filters).toEqual([
      ["eq", "counts_for_rating", true],
      ["eq", "counts_for_parallel_rating", true],
      ["gte", "played_on", "2026-09-15"],
      ["lte", "played_on", "2026-10-06"],
    ]);
    expect(standings).toEqual([
      { games: 2, knockouts: 3, place: 1, playerName: "kabedev", points: 150, telegramId: 7 },
    ]);
  });

  it("keeps counting a parallel season with no end date from its start onwards", async () => {
    const { filters, supabase } = supabaseSpy([]);

    await computeSeasonStandings(supabase, { ...apc, endsOn: null });

    expect(filters).toEqual([
      ["eq", "counts_for_rating", true],
      ["eq", "counts_for_parallel_rating", true],
      ["gte", "played_on", "2026-09-15"],
    ]);
  });

  it("counts a regular season from the games stamped with it", async () => {
    const { filters, supabase } = supabaseSpy([]);

    await computeSeasonStandings(supabase, autumn);

    expect(filters).toEqual([
      ["eq", "counts_for_rating", true],
      ["eq", "season_id", "autumn"],
    ]);
  });
});

describe("computeSeasonStandings — naming the lines", () => {
  // A line falls back to its latest game's nickname, so "latest" has to mean something.
  it("asks for the games oldest first", async () => {
    const { orderedBy, supabase } = supabaseSpy([]);

    await computeSeasonStandings(supabase, apc);

    // Oldest first, with `id` to keep a row from straddling two pages.
    expect(orderedBy).toEqual(["started_at", "id"]);
  });

  // 15.09.2026: two accounts were swapped for one evening, and the table put the other
  // player's nickname on 1$'s line.
  it("names each line after the nickname its account goes by now", async () => {
    const { accountLookups, supabase } = supabaseSpy(
      [
        { knockouts: 2, player_name: "1$", points: 250, telegram_id: 887638103 },
        { knockouts: 0, player_name: "Mers cls 055", points: 90, telegram_id: 887638103 },
      ],
      { accounts: [{ display_name: "1$", telegram_id: 887638103 }] },
    );

    const standings = await computeSeasonStandings(supabase, apc);

    expect(accountLookups).toEqual([[887638103]]);
    expect(standings).toEqual([
      { games: 2, knockouts: 2, place: 1, playerName: "1$", points: 340, telegramId: 887638103 },
    ]);
  });

  it("keeps a guest without an account under the name they played under", async () => {
    const { accountLookups, supabase } = supabaseSpy([
      { knockouts: 0, player_name: "Гость Вася", points: 40, telegram_id: null },
    ]);

    const standings = await computeSeasonStandings(supabase, apc);

    expect(accountLookups).toEqual([]);
    expect(standings[0]).toMatchObject({ playerName: "Гость Вася", telegramId: null });
  });

  // The names are a courtesy; the table itself must still stand.
  it("falls back to the latest game's nickname when the accounts cannot be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { supabase } = supabaseSpy(
      [
        { knockouts: 0, player_name: "Старый ник", points: 50, telegram_id: 7 },
        { knockouts: 0, player_name: "kabedev", points: 30, telegram_id: 7 },
      ],
      { accountsError: { message: "permission denied" } },
    );

    const standings = await computeSeasonStandings(supabase, apc);

    expect(standings[0]).toMatchObject({ playerName: "kabedev", points: 80 });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});

describe("getOpenRegularSeason", () => {
  // Two open seasons used to fail this lookup, and the saving of a finished game with it.
  it("gives tonight's game the regular season while the APC qualifier is open beside it", async () => {
    const { supabase } = supabaseSpy([
      { id: "apc", parallel: true, starts_on: "2026-09-15", status: "open", title: "Отбор на кубок APC" },
      { id: "autumn", parallel: false, starts_on: "2026-09-01", status: "open", title: "Autumn Series" },
    ]);

    const season = await getOpenRegularSeason(supabase);

    expect(season?.id).toBe("autumn");
  });

  it("gives the game no season when only a parallel one is open", async () => {
    const { supabase } = supabaseSpy([
      { id: "apc", parallel: true, starts_on: "2026-09-15", status: "open", title: "Отбор на кубок APC" },
    ]);

    const season = await getOpenRegularSeason(supabase);

    expect(season).toBeNull();
  });

  it("finds the open season before the parallel-season migration is applied", async () => {
    const { supabase } = supabaseSpy([
      { id: "autumn", starts_on: "2026-09-01", status: "open", title: "Autumn Series" },
    ]);

    const season = await getOpenRegularSeason(supabase);

    expect(season?.id).toBe("autumn");
  });
});

describe("computeSeasonStandings — a season past a thousand rows", () => {
  // Forty players, sixty evenings: 2,400 rows. One request stopped at a thousand, oldest
  // first, and the newest evenings went uncounted without a word.
  it("counts every game of the season", async () => {
    const rows = Array.from({ length: 2400 }, (_, index) => ({
      knockouts: 0,
      player_name: `Игрок ${index % 40}`,
      points: 10,
      telegram_id: null,
    }));
    const query = {
      eq: () => query,
      order: () => query,
      range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
      select: () => query,
    };
    const empty = tableSpy({ data: [], error: null }, () => {});
    const supabase = {
      from: (table: string) => table === "tournament_results" ? query : empty,
    } as unknown as SupabaseClient;

    const standings = await computeSeasonStandings(supabase, autumn);

    expect(standings).toHaveLength(40);
    expect(standings.every((line) => line.points === 600 && line.games === 60)).toBe(true);
  });
});

/**
 * The database a freeze writes to: games and accounts answer as given, the frozen table
 * and the seasons remember what was done to them.
 */
function freezingSpy(rows: Rows, accounts: Rows = []) {
  const steps: string[] = [];
  const updates: Array<Record<string, unknown>> = [];
  const games = tableSpy({ data: rows, error: null }, () => undefined);
  const accountsTable = tableSpy({ data: accounts, error: null }, () => undefined);

  const standingsTable = {
    delete: () => ({
      eq: async () => {
        steps.push("clear");
        return { error: null };
      },
    }),
    insert: async (written: Rows) => {
      steps.push(`write ${written.length}`);
      return { error: null };
    },
  };
  const seasonsTable = {
    update: (patch: Record<string, unknown>) => ({
      eq: async () => {
        steps.push("close");
        updates.push(patch);
        return { error: null };
      },
    }),
  };

  const tables: Record<string, unknown> = {
    client_bot_users: accountsTable,
    season_standings: standingsTable,
    seasons: seasonsTable,
    tournament_results: games,
  };

  return {
    steps,
    supabase: { from: (table: string) => tables[table] } as unknown as SupabaseClient,
    updates,
  };
}

describe("freezing a season's table", () => {
  // Two accounts under one nickname cannot both be written: the table holds each name once.
  it("refuses two lines under one nickname without clearing the table it has", async () => {
    const { steps, supabase } = freezingSpy(
      [
        { knockouts: 0, player_name: "Макс", points: 50, telegram_id: 1 },
        { knockouts: 0, player_name: "Макс", points: 30, telegram_id: 2 },
      ],
      [
        { display_name: "Макс", telegram_id: 1 },
        { display_name: "Макс", telegram_id: 2 },
      ],
    );

    const refusal = await writeSeasonSnapshot(supabase, apc).catch((error: Error) => error);

    expect(refusal).toBeInstanceOf(SeasonNameClashError);
    expect((refusal as Error).message).toContain("«Макс»");
    expect(steps).toEqual([]);
  });

  it("closes a season only after its table is frozen", async () => {
    const { steps, supabase, updates } = freezingSpy([
      { knockouts: 0, player_name: "Кая", points: 100, telegram_id: null },
      { knockouts: 0, player_name: "Кая", points: 35, telegram_id: 1694131711 },
    ]);

    await freezeAndCloseSeason(supabase, apc, "2026-10-06");

    expect(steps).toEqual(["clear", "write 1", "close"]);
    expect(updates).toEqual([
      expect.objectContaining({ ends_on: "2026-10-06", status: "closed" }),
    ]);
  });

  it("leaves a season open when its table cannot be frozen", async () => {
    const { steps, supabase } = freezingSpy(
      [
        { knockouts: 0, player_name: "Макс", points: 50, telegram_id: 1 },
        { knockouts: 0, player_name: "Макс", points: 30, telegram_id: 2 },
      ],
      [
        { display_name: "Макс", telegram_id: 1 },
        { display_name: "Макс", telegram_id: 2 },
      ],
    );

    await expect(freezeAndCloseSeason(supabase, apc, "2026-10-06")).rejects.toBeInstanceOf(
      SeasonNameClashError,
    );
    expect(steps).not.toContain("close");
  });
});
