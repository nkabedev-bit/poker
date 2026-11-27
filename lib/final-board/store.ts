import "server-only";

import { hasPublicEnv } from "@/lib/env";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  DEMO_FINAL_BOARD_TOKEN,
  emptyFinalBoardState,
  FINAL_BOARD_ID,
  parseFinalBoardState,
  type FinalBoardState,
} from "@/lib/final-board/state";
import { applyFinalBoardAction, type FinalBoardAction } from "@/lib/final-board/actions";

export type FinalBoardRecord = {
  publicToken: string;
  state: FinalBoardState;
  version: number;
};

export type FinalBoardUpdate =
  | { ok: true; record: FinalBoardRecord }
  | { error: string; ok: false; status: number };

/**
 * A press is applied on top of the version it was read at; one that lost the race to
 * the other device is read again and replayed, a few times at most.
 */
const MAX_WRITE_ATTEMPTS = 4;

type Row = { public_token: string; state: unknown; version: number };

function toRecord(row: Row): FinalBoardRecord {
  return { publicToken: row.public_token, state: parseFinalBoardState(row.state), version: row.version };
}

// Without Supabase the app runs as a local demo, and the board lives in the dev
// server's memory — enough to try the control page and the screen side by side.
const demoBoard = globalThis as typeof globalThis & { __finalBoardDemo?: FinalBoardRecord };

function readDemoBoard(): FinalBoardRecord {
  demoBoard.__finalBoardDemo ??= {
    publicToken: DEMO_FINAL_BOARD_TOKEN,
    state: emptyFinalBoardState(),
    version: 0,
  };
  return demoBoard.__finalBoardDemo;
}

const MISSING_TABLE_HINT =
  "Табло финала не найдено: примените миграцию 202611250002_final_board.sql";

export async function loadFinalBoard(): Promise<FinalBoardRecord> {
  if (!hasPublicEnv()) return readDemoBoard();

  const { data, error } = await createSupabaseAdminClient()
    .from("final_board")
    .select("public_token, state, version")
    .eq("id", FINAL_BOARD_ID)
    .maybeSingle();

  if (error) throw new Error(`${MISSING_TABLE_HINT} (${error.message})`);
  if (!data) throw new Error(MISSING_TABLE_HINT);
  return toRecord(data as Row);
}

export async function loadFinalBoardByToken(token: string): Promise<FinalBoardRecord | null> {
  if (!hasPublicEnv()) return token === DEMO_FINAL_BOARD_TOKEN ? readDemoBoard() : null;

  const { data, error } = await createSupabaseAdminClient()
    .from("final_board")
    .select("public_token, state, version")
    .eq("public_token", token)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ? toRecord(data as Row) : null;
}

export async function updateFinalBoard(action: FinalBoardAction): Promise<FinalBoardUpdate> {
  if (!hasPublicEnv()) {
    const current = readDemoBoard();
    const result = applyFinalBoardAction(current.state, action, new Date());
    if (!result.ok) return { error: result.error, ok: false, status: 409 };

    demoBoard.__finalBoardDemo = { ...current, state: result.state, version: current.version + 1 };
    return { ok: true, record: demoBoard.__finalBoardDemo };
  }

  const supabase = createSupabaseAdminClient();

  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const current = await loadFinalBoard();
    const result = applyFinalBoardAction(current.state, action, new Date());
    if (!result.ok) return { error: result.error, ok: false, status: 409 };

    const { data, error } = await supabase
      .from("final_board")
      .update({ state: result.state, updated_at: new Date().toISOString(), version: current.version + 1 })
      .eq("id", FINAL_BOARD_ID)
      .eq("version", current.version)
      .select("public_token, state, version")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) continue;

    const record = toRecord(data as Row);
    await broadcastPublicState(record.publicToken);
    return { ok: true, record };
  }

  return {
    error: "Табло меняли одновременно с другого устройства. Проверьте и нажмите ещё раз.",
    ok: false,
    status: 409,
  };
}
