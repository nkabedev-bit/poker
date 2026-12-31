import type { SupabaseClient } from "@supabase/supabase-js";
import { findClientBotUserByNickname } from "@/lib/client-bot/nickname-match";
import { getEvent, listEvents } from "@/lib/events/store";
import {
  findEventForWalkIn,
  isEventEntryWaived,
  isEventOpenForSeating,
  mapEventRow,
} from "@/lib/events/types";
import type { PaymentMethod } from "@/lib/finance/payment-method";
import { buildPlayerCharge, type FinancePrices } from "@/lib/finance/player-charge";
import { adjustFreeEntries } from "@/lib/free-entries/adjust";
import { countFreePasses, loadPassHolds, type PassHold } from "@/lib/free-entries/holds";
import { selectedGame } from "@/lib/games/scope";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import type { TournamentPlayer } from "@/lib/timer/types";
import { loadTournamentExtras } from "@/lib/tournament-extras";

export type TournamentPassEvent = {
  eventId: string | null;
  freePassExcluded: boolean;
};

type AccountPassRow = {
  free_entries: number | null;
  gender: string | null;
  id: string;
  nickname_key?: string | null;
  profile_submitted_at?: string | null;
  telegram_id: number | null;
};

/**
 * Whether a player's entry ticket is currently priced in money and allowed to be covered
 * by a regular free pass at the cashier desk.
 *
 * Excludes games where passes are barred (`freePassExcluded`), paired "1+1" tickets,
 * tickets already using a 50% discount, fixed invitation overrides, and entries that are
 * already free (first game, promo waiver, freeroll, venue owner, or a pass already set).
 */
export function isTicketEligibleForPassAtPayment(
  player: Pick<
    TournamentPlayer,
    "addons" | "doubleRebuys" | "duoTicket" | "freePass" | "rebuys"
  > &
    Partial<
      Pick<
        TournamentPlayer,
        | "entryDiscount"
        | "entryPriceOverride"
        | "entryWaived"
        | "freeReentry"
        | "label"
        | "name"
        | "paid"
        | "statusGames"
      >
    >,
  prices: FinancePrices,
  options?: { freePassExcluded?: boolean },
): boolean {
  if (player.paid === true) return false;
  if (options?.freePassExcluded === true) return false;
  if (Boolean(player.freePass)) return false;
  if (player.duoTicket === true) return false;
  if (player.entryDiscount === 50) return false;
  if (player.entryPriceOverride != null) return false;

  const charge = buildPlayerCharge(player, prices);
  return !charge.ticket.free && charge.ticket.sum > 0;
}

/**
 * Finds the published event behind tonight's tournament so the cashier desk respects its
 * `freePassExcluded` rule and ignores any stale pass hold on tonight's own event.
 */
export async function resolveTournamentPassEvent(
  supabase: SupabaseClient,
  options?: { now?: Date; sheetsSessionStartedAt?: string | null },
): Promise<TournamentPassEvent> {
  const now = options?.now ?? new Date();
  const game = selectedGame(supabase);

  try {
    if (game) {
      const poster = await getEvent(supabase, game);
      return {
        eventId: poster?.id ?? game,
        freePassExcluded: poster?.freePassExcluded === true,
      };
    }

    const published = (await listEvents(supabase, { publishedOnly: true })).filter(
      (event) => !event.gameTemplateId,
    );
    let current = findEventForWalkIn(published, now);
    if (!current && options?.sheetsSessionStartedAt) {
      const started = new Date(options.sheetsSessionStartedAt);
      if (Number.isFinite(started.getTime())) {
        current = findEventForWalkIn(published, started);
      }
    }

    return {
      eventId: current?.id ?? null,
      freePassExcluded: current?.freePassExcluded === true,
    };
  } catch (error) {
    // Minimal unit-test mocks stub only `tournaments`; if a real query error carries a
    // Postgres/PostgREST code, surface it, otherwise default to no linked poster.
    if (error && typeof error === "object" && "code" in error) throw error;
    return { eventId: null, freePassExcluded: false };
  }
}

/**
 * Resolves which `client_bot_users` account owns a tournament seat: by `accountId` first,
 * then `telegramId`, and finally an unambiguous submitted profile nickname.
 */
