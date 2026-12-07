import { buildNicknameKey } from "@/lib/players/nickname-key";
import { isSameTelegramAccount } from "@/lib/players/same-account";
import {
  formatEventDayLabel,
  formatEventTimeLabel,
  type TournamentEvent,
} from "@/lib/events/types";

/**
 * Restrictions on the player's own registration in the app. The desk can reserve
 * a ticket for them directly.
 */

/** Whether the club has started taking sign-ups for this poster. */
export function isSignupOpen(event: Pick<TournamentEvent, "signupOpensAt">, now: Date) {
  if (!event.signupOpensAt) return true;

  return new Date(event.signupOpensAt).getTime() <= now.getTime();
}

// Said the way the club says it out loud: "в среду", "во вторник".
const WEEKDAY_WHEN: Record<string, string> = {
  воскресенье: "в воскресенье",
  вторник: "во вторник",
  понедельник: "в понедельник",
  пятница: "в пятницу",
  среда: "в среду",
  суббота: "в субботу",
  четверг: "в четверг",
};

/** "в среду, 25 ноября, в 12:00" — Moscow wall time, wherever the phone is. */
export function describeSignupOpening(iso: string) {
  const weekday = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    weekday: "long",
  }).format(new Date(iso));

  return `${WEEKDAY_WHEN[weekday] ?? weekday}, ${formatEventDayLabel(iso)}, в ${formatEventTimeLabel(iso)}`;
}

export function buildSignupNotOpenMessage(iso: string) {
  return `Запись откроется ${describeSignupOpening(iso)}.`;
}

/** "Запись с 25 ноября, 12:00" — short enough for a plate on the poster's card. */
export function formatSignupOpensPill(iso: string) {
  return `Запись с ${formatEventDayLabel(iso)}, ${formatEventTimeLabel(iso)}`;
}

export function buildSeasonTopPill(top: number) {
  return `Для игроков вне топ-${top}`;
}

export function buildSeasonTopMessage(top: number, place: number) {
  return (
    `Эта игра — для игроков вне топ-${top} рейтинга сезона. ` +
    `Вы сейчас на ${place}-м месте, поэтому записаться не получится.`
  );
}

/** Said on the poster's card and over its page: the game is paid for in money only. */
export const FREE_PASS_EXCLUDED_PILL = "Без проходок";

export const INVITE_ONLY_PILL = "По приглашению";
export const INVITE_ONLY_MESSAGE = "Участие в турнире по приглашению администратора.";

/** Why a pass is refused for a side event, with the price the player pays instead. */
export function buildFreePassExcludedMessage(buyIn: number) {
  const price = buyIn > 0 ? ` Вход — ${buyIn.toLocaleString("ru-RU")} ₽.` : "";

  return `На эту игру нельзя записаться по проходке.${price}`;
}

/**
 * The player's own line of the season's table, by the rule the rating screen marks "ВЫ"
 * with: the line carrying their Telegram id when there is one; otherwise a line with no
 * account of its own under their nickname — never a line another account owns. Telling
 * the two apart the same way keeps this check and the table the player looks at in step.
 */
export function findOwnStanding<Line extends { playerName: string; telegramId: number | null }>(
  standings: Line[],
  player: { nickname: string | null; telegramId: number | null },
): Line | null {
  const byAccount = standings.find((line) => isSameTelegramAccount(player.telegramId, line.telegramId));
  if (byAccount) return byAccount;

  const key = buildNicknameKey(player.nickname ?? "");
  if (!key) return null;

  return (
    standings.find((line) => !line.telegramId && buildNicknameKey(line.playerName) === key) ?? null
  );
}
