"use client";

import { useEffect, useState } from "react";
import { describeKnockoutOutcome, type KnockoutBanner } from "@/lib/knockouts/banner";
import { formatBlinds, formatMinutes, type ClockLevel } from "@/lib/event-screen/clock";
import type { SideScreenView, SideTable } from "@/lib/event-screen/side-view";
import type { PublicTournamentState } from "@/lib/timer/types";
import { useSideEventView } from "@/components/event-screen/use-side-event-view";
import {
  Avatar,
  FitText,
  formatClock,
  ScaledStage,
  useAnnouncements,
} from "@/components/event-screen/stage";
import styles from "@/components/event-screen/side/side-screen.module.css";

/** How long each table stays on the panel before the next one comes up. */
const TABLE_ROTATION_MS = 15_000;
/** A knockout holds the screen this long; one older than the fresh window is not played. */
const KNOCKOUT_HOLD_MS = 8_000;
const KNOCKOUT_FRESH_MS = 30_000;

function Palm() {
  return (
    <svg aria-hidden className={styles.palm} viewBox="0 0 200 260">
      <path d="M104 250 C108 190 112 140 104 86" fill="none" stroke="#111" strokeLinecap="round" strokeWidth="12" />
      <path d="M104 86 C80 60 40 58 8 78 C44 70 74 78 104 92Z" fill="#111" />
      <path d="M104 86 C96 52 70 26 34 18 C62 36 84 58 100 92Z" fill="#111" />
      <path d="M104 86 C116 50 144 28 182 26 C150 42 126 62 108 92Z" fill="#111" />
      <path d="M104 86 C134 70 170 76 196 100 C164 90 134 90 108 94Z" fill="#111" />
      <path d="M104 86 C108 60 104 34 92 8 C114 32 118 60 108 90Z" fill="#111" />
    </svg>
  );
}

function StatusTag({ status }: { status: SideScreenView["clock"]["status"] }) {
  if (status === "paused") return <span className={styles.statusTag}>Пауза</span>;
  if (status === "not_started") return <span className={styles.statusTag}>Скоро начало</span>;
  if (status === "finished") return <span className={styles.statusTag}>Турнир завершён</span>;
  return null;
}

function NextPanel({ upcoming }: { upcoming: ClockLevel[] }) {
  const [next, then] = upcoming;
  if (!next) {
    return (
      <section className={`${styles.panel} ${styles.next}`}>
        <span className={styles.label}>Далее</span>
        <span className={styles.nextBreak}>Последний уровень</span>
      </section>
    );
  }

  return (
    <section className={`${styles.panel} ${styles.next}`}>
      <span className={styles.label}>Далее</span>
      {next.isBreak ? (
        <span className={styles.nextBreak}>Перерыв {formatMinutes(next.durationSeconds)}</span>
      ) : (
        <FitText className={styles.nextBlinds} max={92}>
          {formatBlinds(next)}
        </FitText>
      )}
      {then ? (
        <span className={styles.thenBox}>
          Потом{" "}
          {then.isBreak ? `перерыв ${formatMinutes(then.durationSeconds)}` : formatBlinds(then)}
        </span>
      ) : null}
    </section>
  );
}

function TablePanel({ view }: { view: SideScreenView }) {
  const [rotation, setRotation] = useState(0);
  const count = view.tables.length;

  useEffect(() => {
    if (count < 2) return;

    const timer = window.setInterval(() => setRotation((value) => value + 1), TABLE_ROTATION_MS);
    return () => window.clearInterval(timer);
  }, [count]);

  const table: SideTable | null = count > 0 ? view.tables[rotation % count] : null;

  return (
    <aside className={styles.tables}>
      <header className={styles.tablesHeader}>
        <FitText className={styles.tableTitle} max={80}>
          {table ? `Стол ${table.number}` : "Столы"}
        </FitText>
        {count > 1 ? (
          <span className={styles.tabs}>
            {view.tables.map((candidate) => (
              <span
                className={candidate.number === table?.number ? styles.tabActive : undefined}
                key={candidate.number}
              >
                {candidate.number}
              </span>
            ))}
          </span>
        ) : null}
      </header>
      <div className={styles.underline} />
      <div className={styles.columns}>
        <span>Игрок</span>
        <span>Ребаи</span>
        <span>Выбил</span>
      </div>
      <ol className={styles.rows}>
        {table ? (
          table.players.map((player) => (
            <li key={player.id}>
              <span className={styles.seat}>{player.seat ?? "–"}</span>
              <FitText className={styles.playerName} max={48}>
                {player.name}
              </FitText>
              <span className={player.rebuys > 0 ? styles.rebuyChip : styles.emptyChip}>
                {player.rebuys > 0 ? `×${player.rebuys}` : "–"}
              </span>
              <span className={player.knockouts > 0 ? styles.koChip : styles.emptyChip}>
                {player.knockouts > 0 ? player.knockouts : "–"}
              </span>
            </li>
          ))
        ) : (
          <li className={styles.noSeats}>Рассадки пока нет</li>
        )}
      </ol>
      <footer className={styles.totals}>
        <span>
          В игре <b>{view.playersIn}</b>
        </span>
        <span>
          Выбыли <b>{view.eliminated}</b>
        </span>
        <span>
          Ребаев <b>{view.rebuys}</b>
        </span>
      </footer>
    </aside>
  );
}

