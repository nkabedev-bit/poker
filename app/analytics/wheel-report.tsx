import Link from "next/link";
import { Orbit, Wallet } from "lucide-react";
import { prizeLabels, reportHref, timeline, type Filters } from "@/lib/analytics/filters";
import type { WheelPrize } from "@/lib/battle-pass/public";
import { countPlayers, isWin, matchesPlayer, pageOf, prizeBreakdown, prizePlayers, selectDraws, stockCounts, type Draw, type Stock } from "@/lib/analytics/report";
import {
  selectWheelBalances, spinSourceBreakdown, spinSourceLabels, spinSourceOrder, spinSourceShortLabels,
  spinsForSource, wheelBalancesSummary,
  type SpinSource, type WheelBalanceFilter, type WheelPlayerBalance,
} from "@/lib/analytics/wheel-balances";
import {
  computeWeeklyCapExhaustion,
  isMaterialPrize,
  isPhysicalPrize,
  wheelFulfillmentSummary,
  type WheelSpinGrant,
} from "@/lib/analytics/wheel-insights";
import {
  Activity, Breakdown, DrillDown, LedgerHint, Metrics, monthLabel, Pagination, prettyNumber, ReportTable, timeLabel,
} from "./report-ui";
import styles from "./analytics.module.css";

const percentage = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });

