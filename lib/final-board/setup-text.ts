import type { FinalBoardLevel } from "@/lib/final-board/state";

/**
 * The board is set up from two plain text boxes on the control page: one player per
 * line, and one level per line —
 *
 *   100/200 20        small / big blind, 20 minutes
 *   100/200/200 20    the same with a 200 ante
 *   перерыв 10        a 10 minute break
 *
 * Plain text because the structure arrives as a message from the floor and is easiest
 * pasted as it came; every line that does not read is named back by its number.
 */

export type ParseResult<T> = { ok: true; value: T } | { errors: string[]; ok: false };

const MAX_LEVEL_MINUTES = 240;
const MAX_PLAYERS = 60;
const MAX_NAME_LENGTH = 40;

const LEVEL_LINE = /^(\d+)\s*\/\s*(\d+)(?:\s*\/\s*(\d+))?\s+(\d+)\s*(?:мин\.?|m|min)?$/i;
const BREAK_LINE = /^(?:перерыв|пауза|break)\s+(\d+)\s*(?:мин\.?|m|min)?$/i;

function meaningfulLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => line.length > 0);
}

function readMinutes(raw: string, number: number, errors: string[]) {
  const minutes = Number(raw);
  if (minutes < 1 || minutes > MAX_LEVEL_MINUTES) {
    errors.push(`Строка ${number}: длительность от 1 до ${MAX_LEVEL_MINUTES} минут`);
    return null;
  }

  return minutes;
}

export function parseLevelsText(text: string): ParseResult<FinalBoardLevel[]> {
  const errors: string[] = [];
  const levels: FinalBoardLevel[] = [];

  for (const { line, number } of meaningfulLines(text)) {
    const breakMatch = BREAK_LINE.exec(line);
    if (breakMatch) {
      const minutes = readMinutes(breakMatch[1], number, errors);
      if (minutes !== null) {
        levels.push({ ante: 0, bigBlind: null, durationSeconds: minutes * 60, isBreak: true, smallBlind: null });
      }
      continue;
    }

    const levelMatch = LEVEL_LINE.exec(line);
    if (!levelMatch) {
      errors.push(`Строка ${number}: не понял «${line}». Пример: 100/200/200 20 или перерыв 10`);
      continue;
    }

    const smallBlind = Number(levelMatch[1]);
    const bigBlind = Number(levelMatch[2]);
    const ante = levelMatch[3] === undefined ? 0 : Number(levelMatch[3]);
    const minutes = readMinutes(levelMatch[4], number, errors);

    if (smallBlind < 1 || bigBlind < smallBlind) {
      errors.push(`Строка ${number}: большой блайнд не может быть меньше малого`);
      continue;
    }
    if (minutes === null) continue;

    levels.push({ ante, bigBlind, durationSeconds: minutes * 60, isBreak: false, smallBlind });
  }

  return errors.length > 0 ? { errors, ok: false } : { ok: true, value: levels };
}

export function formatLevelsText(levels: readonly FinalBoardLevel[]): string {
  return levels
    .map((level) => {
      const minutes = Math.round(level.durationSeconds / 60);
      if (level.isBreak) return `перерыв ${minutes}`;

      const ante = level.ante > 0 ? `/${level.ante}` : "";
      return `${level.smallBlind}/${level.bigBlind}${ante} ${minutes}`;
    })
    .join("\n");
}

/** One key per player: the same name typed with other case or spacing is the same player. */
export function playerKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru");
}

export function parsePlayersText(text: string): ParseResult<string[]> {
  const errors: string[] = [];
  const names: string[] = [];
  const seen = new Set<string>();

  for (const { line, number } of meaningfulLines(text)) {
    const name = line.replace(/\s+/g, " ");
    if (name.length > MAX_NAME_LENGTH) {
      errors.push(`Строка ${number}: имя длиннее ${MAX_NAME_LENGTH} символов`);
      continue;
    }

    const key = playerKey(name);
    if (seen.has(key)) {
      errors.push(`Строка ${number}: «${name}» уже есть в списке`);
      continue;
    }

    seen.add(key);
    names.push(name);
  }

  if (names.length > MAX_PLAYERS) errors.push(`Игроков больше ${MAX_PLAYERS}`);

  return errors.length > 0 ? { errors, ok: false } : { ok: true, value: names };
}
