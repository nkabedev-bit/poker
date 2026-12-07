import "server-only";

import { type Bot, GrammyError } from "grammy";
import { createBot } from "@/lib/telegram/bot-client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/supabase/read-all-pages";

/**
 * How many chats a broadcast writes to at once. Telegram lets a bot send about thirty
 * messages a second to different chats; a batch of this size a second stays under it.
 */
const SEND_BATCH_SIZE = 25;
const SEND_BATCH_MS = 1000;

export function getClientBot(): Bot | null {
  const token = process.env.CLIENT_TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  return createBot(token);
}

/**
 * The questionnaire answer of a player who asked not to be told about upcoming games.
 * Matched by containment rather than by `->> <> 'false'`: a player who has not filled
 * the questionnaire in yet has no answer at all, has refused nothing, and a comparison
 * with a missing value would have quietly dropped them too.
 */
const NOTIFICATIONS_REFUSED = JSON.stringify({ notificationsConsent: false });

/**
 * Every chat a broadcast goes to — only the accounts the bot can actually write to. A
 * player who signed in on the web has no chat, and sending to nothing would have counted
 * every one of them as a failed delivery. A player who answered "no" to notifications in
 * the questionnaire is left out: broadcasts are exactly what that question asks about.
 * Read a page at a time: past a thousand subscribers a single request quietly left the
 * newest of them out.
 */
export async function readBroadcastChats(supabase: SupabaseClient): Promise<number[]> {
  const rows = await readAllPages<{ chat_id: number | string }>((from, to) =>
    supabase
      .from("client_bot_users")
      .select("chat_id")
      .not("chat_id", "is", null)
      .not("pending_profile_answers", "cs", NOTIFICATIONS_REFUSED)
      .order("created_at", { ascending: true })
      .order("id")
      .range(from, to),
  );

  return rows.map((row) => Number(row.chat_id));
}

const RECIPIENT_LOOKUP_CHUNK = 200;

/**
 * Chats for a hand-picked list of club accounts (targeted broadcast). Ignores the
 * general-announcements opt-out because the desk is writing to these players directly,
 * and skips accounts without a Telegram chat.
 */
export async function readBroadcastChatsByUserIds(
  supabase: SupabaseClient,
  userIds: string[],
): Promise<number[]> {
  const uniqueIds = Array.from(new Set(userIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return [];

  const chats = new Set<number>();
  for (let offset = 0; offset < uniqueIds.length; offset += RECIPIENT_LOOKUP_CHUNK) {
    const chunk = uniqueIds.slice(offset, offset + RECIPIENT_LOOKUP_CHUNK);
    const { data, error } = await supabase
      .from("client_bot_users")
      .select("chat_id")
      .in("id", chunk)
      .not("chat_id", "is", null);

    if (error) throw error;

    for (const row of (data ?? []) as Array<{ chat_id: number | string | null }>) {
      if (row.chat_id !== null && row.chat_id !== undefined) {
        chats.add(Number(row.chat_id));
      }
    }
  }

  return Array.from(chats);
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Once more after Telegram's "too many requests", as long as it asked us to wait. */
async function sendOrRetry(send: () => Promise<unknown>) {
  try {
    await send();
  } catch (error) {
    const retryAfter = error instanceof GrammyError ? error.parameters?.retry_after : undefined;
    if (!retryAfter) throw error;

    await wait(retryAfter * 1000);
    await send();
  }
}

/**
 * Hands `send` every chat, a batch a second rather than one at a time: one by one, a few
 * hundred subscribers took longer than the function is allowed to run, and a broadcast
 * cut off halfway left the rest without it and the admin without a count.
 */
export async function sendToChats(
  chats: number[],
  send: (chatId: number) => Promise<unknown>,
): Promise<{ failed: number; sent: number }> {
  let sent = 0;
  let failed = 0;

  for (let offset = 0; offset < chats.length; offset += SEND_BATCH_SIZE) {
    const startedAt = Date.now();
    const batch = chats.slice(offset, offset + SEND_BATCH_SIZE);
    const results = await Promise.allSettled(batch.map((chatId) => sendOrRetry(() => send(chatId))));

    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        sent += 1;
        return;
      }

      failed += 1;
      console.error("Client bot broadcast failed", { chatId: batch[index], error: result.reason });
    });

    const elapsed = Date.now() - startedAt;
    if (offset + SEND_BATCH_SIZE < chats.length && elapsed < SEND_BATCH_MS) {
      await wait(SEND_BATCH_MS - elapsed);
    }
  }

  return { failed, sent };
}

export async function sendTextToClientUsers(
  bot: Bot,
  supabase: SupabaseClient,
  message: string,
): Promise<{ sent: number; failed: number; total: number }> {
  const chats = await readBroadcastChats(supabase);
  const { failed, sent } = await sendToChats(chats, (chatId) =>
    bot.api.sendMessage(chatId, message),
  );

  return { failed, sent, total: chats.length };
}
