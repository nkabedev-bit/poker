import { describe, expect, it } from "vitest";
import { anteAfterBigBlindChange, defaultAnte, templateLevelsWithAntes } from "@/lib/timer/ante";
import type { BlindTemplateLevel } from "@/lib/timer/types";

const level: BlindTemplateLevel = {
  ante: 0,
  bigBlind: 200,
  breakDurationSeconds: null,
  durationSeconds: 1200,
  isBreak: false,
  levelOrder: 1,
  reentryCloses: false,
  smallBlind: 100,
};

const breakLevel: BlindTemplateLevel = {
  ...level,
  ante: null,
  bigBlind: null,
  breakDurationSeconds: 600,
  durationSeconds: 600,
  isBreak: true,
  levelOrder: 2,
  smallBlind: null,
};

describe("defaultAnte", () => {
  it("is the big blind, and nothing on a break", () => {
    expect(defaultAnte(level)).toBe(200);
    expect(defaultAnte(breakLevel)).toBeNull();
  });
});

describe("anteAfterBigBlindChange", () => {
  it("follows the big blind while the ante equals it", () => {
    expect(anteAfterBigBlindChange({ ante: 200, bigBlind: 200 }, 300)).toBe(300);
  });

  it("follows the big blind from an empty or zero ante", () => {
    expect(anteAfterBigBlindChange({ ante: null, bigBlind: 200 }, 300)).toBe(300);
    expect(anteAfterBigBlindChange({ ante: 0, bigBlind: 200 }, 300)).toBe(300);
  });

  it("keeps an ante the admin set apart from the big blind", () => {
    expect(anteAfterBigBlindChange({ ante: 150, bigBlind: 200 }, 300)).toBe(150);
  });

  it("clears with the big blind", () => {
    expect(anteAfterBigBlindChange({ ante: 200, bigBlind: 200 }, null)).toBeNull();
  });
});

describe("templateLevelsWithAntes", () => {
  it("gives a template saved before the ante column the big blind as its ante", () => {
    expect(templateLevelsWithAntes({ levels: [level, breakLevel] })).toEqual([
      { ...level, ante: 200 },
      breakLevel,
    ]);
  });

  it("takes a template with its own antes as it is, a zero ante included", () => {
    const levels = [{ ...level, ante: 0 }, { ...level, ante: 150, levelOrder: 3 }];

    expect(templateLevelsWithAntes({ levels, ownAntes: true })).toEqual(levels);
  });
});
