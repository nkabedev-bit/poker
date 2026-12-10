import { CalendarDays } from "lucide-react";
import { reportDay, shiftDay, timeline, type Filters } from "@/lib/analytics/filters";
import {
  attendanceBreakdown,
  attendanceGameBreakdown,
  attendancePlayerBreakdown,
  attendanceSegment,
  attendanceSegmentLabels,
  attendanceWeekdayBreakdown,
  cleanDisplayName,
  newcomerConversion,
  selectAttendance,
  type AttendanceEntry,
  type LapsedPlayer,
} from "@/lib/analytics/attendance";
import { countPlayers, matchesPlayer, pageOf } from "@/lib/analytics/report";
import {
  Activity,
  Breakdown,
  dayLabel,
  DrillDown,
  LedgerHint,
  Metrics,
  Pagination,
  prettyNumber,
  prettyPercent,
  ReportTable,
  SheetsDataNotice,
  timeLabel,
  TournamentLinks,
} from "./report-ui";
import styles from "./analytics.module.css";

const EARLY_TRACKING_LAUNCH_MS = Date.parse("2026-12-06T00:00:00+03:00");
const DAY_MS = 86_400_000;

function placeAndKo(row: AttendanceEntry) {
  const place = row.place !== null ? `${row.place}-е` : "—";
  return `${place} / ${prettyNumber(row.knockouts)}`;
}

function newcomerReturnLabel(row: AttendanceEntry, periodEndDay: string) {
  if (row.next_game_start) {
    return { returned: true, text: `Вернулся · ${dayLabel(row.next_game_start)}` };
  }
  const days = Math.max(0, Math.floor((Date.parse(`${periodEndDay}T23:59:59+03:00`) - Date.parse(row.game_start)) / DAY_MS));
  return { returned: false, text: `Не вернулся · ${prettyNumber(days)} дн.` };
}

function lapsedDrillFrom(lastGameStart: string, currentFrom: string) {
  const lastDay = reportDay(lastGameStart);
  if (lastDay >= currentFrom) return currentFrom;
  return shiftDay(lastDay, -60);
}

