import { describe, expect, it } from "vitest";
import { defaultTournamentExtras } from "@/lib/tournament-extras-shared";
import { getShotoutUsedTablesCount, validateUnderwayShotoutChange } from "@/lib/timer/shotout";
import type { TournamentExtras, TournamentPlayer } from "@/lib/timer/types";

function makePlayer(table: number | null, overrides: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return {
    id: crypto.randomUUID(),
    name: "Игрок",
    stack: 10000,
    table,
    seat: table ? 1 : null,
    rebuys: 0,
    addons: 0,
    bountyCount: 0,
    status: "active",
    finishPlace: null,
    ...overrides,
  };
}

function shotoutExtras(
  players: TournamentPlayer[],
  overrides: Partial<Pick<TournamentExtras, "shotoutFinalStartedAt">> & { tablesCount?: number } = {},
): Pick<TournamentExtras, "players" | "settings" | "shotoutFinalStartedAt"> {
  return {
    players,
    shotoutFinalStartedAt: overrides.shotoutFinalStartedAt ?? null,
    settings: {
      ...defaultTournamentExtras.settings,
      tournamentFormat: "shotout",
      tablesCount: overrides.tablesCount ?? 4,
      shotoutFinal: {
        stack: 20000,
        templateId: "tpl-final",
        levels: [],
      },
    },
  };
}

describe("getShotoutUsedTablesCount", () => {
  it("returns the highest table number across active and eliminated players", () => {
    expect(getShotoutUsedTablesCount([])).toBe(0);
    expect(
      getShotoutUsedTablesCount([
        makePlayer(1),
        makePlayer(2),
        makePlayer(3, { status: "eliminated" }),
        makePlayer(null),
      ]),
    ).toBe(3);
  });
});

describe("validateUnderwayShotoutChange", () => {
  const baseNext = {
    tournamentFormat: "shotout" as const,
    tablesCount: 3,
    shotoutFinalStack: 20000,
    shotoutFinalTemplate: "tpl-final",
  };

  it("allows reducing tablesCount during qualifying when removed tables have no players", () => {
    const extras = shotoutExtras([makePlayer(1), makePlayer(2), makePlayer(3)]);
    expect(validateUnderwayShotoutChange(baseNext, extras)).toBeNull();
  });

  it("rejects reducing tablesCount when an active or eliminated player is on a removed table", () => {
    const activeOn4 = shotoutExtras([makePlayer(1), makePlayer(4)]);
    expect(validateUnderwayShotoutChange(baseNext, activeOn4)).toBe("shotout_tables_occupied");

    const eliminatedOn4 = shotoutExtras([makePlayer(1), makePlayer(4, { status: "eliminated" })]);
    expect(validateUnderwayShotoutChange(baseNext, eliminatedOn4)).toBe("shotout_tables_occupied");
  });

  it("rejects increasing tablesCount during qualifying", () => {
    const extras = shotoutExtras([makePlayer(1), makePlayer(2), makePlayer(3)], { tablesCount: 3 });
    expect(validateUnderwayShotoutChange({ ...baseNext, tablesCount: 4 }, extras)).toBe("shotout_running");
  });

  it("rejects reducing tablesCount after the Shotout final has started", () => {
    const extras = shotoutExtras([makePlayer(1)], { shotoutFinalStartedAt: "2026-12-07T18:00:00.000Z" });
    expect(validateUnderwayShotoutChange(baseNext, extras)).toBe("shotout_running");
  });

  it("still rejects changing format, final stack, or final template while underway", () => {
    const extras = shotoutExtras([makePlayer(1), makePlayer(2), makePlayer(3)]);
    expect(validateUnderwayShotoutChange({ ...baseNext, tablesCount: 4, shotoutFinalStack: 30000 }, extras)).toBe(
      "shotout_running",
    );
    expect(validateUnderwayShotoutChange({ ...baseNext, tablesCount: 4, shotoutFinalTemplate: "other" }, extras)).toBe(
      "shotout_running",
    );
    expect(validateUnderwayShotoutChange({ ...baseNext, tournamentFormat: "regular" }, extras)).toBe("shotout_running");
  });
});
