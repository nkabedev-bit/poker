import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { sheets_v4 } from "googleapis";
import type { TournamentPlayer } from "@/lib/timer/types";

type SheetsCall = { method: string; range?: string; ranges?: string[]; values?: unknown[][] };

const calls: SheetsCall[] = [];
let batchUpdateFailures = 0;

function quotaError() {
  const error = new Error(
    "Quota exceeded for quota metric 'Write requests' and limit "
    + "'Write requests per minute per user' of service 'sheets.googleapis.com'",
  ) as Error & { code: number };
  error.code = 429;
  return error;
}

const valuesApi = {
  batchGet: vi.fn(async (_params: { ranges: string[] }) => ({
    data: { valueRanges: [{ values: [["Игрок"], ["Alex"]] }] },
  })),
  append: vi.fn(async (params: { range: string }) => {
    calls.push({ method: "values.append", range: params.range });
    return { data: { updates: { updatedRange: `'${SHEET}'!A2:D2` } } };
  }),
  batchClear: vi.fn(async (params: { requestBody: { ranges: string[] } }) => {
    calls.push({ method: "values.batchClear", ranges: params.requestBody.ranges });
    return { data: {} };
  }),
  batchUpdate: vi.fn(async (params: {
    requestBody: { data: { range: string; values: unknown[][] }[]; valueInputOption: string };
  }) => {
    if (batchUpdateFailures > 0) {
      batchUpdateFailures -= 1;
      throw quotaError();
    }
    calls.push({
      method: `values.batchUpdate:${params.requestBody.valueInputOption}`,
      ranges: params.requestBody.data.map((entry) => entry.range),
    });
    return { data: {} };
  }),
  clear: vi.fn(async (params: { range: string }) => {
    calls.push({ method: "values.clear", range: params.range });
    return { data: {} };
  }),
  get: vi.fn(async (params: { range: string }) => {
    calls.push({ method: "values.get", range: params.range });
    return { data: { values: [] } };
  }),
  update: vi.fn(async (params: { range: string; requestBody?: { values?: unknown[][] } }) => {
    calls.push({ method: "values.update", range: params.range, values: params.requestBody?.values });
    return { data: {} };
  }),
};

const spreadsheetsApi = {
  batchUpdate: vi.fn(async (_params: sheets_v4.Params$Resource$Spreadsheets$Batchupdate) => {
    calls.push({ method: "spreadsheets.batchUpdate" });
    return { data: {} };
  }),
  get: vi.fn(async (): Promise<{ data: sheets_v4.Schema$Spreadsheet }> => {
    calls.push({ method: "spreadsheets.get" });
    return { data: { sheets: [{ properties: { title: SHEET } }] } };
  }),
  values: valuesApi,
};

vi.mock("googleapis", () => ({
  google: {
    auth: { GoogleAuth: class { } },
    sheets: () => ({ spreadsheets: spreadsheetsApi }),
  },
}));

const {
  markFinancePayments,
  appendFreeEntryGrant,
  buildFreeEntryGrantRow,
  getEliminationSheetName,
  syncFinanceSheetForTournament,
  syncFreeEntryBalanceSheet,
  syncTournamentToSheets,
} = await import("@/lib/google-sheets");

// The sync names the tab after the game date, so the expectations follow the clock instead
// of a hardcoded label that would rot tomorrow.
const SHEET = getEliminationSheetName();

// Every write request the sync issues. A read (spreadsheets.get / values.get) does not count
// against the write quota that caused the 2026-08-30 incident.
const WRITE_METHODS = [
  "values.append",
  "values.batchClear",
  "values.batchUpdate:RAW",
  "values.batchUpdate:USER_ENTERED",
  "values.clear",
  "values.update",
  "spreadsheets.batchUpdate",
];

function writeCalls() {
  return calls.filter((call) => WRITE_METHODS.includes(call.method));
}

function player(registrationNumber: number, overrides: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return {
    id: `p${registrationNumber}`,
    name: `Игрок ${registrationNumber}`,
    status: "active",
    registrationNumber,
    ...overrides,
  } as TournamentPlayer;
}

function eliminationLog(name: string, recordedAt: string, playersAfter: TournamentPlayer[]) {
  return {
    eliminated_name: name,
    killers: [{ name: "Киллер", share: 1 }],
    players_after: playersAfter,
    recorded_at: recordedAt,
    reentry_double: false,
    uses_reentry: false,
  };
}

