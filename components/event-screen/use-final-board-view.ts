"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildFinalScreenView,
  type FinalistFaces,
  type FinalScreenView,
} from "@/lib/event-screen/final-view";
import { DEMO_FINAL_BOARD_TOKEN, type FinalBoardState } from "@/lib/final-board/state";
import { timeoutSignal } from "@/lib/timeout-signal";
import { useScreenChannel } from "@/components/event-screen/use-screen-channel";
import { useServerClock } from "@/components/event-screen/use-server-clock";

/**
 * The board is one small row, so the screen simply re-reads it every few seconds on top
 * of the realtime signal: a missed signal costs at most this long.
 */
const POLL_MS = 3_000;
const FETCH_TIMEOUT_MS = 5_000;
/** Photos and season places change between evenings, not between hands. */
const FACES_POLL_MS = 5 * 60_000;

export function useFinalBoardView({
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
}): FinalScreenView {
  const [state, setState] = useState(initialState);
  const [faces, setFaces] = useState(initialFaces);
  const versionRef = useRef(initialVersion);
  const { now, syncWith } = useServerClock(serverNowIso);
  const rosterKey = state.players.map((player) => player.id).join("|");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/final-board/${token}`, {
        cache: "no-store",
        signal: timeoutSignal(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) return;

      syncWith(response);
      const body = (await response.json()) as { state: FinalBoardState; version: number };
      if (body.version === versionRef.current) return;

      versionRef.current = body.version;
      setState(body.state);
    } catch {
      // The next beat asks again; the clock keeps counting from what is on screen.
    }
  }, [syncWith, token]);

  useEffect(() => {
    const poll = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(poll);
  }, [refresh]);

  useScreenChannel(token, token !== DEMO_FINAL_BOARD_TOKEN, refresh);

  // Asked again whenever the roster changes, and every few minutes besides.
  useEffect(() => {
    let cancelled = false;

    async function loadFaces() {
      try {
        const response = await fetch(`/api/final-board/${token}/faces`, {
          cache: "no-store",
          signal: timeoutSignal(FETCH_TIMEOUT_MS * 3),
        });
        if (!response.ok) return;

        const body = (await response.json()) as { faces: FinalistFaces };
        if (!cancelled) setFaces(body.faces);
      } catch {
        // The faces on screen stay as they were.
      }
    }

    const poll = window.setInterval(() => void loadFaces(), FACES_POLL_MS);
    if (rosterKey) void loadFaces();

    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [rosterKey, token]);

  return useMemo(() => buildFinalScreenView(state, faces, now), [faces, now, state]);
}
