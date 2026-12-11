import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, ListFilter, Search } from "lucide-react";
import { reportDay, reportHref, reportTimeZone, rewardLabels, shiftDay, tabItemLabels, type Filters, type ReportTab } from "@/lib/analytics/filters";
import { spinSourceLabels } from "@/lib/analytics/wheel-balances";
import styles from "./analytics.module.css";

const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: reportTimeZone });
const month = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: reportTimeZone });
const time = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: reportTimeZone,
});
const number = new Intl.NumberFormat("ru-RU");
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });

export const prettyNumber = (value: number | string) => typeof value === "number" ? number.format(value) : value;
export const prettyMoney = (value: number) => money.format(value);
export const prettyPercent = (value: number | null) => value === null ? "—" : percent.format(value);
export const dayLabel = (value: string) => date.format(new Date(value));
export const timeLabel = (value: string) => time.format(new Date(value));
export const monthLabel = (value: string) => month.format(new Date(`${value}-01`)).replace(/\s*г\.$/, "");

const itemFieldMeta: Record<ReportTab, { label: string; all: string }> = {
  pass: { label: "Задание", all: "Все задания" },
  wheel: { label: "Приз", all: "Все призы" },
  attendance: { label: "Сегмент", all: "Все игроки" },
  revenue: { label: "Оплата", all: "Все категории" },
  signups: { label: "Статус", all: "Все статусы" },
};

function previousMonthRange(today: string) {
  const firstOfThisMonth = `${today.slice(0, 7)}-01`;
  const lastOfPrevMonth = shiftDay(firstOfThisMonth, -1);
  return { from: `${lastOfPrevMonth.slice(0, 7)}-01`, to: lastOfPrevMonth };
}

