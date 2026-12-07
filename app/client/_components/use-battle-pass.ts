"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useClientTMA } from "../layout";
import type { BattlePassState, WheelPrize } from "@/lib/battle-pass/public";

export function useBattlePass() {
  const { initData } = useClientTMA();
  const [data, setData] = useState<BattlePassState | null>(null);
  const [error, setError] = useState(false);
  const revision = useRef(0);

  const request = useCallback((options?: RequestInit) => fetch("/api/client-tma/battle-pass", {
    ...options,
    headers: {
      "X-Telegram-Init-Data": initData,
      ...options?.headers,
    },
    cache: "no-store",
  }), [initData]);

  const reload = useCallback(async (signal?: AbortSignal) => {
    const loadingRevision = ++revision.current;
    try {
      const response = await request({ signal });
      if (!response.ok) throw new Error("Battle Pass unavailable");
      const state = await response.json() as BattlePassState;
      if (signal?.aborted || revision.current !== loadingRevision) return;
      setData(state);
      setError(false);
    } catch {
      if (!signal?.aborted && revision.current === loadingRevision) setError(true);
    }
  }, [request]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => void reload(controller.signal);
    refresh();
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [reload]);

  function updateWheel(spins: number, lastPrize?: WheelPrize) {
    revision.current++;
    setData((state) => state && { ...state, spins, lastPrize: lastPrize ?? state.lastPrize });
  }

  return { data, error, reload, request, updateWheel };
}
