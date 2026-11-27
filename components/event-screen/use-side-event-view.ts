"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildSideScreenView, type SideScreenView } from "@/lib/event-screen/side-view";
import { timeoutSignal } from "@/lib/timeout-signal";
import type { PublicTournamentState } from "@/lib/timer/types";
import {
  fullRefreshInterval,
  statePulseInterval,
  useStatePulse,
} from "@/components/public/use-state-pulse";
import { useScreenChannel } from "@/components/event-screen/use-screen-channel";
import { useServerClock } from "@/components/event-screen/use-server-clock";

const FETCH_TIMEOUT_MS = 15_000;

/**
 * The main tournament — Saturday's side event — for a one-off screen. Kept in step the
 * way the hall's screen is: the realtime signal first, the cheap pulse as a safety net,
 * and a full re-read every minute during the game. It reads the same public state, so
 * whatever the desk does shows up here exactly as on the regular screen.
 */
export function useSideEventView({
  initialState,
  serverNowIso,
  token,
}: {
  initialState: PublicTournamentState;
  serverNowIso: string;
  token: string;
}): SideScreenView {
  const [state, setState] = useState(initialState);
  const versionRef = useRef<string | undefined>(initialState.version);
  const refreshedAtRef = useRef(0);
  const { now, syncWith } = useServerClock(serverNowIso);
  const isDemo = token === "demo";

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/public-state/${token}`, {
        cache: "no-store",
        signal: timeoutSignal(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) return false;

      syncWith(response);
      const next = (await response.json()) as PublicTournamentState;
      versionRef.current = next.version;
      refreshedAtRef.current = Date.now();
      setState(next);
      return true;
    } catch {
      return false;
    }
  }, [syncWith, token]);

  useStatePulse({
    enabled: !isDemo,
    intervalMs: statePulseInterval(state.timerState.status, state.extras.players.length),
    refresh,
    token,
    versionRef,
  });

  const fullRefreshMs = isDemo ? 5_000 : fullRefreshInterval(state.timerState.status);
  useEffect(() => {
    const poll = window.setInterval(() => {
      if (!isDemo && Date.now() - refreshedAtRef.current < fullRefreshMs) return;
      void refresh();
    }, fullRefreshMs);

    return () => window.clearInterval(poll);
  }, [fullRefreshMs, isDemo, refresh]);

  useScreenChannel(token, !isDemo, refresh);

  return useMemo(() => buildSideScreenView(state, now), [now, state]);
}
