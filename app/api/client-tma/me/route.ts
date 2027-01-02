import { NextResponse } from "next/server";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";
import { loadCurrentTournamentContext } from "@/lib/client-bot/server";
import { readLateEntryWindows } from "@/lib/events/late-entry-store";
import { getUserSignupsWithEvents } from "@/lib/events/store";
import { isUpcomingEvent } from "@/lib/events/types";
import { loadEntryDiscounts, loadPassHolds } from "@/lib/free-entries/holds";
import { loadActivePasses, summarizeFreePasses } from "@/lib/free-entries/passes";
import { getPersistedPlayerLabel } from "@/lib/player-labels";
import { countMedalsFromResults, readArchiveMedals } from "@/lib/players/medal-counts";
import { readFavoriteHand } from "@/lib/players/favorite-hand";
import { avatarPhotos } from "@/lib/players/photo";
import { readNotificationsConsent } from "@/lib/client-bot/notifications-consent";
import { readPlayerPlate } from "@/lib/players/plate-store";
import { listHonorPlates } from "@/lib/players/plate-honors";
import { isWheelPlateForm } from "@/lib/players/plates";
import { readLudoplateExpirations } from "@/lib/battle-pass/ludoplate";
import { nextNicknameChangeAt, readLastNicknameChange } from "@/lib/players/nickname-change";
import { isSameTelegramAccount } from "@/lib/players/same-account";
import { resolvePlayerTier } from "@/lib/players/tier";
import { buildPlayerStats, readPlayerGames } from "@/lib/players/profile";
import { mergeMedalCounts } from "@/lib/client/medals";

export const dynamic = "force-dynamic";

type AchievementStatsRow = {
  best_miss_streak: number | string | null;
  best_top9_streak: number | string | null;
  best_tournament_bounty: number | string | null;
  last_place_count: number | string | null;
  medals: Record<string, unknown> | null;
  top3_count: number | string | null;
  wins_count: number | string | null;
};

// The achievement counters live in columns added after the mini-app shipped. They are read
// apart from the auth query on purpose: if the migration is not applied yet the select
// fails, and the profile must still open — with those counters at zero — instead of
// locking every player out.
async function readAchievementStats(
  supabase: Awaited<ReturnType<typeof requireClientTmaAuth>>["supabase"],
  accountId: string,
): Promise<AchievementStatsRow | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from("client_bot_users")
    .select(
      "top3_count, wins_count, last_place_count, best_tournament_bounty, best_top9_streak, best_miss_streak, medals",
    )
    .eq("id", accountId)
    .maybeSingle();

  if (error) {
    console.warn("Achievement stats columns are unavailable", error.message);
    return null;
  }

  return (data as AchievementStatsRow | null) ?? null;
}

