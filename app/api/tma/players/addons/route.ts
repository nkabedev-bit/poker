import { gameQuery } from "@/lib/games/scope";
import { after, NextResponse } from "next/server";
import { syncTournamentToSheets } from "@/lib/google-sheets";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { readAddonChips } from "@/lib/timer/addons";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import type { TournamentPlayer } from "@/lib/timer/types";

// A tournament never seats more than a few dozen players; the cap only stops an
// absurd payload from turning into hundreds of RPC calls.
const MAX_BULK_PLAYERS = 100;

export type BulkAddonFailureReason = "not_found" | "eliminated" | "limit" | "settings_changed" | "error";

function parsePlayerIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;

  const ids = Array.from(
    new Set(
      value
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter((item) => item.length > 0),
    ),
  );

  if (ids.length === 0 || ids.length > MAX_BULK_PLAYERS) return null;
  return ids;
}

export async function POST(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id, public_token").single();
  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const body: { expectedAddonChips?: unknown; playerIds?: unknown } | null = await request.json().catch(() => null);
  const playerIds = parsePlayerIds(body?.playerIds);
  if (!playerIds) {
    return NextResponse.json({ error: "playerIds must be a non-empty array" }, { status: 400 });
  }

  const extras = await loadTournamentExtras(t.id, auth.supabase);
  if (!extras.settings.addonEnabled || extras.shotoutFinalStartedAt) {
    return NextResponse.json({ error: "Addons disabled" }, { status: 400 });
  }

  const chips = readAddonChips(extras.settings.addonChips);
  if (!chips) {
    return NextResponse.json({ error: "Addon chips not configured" }, { status: 400 });
  }
  if (body?.expectedAddonChips !== undefined && body.expectedAddonChips !== chips) {
    return NextResponse.json({ error: "Addon settings changed" }, { status: 409 });
  }

  const maxAddons = Math.max(1, Number(extras.settings.maxAddons ?? 1));
  const applied: Array<{ id: string; name: string }> = [];
  const failed: Array<{ id: string; name: string; reason: BulkAddonFailureReason }> = [];

  // Every RPC locks the same tournament row. Keep the writes sequential to avoid contention.
  for (const id of playerIds) {
    const player = extras.players.find((item) => item.id === id);

    if (!player) {
      failed.push({ id, name: "", reason: "not_found" });
      continue;
    }
    if (player.status !== "active") {
      failed.push({ id, name: player.name, reason: "eliminated" });
      continue;
    }
    if (Math.max(0, Number(player.addons ?? 0)) >= maxAddons) {
      failed.push({ id, name: player.name, reason: "limit" });
      continue;
    }

    const { data: updatedPlayer, error: rpcError } = await auth.supabase.rpc(
      "add_tournament_player_addon",
      { p_tournament_id: t.id, p_player_id: id, p_chips: chips },
    );

    if (rpcError?.code === "PT409") {
      failed.push({
        id,
        name: player.name,
        reason: rpcError.message === "Player is not active" ? "eliminated" : "settings_changed",
      });
      continue;
    }
    if (rpcError) {
      console.error("Bulk addon failed for player", id, rpcError);
      failed.push({ id, name: player.name, reason: "error" });
      continue;
    }
    if (!updatedPlayer) {
      failed.push({ id, name: player.name, reason: "limit" });
      continue;
    }

    applied.push({ id, name: (updatedPlayer as TournamentPlayer).name || player.name });
  }

  if (applied.length > 0) {
    // One sync for the whole batch instead of one per player — the sheets write
    // quota is 60/min per service account.
    after(async () => {
      await broadcastPublicState(t.public_token);
      try {
        await syncTournamentToSheets(auth.supabase, t.id);
      } catch (sheetError) {
        console.error("Non-critical bulk addon sheets sync error:", sheetError);
      }
    });
  }

  return NextResponse.json({ applied, failed });
}
