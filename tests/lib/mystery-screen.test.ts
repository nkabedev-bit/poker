import { describe, expect, it } from "vitest";
import { initialScreenDeck, mysteryScreenSchema, prizeChances, usesScreenDeck } from "@/lib/mystery/screen";
import { defaultTournamentExtras } from "@/lib/tournament-extras-shared";

describe("screen deck", () => {
  const prizes = [
    { ...initialScreenDeck.prizes[0], weight: 1 },
    { ...initialScreenDeck.prizes[1], weight: 3, limit: 2 },
    { ...initialScreenDeck.prizes[2], weight: 0 },
    { ...initialScreenDeck.prizes[3], weight: 100, limit: 0 },
  ];

  it("only replaces the physical deck when enabled in Mystery Bounty", () => {
    const settings = { ...defaultTournamentExtras.settings, isBounty: true, bountyType: "mystery" as const };
    const mysteryScreen = { enabled: true, prizes };
    expect(usesScreenDeck(settings)).toBe(false);
    expect(usesScreenDeck({ ...settings, mysteryScreen: initialScreenDeck })).toBe(false);
    expect(usesScreenDeck({ ...settings, mysteryScreen })).toBe(true);
    expect(usesScreenDeck({ ...settings, mysteryScreen, isBounty: false })).toBe(false);
    expect(usesScreenDeck({ ...settings, mysteryScreen, bountyType: "standard" })).toBe(false);
  });

  it("recalculates the next draw from remaining weights, including zero and exhaustion", () => {
    expect(prizeChances(prizes, { bb2: 1 })).toEqual([25, 75, 0, 0]);
    expect(prizeChances(prizes, { bb2: 2 })).toEqual([100, 0, 0, 0]);
    expect(prizeChances(prizes.slice(1), { bb2: 2 })).toEqual([0, 0, 0]);
  });

  it("rejects duplicate ids, empty decks and invalid payout values", () => {
    const valid = (rows: unknown[]) => mysteryScreenSchema.safeParse({ enabled: true, prizes: rows }).success;
    expect(valid(prizes)).toBe(true);
    expect(valid([prizes[0], prizes[0]])).toBe(false);
    expect(valid([])).toBe(false);
    expect(valid(prizes.slice(2))).toBe(false);
    for (const patch of [{ limit: -1 }, { amount: 0 }, { amount: 1.5 }, { weight: -1 }, { label: " " }, { kind: "hours" }]) {
      expect(valid([{ ...prizes[0], ...patch }])).toBe(false);
    }
  });
});
