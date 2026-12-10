import { applyStatusPrice } from "@/lib/finance/status-prices";
import { resolvePlayerTier, type PlayerTier } from "@/lib/players/tier";
import type { TournamentExtras, TournamentPlayer } from "@/lib/timer/types";

export type FinancePrices = {
  addonPrice: number;
  buyIn: number;
  doubleRebuyPrice: number;
  /** What a "1+1" costs for the pair; each half of it is one player's ticket. */
  duoBuyIn: number;
  rebuyPrice: number;
};

function toPrice(value: unknown) {
  const price = Number(value);
  return Number.isFinite(price) && price > 0 ? price : 0;
}

/** The club's prices for tonight, as the admin set them for this tournament. */
export function getFinancePrices(
  settings: Partial<TournamentExtras["settings"]>,
): FinancePrices {
  return {
    addonPrice: toPrice(settings.addonPrice),
    buyIn: toPrice(settings.buyIn),
    doubleRebuyPrice: toPrice(settings.doubleRebuyPrice),
    duoBuyIn: toPrice(settings.duoBuyIn),
    rebuyPrice: toPrice(settings.rebuyPrice),
  };
}

export type ChargeLine = { count: number; price: number; sum: number };

export type PlayerCharge = {
  addons: ChargeLine;
  /** A double re-entry is priced apart from a single one. */
  doubleReentries: ChargeLine;
  reentries: ChargeLine;
  ticket: ChargeLine & { free: boolean };
  /** The status the player is priced by tonight; null pays the club's regular prices. */
  tier: PlayerTier | null;
  total: number;
};

function toCount(value: unknown) {
  return Math.max(0, Math.trunc(Number(value) || 0));
}

function line(count: number, price: number): ChargeLine {
  return { count, price, sum: count * price };
}

/**
 * The venue's owner plays on the house. What he buys is still counted — the screen, the
 * chip bank and the game sheet all see his re-entries and add-ons — but the bill for
 * the seat and for every one of them stays at zero.
 */
const VENUE_OWNER_NICKNAME = "киберпсих";

/**
 * What a player owes for the evening.
 *
 * Every ticket is priced from the settings, whatever the tournament is called. A
 * freeroll is a game whose entry costs nothing — so its entry is set to nothing — and
 * not a rule that overrides the prices.
 *
 * A first game, free pass or promotion covers the player's own entry. Re-entries and add-ons
 * keep their prices. The venue's owner plays on the house.
 *
 * The player's status caps what they pay for the options it covers (see status-prices):
 * the games counted when they joined the roster, or a tier the club gave them by label.
 * A "1+1" is a price of its own and keeps it.
 */
export function buildPlayerCharge(
  player: Pick<
    TournamentPlayer,
    "addons" | "doubleRebuys" | "duoTicket" | "freePass" | "rebuys"
  > &
    Partial<Pick<
      TournamentPlayer,
      "entryDiscount" | "entryPriceOverride" | "entryWaived" | "freeReentry" | "label" | "name" | "statusGames"
    >>,
  prices: FinancePrices,
): PlayerCharge {
  const doubleReentries = toCount(player.doubleRebuys);
  // `rebuys` counts every re-entry, doubles included, and the two are priced apart.
  const reentries = Math.max(0, toCount(player.rebuys) - doubleReentries);
  const addons = toCount(player.addons);

  const onTheHouse = String(player.name ?? "").trim().toLowerCase() === VENUE_OWNER_NICKNAME;
  const charged = (price: number) => (onTheHouse ? 0 : price);

  const tier = resolvePlayerTier({ games: player.statusGames, label: player.label });

  const free = player.entryPriceOverride != null
    ? player.entryPriceOverride === 0
    : player.entryWaived === true || player.statusGames === 0 || Boolean(player.freePass);
  // A "1+1" is one ticket for two, and the pair splits what it costs: each of them owes
  // half, whichever of the two bought it.
  const regularPrice = applyStatusPrice(prices.buyIn, tier, "entry");
  const ticketPrice = player.duoTicket
    ? Math.round(prices.duoBuyIn / 2)
    : player.entryDiscount === 50 ? Math.round(regularPrice / 2) : regularPrice;
  const ticket = { ...line(free ? 0 : 1, free ? 0 : player.entryPriceOverride ?? charged(ticketPrice)), free };

  const reentryPrice = charged(applyStatusPrice(prices.rebuyPrice, tier, "reentry"));
  const freeReentries = player.freeReentry === true && reentries > 0 ? 1 : 0;
  const paidReentries = reentries - freeReentries;

  const charge = {
    addons: line(addons, charged(applyStatusPrice(prices.addonPrice, tier, "addon"))),
    doubleReentries: line(
      doubleReentries,
      charged(applyStatusPrice(prices.doubleRebuyPrice, tier, "reentry", 2)),
    ),
    reentries: {
      count: reentries,
      price: freeReentries > 0 && paidReentries === 0 ? 0 : reentryPrice,
      sum: paidReentries * reentryPrice,
    },
    ticket,
    tier,
  };

  return {
    ...charge,
    total:
      charge.ticket.sum + charge.reentries.sum + charge.doubleReentries.sum + charge.addons.sum,
  };
}