function fakeSupabase(extras: unknown, logs: unknown[]): SupabaseClient {
  const logsQuery = {
    eq: () => logsQuery,
    gte: () => logsQuery,
    lt: () => logsQuery,
    order: async () => ({ data: logs, error: null }),
    select: () => logsQuery,
  };

  return {
    from: (table: string) => {
      if (table === "bounty_log") return logsQuery;
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { data: extras }, error: null }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;
}

const roster = Array.from({ length: 27 }, (_, index) => player(index + 1));

function extrasWith(players: TournamentPlayer[], bountyType = "standard") {
  return {
    players,
    settings: { bountyType, sheetsSessionStartedAt: new Date().toISOString() },
  };
}

beforeEach(() => {
  calls.length = 0;
  batchUpdateFailures = 0;
  vi.clearAllMocks();
  process.env.GOOGLE_SHEET_ID = "sheet-id";
  delete process.env.GOOGLE_FINANCE_SHEET_ID;
  process.env.GOOGLE_SERVICE_ACCOUNT_KEY = JSON.stringify({ client_email: "a@b.c", private_key: "k" });
});

describe("syncFreeEntryBalanceSheet", () => {
  it("sorts positive balances descending and clears the old rows after a balance reaches zero", async () => {
    process.env.GOOGLE_FINANCE_SHEET_ID = "finance-id";
    const balanceTab = { properties: {
      title: "Баланс проходок", sheetId: 123, gridProperties: { rowCount: 1000 },
    } };
    spreadsheetsApi.get
      .mockResolvedValueOnce({ data: { sheets: [balanceTab] } })
      .mockResolvedValueOnce({ data: { sheets: [balanceTab] } });

    const players = [
      { display_name: "Маяк", free_entries: 2 },
      { display_name: "Айс", free_entries: 1 },
      { display_name: "Вега", free_entries: 0 },
      { display_name: "Кит", free_entries: 2 },
    ];
    const range = async () => ({ data: players.filter((player) => player.free_entries > 0) });
    const gt = vi.fn(() => ({ order: () => ({ range }) }));
    const supabase = { from: () => ({ select: () => ({ gt }) }) } as unknown as SupabaseClient;

    await syncFreeEntryBalanceSheet(supabase);
    players[1].free_entries = 0;
    await syncFreeEntryBalanceSheet(supabase);

    const updates = spreadsheetsApi.batchUpdate.mock.calls.map(([params]) =>
      params.requestBody?.requests?.[0]?.updateCells,
    );
    const cellValues = (update: (typeof updates)[number]) =>
      update?.rows?.map((row) => row.values?.map((cell) =>
        cell.userEnteredValue?.stringValue ?? cell.userEnteredValue?.numberValue,
      ));
    expect(gt).toHaveBeenCalledWith("free_entries", 0);
    expect(cellValues(updates[0])).toEqual([["Ник", "Кол-во проходок"], ["Кит", 2], ["Маяк", 2], ["Айс", 1]]);
    expect(cellValues(updates[1])).toEqual([["Ник", "Кол-во проходок"], ["Кит", 2], ["Маяк", 2]]);
    expect(updates[1]).toMatchObject({
      fields: "userEnteredValue",
      range: { sheetId: 123, endRowIndex: 1000, endColumnIndex: 2 },
    });
  });
});

describe("syncTournamentToSheets write budget", () => {
  it("regression: a full sync costs 2 write requests (2026-08-30 quota incident)", async () => {
    const logs = Array.from({ length: 8 }, (_, index) =>
      eliminationLog(`Игрок ${index + 1}`, `2026-08-30T19:1${index}:00.000Z`, roster));

    await syncTournamentToSheets(fakeSupabase(extrasWith(roster, "standard"), logs), "t1");

    // 9 writes per sync × 8 knockouts in a minute blew the 60/min quota. At 2 writes the
    // same burst costs 16, and even 25 knockouts in a minute stay under the limit.
    expect(writeCalls()).toHaveLength(2);
  });

  it("issues no clear requests, so a failed write can never leave the sheet blanked", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster), []), "t1");

    expect(calls.filter((call) => call.method === "values.clear")).toHaveLength(0);
    expect(calls.filter((call) => call.method === "values.batchClear")).toHaveLength(0);
  });

  it("writes no request at all to create a sheet that already exists", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster), []), "t1");

    expect(calls.filter((call) => call.method === "spreadsheets.batchUpdate")).toHaveLength(0);
  });
});

