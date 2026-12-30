import Link from "next/link";
import { ArrowLeft, ArrowUpRight, CalendarDays, Star, Ticket, Zap } from "lucide-react";
import { reportDay, reportHref, rewardLabels, taskLabels, timeline, type Filters, type RewardMilestone, type TaskId } from "@/lib/analytics/filters";
import { countPlayers, gameBreakdown, matchesPlayer, pageOf, rewardRecipients, selectTasks, taskBreakdown, type Game, type Reward, type TaskEvent, type TaskGameProgress } from "@/lib/analytics/report";
import { Activity, Breakdown, DrillDown, LedgerHint, Metrics, Pagination, prettyNumber, ReportTable, timeLabel, TournamentLinks } from "./report-ui";
import { TaskProgress } from "./task-progress";
import styles from "./analytics.module.css";

const rewardTypes = [
  { milestone: 3, icon: Zap },
  { milestone: 6, icon: Star },
  { milestone: 9, icon: Ticket },
] as const;
const rewardsSection = "issued-rewards";
const recipientsSection = "reward-recipients";

function resultText({ task_id, result_value }: TaskEvent) {
  if (result_value === null) return "Посадка до старта";
  if (task_id.startsWith("top-")) return `${result_value}-е место`;
  if (task_id.startsWith("visits-")) return `Турниров за неделю · ${prettyNumber(result_value)}`;
  return `Нокаутов за неделю · ${prettyNumber(result_value)}`;
}

function RewardRecipients({ filters, milestone, issued }: {
  filters: Filters; milestone: RewardMilestone; issued: Reward[];
}) {
  const page = pageOf(rewardRecipients(issued), filters.detailPage, 15);

  return (
    <ReportTable id={recipientsSection} title={`Получатели награды «${rewardLabels[milestone]}»`}
      subtitle={`Игроков: ${prettyNumber(page.total)} · начислений: ${prettyNumber(issued.length)} за выбранный период`}
      actions={(
        <div className={styles.reportActions}>
          {filters.player || filters.q ? (
            <Link prefetch={false} href={`${reportHref(filters, { player: "", q: "" })}#${recipientsSection}`}>Все получатели</Link>
          ) : null}
          <Link prefetch={false} href={`${reportHref(filters, { reward: "" })}#${rewardsSection}`}>
            <ArrowLeft size={14} aria-hidden="true" /> Все награды
          </Link>
        </div>
      )}
      headers={["Игрок", "Начислений", "Последнее начисление · МСК", "Отчёты по игроку"]}
      empty={page.total ? undefined : "По выбранным фильтрам получателей нет."}
      footer={<Pagination filters={filters} {...page} visible={page.rows.length} detail sectionId={recipientsSection} />}>
      {page.rows.map(({ id, name, count, last }) => {
        const day = reportDay(last);
        const player = { player: id, q: "" };
        return (
          <tr key={id}>
            <td><DrillDown filters={filters} change={player} sectionId={recipientsSection}>{name}</DrillDown></td>
            <td><strong className={styles.stockRemaining}>{prettyNumber(count)}</strong></td>
            <td className={styles.dateCell}>
              <DrillDown filters={filters} change={{ from: day, to: day, game: "" }} sectionId={recipientsSection}>{timeLabel(last)}</DrillDown>
            </td>
            <td>
              <div className={styles.reportActions}>
                <DrillDown filters={filters} change={{ ...player, tab: "attendance" }}>Посещения</DrillDown>
                {milestone === 3 ? <DrillDown filters={filters} change={{ ...player, tab: "wheel" }}>Прокруты</DrillDown> : null}
              </div>
            </td>
          </tr>
        );
      })}
    </ReportTable>
  );
}

export function PassReport({ filters, tasks, rewards, played, progress }: {
  filters: Filters; tasks: TaskEvent[]; rewards: Reward[]; played: Game[]; progress: TaskGameProgress[];
}) {
  const rows = selectTasks(tasks, filters);
  const games = gameBreakdown(rows);
  const completionsByGame = new Map(games.map((game) => [game.id, game]));
  const gamesInTable = played.filter((game) => !filters.game || new Date(game.game_start).toISOString() === filters.game);
  const awards = Map.groupBy(rewards.filter((row) => matchesPlayer(row, filters)), (row) => row.milestone);
  const page = pageOf(rows, filters.page);
  const breakdown = taskBreakdown(selectTasks(tasks, { ...filters, item: "" }), filters);

  return (
    <>
      {filters.reward ? <RewardRecipients filters={filters} milestone={filters.reward} issued={awards.get(filters.reward) ?? []} /> : null}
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
        <section id={rewardsSection} className={styles.panel} aria-labelledby="rewards-title">
          <header className={styles.panelHead}>
            <div><h2 id="rewards-title">Выданные награды</h2><p>По дате начисления, с учётом фильтра по игроку</p></div>
          </header>
          <ul className={styles.rewardList}>
            {rewardTypes.map(({ milestone, icon: Icon }) => {
              const issued = awards.get(milestone) ?? [];
              const href = reportHref(filters, { reward: milestone, item: "", game: "" });
              return (
                <li key={milestone}>
                  <Link prefetch={false} href={`${href}#${recipientsSection}`}
                    aria-current={filters.reward === milestone ? "true" : undefined}>
                    <Icon size={18} aria-hidden="true" />
                    <span><strong>{rewardLabels[milestone]}</strong><small>Игроков {prettyNumber(countPlayers(issued))} · порог {milestone}</small></span>
                    <b>{prettyNumber(issued.length)}</b>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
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
                <td>
                  <DrillDown filters={filters} change={{ game: id }}>{game.game_title}</DrillDown>
                  <small><CalendarDays size={13} /> {timeLabel(id)}</small>
                  <TournamentLinks filters={filters} game={id} />
                </td>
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