export function FilterBar({ filters, today, games = [], playerName }: {
  filters: Filters;
  today: string;
  games?: { id: string; label: string }[];
  playerName?: string;
}) {
  const wheel = filters.tab === "wheel";
  const prevMonth = previousMonthRange(today);
  const presets = [
    { name: "7 дней", from: shiftDay(today, -6), to: today },
    { name: "30 дней", from: shiftDay(today, -29), to: today },
    { name: "Этот месяц", from: `${today.slice(0, 7)}-01`, to: today },
    { name: "Прошлый месяц", from: prevMonth.from, to: prevMonth.to },
    { name: "90 дней", from: shiftDay(today, -89), to: today },
    { name: "С мая", from: "2026-05-01", to: today },
  ];
  const labels = tabItemLabels[filters.tab];
  const itemField = itemFieldMeta[filters.tab];

  return (
    <section className={styles.filters} aria-label="Фильтры отчёта">
      <div className={styles.filterHeading}>
        <div className={styles.panelTitle}><ListFilter size={16} /><h2>Фильтры</h2></div>
        <div className={styles.presets} aria-label="Быстрый выбор периода">
          {presets.map(({ name, from, to }) => (
            <Link key={name} prefetch={false} aria-current={filters.from === from && filters.to === to ? "true" : undefined}
              href={reportHref(filters, { from, to, game: "" })}>{name}</Link>
          ))}
        </div>
      </div>
      <form action="/analytics" className={styles.filterForm}>
        <input type="hidden" name="tab" value={filters.tab} />
        {filters.player ? <input type="hidden" name="player" value={filters.player} /> : null}
        {filters.reward ? <input type="hidden" name="reward" value={filters.reward} /> : null}
        {filters.wheelView ? <input type="hidden" name="wheelView" value={filters.wheelView} /> : null}
        {filters.balanceFilter ? <input type="hidden" name="balanceFilter" value={filters.balanceFilter} /> : null}
        {filters.spinSource ? <input type="hidden" name="spinSource" value={filters.spinSource} /> : null}
        <label>С даты <input name="from" type="date" defaultValue={filters.from} required /></label>
        <label>По дату <input name="to" type="date" defaultValue={filters.to} required /></label>
        <label className={styles.searchLabel}>
          Игрок
          <span><Search size={15} /><input name="q" type="search" defaultValue={filters.q} placeholder="Ник игрока" maxLength={120} /></span>
        </label>
        <label>
          {itemField.label}
          <select name="item" aria-label={itemField.label} defaultValue={filters.item}>
            <option value="">{itemField.all}</option>
            {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {wheel ? (
          <label>Месяц остатков <input name="month" type="month" defaultValue={filters.month} required /></label>
        ) : (
          <label>
            Турнир
            <select name="game" aria-label="Турнир" defaultValue={filters.game}>
              <option value="">Все турниры</option>
              {filters.game && !games.some(({ id }) => id === filters.game) ? (
                <option value={filters.game}>{timeLabel(filters.game)} · выбранный турнир</option>
              ) : null}
              {games.map(({ id, label }) => <option key={id} value={id}>{dayLabel(id)} · {label}</option>)}
            </select>
          </label>
        )}
        <button type="submit" className={styles.apply}>Применить</button>
      </form>
      {filters.player || filters.item || filters.reward || filters.game || filters.q || filters.spinSource ? (
        <div className={styles.applied}>
          {filters.player ? (
            <Link prefetch={false} href={reportHref(filters, { player: "" })}>Игрок · {playerName || "выбран"} ×</Link>
          ) : null}
          {filters.game ? <Link prefetch={false} href={reportHref(filters, { game: "" })}>Турнир · {dayLabel(filters.game)} ×</Link> : null}
          {filters.week ? <Link prefetch={false} href={reportHref(filters, { week: "" })}>Неделя с {dayLabel(filters.week)} ×</Link> : null}
          {filters.item ? <Link prefetch={false} href={reportHref(filters, { item: "" })}>{Object.entries(labels).find(([key]) => key === filters.item)?.[1]} ×</Link> : null}
          {filters.reward ? <Link prefetch={false} href={reportHref(filters, { reward: "" })}>Награда · {rewardLabels[filters.reward]} ×</Link> : null}
          {filters.spinSource ? (
            <Link prefetch={false} href={reportHref(filters, { spinSource: "" })}>Источник · {spinSourceLabels[filters.spinSource]} ×</Link>
          ) : null}
          {filters.q ? <Link prefetch={false} href={reportHref(filters, { q: "" })}>Поиск · {filters.q} ×</Link> : null}
          <Link prefetch={false} href={reportHref(filters, { player: "", game: "", item: "", reward: "", spinSource: "", q: "", week: "", progress: "" })}>Сбросить</Link>
        </div>
      ) : null}
    </section>
  );
}

export function Metrics({ items }: { items: { label: string; value: number | string; detail?: string }[] }) {
  return (
    <dl className={styles.metrics}>
      {items.map(({ label, value, detail }) => (
        <div key={label} className={styles.metric}>
          <dt>{label}</dt>
          <dd>{prettyNumber(value)}</dd>
          {detail ? <dd className={styles.metricDetail}>{detail}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

export function Activity({ filters, bars, label, formatValue = prettyNumber }: {
  filters: Filters;
  bars: { from: string; to: string; count: number }[];
  label: string;
  formatValue?: (value: number) => string;
}) {
  const highest = Math.max(0, ...bars.map(({ count }) => count));
  const step = Math.max(1, Math.ceil(highest / 4));
  const ticks = [step * 4, step * 3, step * 2, step, 0];

  return (
    <section className={styles.panel} aria-labelledby="activity-title">
      <header className={styles.panelHead}>
        <div><h2 id="activity-title">Динамика</h2><p>{label} за период</p></div>
        <span className={styles.legend}><i />{bars.some(({ from, to }) => from !== to) ? "По интервалам" : "По дням"}</span>
      </header>
      {highest > 0 ? (
        <div className={styles.chart} aria-label={`Динамика · ${label.toLocaleLowerCase("ru")}`}>
          <div className={styles.scale} aria-hidden="true">{ticks.map((tick) => <span key={tick}>{formatValue(tick)}</span>)}</div>
          <div className={styles.plot}>
            <div className={styles.gridLines} aria-hidden="true">{ticks.map((tick) => <i key={tick} />)}</div>
            <div className={styles.bars}>
              {bars.map(({ from, to, count }, index) => {
                const title = `${dayLabel(from)}${from !== to ? ` – ${dayLabel(to)}` : ""} · ${formatValue(count)}`;
                return (
                  <div className={styles.chartColumn} key={from}>
                    <Link prefetch={false} href={reportHref(filters, { from, to })}
                      aria-label={title} className={styles.barLink}
                      style={{ "--bar-height": `${count * 100 / (step * 4)}%` } as CSSProperties}>
                      <span className={styles.bar} data-empty={!count} />
                      <span className={styles.barTooltip} aria-hidden="true">{title}</span>
                    </Link>
                    <span className={styles.barDay} aria-hidden="true">
                      {index % Math.ceil(bars.length / 6) === 0 || index === bars.length - 1 ? dayLabel(from) : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : <p className={styles.emptyChart}>За выбранный период данных пока нет.</p>}
    </section>
  );
}

export function Breakdown({ title, items, filters, formatValue = prettyNumber }: {
  title: string;
  filters: Filters;
  items: { id: string; label: string; count: number; players: number; detail?: string }[];
  formatValue?: (value: number) => string;
}) {
  const otherFilters = { ...filters, item: "" };
  const largest = Math.max(1, ...items.map(({ count }) => count));
  return (
    <section className={styles.panel} aria-labelledby="breakdown-title">
      <header className={styles.panelHead}>
        <h2 id="breakdown-title">{title}</h2>
        {filters.item ? <Link className={styles.textLink} prefetch={false} href={reportHref(otherFilters)}>Все</Link> : null}
      </header>
      <ul className={styles.breakdown}>
        {items.map(({ id, label, count, players, detail }) => (
          <li key={id}>
            <Link prefetch={false} href={reportHref(filters, { item: filters.item === id ? "" : id })}
              aria-current={filters.item === id ? "true" : undefined}>
              <span className={styles.breakdownLabel}>{label}</span>
              <strong>{formatValue(count)}</strong>
              <span className={styles.miniBar} aria-hidden="true"><i style={{ width: `${count * 100 / largest}%` }} /></span>
              <small>{detail ?? `Игроков ${prettyNumber(players)}`}</small>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReportTable({ id, title, subtitle, actions, headers, children, empty, footer }: {
  id?: string; title: string; subtitle?: string; actions?: ReactNode;
  headers: string[]; children: ReactNode; empty?: string; footer?: ReactNode;
}) {
  return (
    <section id={id} className={styles.panel} aria-label={title}>
      <header className={styles.panelHead}><div><h2>{title}</h2>{subtitle ? <p>{subtitle}</p> : null}</div>{actions}</header>
      {empty ? <p className={styles.emptyTable}>{empty}</p> : (
        <div className={styles.tableScroll}>
          <table>
            <thead><tr>{headers.map((value) => <th scope="col" key={value}>{value}</th>)}</tr></thead>
            <tbody>{children}</tbody>
          </table>
        </div>
      )}
      {footer}
    </section>
  );
}

export function DrillDown({ filters, change, children, sectionId }: {
  filters: Filters; change: Partial<Filters>; children: ReactNode; sectionId?: string;
}) {
  return <Link className={styles.drillDown} prefetch={false} href={reportHref(filters, change) + (sectionId ? `#${sectionId}` : "")}>
    {children}<ArrowUpRight size={13} aria-hidden="true" />
  </Link>;
}

const tournamentReports = [
  { tab: "pass", label: "Задания" },
  { tab: "attendance", label: "Посещаемость" },
  { tab: "revenue", label: "Выручка" },
  { tab: "signups", label: "Записи" },
] as const;

export function TournamentLinks({ filters, game }: { filters: Filters; game: string }) {
  const day = reportDay(game);
  return (
    <div className={styles.tournamentLinks}>
      {tournamentReports.filter(({ tab }) => tab !== filters.tab).map(({ tab, label }) => {
        // Signup data uses the scheduled start, while the other reports use the actual start.
        const byDay = tab === "signups" || filters.tab === "signups";
        const scope = byDay ? { from: day, to: day } : { game };
        return (
          <Link key={tab} prefetch={false} href={reportHref(filters, { tab, ...scope })}>
            {label}{byDay ? " за день" : ""}<ArrowUpRight size={11} aria-hidden="true" />
          </Link>
        );
      })}
    </div>
  );
}

export function Pagination({ filters, page, pages, total, offset, visible, detail = false, sectionId }: {
  filters: Filters; page: number; pages: number; total: number; offset: number; visible: number;
  detail?: boolean; sectionId?: string;
}) {
  if (total === 0) return null;
  const href = (next: number) => reportHref(filters, detail
    ? { detailPage: next, page: filters.page }
    : { page: next, detailPage: filters.detailPage }) + (sectionId ? `#${sectionId}` : "");
  return (
    <nav className={styles.pagination} aria-label={detail ? "Страницы детализации" : "Страницы журнала"}>
      <span>{prettyNumber(offset + 1)}–{prettyNumber(offset + visible)} из {prettyNumber(total)}</span>
      <div>
        {page > 1 ? <Link prefetch={false} href={href(page - 1)} aria-label="Предыдущая страница"><ChevronLeft size={17} /></Link> : null}
        <span>{page} / {pages}</span>
        {page < pages ? <Link prefetch={false} href={href(page + 1)} aria-label="Следующая страница"><ChevronRight size={17} /></Link> : null}
      </div>
    </nav>
  );
}

export function LedgerHint() {
  return <span className={styles.ledgerHint}><ArrowDownRight size={13} /> Последние сверху</span>;
}

export const PRE_SEPTEMBER_CUTOFF = "2026-09-01";

export function SheetsDataNotice({ from }: { from: string }) {
  if (from >= PRE_SEPTEMBER_CUTOFF) return null;
  return (
    <div className={styles.sheetsNotice} role="note">
      <AlertTriangle size={17} aria-hidden="true" />
      <span>Внимание, это данные с гугл таблиц. Возможно в реальности все было иначе</span>
    </div>
  );
}
