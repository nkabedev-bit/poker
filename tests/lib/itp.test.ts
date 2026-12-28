import { describe, expect, it } from "vitest";
import { calculateItp, countItpPlayers } from "@/lib/itp";
import { getTournamentPtsSettings } from "@/lib/pts-rating";
import { buildTournamentResultRows } from "@/lib/results/tournament-results";
import type { TournamentPlayer } from "@/lib/timer/types";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";

function player(place: number, patch: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return {
    addons: 0,
    bountyCount: 0,
    finishPlace: place,
    id: String(place),
    name: `Игрок ${place}`,
    registrationNumber: place,
    rebuys: 0,
    seat: null,
    stack: 0,
    status: "eliminated",
    table: null,
    ...patch,
  };
}

describe("ITP", () => {
  it("uses the highroller split only for a full ten-player highroller", () => {
    const score = (count: number, highrollerScoring: boolean) => {
      const players = Array.from({ length: count }, (_, i) => player(i + 1));
      const extras = mergeTournamentExtras({ settings: { pointsGuarantee: 4500, highrollerScoring } });
      return buildTournamentResultRows(players, getTournamentPtsSettings(extras)).map(row => row.points);
    };
    expect(score(10, true)).toEqual([1575, 1125, 810, 585, 405, 0, 0, 0, 0, 0]);
    expect(score(10, false)).toEqual([1636, 1146, 900, 736, 82, 0, 0, 0, 0, 0]);
    for (const count of [9, 11]) expect(score(count, true)).toEqual(score(count, false));
  });

  it("reproduces the agreed 40-player scale", () => {
    expect(calculateItp(2750, 40)).toEqual({
      fund: 2750,
      placePoints: [
        500, 350, 275, 225, 190, 160, 140, 125, 110, 100,
        90, 80, 70, 65, 60, 55, 50, 45, 35, 25,
      ],
    });
  });

  it.each([
    [2750, 30, 2750, 15],
    [2750, 50, 3438, 25],
    [3750, 50, 4688, 25],
    [3750, 60, 5625, 30],
    [5000, 61, 7625, 30],
    [5000, 80, 10000, 40],
  ])("distributes the whole %i guarantee for a field of %i", (guarantee, count, fund, places) => {
    const result = calculateItp(guarantee, count);
    expect(result.fund).toBe(fund);
    expect(result.placePoints).toHaveLength(places);
    expect(result.placePoints.reduce((sum, points) => sum + points, 0)).toBe(fund);
    expect(result.placePoints).toEqual([...result.placePoints].sort((a, b) => b - a));
  });

  it("counts players who sat or finished, with re-entries and waiting names adding no places", () => {
    expect(countItpPlayers([
      player(1, { rebuys: 3 }),
      player(2, { registrationNumber: null }),
      player(3, { finishPlace: null, registrationNumber: null }),
    ])).toBe(2);
  });

  it("saves all 60 results and applies the PTS knockout rate only in ordinary bounty", () => {
    const roster = Array.from({ length: 60 }, (_, index) =>
      player(index + 1, { bountyCount: index === 59 ? 1 : 0 }),
    );
    const results = (isBounty: boolean) => buildTournamentResultRows(roster, getTournamentPtsSettings(
      mergeTournamentExtras({
        settings: { bountyType: "standard", isBounty, pointsGuarantee: 2750 },
        pts: { bountyPoints: 30, placePoints: [9999] },
      }),
    ));

    const ordinary = results(false);
    expect(ordinary).toHaveLength(60);
    expect(ordinary[0]?.points).toBe(559);
    expect(ordinary[29]?.points).toBe(28);
    expect(ordinary[30]?.points).toBe(0);
    expect(ordinary[59]?.points).toBe(0);
    expect(ordinary.reduce((sum, row) => sum + row.points, 0)).toBe(4125);
    expect(results(true)[59]?.points).toBe(30);
  });
});
