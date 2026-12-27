import { defaultBlindAlertSettings } from "@/lib/timer/blind-alert";
import { bountySpecialSchema } from "@/lib/timer/bounty-special";
import {
  createDefaultPlacePoints,
  normalizePlacePoints,
  normalizePtsBountyTemplates,
  normalizePtsPlaceTemplates,
  normalizePtsPresetTemplates,
} from "@/lib/pts-rating";
import { isEventTemplate } from "@/lib/events/templates";
import { isKnockoutBanner, KNOCKOUT_BANNER_HISTORY } from "@/lib/knockouts/banner";
import { isRaffle } from "@/lib/raffle/raffle";
import { readChipCount } from "@/lib/timer/chip-count";
import { readTableMerge } from "@/lib/timer/table-merge";
import type { ScheduleVersion, TournamentExtras } from "@/lib/timer/types";

export function normalizeScheduleVersions(value: unknown): ScheduleVersion[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (v): v is ScheduleVersion =>
        typeof v === "object" &&
        v !== null &&
        typeof (v as ScheduleVersion).effectiveFrom === "string" &&
        typeof (v as ScheduleVersion).text === "string" &&
        (v as ScheduleVersion).text.trim().length > 0 &&
        !Number.isNaN(new Date((v as ScheduleVersion).effectiveFrom).getTime()),
    )
    .map((v) => ({ effectiveFrom: v.effectiveFrom, text: v.text }))
    .sort((a, b) => new Date(a.effectiveFrom).getTime() - new Date(b.effectiveFrom).getTime());
}

export function pickActiveScheduleText(
  clientBot: { scheduleText: string; scheduleVersions: ScheduleVersion[] },
  now: Date = new Date(),
): string {
  const active = clientBot.scheduleVersions
    .filter((v) => new Date(v.effectiveFrom).getTime() <= now.getTime())
    .at(-1); // scheduleVersions нормализован по возрастанию даты
  return active ? active.text : clientBot.scheduleText;
}

export type TournamentExtrasPatch = Partial<
  Omit<TournamentExtras, "clientBot" | "pts" | "settings">
> & {
  clientBot?: Partial<TournamentExtras["clientBot"]>;
  pts?: Partial<TournamentExtras["pts"]>;
  settings?: Partial<TournamentExtras["settings"]>;
};

export const defaultTournamentExtras: TournamentExtras = {
  blindTemplates: [],
  eventTemplates: [],
  knockouts: [],
  raffle: null,
  raffleHistory: [],
  tableMerge: null,
  chipCount: null,
  tableFormats: [],
  clientBot: {
    ratingUrl: "",
    scheduleText: "",
    scheduleVersions: [],
  },
  settings: {
    addonChips: 15000,
    addonEnabled: false,
    addonMinutes: 0,
    addonPrice: 1250,
    blindAlertCustomSoundName: null,
    blindAlertCustomSoundUrl: null,
    blindAlertSeconds: defaultBlindAlertSettings.warningSeconds,
    blindAlertSound: defaultBlindAlertSettings.sound,
    bountyType: "standard",
    bountySpecial: null,
    buyIn: 1250,
    duoBuyIn: 2000,
    doubleRebuyPrice: 2000,
    funGame: false,
    isBounty: false,
    maxPlayersPerTable: 10,
    maxAddons: 1,
    maxReentries: 1,
    pointsGuarantee: 0,
    rebuyPrice: 1250,
    cardsEnabled: true,
    reentryEnabled: false,
    sheetsSessionStartedAt: null,
    statsCountedAt: null,
    tablesCount: 3,
    tournamentFormat: "regular",
    tournamentPreset: null,
  },
  players: [],
  playerLabels: {},
  prizes: [
    { place: 1, bonuses: [] },
    { place: 2, bonuses: [] },
    { place: 3, bonuses: [] },
  ],
  pts: {
    bountyPoints: 0,
    bountyTemplates: [],
    chatId: "",
    enabled: false,
    firstPlace: 100,
    placePoints: createDefaultPlacePoints(),
    placeTemplates: [],
    presetTemplates: {},
    secondPlace: 50,
    templates: [],
    thirdPlace: 25,
  },
};

