import { usesScreenDeck } from "@/lib/mystery/screen";
import { resolveMedalKey, type MedalKey } from "@/lib/client/medals";
import { calculateTournamentItp, countItpPlayers } from "@/lib/itp";
import { getProgressiveHeadPoints, getTournamentPtsSettings, PROGRESSIVE_BASE_POINTS, PROGRESSIVE_STEP_POINTS } from "@/lib/pts-rating";
import { readAddonChips } from "@/lib/timer/addons";
import { getBountySpecial, type BountySpecial } from "@/lib/timer/bounty-special";
import { BOUNTY_CHIP_AWARD_BIG_BLINDS, resolveEffectiveBigBlind } from "@/lib/timer/calculate";
import { hasUnlimitedReentries, isDoubleReentryBannedByFormat } from "@/lib/tma/reentry-eligibility";
import type {
  BlindLevel,
  PublicTournamentState,
  TimerState,
  TournamentExtras,
  TournamentPlayer,
} from "@/lib/timer/types";

/**
 * The rules of tonight's game, put on the hall's screen while the room is being seated.
 *
 * The slides follow the club's own deck, one per tournament it runs, but every number on
 * them is read from the tournament as it is set up: the stack, the re-entries, the addon
 * and the points per place say what the app will actually let happen tonight.
 */
export type ModeRulesKey = MedalKey;

export type ModeRulesAccent = "red" | "violet" | "gold";

export type ModeRulesStat = {
  label: string;
  value: string;
  note: string;
  /** Drawn in the mode's colour: the addon always, anything the game goes without. */
  accent: boolean;
};

export type ModeRulesFeature =
  | { kind: "bounty"; points: number; bigBlinds: number; special?: BountySpecial }
  | {
      kind: "progressive";
      basePoints: number;
      bigBlinds: number;
      ladder: Array<{ label: string; points: number }>;
      stepPoints: number;
    }
  | { kind: "mystery"; prizes: Array<{ icon: MysteryPrizeIcon; note: string; title: string }> }
  | { kind: "freeroll" };

export type MysteryPrizeIcon = "gift" | "stack" | "star" | "ticket";

export type ModeRules = {
  accent: ModeRulesAccent;
  artSrc: string;
  description: string;
  feature: ModeRulesFeature | null;
  key: ModeRulesKey;
  kicker: string;
  /** Leading places that score, in order; empty when the tournament gives no points. */
  placePoints: Array<{ place: number; points: number }>;
  placePointsNote: string;
  pointsGuarantee?: number;
  stats: ModeRulesStat[];
  tag: "ACTION" | "SPECIAL" | "SPORT";
  title: string;
};

type ModeLook = Pick<ModeRules, "accent" | "kicker" | "tag" | "title">;

const MODE_LOOKS: Record<ModeRulesKey, ModeLook> = {
  phoenix: { accent: "red", kicker: "MTT", tag: "SPORT", title: "PHOENIX" },
  progressive: { accent: "red", kicker: "MTT · BOUNTY", tag: "ACTION", title: "PROGRESSIVE" },
  bounty: { accent: "red", kicker: "MTT · CLASSIC", tag: "ACTION", title: "BOUNTY" },
  mystery: { accent: "violet", kicker: "MTT · BOUNTY", tag: "SPECIAL", title: "MYSTERY" },
  deepstack: { accent: "red", kicker: "MTT", tag: "SPORT", title: "DEEP STACK" },
  freeroll: { accent: "red", kicker: "MTT", tag: "SPECIAL", title: "FREEROLL" },
  lastchance: { accent: "gold", kicker: "MTT", tag: "SPECIAL", title: "LAST CHANCE" },
};

/**
 * The settings have no switch for unlimited re-entries outside Wanted and Progressive
 * Bounty, so a limit no evening ever reaches stands for "no limit" and is drawn as ∞.
 */
const UNLIMITED_REENTRIES_FROM = 99;

/** Last Chance pays a third more for every place; the points in its scale already carry it. */

