import { gameTabPlan, tabOwner, type GameDay } from "@/lib/games/sheet-tabs";
import { google, type sheets_v4 } from "googleapis";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPaymentMethodLabel } from "@/lib/finance/payment-method";
import {
  buildPlayerCharge,
  getFinancePrices,
  type ChargeLine,
  type FinancePrices,
} from "@/lib/finance/player-charge";
import {
  buildClientBotProfileSheetRow,
  CLIENT_BOT_PROFILE_SHEET_HEADERS,
  formatClientBotBirthDateForSheet,
  type ClientBotProfileAnswers,
} from "@/lib/client-bot/registration";
import { readAttendanceRows, type AttendanceRow } from "@/lib/players/attendance";
import { getPersistedPlayerLabel, readStoredPlayerLabels } from "@/lib/player-labels";
import { resolvePlayerTier, TIER_TITLES } from "@/lib/players/tier";
import { readCancellationRows, type CancellationRow } from "@/lib/players/cancellations";
import { buildPtsStandingsRows, getTournamentPtsSettings, isSideBountyPoints, type PtsStandingRow } from "@/lib/pts-rating";
import { hasRegistrationNumber, REGISTRATION_NUMBERS_PER_EVENING } from "@/lib/player-registration-number";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";
import { getFinanceRoster } from "@/lib/timer/lifecycle";
import type { TournamentExtras, TournamentPlayer } from "@/lib/timer/types";

const ELIMINATION_SHEET_HEADERS = [
  "Вылетел",
  "Кто получает баунти",
  "Время вылета",
  "Ре-энтри",
  "",
  "Место",
  "Игрок",
  "PTS",
  "Кол-во баунти",
];

const MOSCOW_TIME_ZONE = "Europe/Moscow";
const MOSCOW_UTC_OFFSET_HOURS = 3;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

type MoscowDateParts = {
  day: number;
  month: number;
  year: number;
};

type BountyLogSheetRow = {
  eliminated_name: string | null;
  killers: unknown;
  players_after?: unknown;
  recorded_at: string | null;
  uses_reentry: boolean | null;
  reentry_double?: boolean | null;
};

function getMoscowDateParts(date = new Date()): MoscowDateParts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: MOSCOW_TIME_ZONE,
    year: "numeric",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);

  return {
    day: value("day"),
    month: value("month"),
    year: value("year"),
  };
}

function getSheetNameForDate(date = new Date()) {
  const { day, month } = getMoscowDateParts(date);
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`;
}

function getTodaySheetName(date = new Date()) {
  return getSheetNameForDate(date);
}

export function getMoscowDayRange(date = new Date()) {
  const { day, month, year } = getMoscowDateParts(date);
  const startMs = Date.UTC(year, month - 1, day) - MOSCOW_UTC_OFFSET_HOURS * 60 * 60 * 1000;
  const endMs = startMs + MS_PER_DAY;

  return {
    endIso: new Date(endMs).toISOString(),
    startIso: new Date(startMs).toISOString(),
  };
}

export function getEliminationSheetName(sessionStartedAt?: string | null) {
  return getTodaySheetName(sessionStartedAt ? new Date(sessionStartedAt) : new Date());
}

const TAB_FIELDS = "sheets(properties(sheetId,title),developerMetadata(metadataKey,metadataValue))";
type SheetTarget = string | GameDay;

async function gameSheet(db: SupabaseClient, tournamentId: string, start: string | null): Promise<SheetTarget> {
  if (process.env.TOURNAMENT_GAMES !== "1") return getEliminationSheetName(start);
  const { data, error } = await db.from("tournament_events").select("starts_at")
    .eq("id", tournamentId).not("game_template_id", "is", null).maybeSingle();
  if (error) throw error;
  if (!data) return getEliminationSheetName(start);
  const date = new Date(data.starts_at);
  const { startIso, endIso } = getMoscowDayRange(date);
  const day = await db.from("tournament_events").select("id,title,starts_at")
    .not("game_template_id", "is", null).gte("starts_at", startIso).lt("starts_at", endIso);
  if (day.error) throw day.error;
  return { date: getSheetNameForDate(date), id: tournamentId, games: day.data };
}

async function ensureGameTab(sheets: sheets_v4.Sheets, spreadsheetId: string, target: SheetTarget): Promise<string> {
  if (typeof target === "string") {
    await ensureSheetExists(sheets, spreadsheetId, target);
    return target;
  }
  for (let attempt = 0; ; attempt++) {
    const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: TAB_FIELDS });
    const { title, requests } = gameTabPlan(target, meta.data.sheets ?? []);
    if (!requests.length) return title;
    try {
      await withRateLimitRetry(() => sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } }));
      return title;
    } catch (error) {
      // Two desks may attempt to add the same tab. Re-read its owner before writing.
      if (attempt || (error as { code?: number }).code !== 400) throw error;
    }
  }
}

// A single game (registration + play) fits comfortably in this window, while the gap to
// the next game is typically ~a day. So a session younger than this belongs to the current
// game; an older one is a leftover from a previous game whose session was never reset.
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

// Decide whether a stored sheets-session timestamp still describes the current game. We use
// its AGE rather than the calendar day so a game that runs past midnight keeps a single date
// label (no split at 00:00), while a stale timestamp from an earlier game is ignored — the
// sheets then fall back to the real current date automatically, with no `/clearsheet` needed
// between games.
export function getEffectiveSessionStart(
  sessionStartedAt: string | null | undefined,
  now = new Date(),
): string | null {
  if (!sessionStartedAt) return null;

  const started = new Date(sessionStartedAt);
  if (Number.isNaN(started.getTime())) return null;

  const age = now.getTime() - started.getTime();
  if (age > SESSION_MAX_AGE_MS) return null;

  return sessionStartedAt;
}

function formatMoscowTime(value: string | null) {
  const date = value ? new Date(value) : new Date();
  return date.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: MOSCOW_TIME_ZONE,
  });
}

function getKillerNames(killers: unknown) {
  if (!Array.isArray(killers)) return "—";
  const names = killers
    .map((killer) => {
      if (!killer || typeof killer !== "object") return "";
      const name = (killer as { name?: unknown }).name;
      return typeof name === "string" ? name.trim() : "";
    })
    .filter(Boolean);

  return names.join(" / ") || "—";
}

export function buildEliminationSheetRows(logs: BountyLogSheetRow[]) {
  return logs.map((log) => [
    log.eliminated_name || "",
    getKillerNames(log.killers),
    formatMoscowTime(log.recorded_at),
    log.uses_reentry ? (log.reentry_double ? "Да x2" : "Да") : "",
  ]);
}

function isTournamentPlayers(value: unknown): value is TournamentPlayer[] {
  return Array.isArray(value) && value.every((item) => {
    if (!item || typeof item !== "object") return false;
    const player = item as Partial<TournamentPlayer>;
    return typeof player.id === "string" && typeof player.name === "string";
  });
}

export function getSheetStandingsPlayers(
  currentPlayers: TournamentPlayer[],
  logs: BountyLogSheetRow[],
) {
  if (currentPlayers.length > 0) return currentPlayers;

  for (let index = logs.length - 1; index >= 0; index -= 1) {
    const playersAfter = logs[index]?.players_after;
    if (isTournamentPlayers(playersAfter)) return playersAfter;
  }

  return currentPlayers;
}

export function getCurrentEliminationSheetName() {
  return getEliminationSheetName();
}

async function getAuth() {
  try {
    const credsStr = process.env.GOOGLE_SERVICE_ACCOUNT_KEY || "";
    const credentials = JSON.parse(credsStr);
    return new google.auth.GoogleAuth({
      credentials,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
  } catch (err) {
    console.error("Failed to parse GOOGLE_SERVICE_ACCOUNT_KEY", err);
    throw err;
  }
}

// Create the tab if it is missing. Costs no write request when the tab already exists, which
// is every sync after the first one of a game.
async function ensureSheetExists(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheetName: string,
) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: TAB_FIELDS });
  const existing = meta.data.sheets?.find(s => s.properties?.title === sheetName);
  if (existing && tabOwner(existing)) throw Error("Вкладка принадлежит турниру из афиши");
  if (existing) return;

  try {
    await withRateLimitRetry(() =>
      sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            {
              addSheet: { properties: { title: sheetName } },
            },
          ],
        },
      }),
    );
  } catch (error) {
    const fresh = await sheets.spreadsheets.get({ spreadsheetId, fields: TAB_FIELDS });
    const tab = fresh.data.sheets?.find(s => s.properties?.title === sheetName);
    if (!tab || tabOwner(tab)) throw error;
  }
}

async function getOrCreateSheet(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheetName: string,
  headers = ELIMINATION_SHEET_HEADERS,
) {
  await ensureSheetExists(sheets, spreadsheetId, sheetName);
  await updateSheetHeaders(sheets, spreadsheetId, sheetName, headers);
}

async function updateSheetHeaders(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheetName: string,
  headers = ELIMINATION_SHEET_HEADERS,
) {
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${sheetName}'!A1:${getSheetColumnName(headers.length)}1`,
    valueInputOption: "RAW",
    requestBody: {
      values: [headers],
    },
  });
}

