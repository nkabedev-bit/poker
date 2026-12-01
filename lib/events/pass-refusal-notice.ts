import "server-only";

import { canRegisterForEvent } from "@/lib/events/late-entry-store";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { InlineKeyboardMarkup } from "grammy/types";
import { getClientBot, sendToChats } from "@/lib/client-bot/broadcast";
import { getEvent, getUserSignups } from "@/lib/events/store";
import { type TournamentEvent } from "@/lib/events/types";
import { announceWaitlistOffer, offerFreedSeats } from "@/lib/events/waitlist-offers";

/**
 * A side event that takes no free pass, after some players had already written theirs
 * down for it.
 *
 * Each of them has the pass taken off the sign-up — the seat stays theirs, now paid at
 * the door, and the pass goes back to the account — and is asked once in the bot whether
 * to keep the seat. "Да" keeps it; "Нет" gives it back and the seat goes down the queue.
 * Saying nothing keeps the paid seat.
 *
 * Kept in code rather than in the database: it is a one-off for one evening, and once
 * that evening has passed the entry does nothing and can go.
 */
export type PassRefusalNotice = { eventId: string; text: string };

const PASS_REFUSAL_NOTICES: readonly PassRefusalNotice[] = [
  {
    // AUTUMN GRAND FINAL (side-event), 28 November 2026, 2 500 ₽.
    eventId: "f19ed0c0-7f36-49a9-a57e-d3129aa5b7a8",
    text:
      "Извините, но записаться на субботнее событие по проходке нельзя. " +
      "Напоминаем, стоимость 2500 рублей, оставить ли запись за вами?",
  },
];

export function findPassRefusalNotice(eventId: string): PassRefusalNotice | null {
  return PASS_REFUSAL_NOTICES.find((notice) => notice.eventId === eventId) ?? null;
}

/** What the two buttons send back: passrefusal:yes:<event id>. */
const PASS_REFUSAL_PREFIX = "passrefusal";

export type PassRefusalAnswer = { accept: boolean; eventId: string };

export function buildPassRefusalKeyboard(eventId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[
      { callback_data: `${PASS_REFUSAL_PREFIX}:yes:${eventId}`, text: "Да" },
      { callback_data: `${PASS_REFUSAL_PREFIX}:no:${eventId}`, text: "Нет" },
    ]],
  };
}

/** Null for any other button, so the rest keep their own path. */
export function parsePassRefusalCallback(data: string | undefined): PassRefusalAnswer | null {
  const match = /^passrefusal:(yes|no):([\w-]{1,64})$/.exec(data ?? "");
  if (!match) return null;

  return { accept: match[1] === "yes", eventId: match[2] };
}

export type PassRefusalOutcome =
  | { kind: "closed" }
  | { kind: "kept" }
  | { kind: "no_signup" }
  | { kind: "released" };

function outcomeLine(outcome: PassRefusalOutcome) {
  switch (outcome.kind) {
    case "closed":
      return "Запись на это событие уже закрыта — ответ ничего не меняет.";
    case "kept":
      return "✅ Запись остаётся за вами, оплата на месте. Ждём вас!";
    case "no_signup":
      return "Вашей записи на это событие уже нет.";
    case "released":
      return "Хорошо, запись отменили. Проходка осталась на вашем аккаунте — её можно использовать на другой игре.";
  }
}

/**
 * What the question turns into once answered: the notice stays for reference, the
 * buttons go, and the player reads what came of their tap.
 */
export function passRefusalAnswerText(notice: PassRefusalNotice, outcome: PassRefusalOutcome) {
  return `${notice.text}\n\n${outcomeLine(outcome)}`;
}

type Recipient = { chatId: number | null; name: string; userId: string };

/** Everyone holding a seat at the game on a pass, not yet sat down. */
async function listPassHolders(supabase: SupabaseClient, eventId: string): Promise<Recipient[]> {
  // `!user_id` is the account the sign-up belongs to, not either half of a pair.
  const { data, error } = await supabase
    .from("event_signups")
    .select("user_id, client_bot_users!user_id(chat_id, display_name)")
    .eq("event_id", eventId)
    .eq("status", "signed_up")
    .neq("use_pass", "none");

  if (error) throw error;

  return (data ?? []).map((row) => {
    const record = row as { client_bot_users?: unknown; user_id: string };
    const embedded = record.client_bot_users;
    const account = (Array.isArray(embedded) ? embedded[0] : embedded) as
      | { chat_id?: unknown; display_name?: string | null }
      | undefined;
    const chatId = Number(account?.chat_id);

    return {
      chatId: Number.isFinite(chatId) && chatId !== 0 ? chatId : null,
      name: account?.display_name ?? record.user_id,
      userId: record.user_id,
    };
  });
}