export function AttendanceReport({ filters, entries, lapsed }: {
  filters: Filters;
  entries: AttendanceEntry[];
  lapsed: LapsedPlayer[];
}) {
  const rows = selectAttendance(entries, filters);
  const allBySegment = selectAttendance(entries, { ...filters, item: "" });
  const games = attendanceGameBreakdown(rows);
  const activeWeekdays = attendanceWeekdayBreakdown(rows).filter((day) => day.games > 0);
  const conversion = newcomerConversion(rows);
  const topPlayers = attendancePlayerBreakdown(rows, games.length);
  const topPlayersPage = pageOf(topPlayers, filters.detailPage, 15);
  const lapsedRows = lapsed.filter((row) => matchesPlayer(row, filters));
  const page = pageOf(rows, filters.page);
  const showNewcomerDetail = filters.item === "first";

  return (
    <>
      <SheetsDataNotice from={filters.from} />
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
      {showNewcomerDetail ? (
        <ReportTable
          title="Новички: возврат на 2-ю игру"
          subtitle={`Вернулись ${prettyNumber(conversion.returned)} из ${prettyNumber(conversion.totalNewcomers)} · не вернулись ${prettyNumber(conversion.totalNewcomers - conversion.returned)}`}
          headers={["Дата 1-й игры · МСК", "Игрок", "Турнир", "2-я игра"]}
          empty={conversion.rows.length ? undefined : "За выбранный период нет новичков."}>
          {conversion.rows.map((row) => {
            const gameId = new Date(row.game_start).toISOString();
            const status = newcomerReturnLabel(row, filters.to);
            const nextDay = row.next_game_start ? reportDay(row.next_game_start) : "";
            return (
              <tr key={`${gameId}:${row.account_id ?? row.player_name}`}>
                <td className={styles.dateCell}>{timeLabel(row.game_start)}</td>
                <td>{row.account_id ? (
                  <DrillDown filters={filters} change={{ player: row.account_id, item: "", q: "" }}>
                    {cleanDisplayName(row.player_name)}
                  </DrillDown>
                ) : cleanDisplayName(row.player_name)}</td>
                <td><DrillDown filters={filters} change={{ game: gameId }}>{row.game_title}</DrillDown></td>
                <td>
                  {row.next_game_start && row.account_id ? (
                    <DrillDown filters={filters} change={{
                      player: row.account_id, q: "", item: "", game: new Date(row.next_game_start).toISOString(),
                      from: nextDay < filters.from ? nextDay : filters.from,
                      to: nextDay > filters.to ? nextDay : filters.to,
                    }}>{status.text}</DrillDown>
                  ) : <span className={styles.resultKind} data-win={status.returned}>{status.text}</span>}
                </td>
              </tr>
            );
          })}
        </ReportTable>
      ) : null}
      <div className={styles.overviewGrid}>
        <Activity filters={filters} bars={timeline(rows, filters, (row) => row.game_start)} label="Посадки" />
        <Breakdown title="Сегменты игроков" filters={filters} items={attendanceBreakdown(allBySegment)} />
      </div>
      <div className={styles.contextGrid}>
        <ReportTable
          title="По дням недели"
          subtitle="Только дни, в которые проходили турниры"
          headers={["День недели", "Турниров", "Посадок", "Средняя явка"]}
          empty={activeWeekdays.length ? undefined : "За выбранный период нет посещений."}>
          {activeWeekdays.map((day) => (
            <tr key={day.dayIndex}>
              <td><strong>{day.label}</strong></td>
              <td>{prettyNumber(day.games)}</td>
              <td>{prettyNumber(day.entries)}</td>
              <td>{day.avgPlayers.toFixed(1)}</td>
            </tr>
          ))}
        </ReportTable>
        <ReportTable
          title="Турниры"
          subtitle={games.length > 8 ? "Последние 8. Любой турнир можно выбрать в фильтре." : undefined}
          headers={["Турнир", "Игроков", "Новичков", "Ранняя посадка", "Реэнтри"]}
          empty={games.length ? undefined : "За выбранный период нет итогов турниров."}>
          {games.slice(0, 8).map((game) => {
            const earlyTracked = game.early > 0 || Date.parse(game.id) >= EARLY_TRACKING_LAUNCH_MS;
            return (
              <tr key={game.id}>
                <td>
                  <DrillDown filters={filters} change={{ game: game.id }}>{game.title}</DrillDown>
                  <small><CalendarDays size={13} /> {timeLabel(game.id)}</small>
                  <TournamentLinks filters={filters} game={game.id} />
                </td>
                <td>{prettyNumber(game.players)}</td>
                <td>{game.newcomers ? (
                  <DrillDown filters={filters} change={{ game: game.id, item: "first" }}>{prettyNumber(game.newcomers)}</DrillDown>
                ) : "0"}</td>
                <td>{earlyTracked ? prettyNumber(game.early) : "—"}</td>
                <td>{prettyNumber(game.rebuys)}</td>
              </tr>
            );
          })}
        </ReportTable>
      </div>
      <ReportTable
        title="Активность игроков за период"
        subtitle="Кто ходил чаще всех в выбранном периоде"
        headers={["Игрок", "Игр за период", "Доля турниров", "Всего игр в клубе", "Реэнтри", "Последний визит · МСК"]}
        empty={topPlayersPage.total ? undefined : "За выбранный период нет посещений."}
        footer={<Pagination filters={filters} {...topPlayersPage} visible={topPlayersPage.rows.length} detail />}>
        {topPlayersPage.rows.map((player) => (
          <tr key={player.id ?? `name:${player.name}`}>
            <td>{player.id ? (
              <DrillDown filters={filters} change={{ player: player.id, q: "" }}>{player.name}</DrillDown>
            ) : player.name}</td>
            <td><strong className={styles.stockRemaining}>{prettyNumber(player.visits)}</strong></td>
            <td>{prettyPercent(player.shareOfGames)}</td>
            <td>{player.id ? prettyNumber(player.totalCareerGames) : "—"}</td>
            <td>{prettyNumber(player.rebuys)}</td>
            <td className={styles.dateCell}>{timeLabel(player.lastGameStart)}</td>
          </tr>
        ))}
      </ReportTable>
      <ReportTable
        title="Остывшие регуляры"
        subtitle="От 3 игр в клубе, не были 14+ дней · клик по игроку откроет его прошлые игры"
        headers={["Игрок", "Всего игр", "Последняя игра · МСК", "Дней без игр"]}
        empty={lapsedRows.length ? undefined : "Остывших регуляров по текущему фильтру нет."}>
        {lapsedRows.slice(0, 25).map((row) => (
          <tr key={row.account_id}>
            <td>
              <DrillDown
                filters={filters}
                change={{
                  player: row.account_id,
                  from: lapsedDrillFrom(row.last_game_start, filters.from),
                  game: "",
                  item: "",
                  q: "",
                }}>
                {cleanDisplayName(row.player_name)}
              </DrillDown>
            </td>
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
          const name = cleanDisplayName(row.player_name);
          return (
            <tr key={`${gameId}:${row.account_id ?? row.player_name}:${index}`}>
              <td className={styles.dateCell}>{timeLabel(row.game_start)}</td>
              <td>{row.account_id ? (
                <DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{name}</DrillDown>
              ) : name}</td>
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