function getSheetColumnName(columnNumber: number) {
  let value = Math.max(1, Math.floor(columnNumber));
  let name = "";

  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }

  return name;
}

type SheetValueRange = {
  range: string;
  values: (string | number)[][];
};

// Google Sheets allows 60 write requests per minute per user (the service account is one
// user). A full tournament sync used to cost 9 writes, so eight knockouts inside a minute
// blew the quota and the sync died mid-way — see the 2026-08-30 incident, where a burst of
// rapid eliminations left the sheet behind the database. Batching every block of a sheet
// into one values.batchUpdate per valueInputOption brings a sync down to 2 writes, and the
// blocks land atomically: no clear-then-fail window that can blank a populated sheet.
async function batchUpdateValues(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  valueInputOption: "RAW" | "USER_ENTERED",
  data: SheetValueRange[],
) {
  if (data.length === 0) return;

  await withRateLimitRetry(() =>
    sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { data, valueInputOption },
    }),
  );
}

function isRateLimitError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const status = (error as { code?: unknown; status?: unknown }).code
    ?? (error as { status?: unknown }).status;
  if (Number(status) === 429) return true;
  return String((error as { message?: unknown }).message ?? "").includes("Quota exceeded");
}

const RATE_LIMIT_RETRY_DELAYS_MS = [1500, 4000];

// The per-minute quota is a sliding window, so a burst that trips it clears within seconds.
// One or two spaced retries turn a transient 429 into a completed write instead of a sync
// that dies and silently leaves the sheet stale.
async function withRateLimitRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= RATE_LIMIT_RETRY_DELAYS_MS.length || !isRateLimitError(error)) throw error;
      console.warn(
        `Google Sheets rate-limited; retrying in ${RATE_LIMIT_RETRY_DELAYS_MS[attempt]}ms`,
      );
      await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_RETRY_DELAYS_MS[attempt]));
    }
  }
}

// Blank rows appended past the real data so a shrinking block (a cancelled elimination, a
// removed player) overwrites its own stale tail. This replaces the values.clear that used to
// precede every block write: the clear cost a request of its own and, worse, left the sheet
// wiped whenever the write that should have followed it failed.
function padRowsToClearTail(
  rows: (string | number)[][],
  columnCount: number,
  minimumRows: number,
) {
  const targetLength = Math.max(rows.length + TAIL_PADDING_ROWS, minimumRows);
  const blankRow = Array.from({ length: columnCount }, () => "");

  return [
    ...rows,
    ...Array.from({ length: Math.max(0, targetLength - rows.length) }, () => [...blankRow]),
  ];
}

// A block never shrinks by more than a handful of rows in one sync — an elimination is
// cancelled one at a time, a player is deleted one at a time. A whole-sheet reset goes
// through /clearsheet, which clears A2:P itself.
const TAIL_PADDING_ROWS = 50;

export async function appendEliminationRow(data: {
  eliminatedName: string;
  finishPlace: number | null;
  killers: { name: string; share: number }[];
  currentRound: number;
  standingsRows: PtsStandingRow[];
  isMystery?: boolean;
  usesReentry: boolean;
}) {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    console.warn("Google Sheets not configured");
    return { rowId: 0, sheetName: "" };
  }

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const sheetName = getTodaySheetName();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID;

  await getOrCreateSheet(sheets, spreadsheetId, sheetName);

  const killerNames = data.killers.map((k) => k.name).join(" / ") || "—";
  const time = new Date().toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });

  const res = await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `'${sheetName}'!A:D`,
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [
        [
          data.eliminatedName,
          killerNames,
          time,
          data.usesReentry ? "Да" : "",
        ],
      ],
    },
  });

  const updatedRange = res.data.updates?.updatedRange || "";
  const match = updatedRange.match(/!A(\d+):/);
  const rowId = match ? parseInt(match[1]) : 0;

  await updatePtsStandingsRows(sheets, spreadsheetId, sheetName, data.standingsRows, data.isMystery ? "mystery" : "standard");

  return { rowId, sheetName };
}

export async function appendClientBotProfileRow(data: {
  answers: ClientBotProfileAnswers;
  submittedAt?: Date;
  /** Empty for a player who signed in on the web and has no Telegram account. */
  telegramId: number | null;
  username: string | null;
}) {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    console.warn("Google Sheets not configured");
    return { sheetName: "анкеты" };
  }

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const sheetName = "анкеты";
  const spreadsheetId = process.env.GOOGLE_SHEET_ID;

  await getOrCreateSheet(
    sheets,
    spreadsheetId,
    sheetName,
    CLIENT_BOT_PROFILE_SHEET_HEADERS,
  );

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `'${sheetName}'!A:${getSheetColumnName(CLIENT_BOT_PROFILE_SHEET_HEADERS.length)}`,
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [
        buildClientBotProfileSheetRow({
          answers: data.answers,
          submittedAt: data.submittedAt ?? new Date(),
          telegramId: data.telegramId,
          username: data.username,
        }),
      ],
    },
  });

  return { sheetName };
}

