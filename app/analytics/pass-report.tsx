import { CalendarDays, Star, Ticket, Zap } from "lucide-react";
import { taskLabels, timeline, type Filters, type TaskId } from "@/lib/analytics/filters";
import { countPlayers, gameBreakdown, matchesPlayer, pageOf, selectTasks, taskBreakdown, type Game, type Reward, type TaskEvent, type TaskGameProgress } from "@/lib/analytics/report";
import { Activity, Breakdown, DrillDown, LedgerHint, Metrics, Pagination, prettyNumber, ReportTable, timeLabel } from "./report-ui";
import { TaskProgress } from "./task-progress";
import styles from "./analytics.module.css";

const rewardTypes = [
  { milestone: 3, label: "Спин", icon: Zap },
  { milestone: 6, label: "+15 очков Series", icon: Star },
  { milestone: 9, label: "Две проходки", icon: Ticket },
] as const;

function resultText({ task_id, result_value }: TaskEvent) {
  if (result_value === null) return "Посадка до старта";
  if (task_id.startsWith("top-")) return `${result_value}-е место`;
  if (task_id.startsWith("visits-")) return `Турниров за неделю · ${prettyNumber(result_value)}`;
  return `Нокаутов за неделю · ${prettyNumber(result_value)}`;
}

export function PassReport({ filters, tasks, rewards, played, progress }: {
  filters: Filters; tasks: TaskEvent[]; rewards: Reward[]; played: Game[]; progress: TaskGameProgress[];
}) {
  const rows = selectTasks(tasks, filters);
  const games = gameBreakdown(rows);
  const completionsByGame = new Map(games.map((game) => [game.id, game]));
  const gamesInTable = played.filter((game) => !filters.game || new Date(game.game_start).toISOString() === filters.game);
  const awards = rewards.filter((row) => matchesPlayer(row, filters));
  const page = pageOf(rows, filters.page);
  const breakdown = taskBreakdown(selectTasks(tasks, { ...filters, item: "" }));

  return (
    <>
      {filters.item ? <TaskProgress filters={filters} task={filters.item as TaskId} rows={progress} /> : null}
      <Metrics items={[
        { label: "Выполнено заданий", value: rows.length, detail: "По одному зачёту за цель в неделю" },
        { label: "Игроков с заданиями", value: countPlayers(rows), detail: "Уникальные аккаунты" },
        { label: "Турниров с зачётами", value: games.length, detail: "Игры, на которых закрылись задания" },
        { label: "Видов заданий выполнено", value: new Set(rows.map(({ task_id }) => task_id)).size, detail: "Из 9 доступных целей" },
      ]} />
      <div className={styles.overviewGrid}>
        <Activity filters={filters} bars={timeline(rows, filters, (row) => row.game_start)} label="Выполненные задания" />
        <Breakdown title="Какие задания выполняют" filters={filters} items={breakdown} />
      </div>
      <div className={styles.contextGrid}>
        <section className={styles.panel} aria-labelledby="rewards-title">
          <header className={styles.panelHead}>
            <div><h2 id="rewards-title">Выданные награды</h2><p>По дате начисления, с учётом фильтра по игроку</p></div>
          </header>
          <ul className={styles.rewardList}>
            {rewardTypes.map(({ milestone, label, icon: Icon }) => {
              const issued = awards.filter((award) => award.milestone === milestone);
              return (
                <li key={milestone}>
                  <Icon size={18} />
                  <span><strong>{label}</strong><small>Игроков {prettyNumber(countPlayers(issued))} · порог {milestone}</small></span>
                  <b>{prettyNumber(issued.length)}</b>
                </li>
              );
            })}
          </ul>
        </section>
        <ReportTable title="Турниры" subtitle={gamesInTable.length > 6 ? "Последние 6. Любой турнир можно выбрать в фильтре." : undefined}
          headers={["Турнир", "Сыграли всего", "Выполнили задания", "Заданий"]} empty={gamesInTable.length ? undefined : "За выбранный период нет итогов турниров."}>
          {gamesInTable.slice(0, 6).map((game) => {
            const id = new Date(game.game_start).toISOString();
            const completion = completionsByGame.get(id);
            return (
              <tr key={id}>
                <td><DrillDown filters={filters} change={{ game: id }}>{game.game_title}</DrillDown><small><CalendarDays size={13} /> {timeLabel(id)}</small></td>
                <td>{prettyNumber(game.players)}</td>
                <td>{prettyNumber(completion?.players ?? 0)}</td>
                <td>{prettyNumber(completion?.count ?? 0)}</td>
              </tr>
            );
          })}
        </ReportTable>
      </div>
      <ReportTable title="Журнал выполнения"
        subtitle="Турнир, на котором игрок закрыл задание этой недели"
        headers={["Дата игры · МСК", "Игрок", "Задание", "Турнир", "Результат при зачёте"]}
        empty={page.total ? undefined : "За выбранный период нет зачтённых заданий."}
        footer={<Pagination filters={filters} {...page} visible={page.rows.length} />}>
        {page.rows.map((row) => (
          <tr key={`${row.account_id}:${row.week_start}:${row.task_id}`}>
            <td className={styles.dateCell}>{timeLabel(row.game_start)}</td>
            <td><DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{row.player_name}</DrillDown></td>
            <td><DrillDown filters={filters} change={{ item: row.task_id }}>{taskLabels[row.task_id]}</DrillDown></td>
            <td><DrillDown filters={filters} change={{ game: new Date(row.game_start).toISOString() }}>{row.game_title}</DrillDown></td>
            <td>{resultText(row)}</td>
          </tr>
        ))}
      </ReportTable>
      {page.total ? <LedgerHint /> : null}
    </>
  );
}
