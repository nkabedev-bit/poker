"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A measured offset within this of the one in use is the same clock read at a different
 * moment of its second — the `Date` header counts whole seconds — and is not taken, so
 * the countdown does not twitch on every refresh. The same rule as the hall's screen.
 */
const CLOCK_OFFSET_TOLERANCE_MS = 1500;
const TICK_MS = 500;

/**
 * The server's time as this screen sees it, ticking. A screen's own clock can be minutes
 * off; every level is counted from the server's, so the countdown follows that one.
 */
export function useServerClock(serverNowIso: string) {
  const [initialOffset] = useState(() => new Date(serverNowIso).getTime() - Date.now());
  const offsetRef = useRef(initialOffset);
  const [now, setNow] = useState(() => new Date(Date.now() + initialOffset));

  useEffect(() => {
    const tick = window.setInterval(() => {
      setNow(new Date(Date.now() + offsetRef.current));
    }, TICK_MS);

    return () => window.clearInterval(tick);
  }, []);

  /** Re-reads the offset from an answer of our own server. */
  const syncWith = useCallback((response: Response) => {
    const header = response.headers.get("Date");
    if (!header) return;

    const measured = new Date(header).getTime() - Date.now();
    if (Number.isNaN(measured)) return;
    if (Math.abs(measured - offsetRef.current) > CLOCK_OFFSET_TOLERANCE_MS) {
      offsetRef.current = measured;
    }
  }, []);

  return { now, syncWith };
}