const PROFILE_SHEET_NAME = "анкеты";
// 0-based column indexes into the "анкеты" sheet (CLIENT_BOT_PROFILE_SHEET_HEADERS):
// C — Telegram ID, E — Игровой никнейм, G — Дата рождения, J — Согласие на уведомления.
const PROFILE_TELEGRAM_ID_COLUMN_INDEX = 2;
const PROFILE_NICKNAME_COLUMN_INDEX = 4;
const PROFILE_BIRTH_DATE_COLUMN_INDEX = 6;
const PROFILE_NOTIFICATIONS_COLUMN_INDEX = 9;

type ProfileSheetOwner = { oldName: string; telegramId: number | null };

/**
 * The rows of the "анкеты" sheet that belong to a player who changed nickname: theirs by
 * Telegram ID, or by the old nickname when the row carries no Telegram ID — the web
 * questionnaires and the old paper ones. A row under the old nickname with somebody
 * else's Telegram ID is somebody else's. Row 0 is the header. Pure, for the tests.
 */
export function pickProfileSheetRowsToRename(grid: string[][], owner: ProfileSheetOwner) {
  const oldKey = buildNicknameKey(owner.oldName);
  const ownTelegramId = owner.telegramId === null ? "" : String(owner.telegramId);
  const rows: number[] = [];

  grid.forEach((row, index) => {
    if (index === 0) return;

    const rowTelegramId = String(row[PROFILE_TELEGRAM_ID_COLUMN_INDEX] ?? "").trim();
    const rowKey = buildNicknameKey(String(row[PROFILE_NICKNAME_COLUMN_INDEX] ?? ""));
    const ownByTelegram = ownTelegramId !== "" && rowTelegramId === ownTelegramId;
    const ownByNickname = oldKey !== "" && rowKey === oldKey && rowTelegramId === "";

    if (ownByTelegram || ownByNickname) rows.push(index);
  });

  return rows;
}

/**
 * Writes a player's new nickname into their rows of the "анкеты" sheet, so the club's
 * paper copy names them the way the app does. One read and one write; a player with no
 * row there costs only the read.
 */
export async function renameInClientBotProfileSheet(
  owner: ProfileSheetOwner & { newName: string },
): Promise<{ renamed: number }> {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    console.warn("Google Sheets not configured");
    return { renamed: 0 };
  }

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const spreadsheetId = process.env.GOOGLE_SHEET_ID;
  const nicknameColumn = getSheetColumnName(PROFILE_NICKNAME_COLUMN_INDEX + 1);

  // Unformatted, so a Telegram ID stored as a number reads as its digits.
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${PROFILE_SHEET_NAME}'!A1:${nicknameColumn}`,
    valueRenderOption: "UNFORMATTED_VALUE",
  });
  const grid = ((res.data.values ?? []) as unknown[][]).map((row) =>
    row.map((cell) => String(cell ?? "")),
  );

  const rows = pickProfileSheetRowsToRename(grid, owner);
  if (rows.length === 0) return { renamed: 0 };

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      // Stored as typed: a nickname that starts with "=" stays a nickname, not a formula.
      valueInputOption: "RAW",
      data: rows.map((index) => ({
        range: `'${PROFILE_SHEET_NAME}'!${nicknameColumn}${index + 1}`,
        values: [[owner.newName]],
      })),
    },
  });

  return { renamed: rows.length };
}

/**
 * The rows of the "анкеты" sheet filled in under this Telegram ID — a player who sent
 * the questionnaire twice has two. Row 0 is the header. Pure, for the tests.
 */
export function pickProfileSheetRowsOfTelegramId(grid: string[][], telegramId: number) {
  const own = String(telegramId);
  const rows: number[] = [];

  grid.forEach((row, index) => {
    if (index === 0) return;
    if (String(row[PROFILE_TELEGRAM_ID_COLUMN_INDEX] ?? "").trim() === own) rows.push(index);
  });

  return rows;
}

/**
 * Writes a player's new answer about notifications into their rows of the "анкеты"
 * sheet, worded the way the questionnaire writes it, so the club's copy agrees with what
 * the bot does. Only rows that carry the player's Telegram ID: a row without one cannot
 * be told apart from a namesake's.
 */
export async function setNotificationsInClientBotProfileSheet(owner: {
  enabled: boolean;
  telegramId: number;
}): Promise<{ updated: number }> {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    console.warn("Google Sheets not configured");
    return { updated: 0 };
  }

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const spreadsheetId = process.env.GOOGLE_SHEET_ID;
  const telegramIdColumn = getSheetColumnName(PROFILE_TELEGRAM_ID_COLUMN_INDEX + 1);
  const notificationsColumn = getSheetColumnName(PROFILE_NOTIFICATIONS_COLUMN_INDEX + 1);

  // Unformatted, so a Telegram ID stored as a number reads as its digits.
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${PROFILE_SHEET_NAME}'!A1:${telegramIdColumn}`,
    valueRenderOption: "UNFORMATTED_VALUE",
  });
  const grid = ((res.data.values ?? []) as unknown[][]).map((row) =>
    row.map((cell) => String(cell ?? "")),
  );

  const rows = pickProfileSheetRowsOfTelegramId(grid, owner.telegramId);
  if (rows.length === 0) return { updated: 0 };

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "RAW",
      data: rows.map((index) => ({
        range: `'${PROFILE_SHEET_NAME}'!${notificationsColumn}${index + 1}`,
        values: [[owner.enabled ? "Да" : "Нет"]],
      })),
    },
  });

  return { updated: rows.length };
}

// Game nicknames of players whose birthday is today (Moscow). Matches day+month only — the
// year is ignored. The stored date is re-normalized to ДД.ММ so a legacy/manual value
// («5.7», «5 июля») still matches. Duplicate questionnaires collapse by nickname (case-
// insensitive). Row 0 is the header and is skipped. Pure: no I/O, so it is unit-testable.
export function pickTodayBirthdayNicknames(grid: string[][], date = new Date()): string[] {
  const { day, month } = getMoscowDateParts(date);
  const today = `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}`;

  const seen = new Set<string>();
  const nicknames: string[] = [];

  for (let row = 1; row < grid.length; row += 1) {
    const birthDate = String(grid[row]?.[PROFILE_BIRTH_DATE_COLUMN_INDEX] ?? "").trim();
    if (!birthDate) continue;
    if (formatClientBotBirthDateForSheet(birthDate) !== today) continue;

    const nickname = String(grid[row]?.[PROFILE_NICKNAME_COLUMN_INDEX] ?? "").trim();
    if (!nickname) continue;

    const key = nickname.toLocaleLowerCase("ru-RU");
    if (seen.has(key)) continue;
    seen.add(key);
    nicknames.push(nickname);
  }

  return nicknames;
}

