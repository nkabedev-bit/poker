import type {
  PtsPresetTemplates,
  TournamentExtras,
  TournamentPlayer,
  TournamentPresetName,
} from "@/lib/timer/types";
import { calculateTournamentItp, countItpPlayers } from "@/lib/itp";
import { REGISTRATION_NUMBERS_PER_EVENING } from "@/lib/player-registration-number";
import { isTournamentPresetName } from "@/lib/timer/tournament-presets";
import { getShotoutScoring } from "@/lib/timer/shotout";
import { getBountySpecial } from "@/lib/timer/bounty-special";

/** Size of the saved PTS place templates. Live ITP standings can be longer. */
export const PTS_PLACE_COUNT = 40;

// Dealer Revenge: knocking out a player marked with the dealer label awards this many
// points (split by killer shares, so a 50/50 knockout gives 50 each) plus a 3-big-blind
// stack reward. Regular knockouts award nothing.
export const DEALER_KNOCKOUT_POINTS = 100;

// Wanted Bounty: knocking out a player who already used at least one re-entry awards
// this many points (split by killer shares) plus a 2-big-blind stack reward. Knocking
// out a player on their first bullet awards nothing.
export const WANTED_KNOCKOUT_POINTS = 60;

// Progressive Bounty: a head starts at the base price and grows by the step for every
// knockout its owner scores on the current bullet. Busting out and re-entering starts a
// fresh cycle at the base price, while the total knockout count keeps running.
export const PROGRESSIVE_BASE_POINTS = 30;
export const PROGRESSIVE_STEP_POINTS = 20;

// The price of one player's head right now. Split knockouts count as shares (0.5 per
// killer), so half a knockout raises a head by half a step.
export function getProgressiveHeadPoints(progressiveKnockouts: number | null | undefined) {
  const cycleKnockouts = Math.max(0, Number(progressiveKnockouts) || 0);
  return Number((PROGRESSIVE_BASE_POINTS + PROGRESSIVE_STEP_POINTS * cycleKnockouts).toFixed(2));
}

// Mystery Bounty, Dealer Revenge and Wanted Bounty share the same mechanics: knockout
// points live in their own column (TournamentPlayer.mysteryBountyPoints) and are never
// summed into PTS.
export function isSideBountyPoints(bountyType: string | null | undefined): boolean {
  return (
    bountyType === "mystery" ||
    bountyType === "dealer" ||
    bountyType === "wanted" ||
    bountyType === "progressive"
  );
}

export type PtsPlaceTemplate = {
  id: string;
  name: string;
  placePoints: number[];
};

export type PtsBountyTemplate = {
  bountyPoints: number;
  id: string;
  name: string;
};

export type PtsSettings = Pick<TournamentExtras["pts"], "bountyPoints" | "placePoints"> & {
  bountySpecial?: boolean;
  bountyType?: TournamentExtras["settings"]["bountyType"];
  highrollerScoring?: boolean;
  pointsGuarantee?: number;
  shotoutTables?: number;
};

export function getTournamentPtsSettings({ settings, pts }: Pick<TournamentExtras, "settings" | "pts">) {
  return {
    bountyPoints: settings.isBounty && settings.bountyType === "standard" ? pts.bountyPoints : 0,
    ...(getBountySpecial(settings) ? { bountySpecial: true } : {}),
    bountyType: settings.bountyType,
    ...(settings.highrollerScoring ? { highrollerScoring: true } : {}),
    pointsGuarantee: settings.pointsGuarantee,
    ...(settings.tournamentFormat === "shotout" ? { shotoutTables: settings.tablesCount } : {}),
  };
}

export type KillerShare = {
  id: string;
  name: string;
  share: number;
};

export type PtsStandingRow = {
  bountyCount: number | null;
  mysteryPoints: number | null;
  place: number;
  playerName: string;
  playerId?: string;
  points: number | null;
};

function roundBountyCount(value: number) {
  return Number(value.toFixed(6));
}

function roundChipCount(value: number) {
  return Number(value.toFixed(6));
}

function getNextFinishPlace(players: TournamentPlayer[], activeCount: number) {
  const maxPlace = Math.max(activeCount, players.length);
  const occupiedPlaces = new Set(
    players
      .map((player) => player.finishPlace)
      .filter((place): place is number => Number.isInteger(place) && place !== null && place > 1),
  );

  for (let place = activeCount; place <= maxPlace; place += 1) {
    if (!occupiedPlaces.has(place)) return place;
  }

  return activeCount;
}

export function createDefaultPlacePoints() {
  return Array.from({ length: PTS_PLACE_COUNT }, () => 0);
}

export function normalizePlacePoints(value: unknown) {
  const source = Array.isArray(value) ? value : [];
  return Array.from({ length: PTS_PLACE_COUNT }, (_, index) => {
    const points = Number(source[index] ?? 0);
    return Number.isFinite(points) ? points : 0;
  });
}

