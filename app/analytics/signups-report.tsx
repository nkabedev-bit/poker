import { CalendarDays } from "lucide-react";
import { cleanDisplayName } from "@/lib/analytics/attendance";
import { timeline, type Filters } from "@/lib/analytics/filters";
import { pageOf } from "@/lib/analytics/report";
import {
  isLateCancellation,
  isPastEvent,
  LATE_CANCELLATION_HOURS,
  offenderBreakdown,
  selectCancellations,
  selectSignups,
  signupsSummary,
  signupStatusBreakdown,
  signupStatusLabels,
  type SignupCancellation,
  type SignupEntry,
  type SignupEventSummary,
} from "@/lib/analytics/signups";
import {
  Activity,
  Breakdown,
  DrillDown,
  LedgerHint,
  Metrics,
  Pagination,
  prettyNumber,
  prettyPercent,
  ReportTable,
  timeLabel,
  TournamentLinks,
} from "./report-ui";
import styles from "./analytics.module.css";

function ticketLabel(row: SignupEntry) {
  if (row.use_pass === "regular") return "Проходка";
  if (row.ticket_type === "duo") return "1+1 (хозяин)";
  if (row.ticket_type === "duo_plus_one") return "1+1 (+1)";
  return "Обычный";
}

function hoursBeforeLabel(hours: number | null) {
  if (hours === null) return "—";
  if (hours < 0) return "После старта";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} мин`;
  return `${hours.toFixed(1).replace(/\.0$/, "")} ч`;
}

export function SignupsReport({ filters, events, entries, cancellations, nowMs }: {
  filters: Filters;
  events: SignupEventSummary[];
  entries: SignupEntry[];
  cancellations: SignupCancellation[];
  nowMs: number;
}) {
  const rows = selectSignups(entries, filters);
  const filteredCancellations = selectCancellations(cancellations, filters);
  const filteredEvents = events.filter((ev) => !filters.game || Date.parse(ev.game_start) === Date.parse(filters.game));
  const summary = signupsSummary(filteredEvents, rows, filteredCancellations, nowMs);
  const allStatuses = selectSignups(entries, { ...filters, item: "" });
  const offenders = offenderBreakdown(rows, filteredCancellations, nowMs);
  const cancellationsPage = pageOf(filteredCancellations, filters.detailPage, 15);
  const page = pageOf(rows, filters.page);

  return (
    <>
      <Metrics items={[
        {
          label: "Заполняемость зала",
          value: prettyPercent(summary.fillRate),
          detail: `${prettyNumber(summary.cappedSeatedCount)} из ${prettyNumber(summary.totalSeats)} мест (афиши с лимитом)`,
        },
        {
          label: "Доходимость",
          value: prettyPercent(summary.showUpRate),
          detail: "Посажены от всех дошедших и не доехавших",
        },
        {
          label: "Не доехали",
          value: summary.noShowCount,
          detail: summary.unseatedPastCount > 0
            ? `Доля · ${prettyPercent(summary.noShowRate)} (включая ${prettyNumber(summary.unseatedPastCount)} не посаженных)`
            : `Доля · ${prettyPercent(summary.noShowRate)}`,
        },
        {
          label: "Поздние отмены",
          value: summary.lateCancellationsCount,
          detail: `Всего отмен · ${prettyNumber(summary.cancellationsCount)} (≤ ${LATE_CANCELLATION_HOURS} ч или после старта)`,
        },
      ]} />
      <div className={styles.overviewGrid}>
        <Activity filters={filters} bars={timeline(rows, filters, (row) => row.game_start)} label="Записи на турниры" />
        <Breakdown title="Статусы заявок" filters={filters} items={signupStatusBreakdown(allStatuses)} />
      </div>
      <div className={styles.contextGrid}>
        <ReportTable
          title="Афиши и заполняемость"
          subtitle={filteredEvents.length > 8 ? "Последние 8. Любой турнир можно выбрать в фильтре." : undefined}
          headers={["Турнир", "Мест", "Пришли", "Не доехали", "Отмен", "Очередь"]}
          empty={filteredEvents.length ? undefined : "За выбранный период нет афиш турниров."}>
          {filteredEvents.slice(0, 8).map((ev) => {
            const gameId = new Date(ev.game_start).toISOString();
            const missed = isPastEvent(ev.game_start, nowMs) ? ev.no_show + ev.signed_up : ev.no_show;
            return (
              <tr key={ev.event_id}>
                <td>
                  <DrillDown filters={filters} change={{ game: gameId }}>{ev.game_title}</DrillDown>
                  <small><CalendarDays size={13} /> {timeLabel(gameId)}</small>
                  <TournamentLinks filters={filters} game={gameId} />
                </td>
                <td>{ev.max_players !== null ? prettyNumber(ev.max_players) : "—"}</td>
                <td>{prettyNumber(ev.seated)}</td>
                <td>{prettyNumber(missed)}</td>
                <td>{prettyNumber(ev.cancelled)}</td>
                <td>{prettyNumber(ev.waitlist)}</td>
              </tr>
            );
          })}
        </ReportTable>
        <ReportTable
          title="Антирейтинг: неявки и поздние отмены"
          subtitle={`Не доехали на прошедшие игры или отменили за ≤ ${LATE_CANCELLATION_HOURS} ч / после старта`}
          headers={["Игрок", "Не доехал", "Поздних отмен", "Всего отмен", "Пришёл"]}
          empty={offenders.length ? undefined : "За выбранный период нет неявок и поздних отмен."}>
          {offenders.slice(0, 10).map((row, index) => (
            <tr key={row.id ?? `${row.name}:${index}`}>
              <td>{row.id ? (
                <DrillDown filters={filters} change={{ player: row.id, q: "" }}>{row.name}</DrillDown>
              ) : row.name}</td>
              <td><strong className={styles.stockRemaining}>{prettyNumber(row.noShows)}</strong></td>
              <td><strong className={styles.stockRemaining}>{prettyNumber(row.lateCancellations)}</strong></td>
              <td>{prettyNumber(row.totalCancellations)}</td>
              <td>{prettyNumber(row.seated)}</td>
            </tr>
          ))}
        </ReportTable>
      </div>
      <ReportTable
        title="Журнал отмен"
        headers={["Отменено · МСК", "Игрок", "Турнир", "До старта"]}
        empty={cancellationsPage.total ? undefined : "За выбранный период нет отмен."}
        footer={<Pagination filters={filters} {...cancellationsPage} visible={cancellationsPage.rows.length} detail />}>
        {cancellationsPage.rows.map((row) => {
          const late = isLateCancellation(row);
          return (
            <tr key={row.id}>
              <td className={styles.dateCell}>{timeLabel(row.cancelled_at)}</td>
              <td>{row.account_id ? (
                <DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{cleanDisplayName(row.player_name)}</DrillDown>
              ) : cleanDisplayName(row.player_name)}</td>
              <td>{row.game_start ? (
                <DrillDown filters={filters} change={{ game: new Date(row.game_start).toISOString() }}>{row.game_title}</DrillDown>
              ) : row.game_title}</td>
              <td>
                <span className={styles.resultKind} data-win={late}>
                  {hoursBeforeLabel(row.hours_before_start)}{late ? " · поздно" : ""}
                </span>
              </td>
            </tr>
          );
        })}
      </ReportTable>
      <ReportTable
        title="Журнал записей"
        headers={["Дата игры · МСК", "Игрок", "Турнир", "Билет", "Статус"]}
        empty={page.total ? undefined : "За выбранный период нет записей на турниры."}
        footer={<Pagination filters={filters} {...page} visible={page.rows.length} />}>
        {page.rows.map((row) => {
          const gameId = new Date(row.game_start).toISOString();
          return (
            <tr key={row.id}>
              <td className={styles.dateCell}>{timeLabel(row.game_start)}</td>
              <td>{row.account_id ? (
                <DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{cleanDisplayName(row.player_name)}</DrillDown>
              ) : cleanDisplayName(row.player_name)}</td>
              <td><DrillDown filters={filters} change={{ game: gameId }}>{row.game_title}</DrillDown></td>
              <td>{ticketLabel(row)}</td>
              <td>
                <DrillDown filters={filters} change={{ item: row.status }}>
                  <span className={styles.resultKind} data-win={row.status === "seated"}>
                    {signupStatusLabels[row.status]}
                  </span>
                </DrillDown>
              </td>
            </tr>
          );
        })}
      </ReportTable>
      {page.total ? <LedgerHint /> : null}
    </>
  );
}