// How far ahead the /birthday digest looks by default.
export const UPCOMING_BIRTHDAY_DAYS = 30;

export type UpcomingBirthday = {
  // 0 = today, 1 = tomorrow.
  daysUntil: number;
  // ДД.ММ, the way the digest prints it.
  date: string;
  nickname: string;
};

// Birthdays coming up within `days` days (Moscow), today included, nearest first. The year
// is ignored: a date that already passed this year counts as next year's. A 29.02 birthday
// falls on 01.03 in a non-leap year, which is how JS rolls the date over. Pure: no I/O.
export function pickUpcomingBirthdays(
  grid: string[][],
  options: { date?: Date; days?: number } = {},
): UpcomingBirthday[] {
  const days = Math.max(0, Number(options.days ?? UPCOMING_BIRTHDAY_DAYS));
  const { day, month, year } = getMoscowDateParts(options.date ?? new Date());
  const todayMs = Date.UTC(year, month - 1, day);
  const found: UpcomingBirthday[] = [];

  for (let row = 1; row < grid.length; row += 1) {
    const birthDate = String(grid[row]?.[PROFILE_BIRTH_DATE_COLUMN_INDEX] ?? "").trim();
    if (!birthDate) continue;

    const normalized = formatClientBotBirthDateForSheet(birthDate);
    const parts = normalized.match(/^(\d{2})\.(\d{2})$/);
    if (!parts) continue;

    const nickname = String(grid[row]?.[PROFILE_NICKNAME_COLUMN_INDEX] ?? "").trim();
    if (!nickname) continue;

    const birthDay = Number(parts[1]);
    const birthMonth = Number(parts[2]);
    const thisYearMs = Date.UTC(year, birthMonth - 1, birthDay);
    const nextMs = thisYearMs < todayMs ? Date.UTC(year + 1, birthMonth - 1, birthDay) : thisYearMs;
    const daysUntil = Math.round((nextMs - todayMs) / MS_PER_DAY);
    if (daysUntil > days) continue;

    found.push({ date: normalized, daysUntil, nickname });
  }

  const seen = new Set<string>();

  // Sort first, then de-duplicate: a nickname with two questionnaires keeps the nearest date.
  return found
    .sort((a, b) => a.daysUntil - b.daysUntil || a.nickname.localeCompare(b.nickname, "ru-RU"))
    .filter((birthday) => {
      const key = birthday.nickname.toLocaleLowerCase("ru-RU");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

// Read the "анкеты" sheet as a string matrix. Returns [] when Sheets is not configured,
// matching the rest of this module's best-effort behavior.
async function readProfileGrid(): Promise<string[][]> {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    console.warn("Google Sheets not configured");
    return [];
  }

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: process.env.GOOGLE_SHEET_ID,
    range: `'${PROFILE_SHEET_NAME}'!A1:K`,
  });

  return ((res.data.values ?? []) as unknown[][]).map((row) => row.map((cell) => String(cell ?? "")));
}

/** The whole questionnaire sheet, for the one-off that carries it into the accounts. */
export async function readClientBotProfileSheet(): Promise<string[][]> {
  return readProfileGrid();
}

export async function getTodayBirthdayNicknames(date = new Date()): Promise<string[]> {
  return pickTodayBirthdayNicknames(await readProfileGrid(), date);
}

// The /birthday digest in the admin bot.
export async function getUpcomingBirthdays(
  options: { date?: Date; days?: number } = {},
): Promise<UpcomingBirthday[]> {
  return pickUpcomingBirthdays(await readProfileGrid(), options);
}

// Counters render as a blank cell (not 0) when the player never did the action.
function blankIfZero(value: number): string | number {
  return Number.isFinite(value) && value > 0 ? value : "";
}

// Blank means nothing was bought. Something bought for nothing — the venue's owner plays
// on the house — is written as 0, so the row does not read as if he never re-entered.
function sumIfBought(line: ChargeLine): string | number {
  return line.count > 0 ? line.sum : "";
}

// ---------------------------------------------------------------------------
// "Посещения": how many evenings each player of the club has behind them — one tab kept
// next to the questionnaire, so the desk can see the whole club at a glance.
//
// Recomputed from the database and rewritten whole, never incremented. An increment is
// lost for good the one time a write fails and counted twice the one time it runs twice;
// a recount is right however often it runs, and a single successful sync repairs a tab
// that fell behind.
//
// The status column follows from the same recount: a player crosses a threshold only when
// an evening ends, which is when the tab is rewritten. A tier label given or taken in the
// admin bot (a champion) rewrites it on the spot.
// ---------------------------------------------------------------------------

const ATTENDANCE_SHEET_NAME = "посещения";
const ATTENDANCE_SHEET_HEADERS = ["Игрок", "Посещений", "Первая игра", "Последняя игра", "Статус"];

/**
 * The status the app shows beside the player's name: a tier label the desk gave (that is
 * how a champion is crowned) wins over the count of evenings. Blank below member.
 */
function formatAttendanceStatus(row: AttendanceRow, playerLabels: Record<string, string> | null) {
  const tier = resolvePlayerTier({
    games: row.visits,
    label: getPersistedPlayerLabel(playerLabels, row.player),
  });

  return tier ? TIER_TITLES[tier] : "";
}

export function buildAttendanceSheetGrid(
  rows: AttendanceRow[],
  playerLabels: Record<string, string> | null = null,
): (string | number)[][] {
  return [
    ATTENDANCE_SHEET_HEADERS,
    ...padRowsToClearTail(
      rows.map((row) => [
        row.player,
        row.visits,
        row.firstGame,
        row.lastGame,
        formatAttendanceStatus(row, playerLabels),
      ]),
      ATTENDANCE_SHEET_HEADERS.length,
      0,
    ),
  ];
}

/**
 * Create the tab if it is missing, directly after "анкеты" — where the club asked for it.
 * The position is only ever set at creation: a tab someone has already moved by hand stays
 * where they put it.
 */
async function ensureAttendanceSheetExists(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const tabs = meta.data.sheets ?? [];

  if (tabs.some((tab) => tab.properties?.title === ATTENDANCE_SHEET_NAME)) return;

  const profileIndex = tabs.find(
    (tab) => tab.properties?.title === PROFILE_SHEET_NAME,
  )?.properties?.index;

  try {
    await withRateLimitRetry(() =>
      sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            {
              addSheet: {
                properties: {
                  title: ATTENDANCE_SHEET_NAME,
                  // No questionnaire tab (a fresh spreadsheet): let Sheets append it.
                  ...(typeof profileIndex === "number" ? { index: profileIndex + 1 } : {}),
                },
              },
            },
          ],
        },
      }),
    );
  } catch {
    console.log("Attendance sheet creation race condition handled");
  }
}

/** How many players the tab lists today. */
async function countAttendanceSheetPlayers(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
) {
  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${ATTENDANCE_SHEET_NAME}'!A2:A`,
  });

  return ((existing.data.values ?? []) as unknown[][]).filter(
    (row) => String(row[0] ?? "").trim().length > 0,
  ).length;
}

