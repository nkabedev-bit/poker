import type { CSSProperties } from "react";
import { TIMER_FONT_CLASSES } from "@/components/public/timer-fonts";
import { countWord } from "@/lib/raffle/raffle-scenes";
import { formatClock } from "@/lib/timer/calculate";
import {
  afterBreakBlindsFontSize,
  CHIP_COUNT_MAX_COLUMNS,
  chipCountNameSize,
  findNextPlayLevel,
  formatWallClock,
  SHORT_STACK_BIG_BLINDS,
  type ChipCountBoard,
  type ChipCountTable,
} from "@/lib/timer/chip-count";
import type { BlindLevel, TimerStatus, TournamentPlayer } from "@/lib/timer/types";
import "./chip-count-break.css";

type ChipCountBreakProps = {
  averageStack: number;
  breakChipNotice: string | null;
  chipCount: ChipCountBoard;
  currentLevelIndex: number;
  levels: readonly BlindLevel[];
  now: Date;
  players: readonly TournamentPlayer[];
  remainingSeconds: number;
  status: TimerStatus;
  totalChips: number;
};

/** Rows a table is laid out for: a short table keeps the rows of a full one. */
const MIN_ROWS = 9;

function formatChips(value: number | null | undefined) {
  return value == null ? "—" : value.toLocaleString("ru-RU");
}

/**
 * The break once the dealers have counted the stacks: the break's clock, the blinds the
 * room comes back to and the evening's numbers in a band along the top, and every table
 * below it, seat by seat, with each player's stack.
 *
 * Drawn on the 1920 × 1008 board under the header and scaled as one piece, like the
 * clock: four tables of ten stand side by side on one screen.
 */
export function ChipCountBreak(props: ChipCountBreakProps) {
  const { chipCount } = props;
  const columns = Math.max(1, Math.min(CHIP_COUNT_MAX_COLUMNS, chipCount.tables.length));
  const rows = Math.max(MIN_ROWS, ...chipCount.tables.map((table) => table.playersCount));
  const showsBigBlinds = Boolean(findNextPlayLevel(props.levels, props.currentLevelIndex)?.level.bigBlind);

  return (
    <div className="cc-frame">
      <section aria-label="Чип-каунт" className={`cc ${TIMER_FONT_CLASSES}`}>
        <BreakBand {...props} />

        <div className="cc__head">
          <h2 className="cc__title">Чип-каунт</h2>
          <div className="cc__legend">
            <span className="cc__legend-item">
              <CrownIcon className="cc__legend-crown" />
              лидер зала
            </span>
            {showsBigBlinds ? (
              <span className="cc__legend-item">
                <span className="cc__legend-short" />
                меньше {SHORT_STACK_BIG_BLINDS} BB
              </span>
            ) : null}
            <span>
              {chipCount.countedTables < chipCount.tables.length
                ? `Посчитано ${chipCount.countedTables} из ${chipCount.tables.length} · обновлено в `
                : "Обновлено в "}
              <strong>{formatWallClock(new Date(chipCount.updatedAt))}</strong>
            </span>
          </div>
        </div>

        <div
          className={columns === 1 ? "cc__grid cc__grid--one" : "cc__grid"}
          style={{ "--cc-columns": columns, "--cc-rows": rows } as CSSProperties}
        >
          {chipCount.tables.map((table) =>
            table.counted ? (
              <TableCard columns={columns} key={table.number} table={table} />
            ) : (
              <PendingCard key={table.number} table={table} />
            ),
          )}
        </div>
      </section>
    </div>
  );
}

