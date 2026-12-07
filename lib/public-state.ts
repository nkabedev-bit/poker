import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadDemoPublicState } from "@/lib/demo-overrides";
import { hasPublicEnv } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { mergeTournamentExtras } from "@/lib/tournament-extras";
import { countGamesByNickname } from "@/lib/players/games-played";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { listHonorPlates } from "@/lib/players/plate-honors";
import { readLudoplateExpirations } from "@/lib/battle-pass/ludoplate";
import { loadPlayerPlates } from "@/lib/players/plate-store";
import { isWheelPlateForm, resolveShownPlate } from "@/lib/players/plates";
import { resolvePlayerTier } from "@/lib/players/tier";
import type {
  BlindLevel,
  PublicTournamentState,
  TimerState,
  Tournament,
} from "@/lib/timer/types";

type PublicStateRpc = {
  tournament: {
    id: string;
    name: string;
    logo_url: string | null;
    starting_stack: number;
    registration_minutes: number;
    registration_status: "open" | "closed";
    public_token: string;
  };
  timerState: {
    status: TimerState["status"];
    current_level_index: number;
    level_started_at: string | null;
    paused_remaining_seconds: number | null;
    registration_closes_at: string | null;
    finished_at: string | null;
    event_id?: string | null;
  };
  blindLevels: Array<{
    id: string;
    level_order: number;
    small_blind: number | null;
    big_blind: number | null;
    ante: number | null;
    reentry_closes?: boolean | null;
    double_reentry_available?: boolean | null;
    duration_seconds: number;
    is_break: boolean;
    break_duration_seconds: number | null;
  }>;
};

function mapTournament(row: PublicStateRpc["tournament"]): Tournament {
  return {
    id: row.id,
    name: row.name,
    logoUrl: row.logo_url,
    startingStack: row.starting_stack,
    registrationMinutes: row.registration_minutes,
    registrationStatus: row.registration_status,
    publicToken: row.public_token,
  };
}

function mapTimerState(row: PublicStateRpc["timerState"]): TimerState {
  return {
    status: row.status,
    currentLevelIndex: row.current_level_index,
    levelStartedAt: row.level_started_at,
    pausedRemainingSeconds: row.paused_remaining_seconds,
    registrationClosesAt: row.registration_closes_at,
    finishedAt: row.finished_at,
  };
}

function mapBlindLevel(row: PublicStateRpc["blindLevels"][number]): BlindLevel {
  return {
    id: row.id,
    levelOrder: row.level_order,
    smallBlind: row.small_blind,
    bigBlind: row.big_blind,
    ante: row.ante,
    reentryCloses: Boolean(row.reentry_closes),
    doubleReentryAvailable: Boolean(row.double_reentry_available),
    durationSeconds: row.duration_seconds,
    isBreak: row.is_break,
    breakDurationSeconds: row.break_duration_seconds,
  };
}

type Stamp = { updated_at: string };

/** PostgREST hands a one-to-one embed back as an object, and older setups as a list. */
function firstStamp(value: Stamp | Stamp[] | null | undefined) {
  return (Array.isArray(value) ? value[0] : value)?.updated_at ?? "";
}

const VERSION_COLUMNS =
  "updated_at, timer_state(updated_at), tournament_extras(updated_at), blind_levels(updated_at)";

function versionOf(data: unknown) {
  const row = data as Stamp & {
    blind_levels: Stamp[] | null;
    timer_state: Stamp | Stamp[] | null;
    tournament_extras: Stamp | Stamp[] | null;
  };
  const levels = row.blind_levels ?? [];
  const latestLevel = levels.reduce(
    (latest, level) => (level.updated_at > latest ? level.updated_at : latest),
    "",
  );

  return [
    row.updated_at,
    firstStamp(row.timer_state),
    firstStamp(row.tournament_extras),
    `${levels.length}:${latestLevel}`,
  ].join("|");
}

