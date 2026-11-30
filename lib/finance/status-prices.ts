import type { PlayerTier } from "@/lib/players/tier";

/**
 * What an option the player's status covers costs at most, by the club's rules of
 * December 2026: 1 000 ₽ instead of the regular 1 250 ₽.
 *
 * A ceiling rather than a discount, so an option the club already sells for less keeps
 * its own price: a freeroll's free entry stays free, and a double re-entry sold at
 * 2 000 ₽ is already two bullets at the status price.
 */
export const STATUS_PRICE = 1000;

export type StatusOption = "addon" | "entry" | "reentry";

/**
 * What each status pays the status price for. Every rung keeps what the one below it
 * has, and a champion has all of a legend's from the day they are crowned.
 */
const STATUS_OPTIONS: Record<PlayerTier, readonly StatusOption[]> = {
  champion: ["entry", "reentry", "addon"],
  core: ["entry", "reentry"],
  legend: ["entry", "reentry", "addon"],
  member: ["entry"],
};

const OPTION_WORDS: Record<StatusOption, string> = {
  addon: "аддон",
  entry: "вход",
  reentry: "ре-энтри",
};

export function statusCovers(tier: PlayerTier | null | undefined, option: StatusOption) {
  return tier ? STATUS_OPTIONS[tier].includes(option) : false;
}

/**
 * The price of an option for a player of this status. `bullets` is how many entries the
 * option buys at once: a double re-entry is two of them, and costs at most two status
 * prices.
 */
export function applyStatusPrice(
  price: number,
  tier: PlayerTier | null | undefined,
  option: StatusOption,
  bullets = 1,
) {
  if (!statusCovers(tier, option)) return price;

  return Math.min(price, STATUS_PRICE * bullets);
}

/**
 * What a poster's regular ticket costs this player, or null when their status takes
 * nothing off it — no status, or an entry already as cheap as the status price.
 */
export function getStatusBuyIn(buyIn: number, tier: PlayerTier | null | undefined) {
  const price = applyStatusPrice(buyIn, tier, "entry");

  return price < buyIn ? price : null;
}

/** What a status pays less for, in the poster's words: «вход и ре-энтри — по 1 000 ₽». */
export function describeStatusPrices(tier: PlayerTier) {
  const words = STATUS_OPTIONS[tier].map((option) => OPTION_WORDS[option]);
  const price = `${STATUS_PRICE.toLocaleString("ru-RU")} ₽`;

  if (words.length === 1) return `${words[0]} — ${price}`;

  return `${words.slice(0, -1).join(", ")} и ${words.at(-1)} — по ${price}`;
}