function BreakBand({
  averageStack,
  breakChipNotice,
  currentLevelIndex,
  levels,
  now,
  players,
  remainingSeconds,
  status,
  totalChips,
}: ChipCountBreakProps) {
  const ticking = status === "running" || status === "break";
  const nextPlay = findNextPlayLevel(levels, currentLevelIndex);
  const active = players.filter((player) => player.status === "active").length;
  const entries = players.reduce(
    (total, player) => total + 1 + Math.max(0, player.rebuys ?? 0) + Math.max(0, player.doubleRebuys ?? 0),
    0,
  );
  const bigBlind = nextPlay?.level.bigBlind ?? 0;
  const averageBigBlinds = bigBlind > 0 && averageStack > 0 ? Math.round(averageStack / bigBlind) : null;
  const ante = Number(nextPlay?.level.ante) || 0;

  return (
    <div className="cc__band">
      <div className="cc__tile cc__break">
        <span className="cc__break-title">Перерыв</span>
        <strong className={ticking ? "cc__timer" : "cc__timer cc__timer--idle"}>
          {formatClock(remainingSeconds)}
        </strong>
        <span className="cc__resume">
          {ticking ? (
            <>
              Игра возобновится в <strong>{formatWallClock(now, remainingSeconds)}</strong>
            </>
          ) : status === "paused" ? (
            "Пауза"
          ) : (
            "Часы остановлены"
          )}
        </span>
      </div>

      <div className="cc__tile">
        <div className="cc__tile-head">
          <span className="cc__caption">После перерыва</span>
          {nextPlay ? <span className="cc__level">Уровень {nextPlay.number}</span> : null}
        </div>
        {nextPlay ? (
          <>
            <strong
              className="cc__blinds"
              style={{ "--cc-blinds": afterBreakBlindsFontSize(nextPlay.level.smallBlind, nextPlay.level.bigBlind) } as CSSProperties}
            >
              {formatChips(nextPlay.level.smallBlind)}
              <span className="cc__slash">/</span>
              {formatChips(nextPlay.level.bigBlind)}
            </strong>
            {ante > 0 ? (
              <span className="cc__ante">
                Анте <strong>{formatChips(ante)}</strong>
              </span>
            ) : null}
          </>
        ) : (
          <span className="cc__level">Уровней больше нет</span>
        )}
      </div>

      {breakChipNotice ? (
        <div className="cc__tile cc__tile--notice">
          <span className="cc__caption">На этом перерыве</span>
          <strong className="cc__notice">{breakChipNotice}</strong>
        </div>
      ) : (
        <div className="cc__tile">
          <span className="cc__caption">Фишек в игре</span>
          <strong className="cc__value">{formatChips(totalChips)}</strong>
        </div>
      )}

      <div className="cc__tile cc__stats">
        <div className="cc__stat">
          <span className="cc__caption">Игроков</span>
          <strong className="cc__value">
            {active}
            <small> / {entries}</small>
          </strong>
        </div>
        <div className="cc__stat">
          <span className="cc__caption">Средний стек</span>
          <strong className="cc__value">{formatChips(averageStack)}</strong>
          {averageBigBlinds !== null ? <span className="cc__note">≈ {averageBigBlinds} BB</span> : null}
        </div>
      </div>
    </div>
  );
}

function playersLabel(count: number) {
  return countWord(count, ["игрок", "игрока", "игроков"]);
}

function TableHead({ table }: { table: ChipCountTable }) {
  return (
    <header className="cc__table-head">
      <span className="cc__table-name">
        Стол <strong>{table.number}</strong>
      </span>
      <span className="cc__table-meta">{playersLabel(table.playersCount)}</span>
    </header>
  );
}

function TableCard({ columns, table }: { columns: number; table: ChipCountTable }) {
  return (
    <article aria-label={`Стол ${table.number}`} className="cc__table">
      <TableHead table={table} />
      <div className="cc__rows">
        {table.rows.map((row) => (
          <div className={row.leader ? "cc__row cc__row--leader" : "cc__row"} key={row.id}>
            <span className="cc__seat">{row.seatLabel}</span>
            <span className="cc__who">
              {row.leader ? <CrownIcon className="cc__crown" label="Лидер зала" /> : null}
              <span className="cc__name" style={{ "--cc-name": chipCountNameSize(row.name, columns) } as CSSProperties}>
                {row.name}
              </span>
            </span>
            <span className="cc__chips">
              <strong className="cc__stack">{formatChips(row.stack)}</strong>
              {row.bigBlinds !== null ? (
                <span className={row.short ? "cc__bb cc__bb--short" : "cc__bb"}>{row.bigBlinds} BB</span>
              ) : null}
            </span>
          </div>
        ))}
      </div>
    </article>
  );
}

function PendingCard({ table }: { table: ChipCountTable }) {
  return (
    <article aria-label={`Стол ${table.number}`} className="cc__table cc__table--pending">
      <TableHead table={table} />
      <div className="cc__pending">
        <svg aria-hidden="true" className="cc__pending-chip" fill="none" viewBox="0 0 72 72">
          <circle cx="36" cy="36" r="30" stroke="currentColor" strokeDasharray="10 9" strokeWidth="4" />
          <circle cx="36" cy="36" r="17" stroke="currentColor" strokeOpacity="0.6" strokeWidth="3" />
          <circle cx="36" cy="36" fill="currentColor" r="6" />
        </svg>
        <span className="cc__pending-title">Считаем фишки</span>
        <span className="cc__pending-note">Стол появится здесь, как только дилер сохранит стеки</span>
      </div>
    </article>
  );
}

function CrownIcon({ className, label }: { className: string; label?: string }) {
  return (
    <svg
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={className}
      fill="currentColor"
      role={label ? "img" : undefined}
      viewBox="0 0 24 24"
    >
      <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" />
    </svg>
  );
}
