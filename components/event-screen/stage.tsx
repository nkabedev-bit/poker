"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toOwnOriginMediaUrl } from "@/lib/media/own-origin-url";
import { EVENT_SCREEN_FONT_CLASSES } from "@/components/event-screen/event-screen-fonts";
import styles from "@/components/event-screen/stage.module.css";

const STAGE_WIDTH = 1920;
const STAGE_HEIGHT = 1080;

/**
 * The designs are drawn for a 1920×1080 board. The stage keeps exactly that and scales
 * it to whatever the laptop or the TV gives, so nothing reflows and nothing is cut: the
 * layout seen while preparing is the one the room sees. A double click goes full screen.
 */
export function ScaledStage({ children, className }: { children: ReactNode; className?: string }) {
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    function fit() {
      setScale(Math.min(window.innerWidth / STAGE_WIDTH, window.innerHeight / STAGE_HEIGHT));
    }

    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  }

  return (
    <div className={`${styles.viewport} ${EVENT_SCREEN_FONT_CLASSES}`} onDoubleClick={toggleFullscreen}>
      <div className={`${styles.stage} ${className ?? ""}`} style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

/**
 * One line of text at `max` pixels, shrunk just enough to fit its box — a long nickname
 * or a five-digit blind gets smaller rather than cut or wrapped. Measured again once the
 * web fonts arrive, since the fallback font has different widths.
 */
export function FitText({
  children,
  className,
  max,
  min = Math.round(max * 0.35),
  style,
}: {
  children: ReactNode;
  className?: string;
  max: number;
  min?: number;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    function fit() {
      if (!element) return;
      element.style.fontSize = `${max}px`;
      const available = element.clientWidth;
      const needed = element.scrollWidth;
      if (available > 0 && needed > available) {
        element.style.fontSize = `${Math.max(min, Math.floor((max * available) / needed))}px`;
      }
    }

    fit();
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) fit();
    });

    return () => {
      cancelled = true;
    };
  }, [children, max, min]);

  return (
    <span className={`${styles.fit} ${className ?? ""}`} ref={ref} style={{ ...style, fontSize: max }}>
      {children}
    </span>
  );
}

/** A player's photo, or the plain silhouette the designs use for nobody's. */
export function Avatar({ className, url }: { className?: string; url: string | null }) {
  const src = toOwnOriginMediaUrl(url ?? undefined);

  return (
    <span className={`${styles.avatar} ${className ?? ""}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" src={src} />
      ) : (
        <>
          <span className={styles.avatarHead} />
          <span className={styles.avatarBody} />
        </>
      )}
    </span>
  );
}

/**
 * Announcements played one at a time, oldest first, each for `holdMs`: a knockout, a
 * finalist leaving the table. One that happened longer ago than `freshMs` belongs to a
 * moment the room already saw — a screen that reloads must not replay it — and one that
 * disappears from the list (a knockout undone) is dropped from the queue.
 */
export function useAnnouncements<Item extends { id: string; recordedAt: string }>(
  items: readonly Item[],
  { freshMs, holdMs }: { freshMs: number; holdMs: number },
): Item | null {
  const [queue, setQueue] = useState<Item[]>([]);
  const shown = useRef<Set<string>>(new Set());

  useEffect(() => {
    const present = new Set(items.map((item) => item.id));
    const now = Date.now();
    const fresh = items.filter((item) => {
      if (shown.current.has(item.id)) return false;
      const recordedAt = new Date(item.recordedAt).getTime();
      return Number.isFinite(recordedAt) && now - recordedAt < freshMs;
    });

    for (const item of fresh) shown.current.add(item.id);
    setQueue((waiting) => {
      const kept = waiting.filter((item) => present.has(item.id));
      if (fresh.length === 0 && kept.length === waiting.length) return waiting;
      return [...kept, ...fresh];
    });
  }, [freshMs, items]);

  const current = queue[0] ?? null;

  useEffect(() => {
    if (!current) return;

    const timer = window.setTimeout(() => setQueue((waiting) => waiting.slice(1)), holdMs);
    return () => window.clearTimeout(timer);
  }, [current, holdMs]);

  return current;
}

/** "09:58", or "1:02:05" past an hour. */
export function formatClock(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${String(minutes).padStart(2, "0")}:${rest}`;
}
