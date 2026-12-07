import Link from "next/link";
import { ArrowLeft, Target } from "lucide-react";
import { progressLabels, reportDay, reportHref, taskLabels, type Filters, type ProgressStatus, type TaskId } from "@/lib/analytics/filters";
import { countPlayers, pageOf, taskProgressReport, taskStatus, type TaskGameProgress } from "@/lib/analytics/report";
import { dayLabel, DrillDown, Metrics, Pagination, prettyNumber, ReportTable, timeLabel } from "./report-ui";
import styles from "./analytics.module.css";

const percentage = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });
const statuses = ["done", "partial", "none"] as const;

function ProgressValue({ row }: { row: TaskGameProgress }) {
  const { metric, target, result_value: value } = row;
  if (metric === "place") return value === null ? "Место не зафиксировано" : `${prettyNumber(value)}-е место`;
  if (metric === "early") return value ? "Была ранняя посадка" : "Без ранней посадки";

  const actual = value ?? 0;
  return (
    <div className={styles.taskValue}>
      <strong>{prettyNumber(actual)} / {prettyNumber(target)}</strong>
      <progress value={Math.min(actual, target)} max={target} aria-label={taskLabels[row.task_id]} />
    </div>
  );
}

function remaining({ metric, target, result_value: value, completed }: TaskGameProgress) {
  if (completed) return "—";
  if (metric === "early") return "Сесть до старта";
  if (metric === "place") return value === null ? `Попасть в топ-${target}` : `Улучшить место на ${prettyNumber(value - target)}`;
  return `Ещё ${prettyNumber(Math.max(0, target - (value ?? 0)))}`;
}

function gameValue({ metric, game_value: value }: TaskGameProgress) {
  if (metric === "place") return value === null ? "Место не зафиксировано" : `${prettyNumber(value)}-е место`;
  if (metric === "early") return value ? "Посадка до старта" : "Без ранней посадки";
  if (metric === "visits") return "+1 турнир";
  return `+${prettyNumber(value ?? 0)}`;
}

export function TaskProgress({ filters, task, rows }: { filters: Filters; task: TaskId; rows: TaskGameProgress[] }) {
  const { snapshots, history } = taskProgressReport(rows, filters);
  const counts = { done: 0, partial: 0, none: 0 };
  for (const row of snapshots) counts[taskStatus(row)]++;

  const weeks = Map.groupBy(snapshots, ({ week_start }) => week_start);
  const weekCount = weeks.size;
  const selected = filters.progress ? snapshots.filter((row) => taskStatus(row) === filters.progress) : snapshots;
  const page = pageOf(selected, filters.detailPage, 15);
  const description = filters.game
    ? "Прогресс игроков после выбранного турнира с учётом предыдущих игр недели."
    : "Одна строка на игрока за неделю. Прогресс считается с начала недели.";

  return (
    <div className={styles.detailSection}>
      <div className={styles.detailHeading}>
        <div>
          <span><Target size={17} /> Детализация задания</span>
          <h2>{taskLabels[task]}</h2>
        </div>
        <Link prefetch={false} className={styles.textLink} href={reportHref(filters, { item: "" })}>
          <ArrowLeft size={15} /> Все задания
        </Link>
      </div>
      <Metrics items={[
        { label: "Игроков в отчёте", value: countPlayers(snapshots) },
        { label: weekCount > 1 ? "Выполнено за все недели" : "Игроков выполнили", value: counts.done },
        { label: weekCount > 1 ? "В процессе за все недели" : "Игроков в процессе", value: counts.partial },
        { label: "Доля завершения", value: snapshots.length ? percentage.format(counts.done / snapshots.length) : "—",
          detail: weekCount > 1 ? "По игрокам и неделям" : "Среди игроков в отчёте" },
      ]} />
      <nav className={styles.statusFilters} aria-label="Фильтр прогресса">
        <Link prefetch={false} href={reportHref(filters, { progress: "" })} aria-current={filters.progress ? undefined : "true"}>
          Все <strong>{prettyNumber(snapshots.length)}</strong>
        </Link>
        {statuses.map((status: ProgressStatus) => (
          <Link key={status} prefetch={false} aria-current={filters.progress === status ? "true" : undefined}
            href={reportHref(filters, { progress: status })}>
            {progressLabels[status]} <strong>{prettyNumber(counts[status])}</strong>
          </Link>
        ))}
      </nav>
      {history.length ? (
        <ReportTable title="Прогресс игрока по турнирам"
          subtitle="Включены более ранние турниры той же недели."
          headers={["Дата игры · МСК", "Турнир", "В этой игре", "Прогресс недели", "Статус после игры"]}>
          {history.map((row) => (
            <tr key={row.game_start}>
              <td className={styles.dateCell}>{timeLabel(row.game_start)}<small>Неделя с {dayLabel(row.week_start)}</small></td>
              <td><DrillDown filters={filters} change={{ game: new Date(row.game_start).toISOString(),
                week: new Date(row.week_start).toISOString(), from: reportDay(row.game_start),
                to: reportDay(row.game_start) }}>{row.game_title}</DrillDown></td>
              <td>{gameValue(row)}</td>
              <td><ProgressValue row={row} /></td>
              <td><span className={styles.taskStatus} data-status={taskStatus(row)}>{progressLabels[taskStatus(row)]}</span></td>
            </tr>
          ))}
        </ReportTable>
      ) : null}
      <ReportTable title="Прогресс игроков" subtitle={description}
        headers={["Игрок", "Неделя с понедельника", "Текущий результат", "До цели", "Турниров", "Статус"]}
        empty={selected.length ? undefined : "По выбранным фильтрам прогресс игроков отсутствует."}
        footer={<Pagination filters={filters} {...page} visible={page.rows.length} detail />}>
        {page.rows.map((row) => {
          const week = new Date(row.week_start).toISOString();
          const status = taskStatus(row);
          return (
            <tr key={`${row.account_id}:${week}`}>
              <td><DrillDown filters={filters} change={{ player: row.account_id, week, q: "", progress: "" }}>{row.player_name}</DrillDown></td>
              <td className={styles.dateCell}>{dayLabel(week)}</td>
              <td><ProgressValue row={row} /></td>
              <td>{remaining(row)}</td>
              <td>{prettyNumber(row.games_played)}</td>
              <td><span className={styles.taskStatus} data-status={status}>{progressLabels[status]}</span></td>
            </tr>
          );
        })}
      </ReportTable>
      {weekCount > 1 ? (
        <ReportTable title="Сравнение недель" subtitle="Неделя Боевого пропуска начинается в понедельник в 12:00 МСК."
          headers={["Неделя", "Игроков", "Выполнили", "В процессе", "Без прогресса", "Доля завершения"]}>
          {[...weeks].map(([start, players]) => {
            const done = players.filter((row) => row.completed).length;
            const partial = players.filter((row) => taskStatus(row) === "partial").length;
            return (
              <tr key={start}>
                <td><DrillDown filters={filters} change={{ week: new Date(start).toISOString(), progress: "" }}>С {dayLabel(start)}</DrillDown></td>
                <td>{prettyNumber(players.length)}</td>
                <td>{prettyNumber(done)}</td>
                <td>{prettyNumber(partial)}</td>
                <td>{prettyNumber(players.length - done - partial)}</td>
                <td>{percentage.format(done / players.length)}</td>
              </tr>
            );
          })}
        </ReportTable>
      ) : null}
    </div>
  );
}
