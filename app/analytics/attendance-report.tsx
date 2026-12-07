import { CalendarDays } from "lucide-react";
import { timeline, type Filters } from "@/lib/analytics/filters";
import {
  attendanceBreakdown,
  attendanceGameBreakdown,
  attendanceSegment,
  attendanceSegmentLabels,
  attendanceWeekdayBreakdown,
  newcomerConversion,
  selectAttendance,
  type AttendanceEntry,
  type LapsedPlayer,
} from "@/lib/analytics/attendance";
import { countPlayers, matchesPlayer, pageOf } from "@/lib/analytics/report";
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
} from "./report-ui";
import styles from "./analytics.module.css";

function placeAndKo(row: AttendanceEntry) {
  const place = row.place !== null ? `${row.place}-е` : "—";
  return `${place} / ${prettyNumber(row.knockouts)}`;
}

export function AttendanceReport({ filters, entries, lapsed }: {
  filters: Filters;
  entries: AttendanceEntry[];
  lapsed: LapsedPlayer[];
}) {
  const rows = selectAttendance(entries, filters);
  const allBySegment = selectAttendance(entries, { ...filters, item: "" });
  const games = attendanceGameBreakdown(rows);
  const weekdays = attendanceWeekdayBreakdown(rows);
  const conversion = newcomerConversion(rows);
  const lapsedRows = lapsed.filter((row) => matchesPlayer(row, filters));
  const lapsedPage = pageOf(lapsedRows, filters.detailPage, 15);
  const page = pageOf(rows, filters.page);

  return (
    <>
      <Metrics items={[
        { label: "Посадок за период", value: rows.length, detail: "Игроко-вечеров на турнирах" },
        { label: "Уникальных игроков", value: countPlayers(rows), detail: "С привязанным аккаунтом" },
        {
          label: "Средняя явка",
          value: games.length ? (rows.length / games.length).toFixed(1) : "—",
          detail: `Турниров · ${prettyNumber(games.length)}`,
        },
        {
          label: "Конверсия новичков",
          value: prettyPercent(conversion.rate),
          detail: `${prettyNumber(conversion.returned)} из ${prettyNumber(conversion.totalNewcomers)} пришли на 2-ю игру`,
        },
      ]} />
      <div className={styles.overviewGrid}>
        <Activity filters={filters} bars={timeline(rows, filters, (row) => row.game_start)} label="Посадки" />
        <Breakdown title="Сегменты игроков" filters={filters} items={attendanceBreakdown(allBySegment)} />
      </div>
      <div className={styles.contextGrid}>
        <ReportTable
          title="По дням недели"
          headers={["День недели", "Турниров", "Посадок", "Средняя явка"]}
          empty={rows.length ? undefined : "За выбранный период нет посещений."}>
          {weekdays.map((day) => (
            <tr key={day.dayIndex}>
              <td><strong>{day.label}</strong></td>
              <td>{prettyNumber(day.games)}</td>
              <td>{prettyNumber(day.entries)}</td>
              <td>{day.games ? day.avgPlayers.toFixed(1) : "—"}</td>
            </tr>
          ))}
        </ReportTable>
        <ReportTable
          title="Турниры"
          subtitle={games.length > 8 ? "Последние 8. Любой турнир можно выбрать в фильтре." : undefined}
          headers={["Турнир", "Игроков", "Новичков", "Ранняя посадка", "Реэнтри"]}
          empty={games.length ? undefined : "За выбранный период нет итогов турниров."}>
          {games.slice(0, 8).map((game) => (
            <tr key={game.id}>
              <td>
                <DrillDown filters={filters} change={{ game: game.id }}>{game.title}</DrillDown>
                <small><CalendarDays size={13} /> {timeLabel(game.id)}</small>
              </td>
              <td>{prettyNumber(game.players)}</td>
              <td>{prettyNumber(game.newcomers)}</td>
              <td>{prettyNumber(game.early)}</td>
              <td>{prettyNumber(game.rebuys)}</td>
            </tr>
          ))}
        </ReportTable>
      </div>
      <ReportTable
        title="Остывшие регуляры"
        subtitle="От 3 игр в клубе, не были 14+ дней"
        headers={["Игрок", "Всего игр", "Последняя игра · МСК", "Дней без игр"]}
        empty={lapsedPage.total ? undefined : "Остывших регуляров по текущему фильтру нет."}
        footer={<Pagination filters={filters} {...lapsedPage} visible={lapsedPage.rows.length} detail />}>
        {lapsedPage.rows.map((row) => (
          <tr key={row.account_id}>
            <td><DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{row.player_name}</DrillDown></td>
            <td>{prettyNumber(row.total_games)}</td>
            <td className={styles.dateCell}>{timeLabel(row.last_game_start)}</td>
            <td><strong className={styles.stockRemaining}>{prettyNumber(row.days_since_last)}</strong></td>
          </tr>
        ))}
      </ReportTable>
      <ReportTable
        title="Журнал посещений"
        headers={["Дата игры · МСК", "Игрок", "Турнир", "Сегмент", "Игра №", "Место / КО"]}
        empty={page.total ? undefined : "За выбранный период нет записей посещений."}
        footer={<Pagination filters={filters} {...page} visible={page.rows.length} />}>
        {page.rows.map((row, index) => {
          const segment = attendanceSegment(row);
          const gameId = new Date(row.game_start).toISOString();
          return (
            <tr key={`${gameId}:${row.account_id ?? row.player_name}:${index}`}>
              <td className={styles.dateCell}>{timeLabel(row.game_start)}</td>
              <td>{row.account_id ? (
                <DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{row.player_name}</DrillDown>
              ) : row.player_name}</td>
              <td><DrillDown filters={filters} change={{ game: gameId }}>{row.game_title}</DrillDown></td>
              <td><DrillDown filters={filters} change={{ item: segment }}>{attendanceSegmentLabels[segment]}</DrillDown></td>
              <td>{row.account_id ? prettyNumber(row.career_game_number) : "—"}</td>
              <td>{placeAndKo(row)}</td>
            </tr>
          );
        })}
      </ReportTable>
      {page.total ? <LedgerHint /> : null}
    </>
  );
}
