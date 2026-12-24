import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getClientBot } from "@/lib/client-bot/broadcast";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { computeSeasonStandings, listSeasons, readSeasonSnapshot } from "@/lib/seasons/store";
import { readAllPages } from "@/lib/supabase/read-all-pages";

const sourceEvent = "b3e6affd-78ea-4bda-9a10-67ea216a3384";
const finalEvent = "d2e69297-a64a-47d2-99b4-7b4cca9b0f94";
const decemberSeason = "92b183d8-83ea-4128-8d34-443c39898d03";
const saturday = "2026-12-26T00:00:00+03:00";
const sunday = "2026-12-27T00:00:00+03:00";
const monday = "2026-12-28T00:00:00+03:00";

export function isDecemberSaturday(start: Date) {
  return +start >= Date.parse(saturday) && +start < Date.parse(sunday);
}

export function parseDecemberAnswer(data?: string) {
  const match = /^dec26-final:([1-9]\d{0,5}):(yes|no)$/.exec(data ?? "");
  return match ? { rank: Number(match[1]), accept: match[2] === "yes" } : null;
}

export function decemberInvitation(rank: number) {
  const intro = rank <= 10
    ? "Вы входите в топ-10 рейтинга за декабрь, поэтому получаете приглашение"
    : `Вы занимаете ${rank}-е место в рейтинге за декабрь. Освободилось место, и мы приглашаем вас`;
  return {
    text: `${intro} на турнир в воскресенье с повышенной гарантией очков. Подскажите, будете ли вы участвовать?`,
    reply_markup: { inline_keyboard: [[
      { text: "Да", callback_data: `dec26-final:${rank}:yes` },
      { text: "Нет", callback_data: `dec26-final:${rank}:no` },
    ]] },
  };
}

type Account = { id: string; telegram_id: number | null; chat_id: number | null; nickname_key: string | null };

async function seed(db: SupabaseClient, eventId: string) {
  const { data, error } = await db.from("tournament_results").select("tournament_id,started_at")
    .eq("event_id", sourceEvent).eq("season_id", decemberSeason)
    .eq("source", "app").eq("counts_for_rating", true)
    .gte("started_at", saturday).lt("started_at", sunday).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return false;
  // Manual finish persists results before stopping the timer. Linked games
  // stop it first and only release their frozen roster after settlement.
  const timer = await db.from("timer_state").select("finished_at")
    .eq("tournament_id", data.tournament_id).eq("event_id", sourceEvent)
    .eq("status", "finished").gte("finished_at", data.started_at).maybeSingle();
  if (timer.error) throw timer.error;
  if (!timer.data) return false;
  if (data.tournament_id === sourceEvent) {
    const run = await db.from("game_runs").select("settled_at").eq("game_id", sourceEvent).maybeSingle();
    if (run.error) throw run.error;
    if (!run.data?.settled_at) return false;
  }
  const season = (await listSeasons(db)).find(s => s.id === decemberSeason && !s.parallel);
  if (!season) throw Error("Нет основного сезона для субботней игры");
  const [standings, accounts] = await Promise.all([
    season.status === "closed" ? readSeasonSnapshot(db, season.id) : computeSeasonStandings(db, season),
    readAllPages<Account>((from, to) => db.from("client_bot_users")
      .select("id,telegram_id,chat_id,nickname_key").order("id").range(from, to)),
  ]);
  const byTelegram = new Map(accounts.map(a => [Number(a.telegram_id), a]));
  const byName = Map.groupBy(accounts, a => a.nickname_key);
  const used = new Set<string>();
  const rows = standings.map(({ place, playerName, telegramId }) => {
    const matches = byName.get(buildNicknameKey(playerName));
    const account = telegramId ? byTelegram.get(Number(telegramId)) : matches?.length === 1 ? matches[0] : null;
    const owner = account && !used.has(account.id) ? account : null;
    if (owner) used.add(owner.id);
    return {
      rank: place, player_name: playerName, user_id: owner?.id ?? null,
      telegram_id: owner?.telegram_id ?? null, chat_id: owner?.chat_id ?? null,
    };
  });
  const result = await db.rpc("seed_december_invites", { p_event: eventId, p_rows: rows });
  if (result.error) throw result.error;
  return true;
}

async function dispatch(db: SupabaseClient, now: Date) {
  const stamp = now.toISOString();
  const { data: poster, error } = await db.from("tournament_events").select("id,starts_at")
    .eq("id", finalEvent).eq("is_published", true).eq("invite_only", true).eq("max_players", 10)
    .gte("starts_at", sunday).lt("starts_at", monday).maybeSingle();
  if (error) throw error;
  if (!poster || Date.parse(poster.starts_at) <= +now) return;
  const existing = await db.from("december_invites").select("event_id").limit(1).maybeSingle();
  if (existing.error) throw existing.error;
  if (!existing.data && !(await seed(db, poster.id))) return;

  const bot = getClientBot();
  if (!bot) throw Error("Client bot is unavailable");
  const cutoff = new Date(+now - 180_000).toISOString();
  const claimed = await db.from("december_invites").update({ claimed_at: stamp })
    .eq("event_id", poster.id).eq("state", "pending").eq("delivery_failed", false)
    .is("sent_at", null).or(`claimed_at.is.null,claimed_at.lt.${cutoff}`)
    .select("rank,chat_id,telegram_id");
  if (claimed.error) throw claimed.error;
  const results = await Promise.allSettled((claimed.data ?? []).map(async row => {
    const { text, reply_markup } = decemberInvitation(row.rank);
    // Some historical chat IDs point to groups. Always address the player privately.
    let failed = !(Number(row.telegram_id) > 0);
    if (!failed) {
      try {
        await bot.api.sendMessage(row.telegram_id, text, { reply_markup });
      } catch (err) {
        const code = (err as { error_code?: number })?.error_code;
        if (code !== 403 && code !== 400) throw err;
        failed = true;
      }
    }
    if (failed) console.error("December invitation undeliverable, seat held", row.rank);
    const saved = await db.from("december_invites")
      .update({ sent_at: failed ? null : stamp, delivery_failed: failed, claimed_at: null })
      .eq("rank", row.rank).eq("claimed_at", stamp);
    if (saved.error) throw saved.error;
  }));
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

export async function dispatchDecemberInvitations(db: SupabaseClient, now = new Date()) {
  if (+now < Date.parse(saturday) || +now >= Date.parse(monday)) return;
  try {
    await dispatch(db, now);
  } catch (error) {
    console.error("December invitations failed", error);
  }
}
