"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pause, Play } from "lucide-react";
import { isTournamentUnderway } from "@/lib/timer/calculate";
import { buildFinalScreenView, type FinalScreenView } from "@/lib/event-screen/final-view";
import { formatBlinds } from "@/lib/event-screen/clock";
import type { FinalBoardAction } from "@/lib/final-board/actions";
import type { FinalBoardState } from "@/lib/final-board/state";
import { timeoutSignal } from "@/lib/timeout-signal";
import { useServerClock } from "@/components/event-screen/use-server-clock";
import { formatClock } from "@/components/event-screen/stage";

/**
 * The grand final at the desk: the same mini-app, the same sign-in and the same look as
 * the evening's own game, over the final's separate board. Everything under /tma/final
 * reads the board from here, so the tabs and the clock on top agree with each other.
 */

export const FINAL_DESK_PATH = "/tma/final";

/** Another phone's press reaches this one within this long. */
const POLL_MS = 2_500;
const REQUEST_TIMEOUT_MS = 10_000;

export type FinalBoardRecord = { publicToken: string; state: FinalBoardState; version: number };

type FinalDesk = {
  busy: boolean;
  record: FinalBoardRecord | null;
  /** Sends one press; resolves false and tells the admin when it did not go through. */
  send: (action: FinalBoardAction) => Promise<boolean>;
  view: FinalScreenView | null;
};

const FinalDeskContext = createContext<FinalDesk | null>(null);

export function useFinalDesk(): FinalDesk {
  const desk = useContext(FinalDeskContext);
  if (!desk) throw new Error("useFinalDesk outside /tma/final");
  return desk;
}

function haptic(kind: "error" | "success") {
  window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred(kind);
}

/** Telegram's own alert inside Telegram, the browser's anywhere else. */
export function deskAlert(message: string) {
  const tg = window.Telegram?.WebApp;
  if (tg?.initData && tg.showAlert) tg.showAlert(message);
  else window.alert(message);
}

/** Telegram's own confirmation inside Telegram, the browser's anywhere else. */
export function deskConfirm(message: string) {
  const tg = window.Telegram?.WebApp;
  if (tg?.initData && tg.showConfirm) {
    return new Promise<boolean>((resolve) => tg.showConfirm(message, resolve));
  }
  return Promise.resolve(window.confirm(message));
}

function FinalDeskProvider({ children, initData }: { children: ReactNode; initData: string }) {
  const [record, setRecord] = useState<FinalBoardRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [startIso] = useState(() => new Date().toISOString());
  const versionRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const { now, syncWith } = useServerClock(startIso);

  const accept = useCallback((next: FinalBoardRecord) => {
    versionRef.current = next.version;
    setRecord(next);
  }, []);

  const load = useCallback(async () => {
    if (busyRef.current || document.visibilityState === "hidden") return;

    try {
      const response = await fetch("/api/final-board", {
        cache: "no-store",
        headers: { "X-Telegram-Init-Data": initData },
        signal: timeoutSignal(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) return;

      syncWith(response);
      const next = (await response.json()) as FinalBoardRecord;
      if (next.version !== versionRef.current) accept(next);
    } catch {
      // The next beat asks again.
    }
  }, [accept, initData, syncWith]);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const poll = window.setInterval(() => void load(), POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(poll);
    };
  }, [load]);

  const send = useCallback(
    async (action: FinalBoardAction) => {
      busyRef.current = true;
      setBusy(true);

      try {
        const response = await fetch("/api/final-board", {
          body: JSON.stringify(action),
          headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": initData },
          method: "POST",
          signal: timeoutSignal(REQUEST_TIMEOUT_MS),
        });
        const body = (await response.json().catch(() => ({}))) as Partial<FinalBoardRecord> & {
          error?: string;
        };

        if (!response.ok) {
          haptic("error");
          deskAlert(body.error ?? "Не получилось. Проверьте связь и нажмите ещё раз.");
          return false;
        }

        syncWith(response);
        accept(body as FinalBoardRecord);
        haptic("success");
        return true;
      } catch {
        haptic("error");
        deskAlert("Нет связи с сервером. Нажмите ещё раз.");
        return false;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [accept, initData, syncWith],
  );

  const view = useMemo(() => (record ? buildFinalScreenView(record.state, {}, now) : null), [now, record]);
  const desk = useMemo(() => ({ busy, record, send, view }), [busy, record, send, view]);

  return <FinalDeskContext.Provider value={desk}>{children}</FinalDeskContext.Provider>;
}

/** The final's board for the screens under /tma/final, and nothing for the rest. */
export function FinalDeskScope({
  children,
  enabled,
  initData,
}: {
  children: ReactNode;
  enabled: boolean;
  initData: string;
}) {
  if (!enabled) return <>{children}</>;
  return <FinalDeskProvider initData={initData}>{children}</FinalDeskProvider>;
}

const STATUS_WORDS = {
  break: "Перерыв",
  finished: "Турнир завершён",
  not_started: "Турнир не начат",
  paused: "Пауза",
  running: "Идёт",
} as const;

/** The final's clock on top of its working screens, as the evening's game has its own. */
export function FinalStatusBar() {
  const { send, view } = useFinalDesk();
  if (!view) return null;

  const { clock } = view;
  const underway = isTournamentUnderway(clock.status);
  const paused = clock.status === "paused";
  const next = clock.upcoming[0];
  const nextText = next ? (next.isBreak ? "перерыв" : formatBlinds(next)) : null;
  const levelText = clock.level?.isBreak
    ? "Перерыв"
    : `Ур. ${clock.level?.roundNumber ?? "—"} · ${clock.level ? formatBlinds(clock.level) : ""}`;

  return (
    <div className="tma-statusbar" role="status">
      <span
        className={`tma-statusbar__dot${
          paused ? " tma-statusbar__dot--paused" : underway ? " tma-statusbar__dot--running" : ""
        }`}
      />
      <div className="tma-statusbar__text">
        <div className="tma-statusbar__main">
          {underway ? (
            <>
              {levelText} ·{" "}
              <span className={`tma-statusbar__clock${paused ? " tma-statusbar__clock--paused" : ""}`}>
                {formatClock(clock.remainingSeconds)}
              </span>
            </>
          ) : (
            STATUS_WORDS[clock.status]
          )}
        </div>
        <div className="tma-statusbar__sub">
          Гранд финал · {underway ? STATUS_WORDS[clock.status] : `в игре ${view.playersLeft} из ${view.playersTotal}`}
          {underway && nextText ? ` · след. ${nextText}` : ""}
        </div>
      </div>
      {underway ? (
        <button
          aria-label={paused ? "Продолжить" : "Пауза"}
          className="tma-icon-btn tma-icon-btn--round44"
          type="button"
          onClick={() => void send({ type: paused ? "start" : "pause" })}
        >
          {paused ? <Play size={18} /> : <Pause size={18} />}
        </button>
      ) : null}
    </div>
  );
}
