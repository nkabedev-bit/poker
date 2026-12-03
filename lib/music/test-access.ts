import "server-only";

import { validateClientInitData } from "@/lib/client-tma/auth";

const unlimitedTelegramIds = new Set([511564749, 384428007]);

export function hasUnlimitedMusicAccess(request: Request, telegramId: number | null) {
  if (telegramId === null || !unlimitedTelegramIds.has(telegramId) || !process.env.CLIENT_TELEGRAM_BOT_TOKEN) {
    return false;
  }

  const initData = request.headers.get("X-Telegram-Init-Data");
  return Boolean(initData && validateClientInitData(initData).userId === telegramId);
}
