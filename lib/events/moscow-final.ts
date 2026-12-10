import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getClientBot } from "@/lib/client-bot/broadcast";
import { STATUS_PRICE, statusCovers } from "@/lib/finance/status-prices";
import { getPersistedPlayerLabel, readStoredPlayerLabels } from "@/lib/player-labels";
import { countPlayerGames } from "@/lib/players/games-played";
import { resolvePlayerTier } from "@/lib/players/tier";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { computeSeasonStandings, listSeasons, readSeasonSnapshot } from "@/lib/seasons/store";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { createBot } from "@/lib/telegram/bot-client";

export const MOSCOW_QUALIFIER_SOURCE = "ef0a524c-818c-4c66-a897-2aae4fdcaf6b";
export const MOSCOW_QUALIFIER_FINAL = "6442563d-727a-47c1-8cad-67375b49579f";
const SEASON_ID = "3f3285e9-c7da-483f-9526-a2573965fc33";
const HEAD_ADMIN = 384428007;
const REPORT_AT = Date.parse("2026-12-11T12:00:00+03:00");
const OPEN_AT = Date.parse("2026-12-10T19:00:00+03:00");
const END_AT = Date.parse("2026-12-11T19:00:00+03:00");
const ORIGIN = "https://pokerptz.ru";

type Account = { id: string; telegram_id: number | null; chat_id: number | null; nickname_key: string | null };
type Invitee = {
  rank: number;
  player_name: string;
  price: number;
  delivered_price: number | null;
  answer: "pending" | "yes" | "no" | "removed";
  chat_id: number | null;
};

type ReportInvitee = Pick<Invitee, "rank" | "player_name" | "answer"> & {
  delivery_failed: boolean;
};

const reportSections = [
  { answer: "yes", title: "Подтвердили участие" },
  { answer: "no", title: "Отказались" },
  { answer: "pending", title: "Ещё не ответили" },
] as const;

export function formatQualifierReport(invitees: ReportInvitee[]) {
  const sections = reportSections.map(({ answer, title }) => {
    const players = invitees.filter((invitee) => invitee.answer === answer);
    const lines = players.map(({ rank, player_name, delivery_failed }) => {
      const note = answer === "pending" && delivery_failed ? " (приглашение не доставлено)" : "";
      return `№${rank} ${player_name}${note}`;
    });
    return [`${title} (${players.length})`, ...lines].join("\n");
  });
  return ["Финал отбора в Москву · Сводка на 12:00", ...sections].join("\n\n");
}

export function qualifierQuestion(rank: number, price: number) {
  return `В пятницу пройдет финал отбора в Москву. Вы занимаете ${rank} место и входной билет для вас составляет ${price} рублей. Укажите, пожалуйста, сможете ли вы участвовать в сегодняшней игре?`;
}

export function parseQualifierAnswer(data: string | undefined) {
  const match = /^moscow-final:([1-9]\d{0,5}):(yes|no)$/.exec(data ?? "");
  return match ? { accept: match[2] === "yes", rank: Number(match[1]) } : null;
}

function adminBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Admin bot is unavailable");
  return createBot(token);
}

