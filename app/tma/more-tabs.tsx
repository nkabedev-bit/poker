"use client";

import Link from "next/link";
import { useTMA } from "./layout";

/**
 * The "Ещё" tab holds the work done away from the tables: the posters, the players'
 * bot with its broadcasts and settings, and the weekly staff shift schedule.
 */
export function MoreTabs({ current }: { current: "bot" | "events" | "schedule" | "prizes" }) {
  const { canManagePrizes } = useTMA();
  return (
    <nav aria-label="Разделы" className="tma-segment">
      <Link aria-current={current === "events" ? "page" : undefined} href="/tma/events">
        Афиши
      </Link>
      <Link aria-current={current === "bot" ? "page" : undefined} href="/tma/bot">
        Бот
      </Link>
      <Link aria-current={current === "schedule" ? "page" : undefined} href="/tma/schedule">
        График
      </Link>
      {canManagePrizes && (
        <Link aria-current={current === "prizes" ? "page" : undefined} href="/tma/prizes">
          Призы
        </Link>
      )}
    </nav>
  );
}
