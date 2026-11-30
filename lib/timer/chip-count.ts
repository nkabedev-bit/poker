import { nameSeat } from "@/lib/tables/seating";
import type { BlindLevel, ChipCount, ChipCountMark, TournamentPlayer } from "@/lib/timer/types";

export type { ChipCount, ChipCountMark };

/** A stack the desk can type in: anything bigger is a slip of the finger. */
export const MAX_STACK = 100_000_000;

/** Under this many big blinds a stack is short, and the screen says so. */
export const SHORT_STACK_BIG_BLINDS = 10;

/** A stack this many times the last one is almost always an extra zero. */
export const SUSPICIOUS_STACK_RATIO = 5;

/** The count as stored, or null for anything that does not read as one. */
export function readChipCount(value: unknown): ChipCount | null {
  if (!value || typeof value !== "object") return null;

  const input = value as { hidden?: unknown; levelIndex?: unknown; tables?: unknown };
  const levelIndex = Number(input.levelIndex);
  if (!Number.isInteger(levelIndex) || levelIndex < 0) return null;

  const tables: Record<string, ChipCountMark> = {};
  if (input.tables && typeof input.tables === "object") {
    for (const [table, mark] of Object.entries(input.tables as Record<string, unknown>)) {
      if (!/^\d+$/.test(table) || !mark || typeof mark !== "object") continue;

      const { countedAt, countedBy } = mark as { countedAt?: unknown; countedBy?: unknown };
      if (typeof countedAt !== "string") continue;

      tables[table] = { countedAt, countedBy: typeof countedBy === "string" ? countedBy : null };
    }
  }

  return { hidden: input.hidden === true, levelIndex, tables };
}

/** A player in their chair, as both the desk and the screen list them. */
export type SeatedPlayer = {
  id: string;
  name: string;
  seat: number;
  /** The chair as the dealer calls it tonight: "3", or "2/3" short-handed. */
  seatLabel: string;
  stack: number;
};

export type SeatedTable = { number: number; players: SeatedPlayer[] };

/** The tables with somebody still playing at them, each listed seat by seat. */
export function listSeatedTables(
  players: readonly TournamentPlayer[],
  tableFormats: number | readonly number[] | null | undefined,
): SeatedTable[] {
  const tables = new Map<number, SeatedPlayer[]>();

  for (const player of players) {
    const table = Number(player.table);
    const seat = Number(player.seat);
    if (player.status !== "active" || !Number.isInteger(table) || table < 1 || !Number.isInteger(seat) || seat < 1) {
      continue;
    }

    const list = tables.get(table) ?? [];
    list.push({
      id: player.id,
      name: player.name,
      seat,
      seatLabel: nameSeat(tableFormats, table, seat),
      stack: Math.max(0, Number(player.stack) || 0),
    });
    tables.set(table, list);
  }

  return [...tables.entries()]
    .sort(([a], [b]) => a - b)
    .map(([number, list]) => ({ number, players: list.sort((a, b) => a.seat - b.seat) }));
}

export type ChipCountRow = SeatedPlayer & {
  /** The stack in big blinds of the level the room comes back to; null when unknown. */
  bigBlinds: number | null;
  leader: boolean;
  short: boolean;
};

export type ChipCountTable = {
  number: number;
  playersCount: number;
  counted: boolean;
  /** Seat by seat; empty for a table still being counted. */
  rows: ChipCountRow[];
};

export type ChipCountBoard = {
  tables: ChipCountTable[];
  countedTables: number;
  /** When the last table was saved. */
  updatedAt: string;
};

/**
 * What the hall's screen shows of the count on this break, or null for the plain break
 * screen: before the first table is saved, once the floor has taken it off, and on any
 * break but the one it was counted on.
 */
export function buildChipCountBoard({
  bigBlind,
  chipCount,
  levelIndex,
  players,
  tableFormats,
}: {
  bigBlind: number | null | undefined;
  chipCount: ChipCount | null | undefined;
  levelIndex: number;
  players: readonly TournamentPlayer[];
  tableFormats: number | readonly number[] | null | undefined;
}): ChipCountBoard | null {
  if (!chipCount || chipCount.hidden || chipCount.levelIndex !== levelIndex) return null;

  const seated = listSeatedTables(players, tableFormats);
  const counted = seated.filter((table) => chipCount.tables[String(table.number)]);
  if (counted.length === 0) return null;

  const top = Math.max(...counted.flatMap((table) => table.players.map((player) => player.stack)));
  const blind = bigBlind && bigBlind > 0 ? bigBlind : null;
  // ISO stamps sort as text.
  const updatedAt = counted
    .map((table) => chipCount.tables[String(table.number)].countedAt)
    .reduce((latest, stamp) => (stamp > latest ? stamp : latest));

  return {
    countedTables: counted.length,
    tables: seated.map((table) => {
      const isCounted = Boolean(chipCount.tables[String(table.number)]);

      return {
        counted: isCounted,
        number: table.number,
        playersCount: table.players.length,
        rows: isCounted
          ? table.players.map((player) => ({
              ...player,
              bigBlinds: blind ? Math.round(player.stack / blind) : null,
              leader: top > 0 && player.stack === top,
              short: blind !== null && player.stack < blind * SHORT_STACK_BIG_BLINDS,
            }))
          : [],
      };
    }),
    updatedAt,
  };
}

