import { CalendarDays } from "lucide-react";
import { cleanDisplayName } from "@/lib/analytics/attendance";
import type { Filters } from "@/lib/analytics/filters";
import { pageOf } from "@/lib/analytics/report";
import {
  revenueArticleBreakdown,
  revenueCategory,
  revenueCategoryBreakdown,
  revenueCategoryLabels,
  revenueGameBreakdown,
  revenuePlayerBreakdown,
  revenueSummary,
  revenueTimeline,
  selectRevenue,
  type RevenueEntry,
} from "@/lib/analytics/revenue";
import {
  Activity,
  Breakdown,
  DrillDown,
  LedgerHint,
  Metrics,
  Pagination,
  prettyMoney,
  prettyNumber,
  prettyPercent,
  ReportTable,
  SheetsDataNotice,
  timeLabel,
  TournamentLinks,
} from "./report-ui";
import styles from "./analytics.module.css";

export function RevenueReport({ filters, entries }: {
  filters: Filters;
  entries: RevenueEntry[];
}) {
  const rows = selectRevenue(entries, filters);
  const summary = revenueSummary(rows);
  const allCategories = selectRevenue(entries, { ...filters, item: "" });
  const categories = revenueCategoryBreakdown(allCategories).map((item) => ({
    id: item.id,
    label: item.label,
    count: item.sum,
    players: item.players,
    detail: `Записей ${prettyNumber(item.count)} · игроков ${prettyNumber(item.players)}`,
  }));
  const articles = revenueArticleBreakdown(rows);
  const games = revenueGameBreakdown(rows);
  const players = pageOf(revenuePlayerBreakdown(rows), filters.detailPage, 15);
  const page = pageOf(rows, filters.page);

  return (
    <>
      <SheetsDataNotice from={filters.from} />
      <Metrics items={[
        { label: "Выручка начислено", value: prettyMoney(summary.billed), detail: `Оплачено · ${prettyMoney(summary.collected)}` },
        {
          label: "Средний чек",
          value: summary.entries ? prettyMoney(summary.avgCheck) : "—",
          detail: `Игроков · ${prettyNumber(summary.players)}`,
        },
        {
          label: "Доля допов",
          value: prettyPercent(summary.extrasShare),
          detail: `Реэнтри и аддоны · ${prettyMoney(summary.extrasSum)}`,
        },
        {
          label: "Не оплачено / долг",
          value: prettyMoney(summary.unpaid),
          detail: `Бесплатных входов · ${prettyNumber(summary.freeCount)}`,
        },
      ]} />
      <div className={styles.overviewGrid}>
        <Activity filters={filters} bars={revenueTimeline(rows, filters)} label="Выручка" formatValue={prettyMoney} />
        <Breakdown title="По способу оплаты" filters={filters} items={categories} formatValue={prettyMoney} />
      </div>
      <div className={styles.contextGrid}>
        <ReportTable
          title="Структура выручки"
          headers={["Статья", "Количество", "Сумма", "Доля"]}
          empty={rows.length ? undefined : "За выбранный период нет записей кассы."}>
          {articles.map((article) => (
            <tr key={article.id}>
              <td><strong>{article.label}</strong></td>
              <td>{prettyNumber(article.count)}</td>
              <td>{prettyMoney(article.sum)}</td>
              <td>{prettyPercent(summary.billed > 0 ? article.sum / summary.billed : null)}</td>
            </tr>
          ))}
        </ReportTable>
        <ReportTable
          title="Турниры"
          subtitle={games.length > 8 ? "Последние 8. Любой турнир можно выбрать в фильтре." : undefined}
          headers={["Турнир", "Игроков", "Начислено", "Оплачено", "Ср. чек"]}
          empty={games.length ? undefined : "За выбранный период нет турниров в кассе."}>
          {games.slice(0, 8).map((game) => (
            <tr key={game.id}>
              <td>
                <DrillDown filters={filters} change={{ game: game.id }}>{game.title}</DrillDown>
                <small><CalendarDays size={13} /> {timeLabel(game.id)}</small>
                <TournamentLinks filters={filters} game={game.id} />
              </td>
              <td>{prettyNumber(game.players)}</td>
              <td>{prettyMoney(game.billed)}</td>
              <td>{prettyMoney(game.collected)}</td>
              <td>{prettyMoney(game.avgCheck)}</td>
            </tr>
          ))}
        </ReportTable>
      </div>
      <ReportTable
        title="Топ игроков по выручке"
        headers={["Игрок", "Турниров", "Начислено", "Оплачено", "Долг", "Ср. чек"]}
        empty={players.total ? undefined : "За выбранный период нет данных по игрокам."}
        footer={<Pagination filters={filters} {...players} visible={players.rows.length} detail />}>
        {players.rows.map((row, index) => (
          <tr key={row.id ?? `${row.name}:${index}`}>
            <td>{row.id ? (
              <DrillDown filters={filters} change={{ player: row.id, q: "" }}>{row.name}</DrillDown>
            ) : row.name}</td>
            <td>{prettyNumber(row.games)}</td>
            <td><strong className={styles.stockRemaining}>{prettyMoney(row.billed)}</strong></td>
            <td>{prettyMoney(row.collected)}</td>
            <td>{row.unpaid > 0 ? prettyMoney(row.unpaid) : "—"}</td>
            <td>{prettyMoney(row.avgCheck)}</td>
          </tr>
        ))}
      </ReportTable>
      <ReportTable
        title="Журнал кассы"
        subtitle="Снимки кассы сохраняются при финише каждого турнира и обновляются при доплатах"
        headers={["Дата игры · МСК", "Игрок", "Турнир", "Вход", "Допы", "Итого", "Оплата"]}
        empty={page.total ? undefined : "За выбранный период нет записей в кассе."}
        footer={<Pagination filters={filters} {...page} visible={page.rows.length} />}>
        {page.rows.map((row) => {
          const category = revenueCategory(row);
          const gameId = new Date(row.game_start).toISOString();
          const extrasSum = row.reentries_sum + row.double_reentries_sum + row.addons_sum;
          const extrasCount = row.reentries_count + row.double_reentries_count + row.addons_count;
          return (
            <tr key={row.id}>
              <td className={styles.dateCell}>{timeLabel(row.game_start)}</td>
              <td>{row.account_id ? (
                <DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{cleanDisplayName(row.player_name)}</DrillDown>
              ) : cleanDisplayName(row.player_name)}</td>
              <td><DrillDown filters={filters} change={{ game: gameId }}>{row.game_title}</DrillDown></td>
              <td>{prettyMoney(row.ticket_sum)}</td>
              <td>{extrasSum > 0 ? `${prettyMoney(extrasSum)}${extrasCount > 0 ? ` (${prettyNumber(extrasCount)})` : ""}` : "—"}</td>
              <td><strong className={styles.stockRemaining}>{prettyMoney(row.total_sum)}</strong></td>
              <td>
                <DrillDown filters={filters} change={{ item: category }}>
                  <span className={styles.resultKind} data-win={category !== "unpaid" && category !== "free"}>
                    {revenueCategoryLabels[category]}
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
