import { describe, expect, it } from "vitest";
import { applyFinalBoardAction, finalBoardActionSchema, type FinalBoardAction } from "@/lib/final-board/actions";
import { emptyFinalBoardState, parseFinalBoardState, type FinalBoardState } from "@/lib/final-board/state";
import { getEffectiveTimerState } from "@/lib/timer/calculate";
import { toTimerLevels } from "@/lib/final-board/state";

const T0 = new Date("2026-11-28T15:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function apply(state: FinalBoardState, action: FinalBoardAction, now = T0) {
  const result = applyFinalBoardAction(state, action, now);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function refusal(state: FinalBoardState, action: FinalBoardAction, now = T0) {
  const result = applyFinalBoardAction(state, action, now);
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
}

function clock(state: FinalBoardState, now: Date) {
  return getEffectiveTimerState(state.timer, toTimerLevels(state.levels), now);
}

const setupAction: FinalBoardAction = {
  addonPrice: 1000,
  addonStack: 20_000,
  levelsText: "100/200 20\n200/400 20\nперерыв 10\n300/600 20",
  playersText: "Shark\nМирон\nЛиса\nAce_K",
  startingStack: 30_000,
  title: "",
  type: "setup",
};

const board = () => apply(emptyFinalBoardState(), setupAction);

describe("setup", () => {
  it("reads the roster and the structure, with the default subtitle", () => {
    const state = board();

    expect(state.title).toBe("Финал сезона");
    expect(state.players.map((player) => player.name)).toEqual(["Shark", "Мирон", "Лиса", "Ace_K"]);
    expect(state.levels).toHaveLength(4);
    expect(state.levels[2]).toMatchObject({ durationSeconds: 600, isBreak: true });
    expect(state.startingStack).toBe(30_000);
  });

  it("names every bad line back", () => {
    const error = refusal(emptyFinalBoardState(), {
      ...setupAction,
      levelsText: "100/200 20\nсто двести",
      playersText: "Shark\nshark",
    });

    expect(error).toContain("Игроки — Строка 2");
    expect(error).toContain("Блайнды — Строка 2");
  });

  it("keeps the roster once somebody is out", () => {
    const state = apply(apply(board(), { type: "start" }), { knockedOutBy: null, playerId: "ace_k", type: "eliminate" });

    expect(refusal(state, { ...setupAction, playersText: "Shark\nМирон\nЛиса" })).toContain(
      "до первого вылета",
    );
    // The same roster with a fixed level goes through, places and all.
    const fixed = apply(state, { ...setupAction, levelsText: "100/200 25\n200/400 20" });
    expect(fixed.players.find((player) => player.id === "ace_k")?.finishPlace).toBe(4);
  });

  it("leaves the level on the clock and its time alone when the structure changes mid-game", () => {
    const running = apply(board(), { type: "start" });
    const now = at(25 * 60); // five minutes into the second level
    const edited = apply(running, { ...setupAction, levelsText: "100/200 20\n200/400 20\n300/600 30" }, now);

    expect(clock(edited, now)).toEqual({ currentLevelIndex: 1, remainingSeconds: 15 * 60 });
  });
});

describe("the clock", () => {
  it("will not start without a structure", () => {
    expect(refusal(emptyFinalBoardState(), { type: "start" })).toContain("структуру");
  });

  it("pauses with the time left and resumes from it", () => {
    const paused = apply(apply(board(), { type: "start" }), { type: "pause" }, at(300));
    expect(paused.timer).toMatchObject({ pausedRemainingSeconds: 900, status: "paused" });

    const resumed = apply(paused, { type: "start" }, at(5000));
    expect(clock(resumed, at(5000))).toEqual({ currentLevelIndex: 0, remainingSeconds: 900 });
  });

  it("moves between levels, and stays paused when paused", () => {
    const running = apply(board(), { type: "start" });
    const next = apply(running, { type: "next" }, at(60));
    expect(clock(next, at(60))).toEqual({ currentLevelIndex: 1, remainingSeconds: 1200 });

    const paused = apply(next, { type: "pause" }, at(120));
    const back = apply(paused, { type: "previous" }, at(130));
    expect(back.timer).toMatchObject({ currentLevelIndex: 0, pausedRemainingSeconds: 1200, status: "paused" });
  });

  it("adds and takes minutes within the level", () => {
    const running = apply(board(), { type: "start" });
    expect(clock(apply(running, { seconds: -60, type: "adjust" }, at(100)), at(100)).remainingSeconds).toBe(1040);
    expect(clock(apply(running, { seconds: 60, type: "adjust" }, at(30)), at(30)).remainingSeconds).toBe(1200);
    expect(refusal(board(), { seconds: 60, type: "adjust" })).toBe("Таймер не запущен");
  });

  it("picks a mistaken finish back up where it stopped", () => {
    const finished = apply(apply(board(), { type: "start" }), { type: "finish" }, at(200));
    expect(finished.timer.status).toBe("finished");

    const again = apply(finished, { type: "start" }, at(900));
    expect(clock(again, at(900))).toEqual({ currentLevelIndex: 0, remainingSeconds: 1000 });
  });
});

describe("eliminations", () => {
  it("gives the last place first and records who knocked them out", () => {
    const state = apply(board(), { knockedOutBy: "shark", playerId: "лиса", type: "eliminate" }, at(10));
    const out = state.players.find((player) => player.id === "лиса");

    expect(out).toMatchObject({ eliminatedAt: at(10).toISOString(), finishPlace: 4, knockedOutBy: "shark" });
  });

  it("refuses the champion, a player already out and a killer already out", () => {
    let state = apply(board(), { knockedOutBy: null, playerId: "лиса", type: "eliminate" });
    expect(refusal(state, { knockedOutBy: null, playerId: "лиса", type: "eliminate" })).toContain("уже вылетел");
    expect(refusal(state, { knockedOutBy: "лиса", playerId: "shark", type: "eliminate" })).toContain("уже не в игре");

    state = apply(state, { knockedOutBy: null, playerId: "ace_k", type: "eliminate" });
    state = apply(state, { knockedOutBy: null, playerId: "мирон", type: "eliminate" });
    expect(refusal(state, { knockedOutBy: null, playerId: "shark", type: "eliminate" })).toContain("чемпион");
  });

  it("undoes the latest one out", () => {
    let state = apply(board(), { knockedOutBy: null, playerId: "лиса", type: "eliminate" });
    state = apply(state, { knockedOutBy: "shark", playerId: "ace_k", type: "eliminate" });
    state = apply(state, { type: "undo-elimination" });

    expect(state.players.find((player) => player.id === "ace_k")).toMatchObject({
      eliminatedAt: null,
      finishPlace: null,
      knockedOutBy: null,
    });
    expect(state.players.find((player) => player.id === "лиса")?.finishPlace).toBe(4);
  });

  it("resets places, addons and the clock but keeps the roster", () => {
    let state = apply(apply(board(), { type: "start" }), { knockedOutBy: null, playerId: "лиса", type: "eliminate" });
    state = apply(state, { playerId: "shark", taken: true, type: "addon" });
    state = apply(state, { paid: true, playerId: "shark", type: "paid" });
    state = apply(state, { type: "reset" });

    expect(state.players.some((player) => player.addon || player.paid)).toBe(false);
    expect(state.startedAt).toBeNull();
    expect(state.timer.status).toBe("not_started");
    expect(state.players.every((player) => player.finishPlace === null)).toBe(true);
    expect(state.players).toHaveLength(4);
  });
});

describe("addons", () => {
  it("marks the addon and its payment per player", () => {
    let state = apply(board(), { playerId: "мирон", taken: true, type: "addon" });
    state = apply(state, { paid: true, playerId: "мирон", type: "paid" });

    expect(state.players.find((player) => player.id === "мирон")).toMatchObject({ addon: true, paid: true });
    expect(state.players.find((player) => player.id === "shark")).toMatchObject({ addon: false, paid: false });
  });

  it("takes the payment back with the addon, and takes no payment without one", () => {
    let state = apply(board(), { playerId: "мирон", taken: true, type: "addon" });
    state = apply(state, { paid: true, playerId: "мирон", type: "paid" });
    state = apply(state, { playerId: "мирон", taken: false, type: "addon" });

    expect(state.players.find((player) => player.id === "мирон")).toMatchObject({ addon: false, paid: false });
    expect(refusal(state, { paid: true, playerId: "мирон", type: "paid" })).toContain("платить нечего");
  });

  it("keeps addons through a structure fix", () => {
    const state = apply(apply(board(), { playerId: "лиса", taken: true, type: "addon" }), {
      ...setupAction,
      levelsText: "100/200 25",
    });

    expect(state.players.find((player) => player.id === "лиса")?.addon).toBe(true);
    expect(state.addonPrice).toBe(1000);
  });
});

describe("the evening's date", () => {
  it("is set by the first start and kept through pauses", () => {
    const started = apply(board(), { type: "start" }, at(0));
    const resumed = apply(apply(started, { type: "pause" }, at(60)), { type: "start" }, at(600));

    expect(started.startedAt).toBe(T0.toISOString());
    expect(resumed.startedAt).toBe(T0.toISOString());
  });
});

describe("stored board", () => {
  it("reads a fresh row as an empty board", () => {
    expect(parseFinalBoardState({})).toEqual(emptyFinalBoardState());
  });

  it("fails loudly on a broken one", () => {
    expect(() => parseFinalBoardState({ levels: [{ isBreak: false }] })).toThrow("Табло финала повреждено");
  });

  it("only takes the presses it knows", () => {
    expect(finalBoardActionSchema.safeParse({ type: "start" }).success).toBe(true);
    expect(finalBoardActionSchema.safeParse({ seconds: 0, type: "adjust" }).success).toBe(false);
    expect(finalBoardActionSchema.safeParse({ type: "drop table" }).success).toBe(false);
  });
});