/** Knockouts on the Progressive ladder: the starting head and four after it. */
const PROGRESSIVE_LADDER_STEPS = 4;

const MYSTERY_PRIZES: Extract<ModeRulesFeature, { kind: "mystery" }>["prizes"] = [
  { icon: "star", note: "очки ITP", title: "Рейтинг" },
  { icon: "stack", note: "фишки в стек", title: "Блайнды" },
  { icon: "ticket", note: "вход в турнир", title: "Проходки" },
  { icon: "gift", note: "сюрприз от клуба", title: "Особые призы" },
];

// "до второй паузы", "на второй паузе": the feminine ordinal reads the same in both.
const BREAK_ORDINALS = ["первой", "второй", "третьей", "четвёртой", "пятой", "шестой"];

// "До трёх одинарных ре-энтри".
const REENTRY_COUNT_GENITIVE = ["одного", "двух", "трёх", "четырёх", "пяти", "шести"];

/**
 * Whether the hall's screen should be showing the rules instead of the clock.
 *
 * From the first player seated until the admin starts the clock: the room is filling
 * up and there is nothing on the clock to watch yet.
 *
 * The admin app never resets a finished clock, so the next evening is seated on top of
 * "finished". The finish clears the roster, which tells the two apart: a list where
 * nobody is out yet is tonight's room, while one with players out is the evening that
 * just ended, caught in the moment before its roster is wiped.
 */
export function shouldShowModeRules(
  status: TimerState["status"],
  players: ReadonlyArray<Pick<TournamentPlayer, "status">>,
) {
  if (status !== "not_started" && status !== "finished") return false;

  return players.length > 0 && players.every((player) => player.status === "active");
}

/**
 * Which of the club's slides tonight's game gets, or null when none of them fits.
 *
 * The type the admin picked decides, as it does for the winner's medal. Dealer Revenge
 * and Wanted Bounty have no slide: a bounty game switched to either pays knockouts in
 * its own way, and the Bounty slide would tell the room the wrong rules.
 */
export function resolveModeRulesKey(
  settings: Pick<
    TournamentExtras["settings"],
    "bountyType" | "isBounty" | "tournamentFormat" | "tournamentPreset"
  >,
): ModeRulesKey | null {
  if (settings.isBounty && (settings.bountyType === "dealer" || settings.bountyType === "wanted")) {
    return null;
  }

  return resolveMedalKey(settings);
}

export function buildModeRules(state: PublicTournamentState): ModeRules | null {
  const { settings, players } = state.extras;
  const special = getBountySpecial(settings);
  const key = special && settings.tournamentFormat !== "shotout" ? "bounty" : resolveModeRulesKey(settings);
  if (!key) return null;

  const levels = state.blindLevels;
  const startingStack = state.tournament.startingStack;
  const { placePoints } = calculateTournamentItp(settings, countItpPlayers(players));

  return {
    ...MODE_LOOKS[key],
    ...(special ? { title: "BOUNTY SPECIAL", tag: "SPECIAL" as const, kicker: "MTT · BOUNTY" } : {}),
    artSrc: `/modes/${key}.webp`,
    description: special ? "Награда за каждое выбивание, в том числе после ре-энтри." : describeMode(key, {
      mysteryScreen: usesScreenDeck(settings),
      addonEnabled: settings.addonEnabled && readAddonChips(settings.addonChips) > 0,
      maxReentries: getMaxReentries(settings),
      reentryEnabled: settings.reentryEnabled,
      startingStack,
    }),
    feature: getModeFeature(key, getTournamentPtsSettings(state.extras).bountyPoints, special),
    key,
    placePoints: settings.pointsGuarantee > 0
      ? placePoints.map((points, index) => ({ place: index + 1, points }))
      : [],
    placePointsNote: "По текущему числу игроков",
    pointsGuarantee: settings.pointsGuarantee,
    stats: [
      describeStartingStack(startingStack, levels),
      describeReentries(settings, levels),
      describeAddon(settings, levels),
    ],
  };
}