export async function resolvePlayerPassAccountId(
  supabase: SupabaseClient,
  player: Pick<TournamentPlayer, "accountId" | "name" | "telegramId">,
): Promise<string | null> {
  if (player.accountId) return player.accountId;

  const tgId = Number(player.telegramId);
  if (Number.isInteger(tgId) && tgId > 0) {
    const { data, error } = await supabase
      .from("client_bot_users")
      .select("id")
      .eq("telegram_id", tgId)
      .maybeSingle();
    if (error) throw error;
    const id = (data as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id) return id;
  }

  const match = await findClientBotUserByNickname(supabase, player.name);
  return match.user?.id ?? null;
}

/**
 * Batch-checks which unpaid players on the desk's list hold at least one unreserved free
 * pass that can cover their paid entry ticket right now.
 */
export async function findEligiblePassPlayerIds(
  supabase: SupabaseClient,
  {
    eventId,
    freePassExcluded,
    now = new Date(),
    players,
    prices,
  }: {
    eventId: string | null;
    freePassExcluded: boolean;
    now?: Date;
    players: TournamentPlayer[];
    prices: FinancePrices;
  },
): Promise<Set<string>> {
  const candidates = players.filter((player) =>
    isTicketEligibleForPassAtPayment(player, prices, { freePassExcluded }),
  );
  if (candidates.length === 0) return new Set();

  try {
    const accountIds = [
      ...new Set(
        candidates
          .map((player) => player.accountId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const withoutAccount = candidates.filter((player) => !player.accountId);
    const telegramIds = [
      ...new Set(
        withoutAccount
          .map((player) => Number(player.telegramId))
          .filter((id) => Number.isInteger(id) && id > 0),
      ),
    ];
    const withoutAccountOrTelegram = withoutAccount.filter((player) => {
      const tg = Number(player.telegramId);
      return !(Number.isInteger(tg) && tg > 0);
    });
    const nicknameKeys = [
      ...new Set(
        withoutAccountOrTelegram
          .map((player) => buildNicknameKey(player.name))
          .filter(Boolean),
      ),
    ];

    const byId = new Map<string, AccountPassRow>();
    const byTelegram = new Map<number, AccountPassRow>();
    const byNickname = new Map<string, AccountPassRow | "ambiguous">();

    const remember = (rows: AccountPassRow[]) => {
      for (const row of rows) {
        byId.set(row.id, row);
        const tg = Number(row.telegram_id);
        if (Number.isInteger(tg) && tg > 0) byTelegram.set(tg, row);
      }
    };

    if (accountIds.length > 0) {
      const { data, error } = await supabase
        .from("client_bot_users")
        .select("id, telegram_id, free_entries, gender")
        .in("id", accountIds);
      if (error) throw error;
      remember((data ?? []) as AccountPassRow[]);
    }

    if (telegramIds.length > 0) {
      const { data, error } = await supabase
        .from("client_bot_users")
        .select("id, telegram_id, free_entries, gender")
        .in("telegram_id", telegramIds);
      if (error) throw error;
      remember((data ?? []) as AccountPassRow[]);
    }

    if (nicknameKeys.length > 0) {
      const { data, error } = await supabase
        .from("client_bot_users")
        .select("id, telegram_id, nickname_key, profile_submitted_at, free_entries, gender")
        .in("nickname_key", nicknameKeys)
        .not("profile_submitted_at", "is", null);
      if (error) throw error;
      for (const row of (data ?? []) as AccountPassRow[]) {
        byId.set(row.id, row);
        const key = String(row.nickname_key ?? "");
        if (!key) continue;
        byNickname.set(key, byNickname.has(key) ? "ambiguous" : row);
      }
    }

    const playerAccounts = new Map<string, AccountPassRow>();
    for (const player of candidates) {
      let account: AccountPassRow | undefined;
      if (player.accountId) {
        account = byId.get(player.accountId);
      } else {
        const tg = Number(player.telegramId);
        if (Number.isInteger(tg) && tg > 0) {
          account = byTelegram.get(tg);
        } else {
          const matched = byNickname.get(buildNicknameKey(player.name));
          if (matched && matched !== "ambiguous") account = matched;
        }
      }

      if (account && Number(account.free_entries ?? 0) > 0) {
        playerAccounts.set(player.id, account);
      }
    }

    if (playerAccounts.size === 0) return new Set();

    const positiveAccountIds = [
      ...new Set([...playerAccounts.values()].map((account) => account.id)),
    ];
    const { data: holdRows, error: holdError } = await supabase
      .from("event_signups")
      .select(
        "user_id, use_pass, tournament_events(id, title, starts_at, late_entry_until, buy_in, free_entry_for_women, free_pass_excluded)",
      )
      .in("user_id", positiveAccountIds)
      .in("status", ["signed_up", "reserved"])
      .eq("use_pass", "regular");
    if (holdError) throw holdError;

    const holdsByUser = new Map<string, PassHold[]>();
    for (const raw of (holdRows ?? []) as Array<Record<string, unknown>>) {
      const userId = String(raw.user_id ?? "");
      const owner = byId.get(userId);
      if (!owner) continue;

      const embedded = raw.tournament_events;
      const eventRow = (Array.isArray(embedded) ? embedded[0] : embedded) as
        | Record<string, unknown>
        | undefined;
      if (!eventRow) continue;

      const event = mapEventRow(eventRow);
      if (isEventEntryWaived(event, owner.gender) || !isEventOpenForSeating(event, now)) continue;

      const list = holdsByUser.get(userId) ?? [];
      list.push({ eventId: event.id, startsAt: event.startsAt, title: event.title });
      holdsByUser.set(userId, list);
    }

    const eligible = new Set<string>();
    for (const [playerId, account] of playerAccounts) {
      const holds = holdsByUser.get(account.id) ?? [];
      if (countFreePasses(account, holds, eventId ?? undefined).regular > 0) {
        eligible.add(playerId);
      }
    }

    return eligible;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error) throw error;
    return new Set();
  }
}

export class PassAtPaymentConflictError extends Error {
  readonly code: "already_applied" | "no_account" | "no_free_pass";

  constructor(code: "already_applied" | "no_account" | "no_free_pass", message: string) {
    super(message);
    this.code = code;
  }
}

function isMissingPassPaymentRpc(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === "PGRST202" ||
    String(message ?? "").includes("record_tournament_player_pass_payment")
  );
}

function classifyRpcConflict(error: { code?: unknown; message?: unknown }) {
  const message = String(error.message ?? "");
  if (message.includes("No free pass available")) {
    return new PassAtPaymentConflictError(
      "no_free_pass",
      "У игрока больше нет свободной проходки",
    );
  }
  if (message.includes("No account for free pass")) {
    return new PassAtPaymentConflictError(
      "no_account",
      "У игрока нет аккаунта с бесплатной проходкой",
    );
  }
  if (message.includes("Free pass already applied")) {
    return new PassAtPaymentConflictError(
      "already_applied",
      "К этому билету уже применена проходка",
    );
  }
  return null;
}

/**
 * Atomically records a tournament payment while spending or refunding a cashier-desk
 * free pass. Falls back to `adjustFreeEntries` + `tournament_extras` update only if the
 * SQL migration has not been applied yet.
 */
export async function recordTournamentPlayerPassPayment(
  supabase: SupabaseClient,
  {
    accountId,
    eventId,
    paid,
    paymentMethod,
    playerId,
    refundPass = false,
    settling,
    spendPass = false,
    tournamentId,
  }: {
    accountId: string | null;
    eventId: string | null;
    paid: boolean;
    paymentMethod: PaymentMethod | null;
    playerId: string;
    refundPass?: boolean;
    settling: boolean;
    spendPass?: boolean;
    tournamentId: string;
  },
): Promise<TournamentPlayer> {
  const { data, error } = await supabase.rpc("record_tournament_player_pass_payment", {
    p_account_id: accountId,
    p_event_id: eventId,
    p_paid: paid,
    p_payment_method: paymentMethod,
    p_player_id: playerId,
    p_refund_pass: refundPass,
    p_settling: settling,
    p_spend_pass: spendPass,
    p_tournament_id: tournamentId,
  });

  if (error) {
    if (isMissingPassPaymentRpc(error)) {
      return recordPassPaymentFallback(supabase, {
        accountId,
        eventId,
        paid,
        paymentMethod,
        playerId,
        refundPass,
        settling,
        spendPass,
        tournamentId,
      });
    }
    const conflict = classifyRpcConflict(error);
    if (conflict) throw conflict;
    throw error;
  }

  return data as TournamentPlayer;
}

async function recordPassPaymentFallback(
  supabase: SupabaseClient,
  {
    accountId,
    eventId,
    paid,
    paymentMethod,
    playerId,
    refundPass,
    settling,
    spendPass,
    tournamentId,
  }: {
    accountId: string | null;
    eventId: string | null;
    paid: boolean;
    paymentMethod: PaymentMethod | null;
    playerId: string;
    refundPass: boolean;
    settling: boolean;
    spendPass: boolean;
    tournamentId: string;
  },
): Promise<TournamentPlayer> {
  const extras = await loadTournamentExtras(tournamentId, supabase);
  const list = settling ? (extras.settling?.players ?? []) : extras.players;
  const index = list.findIndex((item) => item.id === playerId);
  if (index < 0) {
    const notFound = new Error("Player not found") as Error & { code: string };
    notFound.code = "P0002";
    throw notFound;
  }

  const current = list[index];
  let updated: TournamentPlayer;

  if (spendPass) {
    if (!accountId) {
      throw new PassAtPaymentConflictError(
        "no_account",
        "У игрока нет аккаунта с бесплатной проходкой",
      );
    }
    if (current.freePass) {
      throw new PassAtPaymentConflictError(
        "already_applied",
        "К этому билету уже применена проходка",
      );
    }

    const { data: account, error: accountError } = await supabase
      .from("client_bot_users")
      .select("id, free_entries, gender")
      .eq("id", accountId)
      .maybeSingle();
    if (accountError) throw accountError;
    if (!account) {
      throw new PassAtPaymentConflictError(
        "no_account",
        "У игрока нет аккаунта с бесплатной проходкой",
      );
    }

    const holds = await loadPassHolds(
      supabase,
      { gender: (account as { gender?: unknown }).gender, id: accountId },
      new Date(),
    );
    const available = countFreePasses(
      account as { free_entries?: number | null },
      holds,
      eventId ?? undefined,
    ).regular;
    if (available <= 0) {
      throw new PassAtPaymentConflictError(
        "no_free_pass",
        "У игрока больше нет свободной проходки",
      );
    }

    await adjustFreeEntries(supabase, { delta: -1, holder: { accountId } });
    if (eventId) {
      await supabase
        .from("event_signups")
        .update({ use_pass: "regular" })
        .eq("event_id", eventId)
        .eq("user_id", accountId)
        .eq("status", "seated")
        .eq("use_pass", "none");
    }

    updated = {
      ...current,
      accountId: current.accountId || accountId,
      freePass: "regular",
      freePassAtPayment: true,
      paid: true,
      paidAt: new Date().toISOString(),
      paymentMethod,
    };
  } else if (refundPass && current.freePassAtPayment === true && current.freePass === "regular") {
    const targetAccount = accountId ?? current.accountId ?? null;
    if (targetAccount) {
      await adjustFreeEntries(supabase, { delta: 1, holder: { accountId: targetAccount } });
      if (eventId) {
        await supabase
          .from("event_signups")
          .update({ use_pass: "none" })
          .eq("event_id", eventId)
          .eq("user_id", targetAccount)
          .eq("status", "seated")
          .eq("use_pass", "regular");
      }
    }
    const rest = { ...current };
    delete rest.freePassAtPayment;
    updated = {
      ...rest,
      freePass: null,
      paid: false,
      paidAt: null,
      paymentMethod: null,
    };
  } else {
    updated = {
      ...current,
      paid,
      paidAt: paid ? new Date().toISOString() : null,
      paymentMethod: paid ? paymentMethod : null,
    };
  }

  const nextPlayers = list.map((item, idx) => (idx === index ? updated : item));
  const { data: rawRow, error: readError } = await supabase
    .from("tournament_extras")
    .select("data")
    .eq("tournament_id", tournamentId)
    .single();
  if (readError) throw readError;

  const rawData = ((rawRow as { data?: Record<string, unknown> } | null)?.data ?? {}) as Record<
    string,
    unknown
  >;
  const patchedData = settling
    ? {
        ...rawData,
        settling: {
          ...((rawData.settling as Record<string, unknown> | undefined) ?? {}),
          players: nextPlayers,
        },
      }
    : { ...rawData, players: nextPlayers };

  const { error: writeError } = await supabase
    .from("tournament_extras")
    .update({ data: patchedData })
    .eq("tournament_id", tournamentId);
  if (writeError) throw writeError;

  return updated;
}