describe("finance sheet sync", () => {
  it("costs one extra write and fills the money block when the finance sheet is configured", async () => {
    process.env.GOOGLE_FINANCE_SHEET_ID = "finance-id";

    await syncTournamentToSheets(
      fakeSupabase(extrasWith([player(1, { addons: 1, rebuys: 2 } as Partial<TournamentPlayer>)]), []),
      "t1",
    );

    expect(writeCalls()).toHaveLength(3);
    const financeWrite = calls.find((call) => call.method === "values.update");
    expect(financeWrite?.range).toStrictEqual(expect.stringContaining(`'${SHEET}'!A1:M`));
  });

  it("stays out of the way when the finance spreadsheet is not configured", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster), []), "t1");

    expect(writeCalls()).toHaveLength(2);
    expect(calls.some((call) => call.method === "values.update")).toBe(false);
  });

  // An evening that finished five minutes ago: the room is empty and the desk has its copy.
  function finishedEvening(copy: TournamentPlayer[]) {
    const now = Date.now();
    return {
      players: [],
      settings: { sheetsSessionStartedAt: new Date(now - 10 * 60 * 1000).toISOString() },
      settling: { closesAt: new Date(now + 55 * 60 * 1000).toISOString(), players: copy },
    };
  }

  function financeUpdates() {
    return calls.filter((call) => call.method === "values.update");
  }

  // The players who settle up after the finish are ticked in the desk's copy; the last
  // knockout's roster has never heard of those payments.
  it("writes the payments the desk took after the finish on a full rebuild", async () => {
    process.env.GOOGLE_FINANCE_SHEET_ID = "finance-id";
    const logs = [eliminationLog("Игрок 2", new Date().toISOString(), [player(1)])];

    await syncTournamentToSheets(
      fakeSupabase(finishedEvening([player(1, { paid: true, paymentMethod: "card" })]), logs),
      "t1",
    );

    expect(financeUpdates()).toHaveLength(1);
    expect(financeUpdates()[0]?.values).toContainEqual(expect.arrayContaining(["Игрок 1", "Да", "Карта"]));
  });

  it("rewrites the money tab when a payment is ticked after the finish", async () => {
    process.env.GOOGLE_FINANCE_SHEET_ID = "finance-id";

    await syncFinanceSheetForTournament(
      fakeSupabase(finishedEvening([player(1, { paid: true, paymentMethod: "card" })]), []),
      "t1",
    );

    expect(financeUpdates()).toHaveLength(1);
    expect(financeUpdates()[0]?.values).toContainEqual(expect.arrayContaining(["Игрок 1", "Да", "Карта"]));
  });
});