function getMaxReentries(settings: Pick<TournamentExtras["settings"], "maxReentries">) {
  // The same floor the re-entry check puts under the setting.
  return Math.max(1, Math.trunc(Number(settings.maxReentries ?? 1)));
}

function getModeFeature(key: ModeRulesKey, bountyPoints: number, special: BountySpecial | null): ModeRulesFeature | null {
  if (key === "bounty") {
    return {
      bigBlinds: BOUNTY_CHIP_AWARD_BIG_BLINDS,
      kind: "bounty",
      ...(special ? { special } : {}),
      points: Math.max(0, Number(bountyPoints) || 0),
    };
  }

  if (key === "progressive") {
    return {
      basePoints: PROGRESSIVE_BASE_POINTS,
      bigBlinds: BOUNTY_CHIP_AWARD_BIG_BLINDS,
      kind: "progressive",
      ladder: Array.from({ length: PROGRESSIVE_LADDER_STEPS + 1 }, (_, knockouts) => ({
        label: knockouts === 0 ? "старт" : `${knockouts} KO`,
        points: getProgressiveHeadPoints(knockouts),
      })),
      stepPoints: PROGRESSIVE_STEP_POINTS,
    };
  }

  if (key === "mystery") return { kind: "mystery", prizes: MYSTERY_PRIZES };
  if (key === "freeroll") return { kind: "freeroll" };

  return null;
}

function describeMode(
  key: ModeRulesKey,
  game: { mysteryScreen: boolean; addonEnabled: boolean; maxReentries: number; reentryEnabled: boolean; startingStack: number },
) {
  if (key === "phoenix") {
    return `Чистая турнирная игра — ${describeSingleBullets(game, false)}.`;
  }

  if (key === "deepstack") {
    return `Глубокий стартовый стек — ${formatNumber(game.startingStack)} фишек. ${capitalize(
      describeSingleBullets(game, true),
    )}.`;
  }

  if (key === "progressive") return "Каждое выбивание делает твою голову дороже.";
  if (key === "bounty") return "За каждого выбитого игрока — очки в рейтинг и фишки в стек.";
  if (key === "mystery" && game.mysteryScreen) return "За каждое выбивание на экране откроется карта с твоим призом.";
  if (key === "mystery") return "Каждое выбивание — секретная награда. Выбил игрока — тяни карточку.";
  if (key === "freeroll") {
    const extras = [game.reentryEnabled && "ре-энтри", game.addonEnabled && "аддон"].filter(Boolean);
    return extras.length > 0
      ? `Первый вход — бесплатно. ${capitalize(extras.join(" и "))} — по правилам турнира ниже.`
      : "Первый вход — бесплатно.";
  }

  return "Рейтинговые очки получает верхняя половина поля.";
}

// PHOENIX and DEEP STACK deal single re-entries only, so their line names the count and
// what the game goes without: "один одинарный ре-энтри, без двойных ре-энтри и аддонов".
function describeSingleBullets(
  game: { addonEnabled: boolean; maxReentries: number; reentryEnabled: boolean },
  upTo: boolean,
) {
  if (!game.reentryEnabled) {
    return game.addonEnabled ? "без ре-энтри" : "без ре-энтри и аддонов";
  }

  const count = game.maxReentries;
  const bullets = upTo
    ? `до ${REENTRY_COUNT_GENITIVE[count - 1] ?? count} ${count === 1 ? "одинарного" : "одинарных"} ре-энтри`
    : count === 1
      ? "один одинарный ре-энтри"
      : `${count} одинарных ре-энтри`;
  const without = game.addonEnabled ? "без двойных ре-энтри" : "без двойных ре-энтри и аддонов";

  return `${bullets}, ${without}`;
}

function describeStartingStack(startingStack: number, levels: BlindLevel[]): ModeRulesStat {
  const firstBigBlind = levels.find((level) => !level.isBreak && (level.bigBlind ?? 0) > 0)?.bigBlind ?? 0;

  return {
    accent: false,
    label: "Стартовый стек",
    note: firstBigBlind > 0 ? `фишек · ${formatBigBlinds(startingStack / firstBigBlind)} BB` : "фишек",
    value: formatNumber(startingStack),
  };
}

