import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/** Which account the pass belongs to: an app account, or the Telegram behind it. */
export type FreeEntryHolder = { accountId?: string | null; telegramId?: number | null };

export type FreeEntrySource =
  | "admin"
  | "battle_pass"
  | "guest"
  | "mystery"
  | "other"
  | "raffle"
  | "seat"
  | "wheel"
  | "win";

export type FreeEntryChange = {
  after: number;
  before: number;
  capped?: boolean;
  evicted?: number;
  expiresAt?: string | null;
  legacyAfter?: number;
  legacyBefore?: number;
  newAfter?: number;
  newBefore?: number;
};

function isMissingRpc(error: unknown) {
  if (!error || typeof error !== "object") return false;

  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === "PGRST202" || String(message ?? "").includes("adjust_free_entries");
}

/**
 * Gives or takes back passes, counting from what the row holds at that moment.
 *
 * Every caller used to read the balance and write back `held ± 1`, so a player who took
 * two passes at once — a knockout with a mystery pass in each hand, or a pass and the
 * raffle — ended up one short: the second write counted from the same stale number.
 * Passes are money, so the sum is worked out inside the one statement that writes it.
 *
 * Taking away more than a player holds leaves them at zero rather than in debt, which
 * is why the change is reported rather than assumed.
 */
export async function adjustFreeEntries(
  supabase: SupabaseClient,
  {
    delta,
    holder,
    preferNew = false,
    source = "other",
  }: {
    delta: number;
    holder: FreeEntryHolder;
    preferNew?: boolean;
    source?: FreeEntrySource;
  },
): Promise<FreeEntryChange | null> {
  const accountId = holder.accountId ?? null;
  const telegramId = holder.telegramId ?? null;
  if (!accountId && telegramId === null) return null;

  const rpcPayload: Record<string, unknown> = {
    p_account_id: accountId,
    p_delta: delta,
    p_telegram_id: accountId ? null : telegramId,
  };
  if (source !== "other" || preferNew) {
    rpcPayload.p_source = source;
    rpcPayload.p_prefer_new = preferNew;
  }

  let { data, error } = await supabase.rpc("adjust_free_entries", rpcPayload);

  // If the 5-arg overload isn't deployed yet, retry with the legacy 3-arg signature.
  if (error && isMissingRpc(error) && (source !== "other" || preferNew)) {
    ({ data, error } = await supabase.rpc("adjust_free_entries", {
      p_account_id: accountId,
      p_delta: delta,
      p_telegram_id: accountId ? null : telegramId,
    }));
  }

  // The function is applied by hand, so a deploy can land before it exists. Until then
  // the old read-then-write keeps working — the race is rarer than a broken pass.
  if (error && isMissingRpc(error)) return adjustByReadingFirst(supabase, { delta, holder });
  if (error) throw error;
  if (!data) return null;

  const change = data as Record<string, unknown>;
  return {
    after: Number(change.after ?? 0),
    before: Number(change.before ?? 0),
    ...(typeof change.capped === "boolean" ? { capped: change.capped } : {}),
    ...(change.evicted != null ? { evicted: Number(change.evicted) } : {}),
    ...(change.expiresAt !== undefined ? { expiresAt: change.expiresAt ? String(change.expiresAt) : null } : {}),
    ...(change.legacyAfter != null ? { legacyAfter: Number(change.legacyAfter) } : {}),
    ...(change.legacyBefore != null ? { legacyBefore: Number(change.legacyBefore) } : {}),
    ...(change.newAfter != null ? { newAfter: Number(change.newAfter) } : {}),
    ...(change.newBefore != null ? { newBefore: Number(change.newBefore) } : {}),
  };
}

/** What every caller did before the function existed. Kept only as a fallback. */
async function adjustByReadingFirst(
  supabase: SupabaseClient,
  { delta, holder }: { delta: number; holder: FreeEntryHolder },
): Promise<FreeEntryChange | null> {
  const column = "free_entries";
  const by = holder.accountId
    ? { column: "id", value: holder.accountId as string | number }
    : { column: "telegram_id", value: holder.telegramId as string | number };

  const { data: account } = await supabase
    .from("client_bot_users")
    .select(column)
    .eq(by.column, by.value)
    .maybeSingle();

  if (!account) return null;

  const before = Math.max(0, Number((account as Record<string, number>)[column] ?? 0));
  const after = Math.max(0, before + delta);

  const { error } = await supabase
    .from("client_bot_users")
    .update({ [column]: after })
    .eq(by.column, by.value);

  if (error) throw error;

  return { after, before };
}