/**
 * The stacks of one table as the desk sent them, keyed by player, or what is wrong with
 * them. Every player in a chair at that table needs a stack, and nobody else may have one.
 */
export function readTableStacks(
  players: readonly TournamentPlayer[],
  table: number,
  input: unknown,
): { stacks: Record<string, number> } | { error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { error: "Внесите стеки игроков" };
  }

  const atTable = listSeatedTables(players, null).find((item) => item.number === table)?.players ?? [];
  if (atTable.length === 0) return { error: `За столом ${table} никто не сидит` };

  const sent = input as Record<string, unknown>;
  const ids = new Set(atTable.map((player) => player.id));
  if (Object.keys(sent).some((id) => !ids.has(id))) {
    return { error: "Состав стола изменился — откройте стол заново" };
  }

  const stacks: Record<string, number> = {};
  for (const player of atTable) {
    const raw = sent[player.id];
    if (raw === undefined || raw === null || raw === "") {
      return { error: `Внесите стек: ${player.name}` };
    }

    const value = typeof raw === "number" || typeof raw === "string" ? Number(raw) : Number.NaN;
    if (!Number.isInteger(value) || value <= 0) {
      return { error: `Стек должен быть больше нуля: ${player.name}` };
    }
    if (value > MAX_STACK) {
      return { error: `Слишком большой стек: ${player.name}` };
    }

    stacks[player.id] = value;
  }

  return { stacks };
}

/** Whether a stack typed in looks like a slip: five times the last count or more. */
export function isSuspiciousStack(value: number, before: number) {
  return before > 0 && value >= before * SUSPICIOUS_STACK_RATIO;
}

/** The most tables the screen sets side by side; a fifth would start a second row. */
export const CHIP_COUNT_MAX_COLUMNS = 4;

/**
 * How large a nickname is set in a row of the screen, in units of the 1920-wide board.
 *
 * Nicknames are shown whole: a long one is set smaller instead of being cut, and one too
 * long even at the smallest size wraps onto a second line. The room is what a row leaves
 * for the name once the seat and the stack are taken out, at one to four tables abreast.
 */
export function chipCountNameSize(name: string, columns: number) {
  const { max, min, room } =
    columns <= 2
      ? { max: 36, min: 24, room: 600 }
      : columns === 3
        ? { max: 34, min: 22, room: 360 }
        : { max: 30, min: 18, room: 220 };
  const length = Math.max(1, [...name.trim()].length);

  return Math.max(min, Math.min(max, Math.floor(room / (length * 0.62))));
}

/**
 * How tall the blinds after the break stand in their tile, in board units: eight digits
 * ("1 200 / 2 400") at full size, and every digit past that gives some back so the pair
 * stays on one line.
 */
export function afterBreakBlindsFontSize(smallBlind: number | null, bigBlind: number | null) {
  const digits = `${smallBlind ?? ""}${bigBlind ?? ""}`.replace(/\D/g, "").length;
  if (digits <= 8) return 104;
  if (digits === 9) return 94;
  if (digits === 10) return 86;
  return 76;
}

/** The level the room comes back to after a break, and its number among played levels. */
export function findNextPlayLevel(levels: readonly BlindLevel[], currentLevelIndex: number) {
  for (let index = currentLevelIndex + 1; index < levels.length; index += 1) {
    if (levels[index].isBreak) continue;

    const number = levels.slice(0, index + 1).filter((level) => !level.isBreak).length;
    return { level: levels[index], number };
  }

  return null;
}

/** The club's wall clock, "22:01", for a moment `secondsFromNow` after `now`. */
export function formatWallClock(now: Date, secondsFromNow = 0) {
  return new Date(now.getTime() + secondsFromNow * 1000).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });
}

/** How far the tables' total is from the chips the desk sold, for the floor's summary. */
export function describeChipDifference(counted: number, inPlay: number) {
  const difference = counted - inPlay;
  const share = inPlay > 0 ? Math.abs(difference) / inPlay : 0;

  return { difference, large: share > 0.01, share };
}
