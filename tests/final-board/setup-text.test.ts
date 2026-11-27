import { describe, expect, it } from "vitest";
import { formatLevelsText, parseLevelsText, parsePlayersText } from "@/lib/final-board/setup-text";

describe("parseLevelsText", () => {
  it("reads blinds, minutes and breaks, skipping blank lines", () => {
    const result = parseLevelsText("100/200 20\n\n 200 / 400 20 мин \nПерерыв 10\n500/1000/1000 15");

    expect(result).toEqual({
      ok: true,
      value: [
        { ante: 0, bigBlind: 200, durationSeconds: 1200, isBreak: false, smallBlind: 100 },
        { ante: 0, bigBlind: 400, durationSeconds: 1200, isBreak: false, smallBlind: 200 },
        { ante: 0, bigBlind: null, durationSeconds: 600, isBreak: true, smallBlind: null },
        { ante: 1000, bigBlind: 1000, durationSeconds: 900, isBreak: false, smallBlind: 500 },
      ],
    });
  });

  it("names the lines it cannot read", () => {
    const result = parseLevelsText("100/200\n400/200 20\n100/200 0");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(3);
    expect(result.errors[0]).toMatch(/^Строка 1: не понял/);
    expect(result.errors[1]).toContain("меньше малого");
    expect(result.errors[2]).toContain("от 1 до");
  });

  it("writes back what it reads", () => {
    const text = "100/200 20\nперерыв 10\n500/1000/1000 15";
    const parsed = parseLevelsText(text);
    if (!parsed.ok) throw new Error("expected levels");

    expect(formatLevelsText(parsed.value)).toBe(text);
  });
});

describe("parsePlayersText", () => {
  it("trims names and refuses the same player twice", () => {
    expect(parsePlayersText("  Old   Tony \nKira")).toEqual({ ok: true, value: ["Old Tony", "Kira"] });

    const result = parsePlayersText("Kira\nKIRA");
    expect(result.ok).toBe(false);
  });
});
