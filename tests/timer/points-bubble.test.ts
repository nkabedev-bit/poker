import { describe, expect, it } from "vitest";
import { demoPublicState } from "@/lib/demo-state";
import { getPointsBubblePlaces } from "@/lib/timer/points-bubble";
import type { TournamentPlayer } from "@/lib/timer/types";

function bubbleInput(total: number, remaining: number) {
  const now = new Date("2026-12-01T18:05:00Z");
  const players: TournamentPlayer[] = Array.from({ length: total }, (_, index) => ({
    id: `player-${index}`,
    name: `Игрок ${index + 1}`,
    registrationNumber: index + 1,
    status: index < remaining ? "active" : "eliminated",
    table: null,
    seat: null,
    stack: 0,
    rebuys: index === 0 ? 2 : 0,
    addons: 0,
    bountyCount: 0,
    finishPlace: index < remaining ? null : index + 1,
  }));
  const waiting = { ...players[0], id: "waiting", registrationNumber: null };
  return {
    blindLevels: demoPublicState.blindLevels,
    timerState: {
      ...demoPublicState.timerState,
      status: "running" as const,
      levelStartedAt: "2026-12-01T18:00:00Z",
    },
    extras: {
      players: [...players, waiting],
      settings: { ...demoPublicState.extras.settings, pointsGuarantee: 2750 },
    },
    finishPlace: remaining + 1,
    now,
    registrationStatus: "closed" as const,
  };
}

describe("points bubble", () => {
  it.each([[40, 20], [47, 23], [58, 29]])(
    "announces %i entrants reaching %i scoring places",
    (total, paidPlaces) => {
      const input = bubbleInput(total, paidPlaces);
      expect(getPointsBubblePlaces(input)).toBe(paidPlaces);
      expect(getPointsBubblePlaces(bubbleInput(total, paidPlaces + 1))).toBeNull();
      expect(getPointsBubblePlaces(bubbleInput(total, paidPlaces - 1))).toBeNull();
      expect(getPointsBubblePlaces({ ...input, finishPlace: null })).toBeNull();
    },
  );

  it("waits for the configured late registration stage", () => {
    const input = { ...bubbleInput(47, 23), lateEntryStage: "level:1" };
    expect(getPointsBubblePlaces(input)).toBeNull();
    expect(getPointsBubblePlaces({ ...input, now: new Date("2026-12-01T18:21:00Z") })).toBe(23);
  });
});