export function normalizePtsPlaceTemplates(value: unknown): PtsPlaceTemplate[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((template) => {
      if (!template || typeof template !== "object") return null;
      const item = template as Partial<PtsPlaceTemplate>;
      const name = String(item.name ?? "").trim();
      if (!name) return null;

      return {
        id: String(item.id || crypto.randomUUID()),
        name,
        placePoints: normalizePlacePoints(item.placePoints),
      };
    })
    .filter((template): template is PtsPlaceTemplate => Boolean(template));
}

export function normalizePtsBountyTemplates(value: unknown): PtsBountyTemplate[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((template) => {
      if (!template || typeof template !== "object") return null;
      const item = template as Partial<PtsBountyTemplate>;
      const name = String(item.name ?? "").trim();
      if (!name) return null;

      return {
        bountyPoints: Number.isFinite(Number(item.bountyPoints)) ? Number(item.bountyPoints) : 0,
        id: String(item.id || crypto.randomUUID()),
        name,
      };
    })
    .filter((template): template is PtsBountyTemplate => Boolean(template));
}

type PtsPresetBindings = TournamentExtras["pts"]["presetTemplates"];

export function normalizePtsPresetTemplates(value: unknown): PtsPresetBindings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};

  const bindings: PtsPresetBindings = {};
  for (const [preset, binding] of Object.entries(value)) {
    if (!isTournamentPresetName(preset) || !binding || typeof binding !== "object") continue;

    const item = binding as Partial<Record<keyof PtsPresetTemplates, unknown>>;
    const places = readTemplateName(item.places);
    const bounty = readTemplateName(item.bounty);
    if (places || bounty) bindings[preset] = { bounty, places };
  }
  return bindings;
}

function readTemplateName(value: unknown) {
  const name = typeof value === "string" ? value.trim() : "";
  return name || null;
}

type PtsTemplateBook = Pick<
  TournamentExtras["pts"],
  "bountyTemplates" | "placeTemplates" | "presetTemplates"
>;

/** The saved templates a tournament type plays for; a name no template answers to is none. */
export function findPresetPtsTemplates(pts: PtsTemplateBook, preset: TournamentPresetName) {
  const binding = pts.presetTemplates[preset];
  const places = binding?.places
    ? pts.placeTemplates.find((template) => template.name === binding.places)
    : undefined;
  const bounty = binding?.bounty
    ? pts.bountyTemplates.find((template) => template.name === binding.bounty)
    : undefined;

  return { bounty: bounty ?? null, places: places ?? null };
}

/**
 * The points a tournament type plays for, ready to save over the current scale. Null when
 * the type is bound to no template that still exists, so the scale is left as it is.
 */
export function buildPresetPtsPatch(
  pts: PtsTemplateBook,
  preset: TournamentPresetName,
): Partial<TournamentExtras["pts"]> | null {
  const { bounty, places } = findPresetPtsTemplates(pts, preset);
  if (!bounty && !places) return null;

  const placePoints = places ? normalizePlacePoints(places.placePoints) : null;
  return {
    ...(placePoints
      ? {
          firstPlace: placePoints[0],
          placePoints,
          secondPlace: placePoints[1],
          thirdPlace: placePoints[2],
        }
      : {}),
    ...(bounty ? { bountyPoints: bounty.bountyPoints } : {}),
  };
}

// Mirrors the record_player_elimination RPC (the live path is the database function;
// this keeps the same rules readable and testable in one place).
export function recordPtsElimination(input: {
  bountyChipAward?: number;
  eliminatedId: string;
  isBounty: boolean;
  killers: (KillerShare & { mysteryPoints?: number })[];
  mysteryPoints?: number;
  players: TournamentPlayer[];
  progressive?: boolean;
  usesReentry: boolean;
}) {
  const activePlayers = input.players.filter((player) => player.status === "active");
  const finishPlace = input.usesReentry ? null : getNextFinishPlace(input.players, activePlayers.length);
  const tournamentFinished = !input.usesReentry && activePlayers.length === 2;
  const bountyByPlayerId = new Map<string, number>();
  const pointsByPlayerId = new Map<string, number>();

  if (input.isBounty) {
    for (const killer of input.killers) {
      if (!killer.id || killer.share <= 0) continue;
      bountyByPlayerId.set(killer.id, (bountyByPlayerId.get(killer.id) ?? 0) + killer.share);
      const points = killer.mysteryPoints ?? killer.share * (input.mysteryPoints ?? 0);
      pointsByPlayerId.set(killer.id, (pointsByPlayerId.get(killer.id) ?? 0) + points);
    }
  }

  const survivorId =
    tournamentFinished
      ? activePlayers.find((player) => player.id !== input.eliminatedId)?.id ?? null
      : null;

  const players = input.players.map((player) => {
    let next = player;

    if (player.id === input.eliminatedId) {
      next = input.usesReentry
        ? {
          ...next,
          rebuys: (next.rebuys || 0) + 1,
          // Progressive Bounty: a new bullet is a new cycle, so the head goes back to
          // its base price while bountyCount keeps the running total.
          ...(input.progressive ? { progressiveKnockouts: 0 } : {}),
        }
        : {
          ...next,
          finishPlace,
          status: "eliminated",
        };
    }

    if (player.id === survivorId) {
      next = {
        ...next,
        finishPlace: 1,
      };
    }

    const bountyShare = bountyByPlayerId.get(player.id);
    if (bountyShare) {
      const bountyChips = roundChipCount(bountyShare * Math.max(0, input.bountyChipAward ?? 0));
      const points = pointsByPlayerId.get(player.id) ?? 0;
      next = {
        ...next,
        bountyChipsTotal: roundChipCount((next.bountyChipsTotal || 0) + bountyChips),
        bountyCount: roundBountyCount((next.bountyCount || 0) + bountyShare),
        ...(points > 0 ? { mysteryBountyPoints: Number(((next.mysteryBountyPoints ?? 0) + points).toFixed(2)) } : {}),
        stack: roundChipCount((next.stack || 0) + bountyChips),
        // Progressive Bounty: every knockout raises the killer's own head by one step,
        // counted in shares so a split knockout raises each head by half a step.
        ...(input.progressive
          ? { progressiveKnockouts: roundBountyCount((next.progressiveKnockouts || 0) + bountyShare) }
          : {}),
      };
    }

    return next;
  });

  return {
    finishPlace,
    players,
    tournamentFinished,
  };
}

