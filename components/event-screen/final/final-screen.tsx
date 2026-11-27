"use client";

import type { CSSProperties } from "react";
import { formatRank, isRedSuit, SUIT_SYMBOLS, type HandCard } from "@/lib/players/favorite-hand";
import { formatBlinds, formatChips, formatMinutes, type ClockLevel } from "@/lib/event-screen/clock";
import type {
  FinalElimination,
  FinalistFaces,
  FinalScreenView,
  FinalSeat,
} from "@/lib/event-screen/final-view";
import type { FinalBoardState } from "@/lib/final-board/state";
import { useFinalBoardView } from "@/components/event-screen/use-final-board-view";
import {
  Avatar,
  FitText,
  formatClock,
  ScaledStage,
  useAnnouncements,
} from "@/components/event-screen/stage";
import styles from "@/components/event-screen/final/final-screen.module.css";

/** How long a finalist's exit holds the screen, and how stale one may be to still play. */
const EXIT_HOLD_MS = 12_000;
const EXIT_FRESH_MS = 45_000;

/** One colour per seat, from the design: the card's photo panel. */
const SEAT_COLORS = [
  "#8d6a2f",
  "#2f6b9b",
  "#a1344e",
  "#2a9878",
  "#b35c36",
  "#6a3cb5",
  "#2b8ea7",
  "#6f7f2b",
  "#8f2f7c",
  "#4b5f7d",
];

const SEATS_PER_SIDE = 5;

function HandCards({ hand }: { hand: readonly [HandCard, HandCard] }) {
  return (
    <span className={styles.hand}>
      {hand.map((card, index) => (
        <span className={`${styles.card} ${isRedSuit(card.suit) ? styles.red : ""}`} key={index}>
          <span>{formatRank(card.rank)}</span>
          <span className={styles.suit}>{SUIT_SYMBOLS[card.suit]}</span>
        </span>
      ))}
    </span>
  );
}

function SeatCard({ seat, side }: { seat: FinalSeat; side: "left" | "right" }) {
  const color = SEAT_COLORS[(seat.seat - 1) % SEAT_COLORS.length];

  return (
    <article
      className={`${styles.seatCard} ${styles[side]} ${seat.isOut ? styles.out : ""}`}
      style={{ "--seat-color": color } as CSSProperties}
    >
      <div className={styles.photo}>
        <Avatar className={styles.photoAvatar} url={seat.avatarUrl} />
        {seat.isOut && seat.place ? (
          <span className={styles.photoPlace}>
            {seat.place}
            <small>место</small>
          </span>
        ) : null}
      </div>
      <div className={styles.seatInfo}>
        <span className={styles.seatNumber}>{seat.seat}</span>
        <span className={styles.seasonRank}>
          {seat.seasonPlace ? `№${seat.seasonPlace} сезона` : " "}
        </span>
        <FitText className={styles.seatName} max={64}>
          {seat.name}
        </FitText>
        {seat.isOut ? (
          <span className={styles.outLine}>Выбыл · {seat.place} место</span>
        ) : (
          <span className={styles.seatMeta}>
            {seat.hand ? <HandCards hand={seat.hand} /> : null}
            {seat.seasonPoints !== null ? (
              <span className={styles.points}>{formatChips(seat.seasonPoints)} очков</span>
            ) : null}
          </span>
        )}
      </div>
    </article>
  );
}

function SmallLevel({ level }: { level: ClockLevel }) {
  if (level.isBreak) {
    return (
      <div className={styles.smallBox}>
        <span className={styles.smallLabel}>затем</span>
        <span className={styles.breakText}>Перерыв {formatMinutes(level.durationSeconds)}</span>
      </div>
    );
  }

  return (
    <div className={styles.smallBox}>
      <span className={styles.smallLabel}>ур. {level.roundNumber}</span>
      <FitText className={styles.smallBlinds} max={34}>
        {formatBlinds(level)}
      </FitText>
    </div>
  );
}

function StatusNote({ view }: { view: FinalScreenView }) {
  const { status } = view.clock;
  if (status === "paused") return <span className={styles.statusNote}>Пауза</span>;
  if (status === "not_started") return <span className={styles.statusNote}>Скоро начало</span>;
  if (status === "finished") return <span className={styles.statusNote}>Турнир завершён</span>;
  return null;
}

