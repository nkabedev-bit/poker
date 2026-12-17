import { NextResponse } from "next/server";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";
import { loadCurrentTournamentContext } from "@/lib/client-bot/server";
import { getPersistedPlayerLabel } from "@/lib/player-labels";
import { readFavoriteHand } from "@/lib/players/favorite-hand";
import { avatarPhotos } from "@/lib/players/photo";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { readLastNicknameChange, recentFormerNickname } from "@/lib/players/nickname-change";
import { buildPlayerStats, readPlayerGames } from "@/lib/players/profile";
import { countGamesByNickname } from "@/lib/players/games-played";
import { resolvePlayerTier } from "@/lib/players/tier";
import { mergeMedalCounts } from "@/lib/client/medals";
import { countMedalsFromResults, readArchiveMedals } from "@/lib/players/medal-counts";

export const dynamic = "force-dynamic";

const GAMES_SHOWN = 40;
const ACCOUNT_COLUMNS = "id, telegram_id, display_name, avatar_url, avatar_thumb_url, medals";

type Account = {
  avatar_thumb_url: string | null;
  avatar_url: string | null;
  display_name: string | null;
  id: string;
  medals: Record<string, unknown> | null;
  telegram_id: number | null;
};

/**
 * The player who went by this nickname until they changed it. A link to the old one —
 * from a rating or a list of holders the phone fetched a moment before — still opens
 * their profile. Null as well while the journal of changes is not there yet.
 */
async function readFormerOwner(
  supabase: Awaited<ReturnType<typeof requireClientTmaAuth>>["supabase"],
  key: string,
): Promise<Account | null> {
  if (!supabase) return null;

  const { data: changes, error } = await supabase
    .from("nickname_changes")
    .select("user_id")
    .eq("old_key", key)
    .order("changed_at", { ascending: false })
    .limit(1);

  const userId = (changes?.[0] as { user_id?: string } | undefined)?.user_id;
  if (error || !userId) return null;

  const { data } = await supabase
    .from("client_bot_users")
    .select(ACCOUNT_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  return (data as Account | null) ?? null;
}

/**
 * Another player's profile, as the club shows it to the room: what they have played,
 * what they have won, and the medals and achievements that came out of it.
 *
 * Everything here is already public inside the club — it is on the board in the hall
 * and in the rating table. Nothing personal from the questionnaire is served.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const key = buildNicknameKey(decodeURIComponent((await params).key));
  if (!key) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // The account behind the nickname, when there is one: it carries the avatar and the
  // medals. A player who has only ever been added by hand has neither.
  const { data: account } = await auth.supabase
    .from("client_bot_users")
    .select(ACCOUNT_COLUMNS)
    .eq("nickname_key", key)
    .maybeSingle();

  const record = (account as Account | null) ?? (await readFormerOwner(auth.supabase, key));

  // Failing that, the nickname as the results themselves spell it.
  const { data: named } = await auth.supabase
    .from("tournament_results")
    .select("player_name")
    .eq("player_key", key)
    .order("started_at", { ascending: false })
    .limit(1);

  const nickname =
    record?.display_name ??
    (named?.[0] as { player_name?: string } | undefined)?.player_name ??
    "";

  if (!nickname) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const played = await readPlayerGames(auth.supabase, {
    nickname,
    telegramId: record?.telegram_id ?? null,
  });

  if (played.length === 0 && !record) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const stats = await buildPlayerStats(auth.supabase, played, {
    accountId: record?.id ?? null,
    nickname,
    telegramId: record?.telegram_id ?? null,
  });
  const [labels, games, medalsFromResults, archiveMedals, hand, lastNicknameChange] = await Promise.all([
    loadCurrentTournamentContext(auth.supabase).then((context) => context?.extras.playerLabels),
    countGamesByNickname(auth.supabase, [nickname]),
    // The club's own record of what this player won before any of it was stored is on
    // the account; the first places the results account for are counted here.
    countMedalsFromResults(auth.supabase, {
      nickname,
      telegramId: record?.telegram_id ?? null,
    }),
    // Турниры, которых клуб больше не проводит: их медали не из игр, а из колонки.
    readArchiveMedals(auth.supabase, record?.id ?? null),
    // A player the desk only ever typed in has no account to pick one on.
    record ? readFavoriteHand(auth.supabase, record.id) : Promise.resolve(null),
    record ? readLastNicknameChange(auth.supabase, record.id) : Promise.resolve(null),
  ]);

  return NextResponse.json({
    player: {
      ...avatarPhotos(record),
      games: played.slice(0, GAMES_SHOWN).map((game) => ({
        knockouts: game.knockouts,
        place: game.place,
        startedAt: game.startedAt,
      })),
      archiveMedals,
      // For a while after a change the room still knows the player by the old nickname.
      formerName: recentFormerNickname(lastNicknameChange),
      hand,
      isMe: record?.id === auth.user.id,
      medals: mergeMedalCounts(
        record?.medals as Record<string, unknown> | null,
        medalsFromResults,
      ),
      name: nickname,
      stats,
      tier: resolvePlayerTier({
        games: games.get(key) ?? stats.games,
        label: getPersistedPlayerLabel(labels, nickname),
      }),
    },
  });
}
