import type { SupabaseClient } from "@supabase/supabase-js";
import type { PassHold } from "@/lib/free-entries/holds";

/** All balances predating this update expire at 00:00 Moscow time on March 1, 2027. */
export const LEGACY_PASS_EXPIRES_AT = "2027-03-01T00:00:00+03:00";

/** Maximum number of active new (1-month) passes a player can hold at once. */
export const MAX_NEW_PASSES = 5;

export type PlayerPassKind = "legacy" | "new";

export type PlayerPass = {
  expiresAt: string;
  grantedAt: string;
  id: string;
  kind: PlayerPassKind;
  source?: string;
};

export type NewPassSummaryItem = {
  expiresAt: string;
  grantedAt: string;
  id: string;
};

export type PassBalanceSummary = {
  earliestValidExpiresAt: string | null;
  expiredForEvent: boolean;
  heldFor: PassHold[];
  legacy: number;
  legacyExpiresAt: string | null;
  newCount: number;
  newLimit: number;
  newPasses: NewPassSummaryItem[];
  regular: number;
  totalActive: number;
};

const moscowDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "Europe/Moscow",
  year: "numeric",
});

export function formatPassDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return moscowDateFormatter.format(date);
}

/**
 * Formats a Telegram notification when a new 1-month pass is granted:
 * appends its expiration date and warns if the 5-pass cap was hit.
 */
export function formatPassGrantNotice({
  baseMessage,
  evicted = 0,
  expiresAt,
  newCount,
}: {
  baseMessage: string;
  evicted?: number;
  expiresAt?: string | null;
  newCount?: number;
}): string {
  const lines = [baseMessage];

  if (expiresAt) {
    lines.push(`Срок действия — до ${formatPassDate(expiresAt)}.`);
  }

  if (evicted > 0) {
    lines.push(
      `⚠️ Достигнут лимит новых проходок (${MAX_NEW_PASSES}/${MAX_NEW_PASSES}): самая ранняя проходка обновлена с новым сроком действия.`,
    );
  } else if (typeof newCount === "number" && newCount >= MAX_NEW_PASSES) {
    lines.push(`На аккаунте максимум новых проходок (${MAX_NEW_PASSES}/${MAX_NEW_PASSES}).`);
  }

  return lines.join("\n");
}

function synthesizeFallbackPasses(
  account: { free_entries?: number | null },
  now: Date,
): PlayerPass[] {
  const count = Math.max(0, Math.floor(Number(account.free_entries ?? 0)));
  if (count <= 0) return [];

  // Used only when `player_passes` is not yet migrated or mocked; once migrated,
  // real rows in `player_passes` carry exact legacy (2027-03-01) and +1 month expirations.
  return Array.from({ length: count }, (_, index) => ({
    expiresAt: "9999-12-31T23:59:59.000Z",
    grantedAt: now.toISOString(),
    id: `legacy-${index + 1}`,
    kind: "legacy" as const,
    source: "legacy",
  }));
}

/**
 * Loads all currently active (non-expired) passes for a player, soonest-expiring first.
 * Falls back to legacy passes derived from `account.free_entries` when the `player_passes`
 * table is not yet migrated or mocked.
 */
export async function loadActivePasses(
  supabase: SupabaseClient,
  account: { free_entries?: number | null; id: string },
  now: Date = new Date(),
): Promise<PlayerPass[]> {
  try {
    const query = supabase
      .from("player_passes")
      .select("id, kind, source, granted_at, expires_at")
      .eq("account_id", account.id)
      .eq("status", "active")
      .gt("expires_at", now.toISOString())
      .order("expires_at", { ascending: true });

    const result = await query;
    if (!result || result.error || !Array.isArray(result.data)) {
      return synthesizeFallbackPasses(account, now);
    }

    return result.data
      .map((row) => {
        const record = row as Record<string, unknown>;
        return {
          expiresAt: String(record.expires_at ?? ""),
          grantedAt: String(record.granted_at ?? ""),
          id: String(record.id ?? ""),
          kind: (record.kind === "legacy" ? "legacy" : "new") as PlayerPassKind,
          source: typeof record.source === "string" ? record.source : undefined,
        };
      })
      .filter((pass) => {
        const exp = new Date(pass.expiresAt).getTime();
        return Number.isFinite(exp) && exp > now.getTime();
      })
      .sort(comparePassesByFifo);
  } catch {
    return synthesizeFallbackPasses(account, now);
  }
}