/**
 * A fingerprint of everything the screen draws, cheap enough to ask for every few
 * seconds.
 *
 * The database stamps `updated_at` on every write to the tournament, its timer, its
 * blind levels and its extras — the roster, the draw, the settings — so anything a
 * screen should show moves it, and a screen whose fingerprint still matches has nothing
 * to fetch. The level count catches a level taken away, which leaves no stamp behind.
 * Null when there is no screen by that token.
 */
export async function loadPublicStateVersion(
  supabase: SupabaseClient,
  token: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("tournaments")
    .select(VERSION_COLUMNS)
    .eq("public_token", token)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ? versionOf(data) : null;
}

/** The same fingerprint for the club's one tournament, as the desk's screens see it. */
export async function loadTournamentVersion(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase
    .from("tournaments")
    .select(VERSION_COLUMNS)
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ? versionOf(data) : null;
}

export async function loadPublicState(
  token: string,
): Promise<PublicTournamentState | null> {
  if (!hasPublicEnv()) {
    return token === "demo" ? loadDemoPublicState() : null;
  }

  const supabase = createSupabaseAdminClient();

  // Read before the state itself: a write that lands in between then costs the screen
  // one extra refresh, rather than leaving it sure it already has a change it missed.
  let version: string | undefined;
  try {
    version = (await loadPublicStateVersion(supabase, token)) ?? undefined;
  } catch (error) {
    // Without it the screen just refreshes once more on its next pulse.
    console.error("Failed to read the screen's version", error);
  }

  const { data, error } = await supabase.rpc("get_public_state", { token });

  if (error) {
    throw new Error(error.message);
  }

  if (!data) return null;

  const state = data as PublicStateRpc;
  const [{ data: extras }, { data: event, error: eventError }] = await Promise.all([
    supabase.from("tournament_extras").select("data").eq("tournament_id", state.tournament.id).maybeSingle(),
    state.timerState.event_id
      ? supabase.from("tournament_events").select("late_entry_stage, late_entry_until").eq("id", state.timerState.event_id).maybeSingle()
      : { data: null, error: null },
  ]);
  if (eventError) console.error("Failed to read the screen's late registration stage", eventError);

  const merged = mergeTournamentExtras(extras?.data);

  // The board shows what each player has earned by turning up, so the count of their
  // past evenings travels with them. Read here rather than stored on the roster: a
  // corrected game should change the badge the same night.
  let players = merged.players.map((player) => {
    const publicPlayer = { ...player };
    delete publicPlayer.entryWaived;
    return publicPlayer;
  });
  if (players.length > 0) {
    try {
      const games = await countGamesByNickname(
        supabase,
        players.map((player) => player.name),
      );

      players = players.map((player) => ({
        ...player,
        gamesPlayed: games.get(buildNicknameKey(player.name)) ?? 0,
      }));
    } catch (error) {
      // A badge is not worth a blank screen in the middle of a tournament.
      console.error("Failed to count games for the board", error);
    }

    // The plate each player picked in the mini-app, kept only while their tier still
    // opens it — the board draws the tier's own plate otherwise. The lookup never
    // throws: without plates the board is what it was.
    const plates = await loadPlayerPlates(supabase);
    const foundPlates = players.map((player) => plates.find(player));
    const expirations = await readLudoplateExpirations(supabase, foundPlates.flatMap((found) =>
      isWheelPlateForm(found?.choice.form) ? [found.accountId] : [],
    ));
    players = players.map((player, index) => {
      const found = foundPlates[index];
      const plate = found
        ? resolveShownPlate(found.choice, {
            honors: listHonorPlates(found.accountId, expirations.get(found.accountId)),
            tier: resolvePlayerTier({ games: player.gamesPlayed, label: player.label }),
          })
        : null;

      return plate ? { ...player, plate } : player;
    });
  }

  return {
    tournament: mapTournament(state.tournament),
    timerState: mapTimerState(state.timerState),
    blindLevels: state.blindLevels.map(mapBlindLevel),
    extras: { ...merged, players },
    lateEntryStage: event?.late_entry_stage ?? undefined,
    lateEntryUntil: event?.late_entry_until ?? undefined,
    version,
  };
}
