import type { CSSProperties } from "react";
import { TIMER_FONT_CLASSES } from "@/components/public/timer-fonts";
import { formatClock, getLevelDuration } from "@/lib/timer/calculate";
import { formatBlindAmount } from "@/lib/timer/format-blind";
import type { BlindLevel, TimerState, TimerStatus } from "@/lib/timer/types";

type TimerDisplayProps = {
  current: BlindLevel | null;
  next: BlindLevel | null;
  remainingSeconds: number;
  roundNumber: number;
  /** Every level that is played, breaks left out — the "из 24" next to the level. */
  roundsCount: number;
  secondsToBreak: number | null;
  timerState: TimerState;
};

const STATUS_LABELS: Record<TimerStatus, string> = {
  break: "Идёт",
  finished: "Завершён",
  not_started: "Ожидание",
  paused: "На паузе",
  running: "Идёт",
};

function BlindAmount({ amount }: { amount: string }) {
  if (!amount.endsWith("к")) return amount;

  return (
    <>
      {amount.slice(0, -1)}<span className="tc__blind-unit">к</span>
    </>
  );
}

function formatBreakClock(totalSeconds: number | null) {
  if (totalSeconds == null) return null;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, "0");
  const seconds = Math.floor(totalSeconds % 60).toString().padStart(2, "0");

  return hours > 0 ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

const BLIND_SIZES = [380, 380, 380, 340, 260, 210];

function blindSize(values: string[]) {
  const digits = Math.max(...values.map((value) => value.replace(/\D/g, "").length));
  const preferredSize = BLIND_SIZES[digits] ?? 180;
  const slashes = values.length - 1;
  const textWidthInEm = values.reduce(
    (width, value) => width + value.length * 0.46 - (value.endsWith("к") ? 0.1 : 0),
    slashes * 0.25,
  );

  // Use the full centre column, accounting for the board and card padding and the two gaps per slash.
  const paddingAndGaps = 136 + 56 * slashes;
  const availableWidth = `(var(--tc-width) - var(--u) * ${paddingAndGaps} - 2 * var(--tc-border))`;
  return `min(calc(var(--u) * ${preferredSize}), calc(${availableWidth} / ${textWidthInEm.toFixed(2)}))`;
}

/**
 * The centre of the hall screen: the clock first and dead centre, the level and the time
 * to the break either side of it, the blinds filling the middle, the next level underneath.
 *
 * Drawn on a 1220 × 992 board and scaled as one piece to whatever room the centre column
 * has, so the proportions hold from a laptop to a television.
 */
export function TimerDisplay({
  current,
  next,
  remainingSeconds,
  roundNumber,
  roundsCount,
  secondsToBreak,
  timerState,
}: TimerDisplayProps) {
  const duration = getLevelDuration(current);
  const progress = duration > 0 ? Math.max(0, Math.min(1, 1 - remainingSeconds / duration)) : 0;
  const breakClock = formatBreakClock(secondsToBreak);
  const isBreak = Boolean(current?.isBreak);
  const isTicking = timerState.status === "running" || timerState.status === "break";
  const smallBlind = formatBlindAmount(current?.smallBlind);
  const bigBlind = formatBlindAmount(current?.bigBlind);
  const ante = (current?.ante ?? 0) > 0 ? formatBlindAmount(current?.ante) : null;
  const blindValues = ante ? [smallBlind, bigBlind, ante] : [smallBlind, bigBlind];

  return (
    <section className={`tc ${TIMER_FONT_CLASSES}`}>
      <div className="tc__top">
        {isBreak ? (
          <span className="tc__level-label tc__level-label--break">Перерыв</span>
        ) : (
          <div className="tc__level">
            <span className="tc__level-label">Уровень</span>
            <span className="tc__level-number">{Math.max(1, roundNumber)}</span>
            {roundsCount > 0 ? <span className="tc__level-label">из {roundsCount}</span> : null}
          </div>
        )}
        <div className="tc__clock">
          <strong className={isTicking ? "tc__time" : "tc__time tc__time--idle"}>
            {formatClock(remainingSeconds)}
          </strong>
          <span className={`tc__status tc__status--${isTicking ? "running" : timerState.status}`}>
            {STATUS_LABELS[timerState.status]}
          </span>
        </div>
        {breakClock ? (
          <div className="tc__break-in">
            <span>До перерыва</span>
            <strong>{breakClock}</strong>
          </div>
        ) : null}
      </div>
      <div className="tc__progress">
        <span style={{ width: `${progress * 100}%` }} />
      </div>

      <div className="tc__blinds">
        {isBreak ? (
          <>
            <div className="tc__blinds-title">Время перерыва</div>
            <strong className="tc__break-title">Перерыв</strong>
          </>
        ) : (
          <>
            <div className="tc__blinds-title">Блайнды</div>
            <div className="tc__blinds-row" style={{ "--blind-size": blindSize(blindValues) } as CSSProperties}>
              <div className="tc__blind">
                <strong><BlindAmount amount={smallBlind} /></strong>
                <span>Малый</span>
              </div>
              <span className="tc__slash">/</span>
              <div className="tc__blind">
                <strong><BlindAmount amount={bigBlind} /></strong>
                <span>Большой</span>
              </div>
              {ante ? (
                <>
                  <span className="tc__slash">/</span>
                  <div className="tc__blind">
                    <strong><BlindAmount amount={ante} /></strong>
                    <span>Анте</span>
                  </div>
                </>
              ) : null}
            </div>
          </>
        )}
      </div>

      <div className="tc__next">
        <span className="tc__next-label">{next?.isBreak ? "Далее перерыв" : "Следующие"}</span>
        {!next ? (
          <strong className="tc__next-value">—</strong>
        ) : next.isBreak ? (
          <strong className="tc__next-value">
            {Math.round(getLevelDuration(next) / 60)}
            <small>мин</small>
          </strong>
        ) : (
          <>
            <strong className="tc__next-value">
              <BlindAmount amount={formatBlindAmount(next.smallBlind)} />
              {" / "}
              <BlindAmount amount={formatBlindAmount(next.bigBlind)} />
            </strong>
            {(next.ante ?? 0) > 0 ? (
              <span className="tc__next-ante">Анте <BlindAmount amount={formatBlindAmount(next.ante)} /></span>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