export async function GET(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const context = await loadCurrentTournamentContext(auth.supabase);
  const tablesCount = context
    ? Math.max(1, Math.floor(context.extras.settings.tablesCount))
    : 0;

  // Matched by account first: two web players both carry a null Telegram id, and
  // comparing those would have shown one of them the other's table and number.
  const player = context?.extras.players.find((item) =>
    item.accountId
      ? item.accountId === auth.user.id
      : isSameTelegramAccount(auth.user.telegram_id, item.telegramId),
  );

  const [achievementStats, favoriteHand, lastNicknameChange, plate, notificationsConsent, expirations] =
    await Promise.all([
      readAchievementStats(auth.supabase, auth.user.id),
      readFavoriteHand(auth.supabase, auth.user.id),
      readLastNicknameChange(auth.supabase, auth.user.id),
      readPlayerPlate(auth.supabase, auth.user.id),
      // A player who signed in on the web has no chat for the bot to write to.
      auth.user.telegram_id === null
        ? Promise.resolve(null)
        : readNotificationsConsent(auth.supabase, auth.user.id),
      readLudoplateExpirations(auth.supabase, [auth.user.id]),
    ]);

  const now = new Date();
  const ludoplateExpiry = expirations.get(auth.user.id);
  const honorPlates = listHonorPlates(auth.user.id, ludoplateExpiry);

  // Counted from the games themselves: correcting a result in the admin corrects the
  // profile and its achievements with it, which separate counters could never do.
  const played = await readPlayerGames(auth.supabase, {
    nickname: auth.user.display_name ?? "",
    telegramId: auth.user.telegram_id,
  });
  const { lastPlace, ...stats } = await buildPlayerStats(auth.supabase, played, {
    accountId: auth.user.id,
    nickname: auth.user.display_name ?? "",
    telegramId: auth.user.telegram_id,
  });

  // The club's own label wins over the count, which is how a champion is crowned.
  const tier = resolvePlayerTier({
    games: stats.games,
    label: getPersistedPlayerLabel(context?.extras.playerLabels, auth.user.display_name),
  });

  // What the club recorded before any of this was counted, plus every first place the
  // results themselves know about.
  const medals = mergeMedalCounts(
    achievementStats?.medals,
    await countMedalsFromResults(auth.supabase, {
      nickname: auth.user.display_name ?? "",
      telegramId: auth.user.telegram_id,
    }),
  );

  // Турниры, которых клуб больше не проводит: считать их из игр нечем, и они живут
  // своей колонкой — на экране идут отдельной секцией под действующими.
  const archiveMedals = await readArchiveMedals(auth.supabase, auth.user.id);

  const [history, passHolds, activePasses, discounts] = await Promise.all([
    getUserSignupsWithEvents(auth.supabase, auth.user.id),
    loadPassHolds(auth.supabase, auth.user, now),
    loadActivePasses(auth.supabase, auth.user, now),
    auth.user.entry_discounts ? loadEntryDiscounts(auth.supabase, auth.user, now) : null,
  ]);
  const lateEntryWindows = await readLateEntryWindows(auth.supabase, history.map(({ event }) => event));
  const [active, past] = history.reduce<[typeof history, typeof history]>(
    (split, item) => {
      split[isUpcomingEvent(item.event, now, lateEntryWindows[item.event.id] ?? null) ? 0 : 1].push(item);
      return split;
    },
    [[], []],
  );

  const byStartDate = (a: (typeof history)[number], b: (typeof history)[number]) =>
    new Date(a.event.startsAt).getTime() - new Date(b.event.startsAt).getTime();

  return NextResponse.json({
    // A photo the player uploaded themselves, which the profile shows over Telegram's.
    avatarIsCustom: Boolean(auth.user.avatar_is_custom),
    // Stored copy of the Telegram photo, used when the mini-app was opened without one.
    ...avatarPhotos(auth.user),
    // Entries the club gave the player: one covers the ticket of a single tournament,
    // never a re-entry or an add-on. A pass already promised to a game still ahead is
    // counted out of what is left and listed with that game.
    freeEntries: { ...summarizeFreePasses({ holds: passHolds, now, passes: activePasses }), ...discounts },
    // The club nickname is what the player is known by at the table, so it wins over
    // whatever Telegram calls them.
    displayName: auth.user.display_name,
    // The two cards drawn on the player's avatar ("QsTs"); null until they pick them.
    favoriteHand,
    // The plate picked for the hall's screen; null for the plate of the player's tier.
    plate: isWheelPlateForm(plate?.form) && !honorPlates.includes(plate.form) ? null : plate,
    // Plates the club gave this player by name, which nobody else is shown.
    honorPlates,
    ludoplateExpiresAt: ludoplateExpiry ?? null,
    // When the nickname may be changed again; null when it may be changed now.
    nicknameChangeAvailableAt: nextNicknameChangeAt(lastNicknameChange, now),
    // Whether the bot sends the player the club's broadcasts; null when there is no
    // bot chat to send them to, or the answer could not be read — the switch is hidden.
    botNotifications: notificationsConsent,
    history: {
      active: active.sort(byStartDate),
      past: past.sort((a, b) => byStartDate(b, a)),
    },
    profileSubmitted: Boolean(auth.user.profile_submitted_at),
    registered: player
      ? {
          registrationNumber: player.registrationNumber ?? null,
          table: player.table ?? null,
          name: player.name,
        }
      : null,
    // Every counter here is derived from the stored results, so correcting a game in the
    // admin corrects the achievements with it — and games played before any of this
    // existed count too, because the club's old sheets were imported into the same table.
    stats: {
      bestAttendanceStreak: stats.bestAttendanceStreak,
      bestChipLeadBreakStreak: stats.bestChipLeadBreakStreak,
      bestFinalsInWeek: stats.bestFinalsInWeek,
      bestMissStreak: stats.bestMissStreak,
      bestTop9Streak: stats.bestTop9Streak,
      bestTopTenSeasonStreak: stats.bestTopTenSeasonStreak,
      bestTournamentBounty: stats.bestTournamentBounty,
      bestWinStreak: stats.bestWinStreak,
      chipLeadTournaments: stats.chipLeadTournaments,
      cleanPodiums: stats.cleanPodiums,
      cleanWins: stats.cleanWins,
      comebackWins: stats.comebackWins,
      eliminations: stats.eliminations,
      firstSeated: stats.firstSeated,
      games: stats.games,
      invitedFinalists: stats.invitedFinalists,
      invitedPlayers: stats.invitedPlayers,
      invitedRegulars: stats.invitedRegulars,
      knockoutGames: stats.knockoutGames,
      lastPlace,
      podiumPlaces: stats.podiumPlaces,
      reentryWins: stats.reentryWins,
      top9: stats.top9,
      top3: stats.top3,
      wins: stats.wins,
    },
    // One counter per tournament type the player has won; the medals screen reads it.
    medals,
    // The same, for the tournaments the club has stopped running.
    archiveMedals,
    tier,
    tablesCount,
    username: auth.user.username,
  });
}