function KnockoutScene({ banner, view }: { banner: KnockoutBanner; view: SideScreenView }) {
  const { clock } = view;
  const killer = banner.killers[0] ?? null;
  const killerNames = banner.killers.map((face) => face.name).join(" и ");

  return (
    <div className={styles.knockout} key={banner.id} role="status">
      <p className={styles.neon}>{view.bountyLabel ?? "Выбывание"}</p>
      <div className={styles.knockoutLine}>
        {killer ? (
          <>
            <Avatar className={`${styles.koAvatar} ${styles.koAvatarKiller}`} url={killer.avatarUrl} />
            <FitText className={styles.killerName} max={96}>
              {killerNames}
            </FitText>
            <span className={styles.verb}>{banner.killers.length > 1 ? "выбили" : "выбил"}</span>
          </>
        ) : null}
        <FitText className={styles.victimName} max={96}>
          {banner.player.name}
        </FitText>
        <Avatar className={styles.koAvatar} url={banner.player.avatarUrl} />
      </div>
      {killer ? (
        <div className={styles.mysteryCard}>
          <span>?</span>
        </div>
      ) : null}
      <p className={styles.outcome}>{describeKnockoutOutcome(banner)}</p>
      <footer className={styles.koBar}>
        <span className={styles.koClock}>{formatClock(clock.remainingSeconds)}</span>
        <span className={styles.koLevel}>
          {clock.level?.isBreak ? "Перерыв" : `Уровень ${clock.level?.roundNumber ?? "—"}`}
        </span>
        {clock.level && !clock.level.isBreak ? (
          <span className={styles.koBlinds}>{formatBlinds(clock.level)}</span>
        ) : null}
        <span className={styles.koTotals}>
          <span>
            В игре <b>{view.playersIn}</b>
          </span>
          <span>
            Выбыли <b>{view.eliminated}</b>
          </span>
        </span>
      </footer>
    </div>
  );
}

export function SideEventScreen({
  initialState,
  serverNowIso,
  token,
}: {
  initialState: PublicTournamentState;
  serverNowIso: string;
  token: string;
}) {
  const view = useSideEventView({ initialState, serverNowIso, token });
  const knockout = useAnnouncements(view.knockouts, {
    freshMs: KNOCKOUT_FRESH_MS,
    holdMs: KNOCKOUT_HOLD_MS,
  });
  const { clock } = view;
  const onBreak = clock.level?.isBreak ?? false;

  return (
    <ScaledStage className={styles.board}>
      <section className={`${styles.panel} ${styles.hero}`}>
        <h1 className={styles.heroTitle}>
          Side
          <br />
          Event
        </h1>
        {view.bountyLabel ? <span className={styles.heroTag}>{view.bountyLabel}</span> : null}
        <span className={styles.sun} />
        <Palm />
      </section>

      <section className={`${styles.panel} ${styles.level}`}>
        <div className={styles.levelMain}>
          <span className={styles.label}>{onBreak ? "Сейчас" : "Уровень"}</span>
          {onBreak ? (
            <FitText className={styles.levelBreak} max={96}>
              Перерыв
            </FitText>
          ) : (
            <FitText className={styles.levelNumber} max={190}>
              {clock.level?.roundNumber ?? "–"}
              <small>/{clock.totalRounds}</small>
            </FitText>
          )}
        </div>
        {clock.secondsToBreak !== null ? (
          <span className={styles.breakBox}>
            <small>До перерыва</small>
            {formatClock(clock.secondsToBreak)}
          </span>
        ) : null}
      </section>

      {/* The blinds take the wide panel in the middle — what the room reads first —
          and the clock counts down under them. */}
      <section className={`${styles.panel} ${styles.blindsPanel}`}>
        <span className={styles.label}>{onBreak ? "Перерыв" : "Блайнды"}</span>
        <span className={styles.brandTag}>Majestic · покер не на деньги</span>
        <FitText className={styles.blinds} max={270}>
          {onBreak && clock.level
            ? formatMinutes(clock.level.durationSeconds)
            : clock.level
              ? formatBlinds(clock.level)
              : "–"}
        </FitText>
      </section>

      <section className={`${styles.panel} ${styles.timerPanel}`}>
        <span className={styles.label}>{onBreak ? "До конца перерыва" : "До конца уровня"}</span>
        <span className={styles.progress}>
          <span style={{ width: `${clock.progress * 100}%` }} />
        </span>
        <FitText className={`${styles.clock} ${clock.status === "paused" ? styles.paused : ""}`} max={250}>
          {formatClock(clock.remainingSeconds)}
        </FitText>
        <StatusTag status={clock.status} />
      </section>

      <NextPanel upcoming={clock.upcoming} />
      <TablePanel view={view} />

      {knockout ? <KnockoutScene banner={knockout} view={view} /> : null}
    </ScaledStage>
  );
}
