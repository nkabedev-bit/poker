import type { SupabaseClient } from "@supabase/supabase-js";
import { readPaymentMethod, type PaymentMethod } from "@/lib/finance/payment-method";
import {
  buildPlayerCharge,
  getFinancePrices,
  type FinancePrices,
} from "@/lib/finance/player-charge";
import type { PlayerTier } from "@/lib/players/tier";
import type { TournamentExtras, TournamentPlayer } from "@/lib/timer/types";

export type TicketType = "regular" | "duo" | "free" | "discount50";
export type FreeReason = "first_game" | "free_pass" | "waived" | "owner";

export type TournamentFinanceRow = {
  tournament_id: string | null;
  event_id: string | null;
  game_started_at: string;
  game_title: string;
  account_id: string | null;
  player_name: string;
  ticket_type: TicketType;
  free_entry: boolean;
  free_reason: FreeReason | null;
  tier: PlayerTier | null;
  ticket_sum: number;
  reentries_count: number;
  reentries_sum: number;
  double_reentries_count: number;
  double_reentries_sum: number;
  addons_count: number;
  addons_sum: number;
  total_sum: number;
  paid: boolean;
  payment_method: PaymentMethod | null;
  paid_at: string | null;
};

const VENUE_OWNER_NICKNAME = "киберпсих";

function normalizePlayerName(name: string | null | undefined): string {
  return String(name ?? "").trim() || "Без имени";
}

function isMissingFinancesTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; message?: unknown };
  const code = typeof record.code === "string" ? record.code : "";
  if (code === "42P01" || code === "PGRST205") return true;

  const message = typeof record.message === "string" ? record.message : "";
  return (
    message.includes("tournament_finances") &&
    !/violates|constraint|permission|denied/i.test(message)
  );
}

/**
 * Builds per-player financial snapshot rows ready to upsert into `tournament_finances`.
 * Deduplicates by `player_name` (keeping the last row) so a single batch never conflicts
 * with itself on `(game_started_at, player_name)`.
 */
export function buildTournamentFinanceRows(input: {
  players: TournamentPlayer[];
  prices: FinancePrices;
  gameStartedAt: string;
  gameTitle: string;
  tournamentId: string | null;
  eventId: string | null;
}): TournamentFinanceRow[] {
  const byPlayerName = new Map<string, TournamentFinanceRow>();

  for (const player of input.players) {
    const playerName = normalizePlayerName(player.name);
    const isOwner = playerName.toLowerCase() === VENUE_OWNER_NICKNAME;
    const charge = buildPlayerCharge(player, input.prices);

    const freeReason: FreeReason | null = isOwner
      ? "owner"
      : player.entryWaived === true
        ? "waived"
        : player.statusGames === 0
          ? "first_game"
          : player.freePass
            ? "free_pass"
            : null;

    const ticketType: TicketType = charge.ticket.free
      ? "free"
      : player.duoTicket
        ? "duo"
        : player.entryDiscount === 50
          ? "discount50"
          : "regular";

    const paid = player.paid === true;

    byPlayerName.set(playerName, {
      tournament_id: input.tournamentId,
      event_id: input.eventId,
      game_started_at: input.gameStartedAt,
      game_title: input.gameTitle,
      account_id: player.accountId ?? null,
      player_name: playerName,
      ticket_type: ticketType,
      free_entry: charge.ticket.free || isOwner,
      free_reason: freeReason,
      tier: charge.tier,
      ticket_sum: charge.ticket.sum,
      reentries_count: charge.reentries.count,
      reentries_sum: charge.reentries.sum,
      double_reentries_count: charge.doubleReentries.count,
      double_reentries_sum: charge.doubleReentries.sum,
      addons_count: charge.addons.count,
      addons_sum: charge.addons.sum,
      total_sum: charge.total,
      paid,
      payment_method: paid ? readPaymentMethod(player.paymentMethod) : null,
      paid_at: paid ? (player.paidAt ?? null) : null,
    });
  }

  return Array.from(byPlayerName.values());
}

/**
 * Persists a per-player financial snapshot for a finished tournament.
 * Gracefully no-ops if the `tournament_finances` table has not been migrated yet.
 */
export async function saveTournamentFinances({
  supabase,
  extras,
  players,
  startedAt,
  title,
  tournamentId,
  eventId,
}: {
  supabase: SupabaseClient;
  extras: { settings: Partial<TournamentExtras["settings"]> };
  players: TournamentPlayer[];
  startedAt: string | Date;
  title: string;
  tournamentId: string | null;
  eventId: string | null;
}): Promise<{ saved: number }> {
  const gameStartedAt = startedAt instanceof Date ? startedAt.toISOString() : startedAt;
  const rows = buildTournamentFinanceRows({
    players,
    prices: getFinancePrices(extras.settings),
    gameStartedAt,
    gameTitle: title,
    tournamentId,
    eventId,
  });

  if (rows.length === 0) return { saved: 0 };

  const { error } = await supabase
    .from("tournament_finances")
    .upsert(rows, { onConflict: "game_started_at,player_name" });

  if (error) {
    if (isMissingFinancesTableError(error)) {
      console.warn("tournament_finances table is missing; skipping finance snapshot", error);
      return { saved: 0 };
    }
    throw error;
  }

  return { saved: rows.length };
}

/**
 * Updates a player's payment status in `tournament_finances` when toggled during settling.
 * Gracefully no-ops if the `tournament_finances` table has not been migrated yet.
 */
export async function updateTournamentFinancePayment({
  supabase,
  gameStartedAt,
  player,
  paid,
  paymentMethod,
  paidAt,
  prices,
}: {
  supabase: SupabaseClient;
  gameStartedAt: string;
  player: Pick<TournamentPlayer, "name" | "paidAt" | "paymentMethod"> & Partial<TournamentPlayer>;
  paid: boolean;
  paymentMethod: PaymentMethod | null;
  paidAt?: string | null;
  prices?: FinancePrices;
}): Promise<void> {
  const playerName = normalizePlayerName(player.name);
  const resolvedMethod = paid ? readPaymentMethod(paymentMethod ?? player.paymentMethod) : null;
  const resolvedPaidAt = paid ? (paidAt !== undefined ? paidAt : (player.paidAt ?? null)) : null;

  const recomputed =
    prices && typeof player.rebuys === "number" && typeof player.addons === "number"
      ? buildTournamentFinanceRows({
          eventId: null,
          gameStartedAt,
          gameTitle: "",
          players: [{ ...(player as TournamentPlayer), paid, paidAt: resolvedPaidAt, paymentMethod: resolvedMethod }],
          prices,
          tournamentId: null,
        })[0]
      : null;

  const patch = recomputed
    ? {
        free_entry: recomputed.free_entry,
        free_reason: recomputed.free_reason,
        paid,
        paid_at: resolvedPaidAt,
        payment_method: resolvedMethod,
        ticket_sum: recomputed.ticket_sum,
        ticket_type: recomputed.ticket_type,
        tier: recomputed.tier,
        total_sum: recomputed.total_sum,
      }
    : {
        paid,
        payment_method: resolvedMethod,
        paid_at: resolvedPaidAt,
      };

  const { error } = await supabase
    .from("tournament_finances")
    .update(patch)
    .eq("game_started_at", gameStartedAt)
    .eq("player_name", playerName);

  if (error) {
    if (isMissingFinancesTableError(error)) {
      console.warn("tournament_finances table is missing; skipping payment update", error);
      return;
    }
    throw error;
  }
}