async function seedFromResults(supabase: SupabaseClient) {
  const { data: result, error: resultError } = await supabase.from("tournament_results")
    .select("id").eq("event_id", MOSCOW_QUALIFIER_SOURCE)
    .eq("source", "app").eq("counts_for_rating", true)
    .gte("started_at", "2026-12-10T00:00:00+03:00")
    .lt("started_at", "2026-12-11T00:00:00+03:00").limit(1).maybeSingle();
  if (resultError) throw resultError;
  if (!result) return false;

  const season = (await listSeasons(supabase)).find((candidate) =>
    candidate.id === SEASON_ID && candidate.parallel && candidate.title === "Чемпионат России");
  if (!season) throw new Error("Чемпионат России: parallel season not found");

  const [standings, accounts, labels] = await Promise.all([
    season.status === "open" ? computeSeasonStandings(supabase, season) : readSeasonSnapshot(supabase, season.id),
    readAllPages<Account>((from, to) => supabase.from("client_bot_users")
      .select("id,telegram_id,chat_id,nickname_key").order("id").range(from, to)),
    readStoredPlayerLabels(supabase),
  ]);
  if (standings.length === 0) throw new Error("Чемпионат России: empty standings");
  const byTelegram = new Map(accounts.filter((a) => a.telegram_id != null).map((a) => [Number(a.telegram_id), a]));
  const byName = Map.groupBy(accounts, (a) => a.nickname_key);
  const used = new Set<string>();
  const ranking = standings.map((standing) => {
    const matches = byName.get(buildNicknameKey(standing.playerName));
    const account = standing.telegramId
      ? byTelegram.get(standing.telegramId)
      : matches?.length === 1 ? matches[0] : undefined;
    const owner = account && !used.has(account.id) ? account : null;
    if (owner) used.add(owner.id);
    return {
      rank: standing.place,
      player_name: standing.playerName,
      user_id: owner?.id ?? null,
      telegram_id: owner?.telegram_id ?? null,
      chat_id: owner?.chat_id ?? null,
      status_entry_cap: null as number | null,
    };
  });

  // Snapshot the normal entry discount for every candidate, including the reserve.
  for (let offset = 0; offset < ranking.length; offset += 20) {
    await Promise.all(ranking.slice(offset, offset + 20).map(async (player) => {
      const games = await countPlayerGames(supabase, {
        nickname: player.player_name, telegramId: player.telegram_id,
      });
      const tier = resolvePlayerTier({ games, label: getPersistedPlayerLabel(labels, player.player_name) });
      if (statusCovers(tier, "entry")) player.status_entry_cap = STATUS_PRICE;
    }));
  }

  const { error } = await supabase.rpc("seed_qualifier_invites", { p_event: MOSCOW_QUALIFIER_FINAL, p_rankings: ranking });
  if (error) throw error;
  return true;
}

async function sendInvitation(supabase: SupabaseClient, invite: Invitee, now: Date) {
  const stamp = now.toISOString();
  const expiredClaim = new Date(now.getTime() - 3 * 60_000).toISOString();
  const { data: claimed, error } = await supabase.from("qualifier_invitees")
    .update({ delivery_claimed_at: stamp }).eq("event_id", MOSCOW_QUALIFIER_FINAL).eq("rank", invite.rank)
    .eq("price", invite.price).eq("answer", invite.answer).eq("delivery_failed", false)
    .or(`delivery_claimed_at.is.null,delivery_claimed_at.lt.${expiredClaim}`)
    .or(`delivered_price.is.null,delivered_price.neq.${invite.price}`).select("rank").maybeSingle();
  if (error) throw error;
  if (!claimed) return;

  const bot = getClientBot();
  if (!bot) throw new Error("Client bot is unavailable");

  let failed = false;
  try {
    if (!invite.chat_id) {
      failed = true;
    } else if (invite.answer === "yes") {
      await bot.api.sendMessage(invite.chat_id, `Ваш входной билет на финал отбора в Москву стоит ${invite.price} рублей. Участие подтверждено.`);
    } else {
      await bot.api.sendMessage(invite.chat_id, qualifierQuestion(invite.rank, invite.price), {
        reply_markup: { inline_keyboard: [[
          { text: "да", callback_data: `moscow-final:${invite.rank}:yes` },
          { text: "нет", callback_data: `moscow-final:${invite.rank}:no` },
        ]] },
      });
    }
  } catch (error) {
    // Network and rate-limit failures can be retried on the next tick.
    const code = error && typeof error === "object" && "error_code" in error ? error.error_code : null;
    if (code !== 403 && code !== 400) throw error;
    failed = true;
  }

  if (failed) {
    await adminBot().api.sendMessage(HEAD_ADMIN, `Финал отбора в Москву. Приглашение не доставлено: №${invite.rank} ${invite.player_name}. Место остаётся в резерве за игроком.`);
  }
  const { error: saveError } = await supabase.from("qualifier_invitees")
    .update({ delivery_claimed_at: null, delivery_failed: failed, ...(failed ? {} : { delivered_price: invite.price }) })
    .eq("event_id", MOSCOW_QUALIFIER_FINAL).eq("rank", invite.rank)
    .eq("price", invite.price).eq("delivery_claimed_at", stamp);
  if (saveError) throw saveError;
}