export type AttendanceSyncResult = {
  playerCount: number;
  sheetName: string;
  /** Why nothing was written, when nothing was. */
  skipped: string | null;
};

/**
 * Rewrites the attendance tab from the database. One write, called once a game is over —
 * never during play, where the club's sixty writes a minute are already spoken for.
 *
 * The list of players can only grow, so a count that came back smaller than what the tab
 * already holds means the read was short, not that the club shrank: the write is refused
 * rather than allowed to blank a populated tab, which is the failure that cost one of the
 * club's tabs its history on 2026-06-07.
 */
export async function syncAttendanceSheet(
  supabase: SupabaseClient,
): Promise<AttendanceSyncResult | null> {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return null;

  const spreadsheetId = process.env.GOOGLE_SHEET_ID;
  const [rows, playerLabels] = await Promise.all([
    readAttendanceRows(supabase),
    readStoredPlayerLabels(supabase),
  ]);

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });

  await ensureAttendanceSheetExists(sheets, spreadsheetId);

  const storedPlayers = await countAttendanceSheetPlayers(sheets, spreadsheetId);
  if (rows.length < storedPlayers) {
    return {
      playerCount: rows.length,
      sheetName: ATTENDANCE_SHEET_NAME,
      skipped: `в листе ${storedPlayers} игроков, а посчитали ${rows.length} — лист не тронут`,
    };
  }

  const values = buildAttendanceSheetGrid(rows, playerLabels);

  await withRateLimitRetry(() =>
    sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${ATTENDANCE_SHEET_NAME}'!A1:${getSheetColumnName(ATTENDANCE_SHEET_HEADERS.length)}${values.length}`,
      valueInputOption: "RAW",
      requestBody: { values },
    }),
  );

  return { playerCount: rows.length, sheetName: ATTENDANCE_SHEET_NAME, skipped: null };
}

// ---------------------------------------------------------------------------
// "Отмены": who signs up and then drops out, and how often. The club reads it to decide
// who to bar from signing up for a week — the seats they hold and give back late are
// seats the waiting list never gets.
// ---------------------------------------------------------------------------

const CANCELLATIONS_SHEET_NAME = "отмены";
const CANCELLATIONS_SHEET_HEADERS = ["Игрок", "Отмен", "Последняя отмена"];

/** The day as the club writes it down; the hour is nobody's business here. */
function formatCancellationDay(iso: string) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";

  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    timeZone: MOSCOW_TIME_ZONE,
    year: "numeric",
  }).format(date);
}

export function buildCancellationsSheetGrid(rows: CancellationRow[]): (string | number)[][] {
  return [
    CANCELLATIONS_SHEET_HEADERS,
    ...padRowsToClearTail(
      rows.map((row) => [row.player, row.cancellations, formatCancellationDay(row.lastCancelledAt)]),
      CANCELLATIONS_SHEET_HEADERS.length,
      0,
    ),
  ];
}

/**
 * Rewrites the cancellations tab from the database.
 *
 * Rewritten the moment a player gives a ticket back — the club decides bans from this
 * list and wants it current, and cancellations are rare enough that their one write each
 * never troubles the quota — and again beside the attendance tab at the finish and on
 * /visits, which heal a write that failed.
 *
 * Unlike attendance this one may legitimately shrink — a ban served and forgiven does
 * not erase history, but a cancellation can be struck off by hand — so no count check
 * guards it; the tab is the database's to own.
 */
export async function syncCancellationsSheet(
  supabase: SupabaseClient,
): Promise<AttendanceSyncResult | null> {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return null;

  const spreadsheetId = process.env.GOOGLE_SHEET_ID;
  const rows = await readCancellationRows(supabase);

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });

  await ensureSheetExists(sheets, spreadsheetId, CANCELLATIONS_SHEET_NAME);

  const values = buildCancellationsSheetGrid(rows);

  await withRateLimitRetry(() =>
    sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${CANCELLATIONS_SHEET_NAME}'!A1:${getSheetColumnName(CANCELLATIONS_SHEET_HEADERS.length)}${values.length}`,
      valueInputOption: "RAW",
      requestBody: { values },
    }),
  );

  return { playerCount: rows.length, sheetName: CANCELLATIONS_SHEET_NAME, skipped: null };
}

export function buildPlayerOrderRows(players: TournamentPlayer[]): (string | number)[][] {
  return players
    .filter(hasRegistrationNumber)
    .sort((a, b) => Number(a.registrationNumber) - Number(b.registrationNumber))
    .map((player) => {
      const doubleRebuys = Math.max(0, Number(player.doubleRebuys) || 0);
      // `rebuys` counts every re-entry including double ones; the sheet reports them
      // separately, so the "Ребаи" column is single re-entries only.
      const singleRebuys = Math.max(0, (Number(player.rebuys) || 0) - doubleRebuys);

      return [
        Number(player.registrationNumber),
        player.name || "",
        blankIfZero(Number(player.addons) || 0),
        blankIfZero(singleRebuys),
        blankIfZero(doubleRebuys),
      ];
    });
}

function buildPlayerOrderBlock(
  sheetName: string,
  players: TournamentPlayer[],
  bountyType: string,
): SheetValueRange {
  // In mystery / dealer modes the standings block is one column wider (F:J), so the order
  // block shifts right to L:P to keep an empty spacer column between the two. Standard mode
  // keeps K:O (standings end at I, J is the spacer).
  const [firstColumn, lastColumn] = isSideBountyPoints(bountyType) ? ["L", "P"] : ["K", "O"];
  const orderRows = padRowsToClearTail(buildPlayerOrderRows(players), 5, 0);

  return {
    range: `'${sheetName}'!${firstColumn}1:${lastColumn}${orderRows.length + 1}`,
    values: [["№", "Игрок", "Аддоны", "Ребаи", "Двойной ребай"], ...orderRows],
  };
}

function buildPtsStandingsBlock(
  sheetName: string,
  rows: PtsStandingRow[],
  bountyType: string,
): SheetValueRange {
  const paddedRows = Array.from({ length: REGISTRATION_NUMBERS_PER_EVENING }, (_, index) => {
    return (
      rows[index] ?? { bountyCount: null, mysteryPoints: null, place: index + 1, playerName: "", points: null }
    );
  });

  // In Mystery / Dealer Revenge modes the fourth column reports each player's side points
  // (mystery prizes / dealer-knockout points — both live in the mysteryPoints field) instead
  // of the knockout count, and PTS (column H) stays place-points-only — the two are never
  // summed. A fifth column (J) then reports the knockout count itself (in bounty shares: a
  // split knockout is 0.5 per killer; knockouts into a re-entry count too), because a real
  // knockout can be worth 0 side points and would otherwise be invisible. Standard bounty
  // mode stays exactly as before: four columns, column J untouched.
  const isWide = isSideBountyPoints(bountyType);
  const headers = isWide
    ? [
      "Место",
      "Игрок",
      "PTS",
      bountyType === "dealer"
        ? "Очки за дилера"
        : bountyType === "wanted"
          ? "Wanted PTS"
          : bountyType === "progressive"
            ? "Очки за баунти"
            : "Mystery-Points",
      "Кол-во выбиваний",
    ]
    : ["Место", "Игрок", "PTS", "Кол-во баунти"];

  return {
    range: `'${sheetName}'!F1:${isWide ? "J" : "I"}${paddedRows.length + 1}`,
    values: [
      headers,
      ...paddedRows.map((row) => [
        row.place,
        row.playerName || "",
        row.points ?? "",
        (isWide ? row.mysteryPoints : row.bountyCount) ?? "",
        ...(isWide ? [row.bountyCount ?? ""] : []),
      ]),
    ],
  };
}