export function buildPtsStandingsRows(
  players: TournamentPlayer[],
  pts: Partial<PtsSettings>,
): PtsStandingRow[] {
  const usesItp = pts.pointsGuarantee !== undefined;
  const groupedPoints = pts.shotoutTables
    ? getShotoutScoring(players, pts.pointsGuarantee ?? 0, pts.shotoutTables).pointsByPlace
    : null;
  const placePoints = usesItp && !groupedPoints
    ? calculateTournamentItp(pts, countItpPlayers(players)).placePoints
    : normalizePlacePoints(pts.placePoints);
  const bountyPoints = Number.isFinite(Number(pts.bountyPoints)) ? Number(pts.bountyPoints) : 0;
  // In Mystery / Dealer Revenge modes the knockout reward is the mystery points (manually
  // entered) or the dealer-knockout points (auto-awarded). We surface those points in their
  // own column and deliberately keep them OUT of the PTS total (PTS stays "place points
  // only"), per the tournament rules.
  const isMystery = isSideBountyPoints(pts.bountyType);
  const placeLimit = usesItp ? REGISTRATION_NUMBERS_PER_EVENING : PTS_PLACE_COUNT;
  const placedPlayers = players
    .filter((player) => Number.isInteger(player.finishPlace) && (player.finishPlace ?? 0) > 0 &&
      (player.finishPlace ?? 0) <= placeLimit)
    .sort((a, b) => (a.finishPlace ?? placeLimit) - (b.finishPlace ?? placeLimit));
  const placesCount = Math.min(placeLimit, Math.max(
    players.length,
    usesItp ? (placedPlayers.at(-1)?.finishPlace ?? 0) : 0,
    1,
  ));

  const emptyRow = (place: number) => ({
    bountyCount: null,
    mysteryPoints: null,
    place,
    playerName: "",
    points: null,
  });
  const playerRow = (player: TournamentPlayer, place: number) => {
    const placePts = (groupedPoints ? groupedPoints.get(place) : placePoints[place - 1]) ?? 0;
    const mysteryPts = Number((player.mysteryBountyPoints || 0).toFixed(2));
    // Special uses the ordinary sheet layout, but each knockout was priced at the table.
    const bountyPts = pts.bountySpecial ? mysteryPts : Number(((player.bountyCount || 0) * bountyPoints).toFixed(2));
    return {
      bountyCount: Number((player.bountyCount || 0).toFixed(2)),
      mysteryPoints: isMystery ? mysteryPts : null,
      place,
      playerName: player.name || "Без имени",
      points: isMystery ? Number(placePts.toFixed(2)) : Number((placePts + bountyPts).toFixed(2)),
    };
  };

  if (groupedPoints) {
    const rows = placedPlayers.map((player) => ({
      ...playerRow(player, player.finishPlace!), playerId: player.id,
    }));
    return [...rows, ...Array.from({ length: Math.max(0, placesCount - rows.length) }, (_, index) =>
      emptyRow(rows.length + index + 1),
    )];
  }

  if (usesItp) {
    const playersByPlace = new Map(placedPlayers.map((player) => [player.finishPlace, player]));
    return Array.from({ length: placesCount }, (_, index) => {
      const place = index + 1;
      const player = playersByPlace.get(place);
      return player ? playerRow(player, place) : emptyRow(place);
    });
  }

  const firstPlace = placedPlayers[0]?.finishPlace ?? placesCount + 1;
  const leadingEmptyCount = Math.min(Math.max(firstPlace - 1, 0), placesCount);
  const leadingEmptyRows = Array.from({ length: leadingEmptyCount }, (_, index) => emptyRow(index + 1));
  const placedRows = placedPlayers.slice(0, placesCount - leadingEmptyCount)
    .map((player, index) => playerRow(player, leadingEmptyCount + index + 1));
  return [...leadingEmptyRows, ...placedRows];
}