function SpinSourcesBreakdown({ filters, rows, titleId, periodGrantsCount }: {
  filters: Filters;
  rows: readonly WheelPlayerBalance[];
  titleId: string;
  periodGrantsCount?: number;
}) {
  const items = spinSourceBreakdown(rows);
  const largest = Math.max(1, ...items.map(({ count }) => count));
  const totalEarned = items.reduce((sum, item) => sum + item.count, 0);

  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      <header className={styles.panelHead}>
        <div>
          <h2 id={titleId}>За что игроки получали спины</h2>
          <p>
            За всё время начислено {prettyNumber(totalEarned)}
            {periodGrantsCount !== undefined ? ` · за выбранный период без достижений ${prettyNumber(periodGrantsCount)}` : ""}
            {" · нажмите на источник, чтобы увидеть игроков"}
          </p>
        </div>
        {filters.spinSource ? (
          <Link className={styles.textLink} prefetch={false}
            href={reportHref(filters, { wheelView: "balances", spinSource: "", balanceFilter: "" })}>
            Все источники
          </Link>
        ) : null}
      </header>
      <ul className={styles.breakdown}>
        {items.map(({ id, label, count, players }) => {
          const active = filters.wheelView === "balances" && filters.spinSource === id;
          return (
            <li key={id}>
              <Link prefetch={false}
                aria-current={active ? "true" : undefined}
                href={reportHref(filters, {
                  wheelView: "balances",
                  spinSource: active ? "" : id,
                  balanceFilter: "",
                })}>
                <span className={styles.breakdownLabel}>{label}</span>
                <strong>{prettyNumber(count)}</strong>
                <span className={styles.miniBar} aria-hidden="true">
                  <i style={{ width: `${count * 100 / largest}%` }} />
                </span>
                <small>Игроков {prettyNumber(players)}</small>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PlayerSourceBadges({ row, activeSource }: { row: WheelPlayerBalance; activeSource: SpinSource | "" }) {
  const entries = spinSourceOrder
    .map((id) => ({ id, count: spinsForSource(row, id) }))
    .filter(({ count }) => count > 0);
  if (entries.length === 0) return null;
  return (
    <div className={styles.sourceBadges}>
      {entries.map(({ id, count }) => (
        <span key={id} className={styles.sourceBadge} data-active={activeSource === id || undefined}>
          {spinSourceShortLabels[id]} <b>{prettyNumber(count)}</b>
        </span>
      ))}
    </div>
  );
}

function WheelBalancesView({ filters, balances, periodGrantsCount }: {
  filters: Filters;
  balances: WheelPlayerBalance[];
  periodGrantsCount?: number;
}) {
  const { byPlayer, bySource, visible, mode } = selectWheelBalances(balances, filters);
  const summary = wheelBalancesSummary(bySource);
  const neverSpun = bySource.filter((row) => row.balance > 0 && row.spent === 0);
  const neverSpunSpins = neverSpun.reduce((sum, row) => sum + row.balance, 0);
  const page = pageOf(visible, filters.page, 25);

  const filterChips: { id: Exclude<WheelBalanceFilter, "">; label: string; count: number }[] = [
    { id: "positive", label: "Есть прокруты", count: summary.playersWithBalance },
    { id: "zero", label: "Израсходовали (0)", count: summary.playersWithZero },
    { id: "all", label: "Все игроки", count: summary.totalPlayers },
  ];

  const tableSubtitle = filters.spinSource
    ? `Источник: ${spinSourceLabels[filters.spinSource]} · сортировка по числу спинов из этого источника`
    : "Текущий остаток на сейчас · не зависит от выбранного периода";

  return (
    <>
      <Metrics items={[
        {
          label: "Доступно прокрутов",
          value: summary.totalBalance,
          detail: neverSpun.length > 0
            ? `Из них ${prettyNumber(neverSpunSpins)} у ${prettyNumber(neverSpun.length)} не крутивших`
            : "Можно крутить прямо сейчас",
        },
        {
          label: "Игроков с балансом",
          value: summary.playersWithBalance,
          detail: `Из ${prettyNumber(summary.totalPlayers)} с историей спинов`,
        },
        {
          label: "Всего начислено",
          value: summary.totalEarned,
          detail: summary.totalLocked > 0
            ? `Ещё ${prettyNumber(summary.totalLocked)} откроются в следующие недели`
            : "БП, ачивки, отзывы, время и визиты",
        },
        { label: "Потрачено спинов", value: summary.totalSpent, detail: "Без учёта повторных прокрутов" },
      ]} />
      <SpinSourcesBreakdown filters={filters} rows={byPlayer} titleId="wheel-sources-balances" periodGrantsCount={periodGrantsCount} />
      <nav className={styles.statusFilters} aria-label="Фильтр по балансу прокрутов">
        {filterChips.map(({ id, label, count }) => (
          <Link key={id} prefetch={false}
            aria-current={mode === id ? "true" : undefined}
            href={reportHref(filters, { wheelView: "balances", balanceFilter: id })}>
            {label} <strong>{prettyNumber(count)}</strong>
          </Link>
        ))}
      </nav>
      <ReportTable
        title="Актуальный баланс прокрутов"
        subtitle={tableSubtitle}
        headers={["Игрок", "Баланс", "За что начислено", "Потрачено", "Последний прокрут · МСК", "Журнал"]}
        empty={page.total ? undefined : (
          mode === "positive" && summary.totalPlayers > 0
            ? "У найденных игроков сейчас нет неиспользованных прокрутов."
            : "Нет игроков с историей прокрутов по выбранным фильтрам."
        )}
        footer={<Pagination filters={filters} {...page} visible={page.rows.length} />}>
        {page.rows.map((row) => (
          <tr key={row.account_id}>
            <td>
              <DrillDown filters={filters} change={{ player: row.account_id, q: "" }}>
                {row.player_name}
              </DrillDown>
            </td>
            <td>
              <span className={styles.availability} data-available={row.balance > 0}>
                {prettyNumber(row.balance)}
              </span>
              {row.locked_achievement_spins > 0 ? (
                <small>+{prettyNumber(row.locked_achievement_spins)} позже</small>
              ) : null}
            </td>
            <td>
              <strong className={styles.stockRemaining}>{prettyNumber(row.earned)}</strong>
              <PlayerSourceBadges row={row} activeSource={filters.spinSource} />
            </td>
            <td>{prettyNumber(row.spent)}</td>
            <td className={styles.dateCell}>{row.last_draw_at ? timeLabel(row.last_draw_at) : "Не крутил"}</td>
            <td>
              <DrillDown filters={filters} change={{ wheelView: "", balanceFilter: "", spinSource: "", player: row.account_id, q: "" }}>
                Прокруты
              </DrillDown>
            </td>
          </tr>
        ))}
      </ReportTable>
    </>
  );
}

export function WheelReport({ filters, draws, stock, balances, spinGrants, priorDraws }: {
  filters: Filters;
  draws: Draw[];
  stock: Stock[];
  balances: WheelPlayerBalance[];
  spinGrants?: WheelSpinGrant[];
  priorDraws?: Draw[];
}) {
  const { byPlayer } = selectWheelBalances(balances, filters);
  const balanceSummary = wheelBalancesSummary(byPlayer);
  const periodGrantsCount = spinGrants?.filter(row => matchesPlayer(row, filters)).length;
  const isBalances = filters.wheelView === "balances";

  const subTabs = (
    <nav className={styles.subTabs} aria-label="Разделы Колеса удачи">
      <Link prefetch={false} aria-current={!isBalances ? "page" : undefined}
        href={reportHref(filters, { wheelView: "", balanceFilter: "" })}>
        <Orbit size={15} aria-hidden="true" /> Обзор и журнал
      </Link>
      <Link prefetch={false} aria-current={isBalances ? "page" : undefined}
        href={reportHref(filters, { wheelView: "balances" })}>
        <Wallet size={15} aria-hidden="true" /> Баланс прокрутов
        <strong>{prettyNumber(balanceSummary.totalBalance)}</strong>
      </Link>
    </nav>
  );

  if (isBalances) {
    return (
      <>
        {subTabs}
        <WheelBalancesView filters={filters} balances={balances} periodGrantsCount={periodGrantsCount} />
      </>
    );
  }

  const rows = selectDraws(draws, filters);
  const wins = rows.filter(isWin);
  const materialWins = rows.filter((row) => isMaterialPrize(row.prize));
  const nonMaterialWins = wins.length - materialWins.length;
  const repeatDraws = rows.filter((row) => row.prize === "repeat").length;
  const spentSpins = rows.length - repeatDraws;
  const fulfillment = wheelFulfillmentSummary(rows);
  const page = pageOf(rows, filters.page);
  const allPrizes = selectDraws(draws, { ...filters, item: "" });
  const weeklyExhaustion = computeWeeklyCapExhaustion(draws, stock, priorDraws);
  const breakdown = prizeBreakdown(allPrizes);
  const capped = new Set(stock.map(({ prize }) => prize));
  const prize = filters.item as WheelPrize | "";
  const players = prize ? pageOf(prizePlayers(allPrizes, prize), filters.detailPage, 15) : null;
  return (
    <>
      {subTabs}
      <Metrics items={[
        {
          label: "Прокрутов",
          value: rows.length,
          detail: `Потрачено спинов: ${prettyNumber(spentSpins)} · повторов: ${prettyNumber(repeatDraws)}`,
        },
        { label: "Игроков", value: countPlayers(rows), detail: "Уникальные аккаунты" },
        {
          label: "Материальные призы",
          value: materialWins.length,
          detail: `${rows.length ? percentage.format(materialWins.length / rows.length) : "—"} · трек и плашка: ${prettyNumber(nonMaterialWins)}`,
        },
        {
          label: "Выдача мерча",
          value: fulfillment.merch_won > 0 ? `${prettyNumber(fulfillment.merch_issued)} / ${prettyNumber(fulfillment.merch_won)}` : "—",
          detail: fulfillment.merch_pending > 0
            ? `Ожидают выдачи: ${prettyNumber(fulfillment.merch_pending)}`
            : fulfillment.merch_won > 0 ? "Весь мерч выдан" : "Мерч не выпадал",
        },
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
      <SpinSourcesBreakdown filters={filters} rows={byPlayer} titleId="wheel-sources-overview" periodGrantsCount={periodGrantsCount} />
      {weeklyExhaustion.length > 0 ? (
        <ReportTable
          title="Недельные лимиты призов"
          subtitle="Весь клуб за выбранный период. Нумерация прокрутов начинается в понедельник в 12:00 МСК."
          headers={["Неделя · МСК", "Прокрутов", "Материальные призы", "Прокруты после исчерпания 5 из 6 лимитов", "Лимиты, исчерпанные за период"]}>
          {weeklyExhaustion.map((week) => (
            <tr key={week.week_start}>
              <td className={styles.dateCell}>{timeLabel(week.week_start)}</td>
              <td>{prettyNumber(week.draws)} <small>({prettyNumber(week.spent_spins)} спинов)</small></td>
              <td>
                <strong className={styles.stockRemaining}>{prettyNumber(week.material_wins)}</strong>{" "}
                <small>({percentage.format(week.material_win_rate)})</small>
              </td>
              <td>
                <span className={styles.availability} data-available={week.draws_with_depleted_caps === 0}>
                  {prettyNumber(week.draws_with_depleted_caps)}
                </span>{" "}
                <small>({percentage.format(week.depleted_share)})</small>
              </td>
              <td>
                {week.exhausted_prizes.length > 0
                  ? week.exhausted_prizes.map((hit) => `${prizeLabels[hit.prize]} (#${hit.draw_number})`).join(", ")
                  : "За период новых нет"}
              </td>
            </tr>
          ))}
        </ReportTable>
      ) : null}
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
        headers={["Дата и время · МСК", "Игрок", "Результат", "Тип результата", "Выдача"]}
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
              {capped.has(row.prize) || isMaterialPrize(row.prize) ? "Приз с лимитом" : isWin(row) ? "Бонус" : row.prize === "repeat" ? "Повтор" : "Предсказание"}
            </span></td>
            <td className={styles.dateCell}>
              {isPhysicalPrize(row.prize)
                ? (row.issued_at ? `Выдан · ${timeLabel(row.issued_at)}` : "Ожидает выдачи")
                : "—"}
            </td>
          </tr>
        ))}
      </ReportTable>
      {page.total ? <LedgerHint /> : null}
    </>
  );
}
