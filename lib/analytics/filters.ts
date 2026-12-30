import { knockoutGoals, ludoplateLabel, pokerPredictionLabel, type WheelPrize } from "@/lib/battle-pass/public";
import { spinSourceLabels, type SpinSource, type WheelBalanceFilter, type WheelView } from "./wheel-balances";

export const reportTimeZone = "Europe/Moscow";
const calendarFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: reportTimeZone, year: "numeric", month: "2-digit", day: "2-digit",
});
const dayMs = 86_400_000;

const previousKnockoutGoals = {
  "knockouts-3": "3 нокаута",
  "knockouts-6": "6 нокаутов",
  "knockouts-9": "9 нокаутов",
} as const;
const otherTasks = {
  "visits-2": "2 турнира",
  "visits-4": "4 турнира",
  "top-20": "Топ-20",
  "top-10": "Топ-10",
  "top-3": "Топ-3",
  early: "Ранний приход",
} as const;
export const taskLabels = { ...knockoutGoals, ...previousKnockoutGoals, ...otherTasks };

// Moscow calendar days can include both sets on the Monday of the noon reset.
export function taskLabelsForPeriod({ from, to }: ReportPeriod) {
  const changeDay = "2026-12-28";
  if (to < changeDay) return { ...previousKnockoutGoals, ...otherTasks };
  if (from > changeDay) return { ...knockoutGoals, ...otherTasks };
  return taskLabels;
}

export type TaskId = keyof typeof taskLabels;

export const rewardLabels = { 3: "Спин", 6: "+15 очков Series", 9: "Две проходки" } as const;
export type RewardMilestone = keyof typeof rewardLabels;

export const prizeLabels = {
  pass: "Проходка", discount: "Скидка 50%", socks: "Клубные носки", deck: "Колода карт",
  shirt: "Клубная футболка", hoodie: "Именная толстовка", track: "Выбор трека",
  plate: ludoplateLabel, repeat: "Повторный спин", joke: pokerPredictionLabel,
} satisfies Record<WheelPrize, string>;

export const attendanceSegmentLabels = {
  first: "Первая игра (новички)",
  returning: "2–5 игр",
  regular: "Регуляры (6+ игр)",
  guest: "Без аккаунта",
} as const;
export type AttendanceSegment = keyof typeof attendanceSegmentLabels;

export const revenueCategoryLabels = {
  transfer: "Перевод",
  card: "Карта",
  cash: "Наличные",
  other: "Оплачено (без способа)",
  unpaid: "Не оплачено / долг",
  free: "Бесплатный вход",
} as const;
export type RevenueCategory = keyof typeof revenueCategoryLabels;

export const signupStatusLabels = {
  seated: "Пришёл (посажен)",
  no_show: "Неявка (no-show)",
  cancelled: "Отмена",
  waitlist: "Лист ожидания",
  signed_up: "Записан",
  reserved: "Резерв",
} as const;
export type SignupStatus = keyof typeof signupStatusLabels;

export const reportTabs = ["pass", "wheel", "attendance", "revenue", "signups"] as const;
export type ReportTab = (typeof reportTabs)[number];

const tabItemLabels = {
  wheel: prizeLabels,
  attendance: attendanceSegmentLabels,
  revenue: revenueCategoryLabels,
  signups: signupStatusLabels,
};
export function reportItemLabels({ tab, from, to }: ReportPeriod & { tab: ReportTab }): Record<string, string> {
  return tab === "pass" ? taskLabelsForPeriod({ from, to }) : tabItemLabels[tab];
}

export type ProgressStatus = "done" | "partial" | "none";
export const progressLabels: Record<ProgressStatus, string> = {
  done: "Выполнено", partial: "В процессе", none: "Без прогресса",
};
export type Filters = {
  tab: ReportTab;
  from: string;
  to: string;
  month: string;
  q: string;
  player: string;
  item: string;
  reward: RewardMilestone | "";
  game: string;
  week: string;
  progress: ProgressStatus | "";
  wheelView: WheelView;
  balanceFilter: WheelBalanceFilter;
  spinSource: SpinSource | "";
  page: number;
  detailPage: number;
};
export type ReportPeriod = Pick<Filters, "from" | "to">;
type Query = Record<string, string | string[] | undefined>;

export function reportDay(value: Date | string) {
  return calendarFormat.format(typeof value === "string" ? new Date(value) : value);
}

export function shiftDay(day: string, days: number) {
  return new Date(Date.parse(day) + days * dayMs).toISOString().slice(0, 10);
}

export function firstOfWeek(day: string) {
  return shiftDay(day, -((new Date(day).getUTCDay() + 6) % 7));
}

export function firstOfMonth(day: string) {
  return `${day.slice(0, 7)}-01`;
}

function isDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

export function readExportPeriod(query: URLSearchParams): ReportPeriod | null {
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  return isDay(from) && isDay(to) && from <= to ? { from, to } : null;
}

