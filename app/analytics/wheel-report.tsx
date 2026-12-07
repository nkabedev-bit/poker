import { prizeLabels, timeline, type Filters } from "@/lib/analytics/filters";
import type { WheelPrize } from "@/lib/battle-pass/public";
import { countPlayers, isWin, pageOf, prizeBreakdown, prizePlayers, selectDraws, stockCounts, type Draw, type Stock } from "@/lib/analytics/report";
import {
  Activity, Breakdown, DrillDown, LedgerHint, Metrics, monthLabel, Pagination, prettyNumber, ReportTable, timeLabel,
} from "./report-ui";
import styles from "./analytics.module.css";

const percentage = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });

export function WheelReport({ filters, draws, stock }: { filters: Filters; draws: Draw[]; stock: Stock[] }) {
  const rows = selectDraws(draws, filters);
  const wins = rows.filter(isWin);
  const page = pageOf(rows, filters.page);
  const allPrizes = selectDraws(draws, { ...filters, item: "" });
  const breakdown = prizeBreakdown(allPrizes);
  const capped = new Set(stock.map(({ prize }) => prize));
  const prize = filters.item as WheelPrize | "";
  const players = prize ? pageOf(prizePlayers(allPrizes, prize), filters.detailPage, 15) : null;
  return (
    <>
      <Metrics items={[
        { label: "Прокрутов", value: rows.length, detail: "Включая повторные попытки" },
        { label: "Игроков", value: countPlayers(rows), detail: "Уникальные аккаунты" },
        { label: "Призовых выигрышей", value: wins.length, detail: "Призы клуба, мерч и бонусы" },
        { label: "Доля призовых прокрутов", value: rows.length ? percentage.format(wins.length / rows.length) : "—" },
      ]} />
      {prize && players ? (
        <ReportTable title="У кого выпал этот результат" subtitle={prizeLabels[prize]}
          headers={["Игрок", "Выпало раз", "Всего прокрутов игрока", "Доля прокрутов", "Последнее выпадение · МСК"]}
          empty={players.total ? undefined : "За выбранный период у игроков нет такого результата."}
          footer={<Pagination filters={filters} {...players} visible={players.rows.length} detail />}>
          {players.rows.map(({ id, name, count, attempts, last }) => (
            <tr key={id}>
              <td><DrillDown filters={filters} change={{ player: id, q: "" }}>{name}</DrillDown></td>
              <td><strong className={styles.stockRemaining}>{prettyNumber(count)}</strong></td>
              <td>{prettyNumber(attempts)}</td>
              <td>{percentage.format(count / attempts)}</td>
              <td className={styles.dateCell}>{last ? timeLabel(last) : "—"}</td>
            </tr>
          ))}
        </ReportTable>
      ) : null}
      <div className={styles.overviewGrid}>
        <Activity filters={filters} bars={timeline(rows, filters, (row) => row.created_at)} label="Прокруты" />
        <Breakdown title="Что выпадало" filters={filters} items={breakdown} />
      </div>
      <ReportTable title="Запас призов" subtitle={`${monthLabel(filters.month)} · весь клуб · неделя с понедельника 12:00 МСК`}
        headers={["Приз", "Лимит на месяц", "Выиграно за месяц", "Остаток месяца", "Лимит на неделю", "Выиграно за неделю", "Доступно к розыгрышу"]}
        empty={stock.length ? undefined : "Данные о запасе пока недоступны."}>
        {stock.map((item) => {
          const { available, remaining } = stockCounts(item);
          return (
            <tr key={item.prize}>
              <td><DrillDown filters={filters} change={{ item: item.prize }}>{prizeLabels[item.prize]}</DrillDown></td>
              <td>{prettyNumber(item.monthly_cap)}</td>
              <td>{prettyNumber(item.won)}</td>
              <td><strong className={styles.stockRemaining}>{prettyNumber(remaining)}</strong></td>
              <td>{prettyNumber(item.weekly_cap)}</td>
              <td>{item.won_this_week === null ? "—" : prettyNumber(item.won_this_week)}</td>
              <td><span className={styles.availability} data-available={(available ?? 0) > 0}>{available === null ? "—" : prettyNumber(available)}</span></td>
            </tr>
          );
        })}
      </ReportTable>
      <ReportTable title="Журнал прокрутов" subtitle="Каждая попытка и её результат"
        headers={["Дата и время · МСК", "Игрок", "Результат", "Тип результата"]}
        empty={page.total ? undefined : "За выбранный период нет прокрутов."}
        footer={<Pagination filters={filters} {...page} visible={page.rows.length} />}>
        {page.rows.map((row) => (
          <tr key={row.id}>
            <td className={styles.dateCell}>{timeLabel(row.created_at)}</td>
            <td>{row.account_id ? (
              <DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>{row.player_name}</DrillDown>
            ) : row.player_name}</td>
            <td><DrillDown filters={filters} change={{ item: row.prize }}>{prizeLabels[row.prize]}</DrillDown></td>
            <td><span className={styles.resultKind} data-win={isWin(row)}>
              {capped.has(row.prize) ? "Приз с лимитом" : isWin(row) ? "Приз" : row.prize === "repeat" ? "Повтор" : "Предсказание"}
            </span></td>
          </tr>
        ))}
      </ReportTable>
      {page.total ? <LedgerHint /> : null}
    </>
  );
}