function Centre({ view }: { view: FinalScreenView }) {
  const { clock } = view;
  const [next, ...later] = clock.upcoming;

  return (
    <section className={styles.centre}>
      <p className={styles.brand}>Majestic · покер не на деньги</p>
      <h1 className={styles.title}>Grand Final</h1>
      <p className={styles.subtitle}>{view.title}</p>
      <hr className={styles.rule} />

      <div className={styles.levelRow}>
        <span>
          {clock.level?.isBreak ? (
            "Перерыв"
          ) : (
            <>
              Уровень <b>{clock.level?.roundNumber ?? "—"}</b> из {clock.totalRounds}
            </>
          )}
        </span>
        {clock.secondsToBreak !== null ? (
          <span>
            До перерыва <b>{formatClock(clock.secondsToBreak)}</b>
          </span>
        ) : null}
      </div>

      <div className={styles.clockWrap}>
        <span className={`${styles.clock} ${clock.status === "paused" ? styles.paused : ""}`}>
          {formatClock(clock.remainingSeconds)}
        </span>
        <StatusNote view={view} />
      </div>
      <div className={styles.progress}>
        <span style={{ width: `${clock.progress * 100}%` }} />
      </div>

      {clock.level?.isBreak ? (
        <div className={styles.blindsBlock}>
          <span className={styles.blindsLabel}>Перерыв</span>
          <FitText className={styles.blinds} max={128}>
            {formatMinutes(clock.level.durationSeconds)}
          </FitText>
        </div>
      ) : (
        <div className={styles.blindsBlock}>
          <span className={styles.blindsLabel}>Блайнды</span>
          <FitText className={styles.blinds} max={132}>
            {clock.level ? formatBlinds(clock.level) : "—"}
          </FitText>
        </div>
      )}

      {next ? (
        <div className={styles.nextBox}>
          <span className={styles.smallLabel}>Далее</span>
          {next.isBreak ? (
            <span className={styles.nextBreak}>Перерыв {formatMinutes(next.durationSeconds)}</span>
          ) : (
            <FitText className={styles.nextBlinds} max={50}>
              {formatBlinds(next)}
            </FitText>
          )}
        </div>
      ) : null}

      {later.length > 0 ? (
        <div className={styles.smallRow}>
          {later.slice(0, 2).map((level, index) => (
            <SmallLevel key={index} level={level} />
          ))}
        </div>
      ) : null}

      <div className={styles.stats}>
        {view.chipsInPlay !== null ? (
          <div>
            <span>Банк фишек</span>
            <b>{formatChips(view.chipsInPlay)}</b>
          </div>
        ) : null}
        {view.averageStack !== null ? (
          <div className={styles.statCentre}>
            <span>Средний стек</span>
            <b>{formatChips(view.averageStack)}</b>
          </div>
        ) : null}
        <div className={styles.statEnd}>
          <span>В игре</span>
          <b>
            {view.playersLeft} <small>из {view.playersTotal}</small>
          </b>
        </div>
      </div>
    </section>
  );
}

function BottomBar({ view }: { view: FinalScreenView }) {
  const { clock } = view;

  return (
    <footer className={styles.bar}>
      <span className={styles.barClock}>{formatClock(clock.remainingSeconds)}</span>
      <span className={styles.barLevel}>
        {clock.level?.isBreak ? "Перерыв" : `Уровень ${clock.level?.roundNumber ?? "—"}`}
      </span>
      {clock.level && !clock.level.isBreak ? (
        <span className={styles.barBlinds}>{formatBlinds(clock.level)}</span>
      ) : null}
      <span className={styles.barLeft}>
        Осталось <b>{view.playersLeft}</b> из {view.playersTotal}
      </span>
      <span className={styles.dots}>
        {view.seats.map((seat) => (
          <i className={seat.isOut ? styles.dotOut : ""} key={seat.id} />
        ))}
      </span>
    </footer>
  );
}

function Spotlight({
  kicker,
  knockedOutBy,
  place,
  player,
  ribbon,
  view,
}: {
  kicker: string;
  knockedOutBy: FinalSeat | null;
  place: number | null;
  player: FinalSeat;
  ribbon: string;
  view: FinalScreenView;
}) {
  const facts = [
    player.seasonPlace ? `№${player.seasonPlace} в рейтинге сезона` : null,
    player.seasonPoints !== null ? `${formatChips(player.seasonPoints)} очков` : null,
  ].filter(Boolean);

  return (
    <div className={styles.spotlight} key={`${player.id}:${place}`} role="status">
      <p className={styles.spotKicker}>Grand Final · {view.title}</p>
      <p className={styles.spotHeading}>{kicker}</p>
      <div className={styles.spotPortrait}>
        <Avatar className={styles.spotAvatar} url={player.avatarUrl} />
        <span className={styles.ribbon}>{ribbon}</span>
      </div>
      <FitText className={styles.spotName} max={150}>
        {player.name}
      </FitText>
      {facts.length > 0 ? <p className={styles.spotFacts}>{facts.join(" · ")}</p> : null}
      {knockedOutBy ? (
        <p className={styles.knocker}>
          <Avatar className={styles.knockerAvatar} url={knockedOutBy.avatarUrl} />
          <span>Выбил</span>
          <b>{knockedOutBy.name}</b>
        </p>
      ) : null}
      <BottomBar view={view} />
    </div>
  );
}

function ExitAnnouncement({ exit, view }: { exit: FinalElimination; view: FinalScreenView }) {
  return (
    <Spotlight
      kicker="Покидает финальный стол"
      knockedOutBy={exit.knockedOutBy}
      place={exit.player.place}
      player={exit.player}
      ribbon={`${exit.player.place} место`}
      view={view}
    />
  );
}

export function FinalBoardScreen({
  initialFaces,
  initialState,
  initialVersion,
  serverNowIso,
  token,
}: {
  initialFaces: FinalistFaces;
  initialState: FinalBoardState;
  initialVersion: number;
  serverNowIso: string;
  token: string;
}) {
  const view = useFinalBoardView({ initialFaces, initialState, initialVersion, serverNowIso, token });
  const exit = useAnnouncements(view.eliminations, { freshMs: EXIT_FRESH_MS, holdMs: EXIT_HOLD_MS });

  const left = view.seats.slice(0, SEATS_PER_SIDE);
  const right = view.seats.slice(SEATS_PER_SIDE, SEATS_PER_SIDE * 2);

  return (
    <ScaledStage className={styles.board}>
      <div className={`${styles.column} ${styles.columnLeft}`}>
        {left.map((seat) => (
          <SeatCard key={seat.id} seat={seat} side="left" />
        ))}
      </div>
      <Centre view={view} />
      <div className={`${styles.column} ${styles.columnRight}`}>
        {right.map((seat) => (
          <SeatCard key={seat.id} seat={seat} side="right" />
        ))}
      </div>

      {exit ? (
        <ExitAnnouncement exit={exit} view={view} />
      ) : view.champion ? (
        <Spotlight
          kicker="Чемпион финала сезона"
          knockedOutBy={null}
          place={1}
          player={view.champion}
          ribbon="Чемпион"
          view={view}
        />
      ) : null}
    </ScaledStage>
  );
}
