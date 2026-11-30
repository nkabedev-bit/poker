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
 * The entry is free only when the club gave the player a pass. Re-entries and add-ons
 * are always paid for, since a pass covers the seat alone, and a "1+1" halves the entry
 * for the same reason. The venue's owner alone pays for nothing at all.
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
    Partial<Pick<TournamentPlayer, "label" | "name" | "statusGames">>,
  prices: FinancePrices,
): PlayerCharge {
  const doubleReentries = toCount(player.doubleRebuys);
  // `rebuys` counts every re-entry, doubles included, and the two are priced apart.
  const reentries = Math.max(0, toCount(player.rebuys) - doubleReentries);
  const addons = toCount(player.addons);

  const onTheHouse = String(player.name ?? "").trim().toLowerCase() === VENUE_OWNER_NICKNAME;
  const charged = (price: number) => (onTheHouse ? 0 : price);

  const tier = resolvePlayerTier({ games: player.statusGames, label: player.label });

  const free = Boolean(player.freePass);
  // A "1+1" is one ticket for two, and the pair splits what it costs: each of them owes
  // half, whichever of the two bought it.
  const ticketPrice = player.duoTicket
    ? Math.round(prices.duoBuyIn / 2)
    : applyStatusPrice(prices.buyIn, tier, "entry");
  const ticket = { ...line(free ? 0 : 1, free ? 0 : charged(ticketPrice)), free };

  const charge = {
    addons: line(addons, charged(applyStatusPrice(prices.addonPrice, tier, "addon"))),
    doubleReentries: line(
      doubleReentries,
      charged(applyStatusPrice(prices.doubleRebuyPrice, tier, "reentry", 2)),
    ),
    reentries: line(reentries, charged(applyStatusPrice(prices.rebuyPrice, tier, "reentry"))),
    ticket,
    tier,
  };

  return {
    ...charge,
    total:
      charge.ticket.sum + charge.reentries.sum + charge.doubleReentries.sum + charge.addons.sum,
  };
}
