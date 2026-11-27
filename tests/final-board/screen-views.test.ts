import { describe, expect, it } from "vitest";
import { applyFinalBoardAction, type FinalBoardAction } from "@/lib/final-board/actions";
import { emptyFinalBoardState, type FinalBoardState } from "@/lib/final-board/state";
import { buildClockView, formatBlinds } from "@/lib/event-screen/clock";
import { buildFinalScreenView } from "@/lib/event-screen/final-view";
import { buildSideScreenView } from "@/lib/event-screen/side-view";
import { demoPublicState } from "@/lib/demo-state";
import type { BlindLevel, PublicTournamentState, TimerState, TournamentPlayer } from "@/lib/timer/types";

const T0 = new Date("2026-11-28T15:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function apply(state: FinalBoardState, action: FinalBoardAction, now = T0) {
  const result = applyFinalBoardAction(state, action, now);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function level(order: number, smallBlind: number | null, minutes: number): BlindLevel {
  return {
    ante: 0,
    bigBlind: smallBlind === null ? null : smallBlind * 2,
    breakDurationSeconds: null,
    durationSeconds: minutes * 60,
    id: String(order),
    isBreak: smallBlind === null,
    levelOrder: order,
    reentryCloses: false,
    smallBlind,
  };
}

const running: TimerState = {
  currentLevelIndex: 0,
  finishedAt: null,
  levelStartedAt: T0.toISOString(),
  pausedRemainingSeconds: null,
  registrationClosesAt: null,
  status: "running",
};

describe("buildClockView", () => {
  const levels = [level(1, 100, 20), level(2, 200, 20), level(3, null, 10), level(4, 300, 20)];

  it("counts playing levels, the time to the break and what comes next", () => {
    const view = buildClockView(running, levels, at(5 * 60));

    expect(view.level).toMatchObject({ roundNumber: 1, smallBlind: 100 });
    expect(view.totalRounds).toBe(3);
    expect(view.remainingSeconds).toBe(15 * 60);
    expect(view.secondsToBreak).toBe(35 * 60);
    expect(view.progress).toBeCloseTo(0.25);
    expect(view.upcoming.map((next) => next.roundNumber)).toEqual([2, null, 3]);
  });

  it("has no time to a break while on one", () => {
    const view = buildClockView(running, levels, at(45 * 60));

    expect(view.level?.isBreak).toBe(true);
    expect(view.secondsToBreak).toBeNull();
  });

  it("writes blinds without antes, never split across lines", () => {
    expect(formatBlinds({ bigBlind: 20000, smallBlind: 10000 })).toBe("10 000 / 20 000");
  });
});

describe("buildFinalScreenView", () => {
  const board = () =>
    apply(emptyFinalBoardState(), {
      addonStack: 20_000,
      levelsText: "100/200 20",
      playersText: "Shark\nМирон\nЛиса",
      startingStack: 30_000,
      title: "",
      type: "setup",
    });

  it("seats the finalists in order with their faces and the chips in play", () => {
    const state = apply(board(), { delta: 1, type: "addon" });
    const view = buildFinalScreenView(
      state,
      { shark: { avatarUrl: "a.jpg", hand: "AsKs", seasonPlace: 1, seasonPoints: 1480 } },
      T0,
    );

    expect(view.seats.map((seat) => [seat.seat, seat.name])).toEqual([
      [1, "Shark"],
      [2, "Мирон"],
      [3, "Лиса"],
    ]);
    expect(view.seats[0]).toMatchObject({ avatarUrl: "a.jpg", seasonPlace: 1, seasonPoints: 1480 });
    expect(view.seats[0].hand).toEqual([
      { rank: "A", suit: "s" },
      { rank: "K", suit: "s" },
    ]);
    expect(view.chipsInPlay).toBe(110_000);
    expect(view.averageStack).toBeCloseTo(110_000 / 3);
  });

  it("announces each exit with who knocked them out, and crowns the last one in", () => {
    let state = apply(board(), { knockedOutBy: "shark", playerId: "лиса", type: "eliminate" }, at(10));
    state = apply(state, { knockedOutBy: null, playerId: "мирон", type: "eliminate" }, at(20));
    const view = buildFinalScreenView(state, {}, at(30));

    expect(view.eliminations.map((exit) => [exit.player.name, exit.player.place, exit.knockedOutBy?.name])).toEqual([
      ["Лиса", 3, "Shark"],
      ["Мирон", 2, undefined],
    ]);
    expect(view.champion).toMatchObject({ name: "Shark", place: 1 });
    expect(view.playersLeft).toBe(1);
  });

  it("shows no chips in play until the stack is set", () => {
    const state = apply(board(), { ...setupWithoutStack(), type: "setup" });
    expect(buildFinalScreenView(state, {}, T0).chipsInPlay).toBeNull();
  });
});

function setupWithoutStack() {
  return { addonStack: 0, levelsText: "100/200 20", playersText: "Shark\nМирон\nЛиса", startingStack: 0, title: "" };
}

describe("buildSideScreenView", () => {
  function player(overrides: Partial<TournamentPlayer>): TournamentPlayer {
    return {
      addons: 0,
      bountyCount: 0,
      finishPlace: null,
      id: overrides.name ?? "p",
      name: "p",
      rebuys: 0,
      seat: null,
      stack: 10_000,
      status: "active",
      table: null,
      ...overrides,
    };
  }

  it("groups the seated players by table and seat, and totals the room", () => {
    const state: PublicTournamentState = {
      ...demoPublicState,
      blindLevels: [level(1, 100, 20)],
      extras: {
        ...demoPublicState.extras,
        players: [
          player({ name: "Rico", seat: 2, table: 2, bountyCount: 1 }),
          player({ name: "Акула", seat: 1, table: 2, rebuys: 1, bountyCount: 3 }),
          player({ name: "Lola", seat: 5, table: 1, doubleRebuys: 1, rebuys: 1 }),
          player({ finishPlace: 9, name: "Барон", status: "eliminated" }),
        ],
        settings: { ...demoPublicState.extras.settings, bountyType: "mystery", isBounty: true },
      },
      timerState: running,
    };

    const view = buildSideScreenView(state, T0);

    expect(view.bountyLabel).toBe("Mystery Bounty");
    expect(view.tables.map((table) => [table.number, table.players.map((seated) => seated.name)])).toEqual([
      [1, ["Lola"]],
      [2, ["Акула", "Rico"]],
    ]);
    expect(view.tables[0].players[0].rebuys).toBe(2);
    expect(view).toMatchObject({ eliminated: 1, playersIn: 3, rebuys: 3 });
  });
});
