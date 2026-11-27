"use client";

import { Minus, Pause, Play, Plus, SkipBack, SkipForward, Square } from "lucide-react";
import { formatBlinds, formatMinutes } from "@/lib/event-screen/clock";
import type { FinalBoardAction } from "@/lib/final-board/actions";
import { isTournamentUnderway } from "@/lib/timer/calculate";
import { formatClock } from "@/components/event-screen/stage";
import { deskConfirm, useFinalDesk } from "../../final-desk";
import { ScreenHeader } from "../../ui";

const CONFIRM_MESSAGE = "Вы уверены?";

/** The grand final's clock, worked with the same buttons as the evening's "Турнир". */
export default function FinalControlPage() {
  const { busy, record, send, view } = useFinalDesk();
  if (!record || !view) return <div className="tma-empty">Загрузка…</div>;

  const { clock } = view;
  const active = isTournamentUnderway(clock.status);
  const paused = clock.status === "paused";
  const next = clock.upcoming[0];

  const act = async (action: FinalBoardAction, confirm = false) => {
    if (confirm && !(await deskConfirm(CONFIRM_MESSAGE))) return;
    await send(action);
  };

  const badge =
    clock.status === "running"
      ? { className: "tma-badge--green", text: "● Идёт" }
      : paused
        ? { className: "tma-badge--amber", text: "Пауза" }
        : clock.status === "finished"
          ? { className: "", text: "Завершён" }
          : { className: "", text: "Не начат" };

  return (
    <div className="tma-screen">
      <ScreenHeader title="Гранд финал" />

      {record.state.levels.length === 0 || record.state.players.length === 0 ? (
        <div className="tma-note tma-note--amber">
          <span>Сначала внесите игроков и структуру блайндов во вкладке «Ещё».</span>
        </div>
      ) : null}

      <div className="tma-card tma-clock">
        <div className="flex w-full items-center justify-between">
          <span className="tma-hint">
            {clock.level?.isBreak
              ? "Перерыв"
              : `Уровень ${clock.level?.roundNumber ?? "—"} из ${clock.totalRounds}`}
          </span>
          <span className={`tma-badge ${badge.className}`}>{badge.text}</span>
        </div>
        <span className={`tma-clock__time${paused ? " tma-clock__time--paused" : ""}`}>
          {formatClock(clock.remainingSeconds)}
        </span>
        {clock.level ? (
          <span className="tma-clock__blinds">
            {clock.level.isBreak ? `Перерыв ${formatMinutes(clock.level.durationSeconds)}` : formatBlinds(clock.level)}
          </span>
        ) : null}
        {next ? (
          <span className="tma-hint">
            Далее: {next.isBreak ? `перерыв ${formatMinutes(next.durationSeconds)}` : formatBlinds(next)}
          </span>
        ) : null}
      </div>

      {active ? (
        paused ? (
          <button className="tma-btn tma-btn--success tma-btn--big" disabled={busy} type="button" onClick={() => void act({ type: "start" })}>
            <Play size={20} /> Воспроизведение
          </button>
        ) : (
          <button className="tma-btn tma-btn--primary tma-btn--big" disabled={busy} type="button" onClick={() => void act({ type: "pause" })}>
            <Pause size={20} /> Пауза
          </button>
        )
      ) : (
        <button
          className="tma-btn tma-btn--success tma-btn--big"
          disabled={busy}
          type="button"
          onClick={() => void act({ type: "start" }, true)}
        >
          <Play size={20} /> {clock.status === "finished" ? "Продолжить турнир" : "Начать турнир"}
        </button>
      )}

      <div className="tma-btn-grid">
        <button className="tma-btn" disabled={busy} type="button" onClick={() => void act({ type: "previous" }, true)}>
          <SkipBack size={18} /> Предыдущий блайнд
        </button>
        <button className="tma-btn" disabled={busy} type="button" onClick={() => void act({ type: "next" }, true)}>
          <SkipForward size={18} /> Следующий блайнд
        </button>
      </div>

      {active ? (
        <div className="tma-btn-grid">
          <button className="tma-btn" disabled={busy} type="button" onClick={() => void act({ seconds: -60, type: "adjust" })}>
            <Minus size={18} /> 1 минута
          </button>
          <button className="tma-btn" disabled={busy} type="button" onClick={() => void act({ seconds: 60, type: "adjust" })}>
            <Plus size={18} /> 1 минута
          </button>
        </div>
      ) : null}

      <div className="tma-card">
        <div className="tma-kv">
          <span className="tma-kv__label">В игре</span>
          <span className="tma-kv__value tma-num">
            {view.playersLeft} из {view.playersTotal}
          </span>
        </div>
        {view.chipsInPlay !== null ? (
          <>
            <div className="tma-kv">
              <span className="tma-kv__label">Банк фишек</span>
              <span className="tma-kv__value tma-num">{view.chipsInPlay.toLocaleString("ru-RU")}</span>
            </div>
            <div className="tma-kv">
              <span className="tma-kv__label">Средний стек</span>
              <span className="tma-kv__value tma-num">
                {Math.round(view.averageStack ?? 0).toLocaleString("ru-RU")}
              </span>
            </div>
          </>
        ) : null}
        {view.champion ? (
          <div className="tma-kv">
            <span className="tma-kv__label">Чемпион</span>
            <span className="tma-kv__value">{view.champion.name}</span>
          </div>
        ) : null}
      </div>

      {active ? (
        <button
          className="tma-btn tma-btn--danger-soft mt-2"
          disabled={busy}
          type="button"
          onClick={() => void act({ type: "finish" }, true)}
        >
          <Square size={18} /> Завершить турнир
        </button>
      ) : null}
    </div>
  );
}