describe("syncTournamentToSheets block layout", () => {
  it("uses the finished evening's guarantee after the settings change for the next game", async () => {
    const sessionStartedAt = new Date(Date.now() - 60_000).toISOString();
    const players = Array.from({ length: 60 }, (_, index) =>
      player(index + 1, { finishPlace: index + 1 }),
    );
    await syncTournamentToSheets(fakeSupabase({
      players: [],
      settings: { pointsGuarantee: 5000, sheetsSessionStartedAt: sessionStartedAt },
      settling: {
        closesAt: new Date(Date.now() + 59 * 60_000).toISOString(),
        players,
        scoring: { bountyPoints: 0, bountyType: "standard", pointsGuarantee: 2750, sessionStartedAt },
      },
    }, []), "t1");

    const standings = valuesApi.batchUpdate.mock.calls[0]?.[0].requestBody.data[1]?.values;
    expect(standings?.[1]).toEqual([1, "Игрок 1", 559, 0]);
    expect(standings?.[30]).toEqual([30, "Игрок 30", 28, 0]);
    expect(standings?.[60]).toEqual([60, "Игрок 60", 0, 0]);
  });

  it("puts headers, standings and player order in the RAW batch", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster, "standard"), []), "t1");

    const raw = calls.find((call) => call.method === "values.batchUpdate:RAW");
    expect(raw?.ranges?.[0]).toBe(`'${SHEET}'!A1:E1`);
    expect(raw?.ranges?.[1]).toBe(`'${SHEET}'!F1:I100`);
    expect(raw?.ranges?.[2]).toStrictEqual(expect.stringContaining(`'${SHEET}'!K1:O`));
  });

  it("writes Bounty special points once and keeps real knockout shares in the standard column", async () => {
    const players = [player(1, { finishPlace: 1, bountyCount: 1.5, mysteryBountyPoints: 55 })];
    const extras = extrasWith(players);
    await syncTournamentToSheets(fakeSupabase({
      ...extras,
      settings: { ...extras.settings, isBounty: true, bountySpecial: { nicknames: ["Ace"], points: 50 } },
      pts: { bountyPoints: 10 },
    }, []), "t1");
    const standings = valuesApi.batchUpdate.mock.calls[0]?.[0].requestBody.data[1]?.values;
    expect(standings?.[1]).toEqual([1, "Игрок 1", 55, 1.5]);
  });

  it("shifts the player order block to L:P in side-bounty modes", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster, "mystery"), []), "t1");

    const raw = calls.find((call) => call.method === "values.batchUpdate:RAW");
    expect(raw?.ranges?.[1]).toBe(`'${SHEET}'!F1:J100`);
    expect(raw?.ranges?.[2]).toStrictEqual(expect.stringContaining(`'${SHEET}'!L1:P`));
  });

  it("uses the wide standings layout in Progressive Bounty too", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster, "progressive"), []), "t1");

    const raw = calls.find((call) => call.method === "values.batchUpdate:RAW");
    expect(raw?.ranges?.[1]).toBe(`'${SHEET}'!F1:J100`);
    expect(raw?.ranges?.[2]).toStrictEqual(expect.stringContaining(`'${SHEET}'!L1:P`));
  });

  it("writes eliminations in their own USER_ENTERED batch so times stay times", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster), []), "t1");

    const entered = calls.find((call) => call.method === "values.batchUpdate:USER_ENTERED");
    expect(entered?.ranges).toHaveLength(1);
    expect(entered?.ranges?.[0]).toStrictEqual(expect.stringContaining(`'${SHEET}'!A2:D`));
  });
});

describe("syncTournamentToSheets tail padding", () => {
  it("pads the elimination block so a shrinking list overwrites its own stale tail", async () => {
    const logs = [eliminationLog("Игрок 1", "2026-08-30T19:10:00.000Z", roster)];
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster, "standard"), logs), "t1");

    const payload = valuesApi.batchUpdate.mock.calls
      .map(([params]) => params.requestBody)
      .find((body) => body.valueInputOption === "USER_ENTERED");
    const rows = payload?.data[0].values ?? [];

    // One real row plus the blank tail: a cancelled elimination shrinks the list by one and
    // the blanks overwrite what used to sit there.
    expect(rows.length).toBeGreaterThan(logs.length);
    expect(rows.every((row) => row.length === 4)).toBe(true);
    expect(rows.at(-1)).toEqual(["", "", "", ""]);
  });

  it("pads the player order block the same way", async () => {
    await syncTournamentToSheets(fakeSupabase(extrasWith(roster.slice(0, 3)), []), "t1");

    const payload = valuesApi.batchUpdate.mock.calls
      .map(([params]) => params.requestBody)
      .find((body) => body.valueInputOption === "RAW");
    const orderRows = payload?.data[2].values ?? [];

    expect(orderRows[0]).toEqual(["№", "Игрок", "Аддоны", "Ребаи", "Двойной ребай"]);
    expect(orderRows.length).toBeGreaterThan(4);
    expect(orderRows.at(-1)).toEqual(["", "", "", "", ""]);
  });
});

describe("syncTournamentToSheets resilience and result", () => {
  it("retries a rate-limited write instead of dying and leaving the sheet stale", async () => {
    batchUpdateFailures = 1;

    await expect(syncTournamentToSheets(fakeSupabase(extrasWith(roster), []), "t1")).resolves.toBeTruthy();
    expect(writeCalls()).toHaveLength(2);
  });

  it("rethrows a non-quota error rather than retrying it", async () => {
    valuesApi.batchUpdate.mockRejectedValueOnce(new Error("Requested entity was not found"));

    await expect(syncTournamentToSheets(fakeSupabase(extrasWith(roster), []), "t1"))
      .rejects.toThrow("Requested entity was not found");
  });

  it("reports the sheet name and the counts it wrote", async () => {
    const logs = Array.from({ length: 56 }, (_, index) =>
      eliminationLog(`Игрок ${index + 1}`, `2026-08-30T19:00:00.000Z`, roster));

    const result = await syncTournamentToSheets(fakeSupabase(extrasWith(roster, "standard"), logs), "t1");

    expect(result).toEqual({ eliminationCount: 56, sheetName: SHEET, standingsCount: 27 });
  });

  it("returns null when Sheets is not configured", async () => {
    delete process.env.GOOGLE_SHEET_ID;

    await expect(syncTournamentToSheets(fakeSupabase(extrasWith(roster), []), "t1")).resolves.toBeNull();
    expect(writeCalls()).toHaveLength(0);
  });
});

