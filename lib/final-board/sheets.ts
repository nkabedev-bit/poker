import type { FinalBoardPlayer, FinalBoardState } from "@/lib/final-board/state";

/**
 * The grand final's two tabs for the evening, beside the side event's own:
 *
 * - in «Покер вылеты» (GOOGLE_SHEET_ID): who went out, who knocked them out and when,
 *   and the finishing order next to it;
 * - in «Покер финансы» (GOOGLE_FINANCE_SHEET_ID): what each finalist owes. The entry
 *   is free, so the only line with money in it is the optional addon.
 *
 * The side event's tabs are named "28/11"; the final's are "28/11 Гранд финал". The
 * results import reads only tabs named by a bare date, so it never takes the final's.
 */

const MOSCOW_TIME_ZONE = "Europe/Moscow";

export const FINAL_SHEET_SUFFIX = "Гранд финал";

export const FINAL_ELIMINATION_HEADERS = [
  "Вылетел",
  "Кто выбил",
  "Время вылета",
  "Место",
  "",
  "Место",
  "Игрок",
  "Выбил игроков",
  "Аддон",
];

/** The columns of the evening's finance tab, so the two read the same way. */
export const FINAL_FINANCE_HEADERS = [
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
];

type Cell = string | number;

/** "28/11 Гранд финал", dated by the evening's first start, else by today. */
export function finalSheetName(state: Pick<FinalBoardState, "startedAt">, now = new Date()) {
  const date = state.startedAt ? new Date(state.startedAt) : now;
  const parts = new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    timeZone: MOSCOW_TIME_ZONE,
  }).formatToParts(date);
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";

  return `${day}/${month} ${FINAL_SHEET_SUFFIX}`;
}

function moscowTime(iso: string) {
  return new Date(iso).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: MOSCOW_TIME_ZONE,
  });
}

/**
 * The «Покер вылеты» tab: knockouts in the order they happened on the left, and on the
 * right the table as it stands — players still in first, in seat order, then everybody
 * out from the best place down; the champion takes 1 once alone.
 */
export function buildFinalEliminationGrid(state: FinalBoardState): Cell[][] {
  const nameOf = new Map(state.players.map((player) => [player.id, player.name]));

  const knockouts = state.players
    .filter((player) => player.finishPlace !== null && player.eliminatedAt !== null)
    .sort((a, b) => (a.eliminatedAt ?? "").localeCompare(b.eliminatedAt ?? ""))
    .map((player): Cell[] => [
      player.name,
      player.knockedOutBy ? (nameOf.get(player.knockedOutBy) ?? "—") : "—",
      moscowTime(player.eliminatedAt!),
      player.finishPlace!,
    ]);

  const knockedOut = new Map<string, number>();
  for (const player of state.players) {
    if (player.knockedOutBy) {
      knockedOut.set(player.knockedOutBy, (knockedOut.get(player.knockedOutBy) ?? 0) + 1);
    }
  }

  const stillIn = state.players.filter((player) => player.finishPlace === null);
  const champion = stillIn.length === 1 && state.players.length > 1 ? stillIn[0] : null;
  const out = state.players
    .filter((player) => player.finishPlace !== null)
    .sort((a, b) => (a.finishPlace ?? 0) - (b.finishPlace ?? 0));

  const standingRow = (player: FinalBoardPlayer, place: number | null): Cell[] => [
    place ?? "",
    player.name,
    knockedOut.get(player.id) ?? 0,
    player.addon ? "Да" : "",
  ];

  const standings = [
    ...stillIn.map((player) => standingRow(player, player === champion ? 1 : null)),
    ...out.map((player) => standingRow(player, player.finishPlace)),
  ];

  const rows: Cell[][] = [];
  for (let index = 0; index < Math.max(knockouts.length, standings.length); index++) {
    rows.push([...(knockouts[index] ?? ["", "", "", ""]), "", ...(standings[index] ?? ["", "", "", ""])]);
  }

  return [FINAL_ELIMINATION_HEADERS, ...rows];
}

/**
 * The «Покер финансы» tab: one row per finalist in seat order. The ticket is free; an
 * addon taken shows its price, and "Оплатил" is the desk's tick — a dash for somebody
 * who owes nothing. The totals row counts the payments among those who owe.
 */
export function buildFinalFinanceGrid(state: FinalBoardState): Cell[][] {
  const price = state.addonPrice;

  const rows: Cell[][] = state.players.map((player, index) => {
    const sum = player.addon ? price : 0;
    return [
      index + 1,
      player.name,
      "",
      "",
      "",
      "",
      "",
      player.addon ? 1 : "",
      player.addon ? price : "",
      sum,
      player.addon ? (player.paid ? "Да" : "Нет") : "—",
    ];
  });

  if (rows.length === 0) return [FINAL_FINANCE_HEADERS];

  const owing = state.players.filter((player) => player.addon);
  const addons = owing.length;

  return [
    FINAL_FINANCE_HEADERS,
    ...rows,
    [
      "",
      "ИТОГО",
      0,
      0,
      0,
      0,
      0,
      addons,
      addons * price,
      addons * price,
      `${owing.filter((player) => player.paid).length} из ${addons}`,
    ],
  ];
}
