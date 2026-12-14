"use client";

import { deskFetch } from "@/lib/games/desk-fetch";

import type { SeatedPlayer } from "@/lib/timer/chip-count";

/** A table as the desk counts it: its players in their chairs, and when it was saved. */
export type DeskChipTable = {
  countedAt: string | null;
  countedBy: string | null;
  number: number;
  players: SeatedPlayer[];
};

/** The break's chip count as /api/tma/chip-count hands it to the desk. */
export type DeskChipCount = {
  chipsInPlay: number;
  hidden: boolean;
  isBreak: boolean;
  levelIndex: number;
  tables: DeskChipTable[];
};

/** The count of the break, or null when the server could not be read. */
export async function loadDeskChipCount(initData: string): Promise<DeskChipCount | null> {
  try {
    const response = await deskFetch("/api/tma/chip-count", {
      cache: "no-store",
      headers: { "X-Telegram-Init-Data": initData },
    });
    if (!response.ok) return null;

    return (await response.json()) as DeskChipCount;
  } catch {
    return null;
  }
}

/** Chips as the room reads them: "102 600". */
export function formatStack(value: number) {
  return value.toLocaleString("ru-RU");
}

/** The stack of a table: what was saved, for a table counted on this break. */
export function sumStacks(table: DeskChipTable) {
  return table.players.reduce((sum, player) => sum + player.stack, 0);
}