// Kept for appendEliminationRow, the legacy single-row path that writes this block on its
// own rather than as part of a batched full sync.
async function updatePtsStandingsRows(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheetName: string,
  rows: PtsStandingRow[],
  bountyType: string,
) {
  const block = buildPtsStandingsBlock(sheetName, rows, bountyType);

  await withRateLimitRetry(() =>
    sheets.spreadsheets.values.update({
      spreadsheetId,
      range: block.range,
      valueInputOption: "RAW",
      requestBody: { values: block.values },
    }),
  );
}

// The elimination list (A:D). USER_ENTERED so the "Время вылета" column stays a real time
// value rather than text, which is why this block is batched separately from the RAW ones.
function buildEliminationBlock(
  sheetName: string,
  rows: (string | number)[][],
): SheetValueRange {
  const padded = padRowsToClearTail(rows, 4, 0);

  return {
    range: `'${sheetName}'!A2:D${padded.length + 1}`,
    values: padded,
  };
}


// ---------------------------------------------------------------------------
// Finance sheet: a separate spreadsheet (GOOGLE_FINANCE_SHEET_ID) with one tab per game
// date, listing what every player owes for the evening and the totals per category.
// ---------------------------------------------------------------------------

const FINANCE_SHEET_HEADERS = [
  "№",
  "Игрок",
  "Билет, ₽",
  "Ре-энтри, шт",
  "Ре-энтри, ₽",
  "Двойной, шт",
  "Двойной, ₽",
  "Аддоны, шт",
  "Аддоны, ₽",
  "Итого, ₽",
  "Оплатил",
  "Статус",
  "Способ оплаты",
];

const FINANCE_TOTALS_LABEL = "ИТОГО";

export { getFinancePrices };
export type { FinancePrices };

export function buildFinanceSheetRows(
  players: TournamentPlayer[],
  prices: FinancePrices,
): (string | number)[][] {
  const rows = players
    // Only the players the evening actually saw. A sign-up is not a ticket: somebody who
    // asked for a seat and never came owes the club nothing, and their row made the desk
    // settle up against a total that counted them. The number is handed out at the door
    // with the ticket, so holding one is what says a player was here.
    .filter(hasRegistrationNumber)
    .sort((a, b) => Number(a.registrationNumber) - Number(b.registrationNumber))
    .map((player) => {
      // The same sum the admin reads off the card at the door — one calculation, so the
      // sheet and the desk can never disagree.
      const charge = buildPlayerCharge(player, prices);

      return [
        Number(player.registrationNumber),
        player.name || "",
        charge.ticket.free ? "" : charge.ticket.sum,
        blankIfZero(charge.reentries.count),
        sumIfBought(charge.reentries),
        blankIfZero(charge.doubleReentries.count),
        sumIfBought(charge.doubleReentries),
        blankIfZero(charge.addons.count),
        sumIfBought(charge.addons),
        charge.total,
        // What the admin ticked at the desk, so the sheet and the room agree.
        player.paid ? "Да" : "Нет",
        // The status the player was priced by, which is why their bullets cost less.
        charge.tier ? TIER_TITLES[charge.tier] : "",
        player.paid ? getPaymentMethodLabel(player.paymentMethod) : "",
      ];
    });

  if (rows.length === 0) return rows;

  const sumColumn = (index: number) =>
    rows.reduce((total, row) => total + (Number(row[index]) || 0), 0);

  return [
    ...rows,
    [
      "",
      FINANCE_TOTALS_LABEL,
      sumColumn(2),
      sumColumn(3),
      sumColumn(4),
      sumColumn(5),
      sumColumn(6),
      sumColumn(7),
      sumColumn(8),
      sumColumn(9),
      // How much of the evening is settled, so the total says what is still owed.
      `${rows.filter((row) => row[10] === "Да").length} из ${rows.length}`,
      "",
      "",
    ],
  ];
}

export function buildFinanceSheetGrid(
  players: TournamentPlayer[],
  prices: FinancePrices,
): (string | number)[][] {
  return [
    FINANCE_SHEET_HEADERS,
    ...padRowsToClearTail(buildFinanceSheetRows(players, prices), FINANCE_SHEET_HEADERS.length, 0),
  ];
}

// Writes the whole finance tab in a single request. Failures here must never break the
// main sync, so the caller swallows them — the money is recomputed from scratch on the
// next sync anyway.
export async function syncFinanceSheet(
  target: SheetTarget,
  players: TournamentPlayer[],
  settings: TournamentExtras["settings"],
) {
  const spreadsheetId = process.env.GOOGLE_FINANCE_SHEET_ID;
  if (!spreadsheetId || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return null;

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const sheetName = await ensureGameTab(sheets, spreadsheetId, target);

  const values = buildFinanceSheetGrid(players, getFinancePrices(settings));

  await withRateLimitRetry(() =>
    sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${sheetName}'!A1:${getSheetColumnName(FINANCE_SHEET_HEADERS.length)}${values.length}`,
      valueInputOption: "RAW",
      requestBody: { values },
    }),
  );

  return { playerCount: players.length, sheetName };
}

/**
 * Rewrites the money tab alone.
 *
 * Ticking a player off as paid changes nothing on the tournament sheet, so the desk
 * pays for one write instead of the four a full sync costs — the admin marks a whole
 * room off at the break, and the club's quota is sixty writes a minute.
 *
 * Once the game is over the roster is wiped and the desk ticks players off in its copy,
 * so that copy is what the money tab is written from.
 */
