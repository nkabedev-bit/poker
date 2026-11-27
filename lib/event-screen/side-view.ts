import type { KnockoutBanner } from "@/lib/knockouts/banner";
import type { BountyType, PublicTournamentState } from "@/lib/timer/types";
import { buildClockView, type ClockView } from "@/lib/event-screen/clock";

/**
 * What the side event's screen draws: the clock and blinds on the left, the tables one
 * at a time on the right, and the room's totals underneath. Read from the main
 * tournament's public state, so it shows whatever the desk does, as the hall's screen.
 */

export type SideTablePlayer = {
  id: string;
  knockouts: number;
  name: string;
  rebuys: number;
  seat: number | null;
};

export type SideTable = { number: number; players: SideTablePlayer[] };

export type SideScreenView = {
  /** "MYSTERY BOUNTY" and the like; null for a game without bounties. */
  bountyLabel: string | null;
  clock: ClockView;
  eliminated: number;
  knockouts: KnockoutBanner[];
  playersIn: number;
  rebuys: number;
  /** Tables with somebody seated at them, in number order. */
  tables: SideTable[];
};

/** Set as the designs set them: capitals on the tag, title case in the neon sign. */
const BOUNTY_LABELS: Record<BountyType, string> = {
  dealer: "Dealer Bounty",
  mystery: "Mystery Bounty",
  progressive: "Progressive Bounty",
  standard: "Bounty",
  wanted: "Wanted Bounty",
};

export function buildSideScreenView(state: PublicTournamentState, now: Date): SideScreenView {
  const { players, settings, knockouts } = state.extras;
  const active = players.filter((player) => player.status === "active");

  const byTable = new Map<number, SideTablePlayer[]>();
  for (const player of active) {
    if (player.table === null) continue;

    const seated = byTable.get(player.table) ?? [];
    seated.push({
      id: player.id,
      knockouts: player.bountyCount,
      name: player.name,
      rebuys: player.rebuys + (player.doubleRebuys ?? 0),
      seat: player.seat,
    });
    byTable.set(player.table, seated);
  }

  const tables = [...byTable.entries()]
    .sort(([a], [b]) => a - b)
    .map(([number, seated]) => ({
      number,
      players: seated.sort((a, b) => (a.seat ?? Infinity) - (b.seat ?? Infinity)),
    }));

  return {
    bountyLabel: settings.isBounty ? BOUNTY_LABELS[settings.bountyType] : null,
    clock: buildClockView(state.timerState, state.blindLevels, now),
    eliminated: players.length - active.length,
    knockouts: knockouts ?? [],
    playersIn: active.length,
    rebuys: players.reduce((sum, player) => sum + player.rebuys + (player.doubleRebuys ?? 0), 0),
    tables,
  };
}