/** The desk's copy of a finished evening, as far as anything can tell from stored JSON. */
function isSettling(value: unknown): value is TournamentExtras["settling"] {
  if (!value || typeof value !== "object") return false;

  const settling = value as { closesAt?: unknown; players?: unknown };
  return typeof settling.closesAt === "string" && Array.isArray(settling.players);
}

export function mergeTournamentExtras(value: unknown): TournamentExtras {
  const input = typeof value === "object" && value ? (value as Partial<TournamentExtras>) : {};
  const ptsInput =
    typeof input.pts === "object" && input.pts
      ? (input.pts as Partial<TournamentExtras["pts"]>)
      : undefined;
  const pointsGuarantee = Number(input.settings?.pointsGuarantee);

  return {
    settings: {
      ...defaultTournamentExtras.settings,
      ...(typeof input.settings === "object" && input.settings ? input.settings : {}),
      bountySpecial: input.settings?.isBounty && input.settings.bountyType === "standard" && input.settings.bountySpecial
        ? bountySpecialSchema.safeParse(input.settings.bountySpecial).data ?? null
        : null,
      pointsGuarantee: Number.isSafeInteger(pointsGuarantee) && pointsGuarantee >= 0 ? pointsGuarantee : 0,
    },
    blindTemplates: Array.isArray(input.blindTemplates) ? input.blindTemplates : [],
    eventTemplates: Array.isArray(input.eventTemplates)
      ? input.eventTemplates.filter(isEventTemplate)
      : [],
    raffle: isRaffle(input.raffle) ? input.raffle : null,
    raffleHistory: Array.isArray(input.raffleHistory)
      ? input.raffleHistory.filter(isRaffle)
      : [],
    tableMerge: readTableMerge(input.tableMerge),
    shotoutFinalStartedAt: typeof input.shotoutFinalStartedAt === "string" ? input.shotoutFinalStartedAt : null,
    shotoutFinalChipBank: typeof input.shotoutFinalChipBank === "number" ? input.shotoutFinalChipBank : null,
    chipCount: readChipCount(input.chipCount),
    // Only ever the last few: the screen announces what it has not announced yet, and
    // an evening's worth of them would ride along in every copy of the extras.
    knockouts: Array.isArray(input.knockouts)
      ? input.knockouts.filter(isKnockoutBanner).slice(-KNOCKOUT_BANNER_HISTORY)
      : [],
    tableFormats: Array.isArray(input.tableFormats)
      ? input.tableFormats.map((format) => (Number.isInteger(format) ? Number(format) : null))
      : [],
    clientBot: {
      ...defaultTournamentExtras.clientBot,
      ...(typeof input.clientBot === "object" && input.clientBot ? input.clientBot : {}),
      scheduleVersions: normalizeScheduleVersions(
        (input.clientBot as { scheduleVersions?: unknown } | undefined)?.scheduleVersions,
      ),
    },
    players: Array.isArray(input.players) ? input.players : [],
    ...(isSettling(input.settling) ? { settling: input.settling } : {}),
    playerLabels:
      typeof input.playerLabels === "object" && input.playerLabels && !Array.isArray(input.playerLabels)
        ? (input.playerLabels as Record<string, string>)
        : {},
    prizes:
      Array.isArray(input.prizes) && input.prizes.length > 0
        ? input.prizes
        : defaultTournamentExtras.prizes,
    pts: {
      ...defaultTournamentExtras.pts,
      ...(ptsInput ?? {}),
      placePoints: normalizePlacePoints(
        Array.isArray(ptsInput?.placePoints)
          ? ptsInput.placePoints
          : [ptsInput?.firstPlace, ptsInput?.secondPlace, ptsInput?.thirdPlace],
      ),
      bountyTemplates: normalizePtsBountyTemplates(
        Array.isArray(ptsInput?.bountyTemplates) ? ptsInput.bountyTemplates : ptsInput?.templates,
      ),
      placeTemplates: normalizePtsPlaceTemplates(
        Array.isArray(ptsInput?.placeTemplates) ? ptsInput.placeTemplates : ptsInput?.templates,
      ),
      presetTemplates: normalizePtsPresetTemplates(ptsInput?.presetTemplates),
    },
  };
}