async function notifyAdminAnswers(supabase: SupabaseClient, now: Date) {
  const stamp = now.toISOString();
  const cutoff = new Date(now.getTime() - 3 * 60_000).toISOString();
  const { data: answers, error } = await supabase.from("qualifier_invitees")
    .update({ admin_answer_claimed_at: stamp }).eq("event_id", MOSCOW_QUALIFIER_FINAL)
    .in("answer", ["yes", "no"]).is("admin_answer_sent_at", null)
    .or(`admin_answer_claimed_at.is.null,admin_answer_claimed_at.lt.${cutoff}`)
    .select("rank,player_name,answer");
  if (error) throw error;
  if (!answers?.length) return;
  await Promise.all(answers.map(async (answer) => {
    await adminBot().api.sendMessage(HEAD_ADMIN, `Финал отбора в Москву. №${answer.rank} ${answer.player_name}: ${answer.answer === "yes" ? "да, будет" : "нет, не сможет прийти"}.`);
    const { error: saveError } = await supabase.from("qualifier_invitees")
      .update({ admin_answer_sent_at: stamp }).eq("event_id", MOSCOW_QUALIFIER_FINAL)
      .eq("rank", answer.rank).eq("admin_answer_claimed_at", stamp);
    if (saveError) throw saveError;
  }));
}

async function reportQualifierResponses(supabase: SupabaseClient, now: Date) {
  if (now.getTime() < REPORT_AT) return;
  const stamp = now.toISOString();
  const cutoff = new Date(now.getTime() - 3 * 60_000).toISOString();
  const { data: claimed, error } = await supabase.from("qualifier_campaigns")
    .update({ report_claimed_at: stamp }).eq("event_id", MOSCOW_QUALIFIER_FINAL).is("reported_at", null)
    .or(`report_claimed_at.is.null,report_claimed_at.lt.${cutoff}`).select("event_id").maybeSingle();
  if (error) throw error;
  if (!claimed) return;
  const { data: invitees, error: inviteError } = await supabase.from("qualifier_invitees")
    .select("player_name,rank,answer,delivery_failed").eq("event_id", MOSCOW_QUALIFIER_FINAL)
    .in("answer", reportSections.map(({ answer }) => answer))
    .not("price", "is", null).order("rank");
  if (inviteError) throw inviteError;
  await adminBot().api.sendMessage(HEAD_ADMIN, formatQualifierReport(invitees ?? []));
  const { error: saveError } = await supabase.from("qualifier_campaigns").update({ reported_at: stamp })
    .eq("event_id", MOSCOW_QUALIFIER_FINAL).eq("report_claimed_at", stamp);
  if (saveError) throw saveError;
}

export async function dispatchMoscowInvitations(supabase: SupabaseClient, now = new Date()) {
  if (now.getTime() < OPEN_AT || now.getTime() >= END_AT) return;
  const { data: campaign, error } = await supabase.from("qualifier_campaigns").select("event_id")
    .eq("event_id", MOSCOW_QUALIFIER_FINAL).maybeSingle();
  if (error) throw error;
  if (!campaign && !(await seedFromResults(supabase))) return;

  const { data: rows, error: readError } = await supabase.from("qualifier_invitees")
    .select("rank,player_name,price,delivered_price,answer,chat_id")
    .eq("event_id", MOSCOW_QUALIFIER_FINAL).not("price", "is", null)
    .in("answer", ["pending", "yes"]).eq("delivery_failed", false).order("rank");
  if (readError) throw readError;
  const invitations = (rows as Invitee[]).filter((invite) => invite.price !== invite.delivered_price);
  const tasks = await Promise.allSettled([
    ...invitations.map((invite) => sendInvitation(supabase, invite, now)),
    notifyAdminAnswers(supabase, now),
    reportQualifierResponses(supabase, now),
  ]);
  const failed = tasks.find((task) => task.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
}

export async function saveQualifierAnswer(supabase: SupabaseClient, rank: number, telegramId: number, accept: boolean) {
  const { data, error } = await supabase.rpc("answer_qualifier_invite", {
    p_event: MOSCOW_QUALIFIER_FINAL, p_rank: rank, p_telegram: telegramId, p_accept: accept,
  });
  if (error) throw error;
  return data as "yes" | "no" | "invalid" | "closed";
}

export function qualifierPosterButton() {
  return { inline_keyboard: [[{ text: "Открыть афишу", url: `${ORIGIN}/client/events/${MOSCOW_QUALIFIER_FINAL}` }]] };
}