/**
 * Takes the pass off one sign-up. False when there was none left to take — the player
 * let it go themselves, or the seat is gone — so nobody is asked about a pass they no
 * longer hold.
 */
async function takePassOff(supabase: SupabaseClient, eventId: string, userId: string) {
  const { data, error } = await supabase
    .from("event_signups")
    .update({ use_pass: "none" })
    .eq("event_id", eventId)
    .eq("user_id", userId)
    .eq("status", "signed_up")
    .neq("use_pass", "none")
    .select("user_id");

  if (error) throw error;

  return (data ?? []).length > 0;
}

export type PassRefusalSendReport = {
  failed: number;
  noChat: string[];
  recipients: string[];
  sent: number;
};

/**
 * Takes the pass off every sign-up to the game that holds one, and asks each of those
 * players whether to keep the seat.
 *
 * A dry run only reads who would be asked, and touches nothing. Players who refused the
 * club's broadcasts are asked too: this is about a seat they hold, not news. The pass
 * comes off first, so a run repeated after it finds nobody left and asks nobody twice.
 */
export async function sendPassRefusalNotice(
  supabase: SupabaseClient,
  eventId: string,
  { dryRun }: { dryRun: boolean },
): Promise<PassRefusalSendReport> {
  const notice = findPassRefusalNotice(eventId);
  if (!notice) throw new Error(`No pass refusal notice is set for event ${eventId}`);

  const holders = await listPassHolders(supabase, eventId);
  const report = {
    failed: 0,
    noChat: holders.filter((holder) => holder.chatId === null).map((holder) => holder.name),
    recipients: holders.filter((holder) => holder.chatId !== null).map((holder) => holder.name),
    sent: 0,
  };
  if (dryRun) return report;

  const bot = getClientBot();
  if (!bot) throw new Error("CLIENT_TELEGRAM_BOT_TOKEN is not configured");

  const asked: number[] = [];
  for (const holder of holders) {
    // A web player with no chat loses the pass all the same: the rule is the game's,
    // and the app says so on the poster.
    if ((await takePassOff(supabase, eventId, holder.userId)) && holder.chatId !== null) {
      asked.push(holder.chatId);
    }
  }

  const keyboard = buildPassRefusalKeyboard(eventId);
  const { failed, sent } = await sendToChats(asked, (chatId) =>
    bot.api.sendMessage(chatId, notice.text, { reply_markup: keyboard }),
  );

  return { ...report, failed, sent };
}

/**
 * Hands any seat that just came free to the head of the queue.
 *
 * Never throws: the answer that freed the seat already stands, and a queue that failed
 * to move is moved on by the next cancellation or the cron.
 */
async function passSeatsDownTheQueue(supabase: SupabaseClient, event: TournamentEvent) {
  try {
    const offers = await offerFreedSeats(supabase, event);
    for (const offer of offers) {
      await announceWaitlistOffer(supabase, event, offer);
    }
  } catch (error) {
    console.error("Could not pass the freed seat down the queue", { eventId: event.id, error });
  }
}

/**
 * What a tap on "Да" or "Нет" under the notice does, read against the player's sign-up
 * as it stands at the tap. Null when the game has no notice at all.
 */
export async function answerPassRefusalNotice(
  supabase: SupabaseClient,
  { answer, telegramId }: { answer: PassRefusalAnswer; telegramId: number },
  now: Date = new Date(),
): Promise<PassRefusalOutcome | null> {
  if (!findPassRefusalNotice(answer.eventId)) return null;

  const { data, error } = await supabase
    .from("client_bot_users")
    .select("id")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (error) throw error;

  const account = data as { id: string } | null;
  if (!account) return { kind: "no_signup" };

  const [event, signups] = await Promise.all([
    getEvent(supabase, answer.eventId),
    getUserSignups(supabase, account.id),
  ]);
  const signup = signups.find((row) => row.eventId === answer.eventId);

  if (!event || !signup) return { kind: "no_signup" };
  if (!(await canRegisterForEvent(supabase, event, now))) return { kind: "closed" };
  // Only a regular ticket ever carried a pass. A seat already sat down at, given away or
  // cancelled has nothing left to keep or give back.
  if (signup.status !== "signed_up" || signup.ticketType !== "regular") {
    return { kind: "no_signup" };
  }

  if (answer.accept) {
    // The pass is off already; this only makes sure, should the player have put it back.
    await takePassOff(supabase, event.id, account.id);
    return { kind: "kept" };
  }

  const { error: cancelError } = await supabase
    .from("event_signups")
    .update({ status: "cancelled", use_pass: "none" })
    .eq("event_id", event.id)
    .eq("user_id", account.id)
    .eq("status", "signed_up");

  if (cancelError) throw cancelError;

  // Not written down as a late cancellation: the club changed the terms, not the player.
  await passSeatsDownTheQueue(supabase, event);

  return { kind: "released" };
}