export async function syncFinanceSheetForTournament(
  supabase: SupabaseClient,
  tournamentId: string,
) {
  if (!process.env.GOOGLE_FINANCE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return null;

  const { data } = await supabase
    .from("tournament_extras")
    .select("data")
    .eq("tournament_id", tournamentId)
    .maybeSingle();

  const extras = mergeTournamentExtras(data?.data);
  const sessionStartedAt = getEffectiveSessionStart(extras.settings.sheetsSessionStartedAt);
  const players = getFinanceRoster(extras, sessionStartedAt);
  if (!players) return null;

  return syncFinanceSheet(await gameSheet(supabase, tournamentId, sessionStartedAt), players, extras.settings);
}

/** The finance tab's "Оплатил" cell for one evening of one player. */
export type FinancePaymentMark = { gameStartedAt: string; playerName: string; status: string };

/**
 * Writes a late payment into the evening's money tab.
 *
 * The tab of a past game is no longer rewritten from its roster, so the "Оплатил" cell
 * of the player's row is the one thing touched: one read to find the rows and one write
 * for all of them, whatever the number of evenings the payment closed.
 */
export async function markFinancePayments(marks: FinancePaymentMark[], db?: SupabaseClient) {
  const spreadsheetId = process.env.GOOGLE_FINANCE_SHEET_ID;
  if (!spreadsheetId || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY || marks.length === 0) return null;

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: TAB_FIELDS });
  const tabs = meta.data.sheets ?? [];

  const byTab = new Map<string, FinancePaymentMark[]>();
  for (const mark of marks) {
    let id: string | undefined;
    if (process.env.TOURNAMENT_GAMES === "1") {
      if (!db) throw Error("Для оплаты нужен идентификатор игры");
      const { data, error } = await db.from("game_runs").select("game_id").eq("started_at", mark.gameStartedAt).maybeSingle();
      if (error) throw error;
      id = data?.game_id;
    }
    const legacy = getEliminationSheetName(mark.gameStartedAt);
    const tab = tabs.find(sheet => {
      const owner = tabOwner(sheet);
      if (owner) return owner === id;
      const title = sheet.properties?.title;
      return id ? title?.endsWith(" · " + id) : title === legacy;
    })?.properties?.title;
    if (!tab) continue;
    byTab.set(tab, [...(byTab.get(tab) ?? []), mark]);
  }
  if (byTab.size === 0) return { marked: 0 };

  const tabNames = [...byTab.keys()];
  const names = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: tabNames.map((tab) => `'${tab.replaceAll("'", "''")}'!B:B`),
  });

  const paidColumn = getSheetColumnName(FINANCE_SHEET_HEADERS.indexOf("Оплатил") + 1);
  const data: SheetValueRange[] = [];

  names.data.valueRanges?.forEach((range, index) => {
    const tab = tabNames[index];
    const column = (range.values ?? []).map((row) => buildNicknameKey(String(row[0] ?? "")));

    for (const mark of byTab.get(tab) ?? []) {
      // Row 1 is the header; the totals row is never a player's name.
      const row = column.indexOf(buildNicknameKey(mark.playerName));
      if (row < 1) continue;
      data.push({ range: `'${tab.replaceAll("'", "''")}'!${paidColumn}${row + 1}`, values: [[mark.status]] });
    }
  });

  await batchUpdateValues(sheets, spreadsheetId, "RAW", data);
  return { marked: data.length };
}

// ---------------------------------------------------------------------------
// "Проходки": the club's ledger of the passes players win — one tab in the finance
// spreadsheet, a line per prize, so the owner can see who won a pass and where.
// ---------------------------------------------------------------------------

const FREE_ENTRY_SHEET_NAME = "Проходки";
const FREE_ENTRY_SHEET_HEADERS = ["Дата", "Игрок", "За что", "Проходка", "Сколько"];
const FREE_ENTRY_BALANCE_SHEET_NAME = "Баланс проходок";
const FREE_ENTRY_BALANCE_HEADERS = ["Ник", "Кол-во проходок"];

/** Replaces the balance snapshot with the current unspent passes from player profiles. */
export async function syncFreeEntryBalanceSheet(supabase: SupabaseClient) {
  const spreadsheetId = process.env.GOOGLE_FINANCE_SHEET_ID;
  if (!spreadsheetId || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return;

  const balances: [string, number][] = [];
  const pageSize = 1000;
  const nowIso = new Date().toISOString();
  const activeCountsByAccount = new Map<string, number>();
  let usedPassesTable = true;

  try {
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("player_passes")
        .select("account_id")
        .eq("status", "active")
        .gt("expires_at", nowIso)
        .order("id")
        .range(offset, offset + pageSize - 1);

      if (error || !Array.isArray(data)) {
        usedPassesTable = false;
        break;
      }

      for (const row of data) {
        const accountId = String((row as { account_id?: unknown }).account_id ?? "");
        if (accountId) {
          activeCountsByAccount.set(accountId, (activeCountsByAccount.get(accountId) ?? 0) + 1);
        }
      }

      if (data.length < pageSize) break;
    }
  } catch {
    usedPassesTable = false;
  }

  if (usedPassesTable) {
    const accountIds = Array.from(activeCountsByAccount.keys());
    for (let offset = 0; offset < accountIds.length; offset += pageSize) {
      const batch = accountIds.slice(offset, offset + pageSize);
      const { data, error } = await supabase
        .from("client_bot_users")
        .select("id, display_name")
        .in("id", batch);
      if (error) throw error;

      for (const account of data ?? []) {
        const nickname = account.display_name?.trim();
        const count = activeCountsByAccount.get(String(account.id)) ?? 0;
        if (nickname && count > 0) balances.push([nickname, count]);
      }
    }
  } else {
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("client_bot_users")
        .select("display_name, free_entries")
        .gt("free_entries", 0)
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (error) throw error;

      for (const account of data) {
        const nickname = account.display_name?.trim();
        if (nickname) balances.push([nickname, account.free_entries]);
      }

      if (data.length < pageSize) break;
    }
  }
  balances.sort(([leftName, leftBalance], [rightName, rightBalance]) =>
    rightBalance - leftBalance || leftName.localeCompare(rightName, "ru"),
  );

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const findBalanceTab = async () => {
    const meta = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "sheets(properties(sheetId,title,gridProperties(rowCount)))",
    });
    return meta.data.sheets?.find((sheet) => sheet.properties?.title === FREE_ENTRY_BALANCE_SHEET_NAME)
      ?.properties;
  };
  let tab = await findBalanceTab();
  if (!tab) {
    await ensureSheetExists(sheets, spreadsheetId, FREE_ENTRY_BALANCE_SHEET_NAME);
    tab = await findBalanceTab();
  }
  const sheetId = tab?.sheetId;
  const currentRowCount = tab?.gridProperties?.rowCount;
  if (sheetId == null || currentRowCount == null) throw new Error("Missing pass balance tab");

  const rows = [FREE_ENTRY_BALANCE_HEADERS, ...balances].map(([nickname, balance]) => ({
    values: [
      { userEnteredValue: { stringValue: nickname } },
      {
        userEnteredValue: typeof balance === "number"
          ? { numberValue: balance }
          : { stringValue: balance },
      },
    ],
  }));
  const rowCount = Math.max(currentRowCount, rows.length);
  const requests: sheets_v4.Schema$Request[] = [];
  if (rowCount > currentRowCount) {
    requests.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { rowCount } },
        fields: "gridProperties.rowCount",
      },
    });
  }
  // The portion of the range without row data is cleared by Sheets in the same write.
  requests.push({
    updateCells: {
      range: { sheetId, startRowIndex: 0, endRowIndex: rowCount, startColumnIndex: 0, endColumnIndex: 2 },
      rows,
      fields: "userEnteredValue",
    },
  });
  await withRateLimitRetry(() => sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } }));
}

