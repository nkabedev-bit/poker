import { expect, it } from "vitest";
import { demoPublicState } from "@/lib/demo-state";
import { gameSnapshot } from "@/lib/games/templates";

it("copies rules, not participants, timers, credentials or templates", () => {
  const state = structuredClone(demoPublicState);
  state.blindLevels[0].doubleReentryAvailable = true;
  state.extras.settings.sheetsSessionStartedAt = "2026-01-01";
  state.extras.pts.chatId = "private";
  const config = gameSnapshot(state);
  state.blindLevels[0].doubleReentryAvailable = false;
  state.extras.pts.placePoints[0] = 123456;
  expect(config.levels[0].double_reentry_available).toBe(true);
  expect(config.points.placePoints[0]).not.toBe(123456);
  expect(config.settings).not.toHaveProperty("sheetsSessionStartedAt");
  expect(config).not.toHaveProperty("players");
  expect(JSON.stringify(config)).not.toContain("private");
});