export function exportHref({ tab, from, to }: ReportPeriod & { tab: ReportTab }) {
  return `/analytics/export?${new URLSearchParams({ tab, from, to })}`;
}

export function readFilters(query: Query, today: string): Filters {
  const get = (key: string) => typeof query[key] === "string" ? query[key] : "";
  const requestedTab = get("tab");
  const tab: ReportTab = (reportTabs as readonly string[]).includes(requestedTab)
    ? requestedTab as ReportTab
    : "pass";
  const start = get("from");
  const end = get("to");
  const days = [
    isDay(start) ? start : firstOfWeek(today),
    isDay(end) ? end : today,
  ].sort();
  const requestedMonth = get("month");
  const requestedItem = get("item");
  const item = Object.hasOwn(reportItemLabels({ tab, from: days[0], to: days[1] }), requestedItem) ? requestedItem : "";
  const reward = get("reward");
  const game = get("game");
  const week = get("week");
  const progress = get("progress");
  const wheelView = get("wheelView");
  const balanceFilter = get("balanceFilter");
  const spinSource = get("spinSource");
  const page = Number(get("page"));
  const detailPage = Number(get("detailPage"));

  return {
    tab,
    from: days[0],
    to: days[1],
    month: /^\d{4}-\d{2}$/.test(requestedMonth) && isDay(`${requestedMonth}-01`)
      ? requestedMonth : today.slice(0, 7),
    q: get("q").trim().slice(0, 120),
    player: /^[a-f\d-]{36}$/i.test(get("player")) ? get("player").toLowerCase() : "",
    item,
    reward: tab === "pass" && Object.hasOwn(rewardLabels, reward) ? Number(reward) as RewardMilestone : "",
    game: tab !== "wheel" && game && Number.isFinite(Date.parse(game)) ? new Date(game).toISOString() : "",
    week: tab === "pass" && item && week && Number.isFinite(Date.parse(week)) ? new Date(week).toISOString() : "",
    progress: tab === "pass" && item && Object.hasOwn(progressLabels, progress) ? progress as ProgressStatus : "",
    wheelView: tab === "wheel" && wheelView === "balances" ? "balances" : "",
    balanceFilter: tab === "wheel" && wheelView === "balances"
      && (balanceFilter === "positive" || balanceFilter === "zero" || balanceFilter === "all")
      ? balanceFilter
      : "",
    spinSource: tab === "wheel" && wheelView === "balances" && Object.hasOwn(spinSourceLabels, spinSource)
      ? spinSource as SpinSource
      : "",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    detailPage: Number.isSafeInteger(detailPage) && detailPage > 0 ? detailPage : 1,
  };
}

export function reportHref(filters: Filters, change: Partial<Filters> = {}) {
  const tabChanged = change.tab !== undefined && change.tab !== filters.tab;
  const scopeChanged = tabChanged
    || (change.item !== undefined && change.item !== filters.item)
    || change.from !== undefined || change.to !== undefined;
  const detailScope = scopeChanged ? { week: "", progress: "" } as const : {};
  const tabScope = tabChanged
    ? { item: "", reward: "", game: "", wheelView: "" as const, balanceFilter: "" as const, spinSource: "" as const }
    : {};
  const wheelScope = change.wheelView !== undefined && change.wheelView !== filters.wheelView
    ? { balanceFilter: "" as const, spinSource: "" as const }
    : {};
  const updated = { ...filters, ...tabScope, ...detailScope, ...wheelScope, page: 1, detailPage: 1, ...change };
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(updated)) {
    if (value && !((key === "page" || key === "detailPage") && value === 1)) params.set(key, String(value));
  }
  return `/analytics?${params}`;
}

export function reportBounds({ from, to }: ReportPeriod) {
  return {
    from: `${from}T00:00:00+03:00`,
    to: `${shiftDay(to, 1)}T00:00:00+03:00`,
  };
}

/** Daily bars for short periods, then larger intervals to keep long reports legible. */
export function timeline<T>(rows: readonly T[], filters: Pick<Filters, "from" | "to">, dateOf: (row: T) => string) {
  const from = Date.parse(filters.from);
  const count = Math.round((Date.parse(filters.to) - from) / dayMs) + 1;
  const daysPerBar = count <= 31 ? 1 : Math.ceil(count / 24);
  const bars = Array.from({ length: Math.ceil(count / daysPerBar) }, (_, index) => {
    const offset = index * daysPerBar;
    return {
      from: shiftDay(filters.from, offset),
      to: shiftDay(filters.from, Math.min(count - 1, offset + daysPerBar - 1)),
      count: 0,
    };
  });
  for (const row of rows) {
    const day = Date.parse(reportDay(dateOf(row)));
    const index = Math.floor((day - from) / dayMs / daysPerBar);
    if (bars[index]) bars[index].count++;
  }
  return bars;
}