export function comparePassesByFifo(a: PlayerPass, b: PlayerPass): number {
  const legacyDiff = (a.kind === "legacy" ? 0 : 1) - (b.kind === "legacy" ? 0 : 1);
  if (legacyDiff !== 0) return legacyDiff;
  const expDiff = new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
  if (expDiff !== 0) return expDiff;
  const grantedDiff = new Date(a.grantedAt).getTime() - new Date(b.grantedAt).getTime();
  if (grantedDiff !== 0) return grantedDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Matches already-held events to passes using earliest-deadline-first (EDF) matching,
 * returning the remaining unmatched active passes.
 */
function matchHeldEvents(
  activePasses: PlayerPass[],
  heldEvents: PassHold[],
  now: Date,
): PlayerPass[] {
  const nowMs = now.getTime();
  // Sort passes by expiresAt ASC so EDF consumes the earliest-expiring pass that covers each event.
  const sortedPasses = [...activePasses].sort(
    (a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime() || comparePassesByFifo(a, b),
  );
  const used = new Array<boolean>(sortedPasses.length).fill(false);

  const deadlines = heldEvents
    .map((hold) => Math.max(new Date(hold.startsAt).getTime(), nowMs))
    .sort((a, b) => a - b);

  for (const reqMs of deadlines) {
    for (let i = 0; i < sortedPasses.length; i += 1) {
      if (used[i]) continue;
      if (new Date(sortedPasses[i].expiresAt).getTime() > reqMs) {
        used[i] = true;
        break;
      }
    }
  }

  return sortedPasses.filter((_, index) => !used[index]);
}

/**
 * Checks whether a set of passes can simultaneously cover all requested event start times.
 */
export function canMatchPassesToEvents(
  passes: PlayerPass[],
  eventStartsAts: string[],
  now: Date = new Date(),
): boolean {
  const nowMs = now.getTime();
  const sortedPasses = passes
    .filter((pass) => new Date(pass.expiresAt).getTime() > nowMs)
    .sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());

  const deadlines = eventStartsAts
    .map((startsAt) => Math.max(new Date(startsAt).getTime(), nowMs))
    .sort((a, b) => a - b);

  let passIdx = 0;
  for (const reqMs of deadlines) {
    while (passIdx < sortedPasses.length && new Date(sortedPasses[passIdx].expiresAt).getTime() <= reqMs) {
      passIdx += 1;
    }
    if (passIdx >= sortedPasses.length) return false;
    passIdx += 1;
  }

  return true;
}

/**
 * Summarizes a player's active legacy & new passes, optionally scoped to a specific event.
 * When `eventStartsAt` is provided, only passes that remain valid past `max(eventStartsAt, now)`
 * after honoring existing holds are counted in `regular`.
 */
export function summarizeFreePasses({
  eventStartsAt,
  exceptEventId,
  holds,
  now = new Date(),
  passes,
}: {
  eventStartsAt?: string;
  exceptEventId?: string;
  holds: PassHold[];
  now?: Date;
  passes: PlayerPass[];
}): PassBalanceSummary {
  const nowMs = now.getTime();
  const activePasses = passes
    .filter((pass) => new Date(pass.expiresAt).getTime() > nowMs)
    .sort(comparePassesByFifo);

  const legacyPasses = activePasses.filter((pass) => pass.kind === "legacy");
  const newPasses = activePasses
    .filter((pass) => pass.kind === "new")
    .sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());

  const heldFor = holds.filter((hold) => hold.eventId !== exceptEventId);
  const remaining = matchHeldEvents(activePasses, heldFor, now);

  if (!eventStartsAt) {
    return {
      earliestValidExpiresAt: remaining[0]?.expiresAt ?? null,
      expiredForEvent: false,
      heldFor,
      legacy: legacyPasses.length,
      legacyExpiresAt: legacyPasses.length > 0 ? legacyPasses[0].expiresAt : null,
      newCount: newPasses.length,
      newLimit: MAX_NEW_PASSES,
      newPasses: newPasses.map(({ expiresAt, grantedAt, id }) => ({ expiresAt, grantedAt, id })),
      regular: remaining.length,
      totalActive: activePasses.length,
    };
  }

  const targetReqMs = Math.max(new Date(eventStartsAt).getTime(), nowMs);
  const validForEvent = remaining.filter((pass) => new Date(pass.expiresAt).getTime() > targetReqMs);
  const anyActiveValidForEvent = activePasses.some((pass) => new Date(pass.expiresAt).getTime() > targetReqMs);

  return {
    earliestValidExpiresAt: validForEvent[0]?.expiresAt ?? null,
    expiredForEvent: activePasses.length > 0 && !anyActiveValidForEvent,
    heldFor,
    legacy: legacyPasses.length,
    legacyExpiresAt: legacyPasses.length > 0 ? legacyPasses[0].expiresAt : null,
    newCount: newPasses.length,
    newLimit: MAX_NEW_PASSES,
    newPasses: newPasses.map(({ expiresAt, grantedAt, id }) => ({ expiresAt, grantedAt, id })),
    regular: validForEvent.length,
    totalActive: activePasses.length,
  };
}
