import clsx from "clsx";
import type { CSSProperties } from "react";
import { formatBlindAmount } from "@/lib/timer/format-blind";
import type { BlindLevel } from "@/lib/timer/types";

type BlindsTableProps = {
  activePlayers: number;
  currentLevelIndex: number;
  eliminatedPlayers: number;
  levels: BlindLevel[];
};

function amountWidth(amount: string) {
  return amount.length - (amount.match(/[,\s]/g)?.length ?? 0) / 2;
}

export function BlindsTable({
  activePlayers,
  currentLevelIndex,
  eliminatedPlayers,
  levels,
}: BlindsTableProps) {
  const nextBreakIndex = levels.findIndex((level, index) => index > currentLevelIndex && level.isBreak);
  const visibleLevels = levels.slice(currentLevelIndex, nextBreakIndex < 0 ? undefined : nextBreakIndex + 1);
  const hasAnte = visibleLevels.some((level) => !level.isBreak && (level.ante ?? 0) > 0);
  const rows = visibleLevels.map((level) => ({
    ...level,
    smallBlind: level.smallBlind == null ? "" : formatBlindAmount(level.smallBlind),
    bigBlind: level.bigBlind == null ? "" : formatBlindAmount(level.bigBlind),
    ante: level.ante ? formatBlindAmount(level.ante) : "-",
  }));
  // Size the table using the amounts players will see after formatting.
  const longestNumber = Math.max(
    1,
    ...rows
      .filter((level) => !level.isBreak)
      .map(({ smallBlind, bigBlind, ante }) =>
        Math.max(amountWidth(smallBlind), amountWidth(bigBlind), hasAnte ? amountWidth(ante) : 0),
      ),
  );

  return (
    <aside
      className={clsx("public-blinds-panel", !hasAnte && "public-blinds-panel--no-ante")}
      style={{ "--blind-digits": longestNumber } as CSSProperties}
    >
      <h2>Блайнды</h2>
      <div className="public-level-stats">
        <span>🎯 <strong>{activePlayers}</strong></span>
        <span>💀 <strong>{eliminatedPlayers}</strong></span>
      </div>
      <div className={clsx("public-level-grid", "public-level-header", !hasAnte && "public-level-grid--no-ante")}>
        <span>№</span>
        <span>МБ</span>
        <span>ББ</span>
        {hasAnte && <span>Анте</span>}
      </div>
      <div className="public-level-list">
        {rows.map((level, index) => (
          <div
            className={clsx(
              "public-level-grid",
              !hasAnte && "public-level-grid--no-ante",
              index === 0 && "blind-row-active",
              level.isBreak && "blind-row-break",
            )}
            key={level.id}
          >
            <span>{level.levelOrder}</span>
            {level.isBreak ? (
              <span className="break-label">
                Ⅱ{Math.round((level.breakDurationSeconds ?? level.durationSeconds) / 60)}м
              </span>
            ) : (
              <>
                <span>{level.smallBlind}</span>
                <span>{level.bigBlind}</span>
                {hasAnte && <span>{level.ante}</span>}
              </>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
