import "server-only";

import { getClientBot } from "@/lib/client-bot/broadcast";

const GET_ME_TIMEOUT_MS = 1500;

let cachedUsername: string | null | undefined;

/**
 * Returns the client Telegram bot's `@username` (without `@`) for deep links like
 * `https://t.me/<bot>?start=password`.
 *
 * Uses `CLIENT_TELEGRAM_BOT_USERNAME` when configured; otherwise asks Telegram once
 * with a short timeout and caches the answer in module memory.
 */
export async function readClientBotUsername(): Promise<string | null> {
  const explicit = process.env.CLIENT_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  if (explicit) return explicit;

  if (cachedUsername !== undefined) return cachedUsername;

  const bot = getClientBot();
  if (!bot) {
    cachedUsername = null;
    return null;
  }

  try {
    const me = await Promise.race([
      bot.api.getMe(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), GET_ME_TIMEOUT_MS)),
    ]);
    const username = me?.username?.trim() || null;
    if (username) cachedUsername = username;
    return username;
  } catch (error) {
    console.error("Could not ask Telegram for the client bot username", error);
    return null;
  }
}