/**
 * Where the re-entry window shuts, as the room counts it: "до второй паузы (9-й уровень)".
 *
 * Re-entries are taken until the first level flagged to close them, the break before it
 * included — and that break is where the addon is bought.
 */
function getReentryWindow(levels: BlindLevel[]) {
  const cutoffIndex = levels.findIndex((level) => !level.isBreak && level.reentryCloses);
  if (cutoffIndex <= 0) return null;

  const open = levels.slice(0, cutoffIndex);
  const lastRound = open.filter((level) => !level.isBreak).length;
  if (lastRound === 0) return null;

  const closesOnBreak = open[open.length - 1].isBreak;

  return {
    breakIndex: closesOnBreak ? cutoffIndex - 1 : null,
    breakOrdinal: closesOnBreak ? ordinalOfBreak(open.filter((level) => level.isBreak).length) : null,
    lastRound,
  };
}

function describeReentries(
  settings: TournamentExtras["settings"],
  levels: BlindLevel[],
): ModeRulesStat {
  const label = "Ре-энтри";
  if (!settings.reentryEnabled) return { accent: true, label, note: "без ре-энтри", value: "Нет" };

  const maxReentries = getMaxReentries(settings);
  const unlimited = hasUnlimitedReentries(settings.bountyType) || maxReentries >= UNLIMITED_REENTRIES_FROM;
  const singleBulletFormat = isDoubleReentryBannedByFormat(settings.tournamentFormat);
  const cutoffIndex = levels.findIndex((level) => !level.isBreak && level.reentryCloses);
  const openLevels = cutoffIndex < 0 ? levels : levels.slice(0, cutoffIndex);
  const doubles = !singleBulletFormat && openLevels.some((level) => level.doubleReentryAvailable);
  // A single-bullet format names its exact count ("3 одинарных"); every other game says
  // how far it goes ("до 3").
  const exactCount = singleBulletFormat && !unlimited;
  const value = unlimited ? "∞" : exactCount ? String(maxReentries) : `до ${maxReentries}`;
  let kind = "только одинарные";
  if (doubles) kind = "одинарные или двойные";
  else if (exactCount) kind = maxReentries === 1 ? "одинарный" : "одинарных";

  const window = getReentryWindow(levels);
  const until = window
    ? window.breakOrdinal
      ? `до ${window.breakOrdinal} паузы (${window.lastRound}-й уровень)`
      : `до конца ${window.lastRound}-го уровня`
    : null;

  return { accent: false, label, note: until ? `${kind}, ${until}` : kind, value };
}

function describeAddon(settings: TournamentExtras["settings"], levels: BlindLevel[]): ModeRulesStat {
  const label = "Аддон";
  const chips = readAddonChips(settings.addonChips);
  if (!settings.addonEnabled || !chips) return { accent: true, label, note: "без аддонов", value: "Нет" };

  const maxAddons = Math.max(1, Math.trunc(Number(settings.maxAddons) || 1));
  const window = getReentryWindow(levels);
  const breakIndex = window?.breakIndex ?? null;
  const bigBlind = breakIndex === null ? 0 : resolveEffectiveBigBlind(levels, breakIndex);
  const inBigBlinds = bigBlind > 0 && chips > 0 ? ` · ${formatBigBlinds(chips / bigBlind)} BB` : "";
  const when = window?.breakOrdinal ? `, на ${window.breakOrdinal} паузе` : "";

  const count = maxAddons > 1 ? ` · до ${maxAddons} на игрока` : "";
  return { accent: true, label, note: `фишек${inBigBlinds}${count}${when}`, value: formatNumber(chips) };
}

function ordinalOfBreak(breakNumber: number) {
  return BREAK_ORDINALS[breakNumber - 1] ?? `${breakNumber}-й`;
}

function formatNumber(value: number) {
  return value.toLocaleString("ru-RU");
}

function formatBigBlinds(value: number) {
  return value.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
