import { describe, expect, it } from "vitest";
import { demoPublicState } from "@/lib/demo-state";
import {
  getRegistrationAnnouncementPoints,
  isRegistrationAnnouncementVisible,
} from "@/lib/timer/registration-announcement";
import type { PublicTournamentState, TournamentPlayer } from "@/lib/timer/types";

const start = Date.parse("2026-12-01T18:00:00Z");
const at = (seconds: number) => new Date(start + seconds * 1000);

function tournament(): PublicTournamentState {
  return {
    ...demoPublicState,
    blindLevels: [false, true, false, true, false].map((isBreak, index) => ({
      ...demoPublicState.blindLevels[0],
      id: `level-${index}`,
      isBreak,
      durationSeconds: 100,
      breakDurationSeconds: isBreak ? 60 : null,
    })),
    timerState: {
      ...demoPublicState.timerState,
      status: "running",
      currentLevelIndex: 0,
      levelStartedAt: at(0).toISOString(),
    },
  };
}

describe("registration announcement", () => {
  it("shows for ten seconds after the default second break", () => {
    const state = tournament();
    expect(isRegistrationAnnouncementVisible(state, at(319.999))).toBe(false);
    expect(isRegistrationAnnouncementVisible(state, at(320))).toBe(true);
    expect(isRegistrationAnnouncementVisible(state, at(329.999))).toBe(true);
    expect(isRegistrationAnnouncementVisible(state, at(330))).toBe(false);
  });

  it("uses the linked event's stage and respects pauses and level advances", () => {
    const state = { ...tournament(), lateEntryStage: "level:2" };
    state.blindLevels[2].reentryCloses = true;
    expect(isRegistrationAnnouncementVisible(state, at(160))).toBe(false);
    expect(isRegistrationAnnouncementVisible(state, at(260))).toBe(true);

    state.timerState = { ...state.timerState, status: "paused", currentLevelIndex: 2 };
    expect(isRegistrationAnnouncementVisible(state, at(260))).toBe(false);

    state.timerState = { ...state.timerState, status: "running", currentLevelIndex: 3, levelStartedAt: at(500).toISOString() };
    expect(isRegistrationAnnouncementVisible(state, at(500))).toBe(true);
    expect(isRegistrationAnnouncementVisible(state, at(510))).toBe(false);
  });

  it("uses a wall-clock deadline on older events", () => {
    const state = { ...tournament(), lateEntryUntil: at(200).toISOString() };
    state.timerState.status = "paused";
    expect(isRegistrationAnnouncementVisible(state, at(199))).toBe(false);
    expect(isRegistrationAnnouncementVisible(state, at(200))).toBe(true);
    expect(isRegistrationAnnouncementVisible(state, at(210))).toBe(false);
  });

  it("calculates the points fund from unique registered players", () => {
    const { extras } = tournament();
    const players: TournamentPlayer[] = Array.from({ length: 35 }, (_, index) => ({
      id: `player-${index}`,
      name: `Игрок ${index + 1}`,
      registrationNumber: index + 1,
      status: "active",
      table: null,
      seat: null,
      stack: 10000,
      rebuys: index === 0 ? 2 : 0,
      doubleRebuys: 0,
      addons: 0,
      bountyCount: 0,
      finishPlace: null,
    }));
    const waiting = { ...players[0], id: "waiting", registrationNumber: null };
    expect(getRegistrationAnnouncementPoints({
      ...extras,
      players: [...players, waiting],
      settings: { ...extras.settings, pointsGuarantee: 2750 },
    })).toEqual({ fund: 2750, paidPlaces: 17 });
  });
});
