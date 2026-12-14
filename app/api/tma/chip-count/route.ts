import { gameQuery } from "@/lib/games/scope";
import { NextResponse } from "next/server";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { readTableFormats } from "@/lib/tables/seating";
import { getEffectiveTimerState, isTournamentUnderway } from "@/lib/timer/calculate";
import { getPublicChipBankTotal } from "@/lib/timer/chip-bank";
import { listSeatedTables, readTableStacks } from "@/lib/timer/chip-count";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { loadTimerContext } from "@/lib/tma/timer-context";
import { loadTournamentExtras } from "@/lib/tournament-extras";

export const dynamic = "force-dynamic";

const MIGRATION_NOTE = "Сохранение чип-каунта пока недоступно. Сообщите администратору";
const OFF_BREAK_NOTE = "Чип-каунт вносят на перерыве";
const BREAK_CHANGED_NOTE = "Перерыв сменился — откройте чип-каунт заново";
const TABLE_CHANGED_NOTE = "Состав стола изменился — откройте стол заново";

type DeskAuth = Exclude<Awaited<ReturnType<typeof requireTmaAuth>>, { error: NextResponse }>;

/** The functions are applied by hand, so a deploy can land before they exist. */
function isMissingRpc(error: unknown, name: string) {
  if (!error || typeof error !== "object") return false;

  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === "PGRST202" || String(message ?? "").includes(name);
}

function isTableChanged(error: unknown) {
  return Boolean(error && typeof error === "object" && /Table \d+ changed/.test(String((error as { message?: unknown }).message ?? "")));
}

/** Who saved a table, as the floor's summary names them; the web admin's email stays out. */
function signatureOf(adminName: string) {
  return (adminName.startsWith("Админка") ? "Админка" : adminName).slice(0, 60);
}

/** The tournament, its extras and whether the clock stands on a break this second. */
async function loadRoom(auth: DeskAuth) {
  const { data: tournament } = await gameQuery(auth.supabase, "id, public_token, starting_stack")
    .single();
  if (!tournament) return null;

  const [extras, timer] = await Promise.all([
    loadTournamentExtras(tournament.id, auth.supabase),
    loadTimerContext(auth.supabase, tournament.id),
  ]);
  const { currentLevelIndex, remainingSeconds } = getEffectiveTimerState(timer.timerState, timer.blindLevels, new Date());

  return {
    extras,
    isBreak: isTournamentUnderway(timer.timerState.status) &&
      remainingSeconds > 0 && Boolean(timer.blindLevels[currentLevelIndex]?.isBreak),
    levelIndex: currentLevelIndex,
    tournament,
  };
}

/**
 * The chip count of the break as the desk works it: every table with its players in their
 * chairs, which tables are counted on this break and by whom, and the chips sold, for the
 * floor to check the tables' total against.
 */
export async function GET(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const room = await loadRoom(auth);
  if (!room) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const { extras, isBreak, levelIndex, tournament } = room;
  const chipCount = extras.chipCount?.levelIndex === levelIndex ? extras.chipCount : null;
  const formats = readTableFormats(
    extras.settings.maxPlayersPerTable,
    extras.tableFormats,
    extras.settings.tablesCount,
  );

  return NextResponse.json({
    chipsInPlay: getPublicChipBankTotal({
      extras,
      tournament: { startingStack: Number(tournament.starting_stack) || 0 },
    }),
    hidden: Boolean(chipCount?.hidden),
    isBreak,
    levelIndex,
    tables: listSeatedTables(extras.players, formats).map((table) => {
      const mark = chipCount?.tables[String(table.number)];

      return {
        countedAt: mark?.countedAt ?? null,
        countedBy: mark?.countedBy ?? null,
        number: table.number,
        players: table.players,
      };
    }),
  });
}

/**
 * Saves one table's stacks and puts the table on the hall's screen.
 *
 * The whole table goes in one write under the tournament's row lock, so two dealers
 * saving their tables in the same second, or a knockout recorded meanwhile, are not
 * written over. A table that changed while it was being counted is refused.
 */
export async function POST(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));
  const table = Number(body?.table);
  if (!Number.isInteger(table) || table < 1 || table > 50) {
    return NextResponse.json({ error: "Выберите стол" }, { status: 400 });
  }

  const room = await loadRoom(auth);
  if (!room) return NextResponse.json({ error: "No tournament" }, { status: 404 });
  if (!room.isBreak) return NextResponse.json({ error: OFF_BREAK_NOTE }, { status: 409 });
  if (body.levelIndex !== room.levelIndex) {
    return NextResponse.json({ error: BREAK_CHANGED_NOTE }, { status: 409 });
  }

  const read = readTableStacks(room.extras.players, table, body.stacks);
  if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });

  const { error } = await auth.supabase.rpc("save_table_chip_count", {
    p_counted_by: signatureOf(auth.adminName ?? ""),
    p_level_index: room.levelIndex,
    p_stacks: read.stacks,
    p_table: table,
    p_tournament_id: room.tournament.id,
  });

  if (error) {
    if (isMissingRpc(error, "save_table_chip_count")) {
      return NextResponse.json({ error: MIGRATION_NOTE }, { status: 503 });
    }
    if (isTableChanged(error)) {
      return NextResponse.json({ error: TABLE_CHANGED_NOTE }, { status: 409 });
    }

    if (error.code === "P0001" && error.message === "Chip count break changed") {
      return NextResponse.json({ error: BREAK_CHANGED_NOTE }, { status: 409 });
    }

    throw error;
  }

  await broadcastPublicState(room.tournament.public_token);
  return NextResponse.json({ ok: true });
}

/** Takes the chip count off the hall's screen until the break ends, or puts it back. */
export async function PATCH(request: Request) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));
  if (typeof body?.hidden !== "boolean") {
    return NextResponse.json({ error: "Показывать или скрыть?" }, { status: 400 });
  }

  const room = await loadRoom(auth);
  if (!room) return NextResponse.json({ error: "No tournament" }, { status: 404 });
  if (!room.isBreak) return NextResponse.json({ error: OFF_BREAK_NOTE }, { status: 409 });
  if (body.levelIndex !== room.levelIndex) {
    return NextResponse.json({ error: BREAK_CHANGED_NOTE }, { status: 409 });
  }

  const { error } = await auth.supabase.rpc("set_chip_count_hidden", {
    p_hidden: body.hidden,
    p_level_index: room.levelIndex,
    p_tournament_id: room.tournament.id,
  });

  if (error) {
    if (isMissingRpc(error, "set_chip_count_hidden")) {
      return NextResponse.json({ error: MIGRATION_NOTE }, { status: 503 });
    }

    if (error.code === "P0001" && error.message === "Chip count break changed") {
      return NextResponse.json({ error: BREAK_CHANGED_NOTE }, { status: 409 });
    }

    throw error;
  }

  await broadcastPublicState(room.tournament.public_token);
  return NextResponse.json({ hidden: body.hidden });
}