describe("free entry ledger", () => {
  // The column of the pass's kind stays, so the ledger lines up with the rows written
  // before there was one kind of pass.
  it("writes the date, the player, the prize and the kind of pass", () => {
    const row = buildFreeEntryGrantRow(
      { count: 1, nickname: "Старый узбек", source: "mystery" },
      new Date("2026-09-04T18:00:00.000Z"),
    );

    expect(row).toEqual(["04.09.2026", "Старый узбек", "Мистери баунти", "Обычная", 1]);
  });

  it("names the raffle as the reason for a pass won on the wheel", () => {
    const row = buildFreeEntryGrantRow(
      { count: 1, nickname: "Ace", source: "raffle" },
      new Date("2026-09-04T18:00:00.000Z"),
    );

    expect(row.slice(1)).toEqual(["Ace", "Розыгрыш", "Обычная", 1]);
  });

  it("writes a pass taken back by an undone knockout as a minus line", () => {
    const row = buildFreeEntryGrantRow(
      { count: -1, nickname: "Ace", source: "mystery" },
      new Date("2026-09-04T18:00:00.000Z"),
    );

    expect(row.slice(2)).toEqual(["Мистери баунти", "Обычная", -1]);
  });

  it("appends to the Проходки tab of the finance spreadsheet", async () => {
    process.env.GOOGLE_FINANCE_SHEET_ID = "finance-id";

    await appendFreeEntryGrant({ count: 1, nickname: "Ace", source: "raffle" });

    expect(calls.find((call) => call.method === "values.append")?.range).toContain("Проходки");
  });

  it("stays quiet when the finance spreadsheet is not configured", async () => {
    await appendFreeEntryGrant({ count: 1, nickname: "Ace", source: "raffle" });

    expect(writeCalls()).toHaveLength(0);
  });
});

it("targets the same poster in results, finance and late payments after a tab rename", async () => {
  vi.stubEnv("TOURNAMENT_GAMES", "1");
  try {
    process.env.GOOGLE_FINANCE_SHEET_ID = "finance-id";
    const id = "77777777-1111-1111-1111-111111111111";
    const first = { id, title: "Turbo", starts_at: "2026-12-13T21:15:00Z" };
    const second = { ...first, title: "Classic", id: "88888888-1111-1111-1111-111111111111" };
    const plain = fakeSupabase(extrasWith(roster), []);
    const query = {
      select: () => query, eq: () => query, not: () => query, gte: () => query,
      lt: async () => ({ data: [first, second] }),
      maybeSingle: async () => ({ data: { ...first, game_id: id } }),
    };
    const db = { from: (table: string) =>
      ["game_runs", "tournament_events"].includes(table) ? query : plain.from(table),
    } as unknown as SupabaseClient;
    const result = await syncTournamentToSheets(db, id);
    expect(result?.sheetName).toBe("14/12 · Turbo");
    expect(spreadsheetsApi.batchUpdate.mock.calls.map(([p]) => p.spreadsheetId)).toEqual(["sheet-id", "finance-id"]);
    expect(valuesApi.update.mock.calls[0][0].range).toContain("'14/12 · Turbo'!");
    const metadata = spreadsheetsApi.batchUpdate.mock.calls[1][0].requestBody!.requests![1].createDeveloperMetadata!.developerMetadata!;
    spreadsheetsApi.get.mockResolvedValueOnce({ data: { sheets: [
      { properties: { title: "14/12" } },
      { properties: { title: "14/12 · Turbo II" }, developerMetadata: [metadata] },
    ] } });
    const payment = await markFinancePayments([{ gameStartedAt: first.starts_at, playerName: "Alex", status: "Да" }], db);
    expect(payment?.marked).toBe(1);
    expect(valuesApi.batchGet.mock.calls[0][0].ranges).toEqual(["'14/12 · Turbo II'!B:B"]);
  } finally {
    vi.unstubAllEnvs();
  }
});
