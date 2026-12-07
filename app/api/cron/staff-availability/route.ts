import { createClient } from "@supabase/supabase-js";
import { dispatchStaffAvailability } from "@/lib/admin-bot/staff-availability";
import { getClientBot } from "@/lib/client-bot/broadcast";
import { getServerEnv } from "@/lib/env";
import { createBot } from "@/lib/telegram/bot-client";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch {
    return Response.json({ error: "Server env not configured" }, { status: 503 });
  }
  if (!env.CRON_SECRET) {
    return Response.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return Response.json({ error: "TELEGRAM_BOT_TOKEN is not configured" }, { status: 503 });
  }

  const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const adminApi = createBot(token).api;
  const result = await dispatchStaffAvailability(
    supabase,
    adminApi,
    getClientBot()?.api ?? null,
    new Date(),
    (chatId, photo, caption) => adminApi.sendPhoto(chatId, photo, { caption }),
  );
  return Response.json(result, { status: result.failed ? 502 : 200 });
}
