import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env";
import { readLinkToken } from "@/lib/auth/link-token";
import { getClientBot } from "@/lib/client-bot/broadcast";
import {
  buildPasswordReply,
  issueClientLoginPasswordForAccount,
} from "@/lib/client-bot/password-command";

export const dynamic = "force-dynamic";

const MAX_SENDS_PER_WINDOW = 5;
const SEND_WINDOW_MS = 5 * 60 * 1000;
const SEND_SWEEP_SIZE = 1000;

const recentSends = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(key: string, now: number) {
  const entry = recentSends.get(key);
  if (!entry || entry.resetAt <= now) return false;
  return entry.count >= MAX_SENDS_PER_WINDOW;
}

function recordSend(key: string, now: number) {
  if (recentSends.size >= SEND_SWEEP_SIZE) {
    for (const [k, entry] of recentSends) {
      if (entry.resetAt <= now) recentSends.delete(k);
    }
  }

  const entry = recentSends.get(key);
  if (!entry || entry.resetAt <= now) {
    recentSends.set(key, { count: 1, resetAt: now + SEND_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

/**
 * Sends a fresh personal login password directly to the player's Telegram bot chat when
 * they opened `/client/login?link=<token>` from the mini-app and chose password sign-in
 * instead of Yandex ID.
 */
export async function POST(request: Request) {
  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch {
    return NextResponse.json({ error: "Сервер не настроен" }, { status: 503 });
  }

  if (!env.SESSION_SECRET) {
    return NextResponse.json({ error: "Вход по паролю пока не настроен" }, { status: 503 });
  }

  const bot = getClientBot();
  if (!bot) {
    return NextResponse.json({ error: "Бот Telegram не настроен" }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as { link?: unknown };
  const linkToken = typeof body.link === "string" ? body.link.trim() : "";
  const accountId = readLinkToken(linkToken, env.SESSION_SECRET);

  if (!accountId) {
    return NextResponse.json(
      { error: "Ссылка устарела. Получите пароль в боте командой /password." },
      { status: 401 },
    );
  }

  const now = Date.now();
  if (isRateLimited(accountId, now)) {
    return NextResponse.json(
      { error: "Пароль уже отправлен недавно. Проверьте чат с ботом или попробуйте через пару минут." },
      { status: 429 },
    );
  }

  const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const { data: account, error: accountError } = await supabase
    .from("client_bot_users")
    .select("id, chat_id")
    .eq("id", accountId)
    .maybeSingle();

  if (accountError) {
    console.error("Failed to look up account for password send:", accountError.message);
    return NextResponse.json({ error: "Не удалось отправить пароль" }, { status: 500 });
  }

  const chatId = (account as { id: string; chat_id: number | string | null } | null)?.chat_id;
  if (!chatId) {
    return NextResponse.json(
      { error: "Не найден чат с ботом. Откройте бота в Telegram и нажмите /password." },
      { status: 404 },
    );
  }

  const outcome = await issueClientLoginPasswordForAccount(supabase, {
    accountId,
    secret: env.SESSION_SECRET,
  });

  if (!outcome.ok) {
    return NextResponse.json({ error: "Не удалось создать пароль. Попробуйте позже." }, { status: 500 });
  }

  const { text, replyMarkup } = buildPasswordReply(outcome);

  try {
    await bot.api.sendMessage(Number(chatId), text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  } catch (error) {
    console.error("Failed to deliver login password to Telegram:", error);
    return NextResponse.json(
      { error: "Не удалось отправить сообщение в Telegram. Откройте бота и нажмите «Получить пароль»." },
      { status: 502 },
    );
  }

  recordSend(accountId, now);
  return NextResponse.json({ sent: true });
}