/** The ways a player wins a pass; passes the owner hands out by name are not events. */
export type FreeEntrySource = "mystery" | "raffle" | "win";

const FREE_ENTRY_SOURCE_LABELS: Record<FreeEntrySource, string> = {
  mystery: "Мистери баунти",
  raffle: "Розыгрыш",
  win: "Победа в турнире",
};

export type FreeEntryGrant = {
  /** -1 when a knockout is undone and the pass it paid goes back. */
  count: number;
  nickname: string;
  source: FreeEntrySource;
};

export function buildFreeEntryGrantRow(
  grant: FreeEntryGrant,
  date = new Date(),
): (string | number)[] {
  const { day, month, year } = getMoscowDateParts(date);

  return [
    `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${year}`,
    grant.nickname,
    FREE_ENTRY_SOURCE_LABELS[grant.source],
    // The ledger keeps its column of the pass's kind, so the rows written before 19.10.2026
    // line up with the new ones: there is one kind of pass now.
    "Обычная",
    grant.count,
  ];
}

/**
 * Writes one line of the ledger.
 *
 * The pass itself already lives in the player's profile, so a Sheets failure here must
 * never undo a grant: the caller logs and carries on.
 */
export async function appendFreeEntryGrant(grant: FreeEntryGrant, date = new Date()) {
  const spreadsheetId = process.env.GOOGLE_FINANCE_SHEET_ID;
  if (!spreadsheetId || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return null;

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  await getOrCreateSheet(sheets, spreadsheetId, FREE_ENTRY_SHEET_NAME, FREE_ENTRY_SHEET_HEADERS);

  await withRateLimitRetry(() =>
    sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `'${FREE_ENTRY_SHEET_NAME}'!A:${getSheetColumnName(FREE_ENTRY_SHEET_HEADERS.length)}`,
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: [buildFreeEntryGrantRow(grant, date)] },
    }),
  );

  return { sheetName: FREE_ENTRY_SHEET_NAME };
}

export type TournamentSheetSyncResult = {
  eliminationCount: number;
  sheetName: string;
  standingsCount: number;
};

export async function syncTournamentToSheets(
  supabase: SupabaseClient,
  tournamentId: string,
): Promise<TournamentSheetSyncResult | null> {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return null;

  const { data } = await supabase
    .from("tournament_extras")
    .select("data")
    .eq("tournament_id", tournamentId)
    .maybeSingle();
  const extras = mergeTournamentExtras(data?.data);
  const sessionStartedAt = getEffectiveSessionStart(extras.settings.sheetsSessionStartedAt);
  const fallbackDayRange = getMoscowDayRange();
  const logStartIso = sessionStartedAt ?? fallbackDayRange.startIso;
  let logsQuery = supabase
    .from("bounty_log")
    .select("eliminated_name, killers, players_after, recorded_at, uses_reentry, reentry_double")
    .eq("tournament_id", tournamentId)
    .eq("cancelled", false)
    .gte("recorded_at", logStartIso);

  if (!sessionStartedAt) {
    logsQuery = logsQuery.lt("recorded_at", fallbackDayRange.endIso);
  }

  const { data: logs, error: logsError } = await logsQuery.order("recorded_at", { ascending: true });

  if (logsError) throw logsError;
  const sheetLogs = (logs ?? []) as BountyLogSheetRow[];
  const finishedScoring = extras.settling?.scoring;
  const finishedRoster = extras.players.length === 0 && finishedScoring &&
    finishedScoring.sessionStartedAt === extras.settings.sheetsSessionStartedAt
    ? getFinanceRoster(extras, sessionStartedAt ?? fallbackDayRange.startIso)
    : null;
  const standingsPlayers = finishedRoster ?? getSheetStandingsPlayers(extras.players, sheetLogs);
  const scoring = finishedRoster && finishedScoring ? finishedScoring : getTournamentPtsSettings(extras);

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });
  const target = await gameSheet(supabase, tournamentId, sessionStartedAt);
  const spreadsheetId = process.env.GOOGLE_SHEET_ID;
  const sheetName = await ensureGameTab(sheets, spreadsheetId, target);

  const bountyType = scoring.bountyType;

  // Two writes for the whole sheet, split only by valueInputOption: the headers, the PTS
  // standings and the player order are literal values (RAW), while the elimination rows go
  // through USER_ENTERED so their time column is stored as a time. Everything inside one
  // batch lands or fails together.
  await batchUpdateValues(sheets, spreadsheetId, "RAW", [
    {
      // A:D are the elimination list headers and E is the spacer column, blanked here just
      // as the old full-width header write did. F onwards belongs to the standings block,
      // which writes its own mode-dependent headers below.
      range: `'${sheetName}'!A1:E1`,
      values: [ELIMINATION_SHEET_HEADERS.slice(0, 5)],
    },
    buildPtsStandingsBlock(
      sheetName,
      buildPtsStandingsRows(standingsPlayers, scoring),
      bountyType,
    ),
    // Use the same finished-game fallback as the standings: when the tournament ends the
    // roster in extras is wiped, but the final sync must not blank the K/L player-order
    // list — the last log's players_after still holds the full roster with registration
    // numbers.
    buildPlayerOrderBlock(sheetName, standingsPlayers, bountyType),
  ]);

  await batchUpdateValues(sheets, spreadsheetId, "USER_ENTERED", [
    buildEliminationBlock(sheetName, buildEliminationSheetRows(sheetLogs)),
  ]);

  // The money lives in its own spreadsheet, so a problem with it (missing id, no access)
  // must not take the tournament sheet down with it. After the finish the standings come
  // from the last knockout, but the money comes from the desk's copy: the players who
  // settled up once the room emptied are ticked there and nowhere else.
  try {
    await syncFinanceSheet(
      target,
      getFinanceRoster(extras, sessionStartedAt) ?? standingsPlayers,
      extras.settings,
    );
  } catch (financeError) {
    console.error("Non-critical finance sheet sync error:", financeError);
  }

  return {
    eliminationCount: sheetLogs.length,
    sheetName,
    standingsCount: standingsPlayers.length,
  };
}

export async function clearTournamentSheet(spreadsheetId: string, sheetName: string) {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    console.warn("Google Sheets not configured");
    return;
  }

  const auth = await getAuth();
  const sheets = google.sheets({ version: "v4", auth });

  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: TAB_FIELDS });
  const tab = meta.data.sheets?.find(s => s.properties?.title === sheetName);
  if (tab && tabOwner(tab)) throw Error("Нельзя очистить вкладку турнира из афиши");
  await sheets.spreadsheets.values.clear({
    spreadsheetId,
    range: `'${sheetName}'!A2:P`,
  });
}

export async function markRowCancelled(sheetName: string, rowIndex: number) {
  if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return;
  if (rowIndex <= 0) return;

  void sheetName;
}
