import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { dispatchMoscowInvitations } from "@/lib/events/moscow-final";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  await dispatchMoscowInvitations(createSupabaseAdminClient());
  return Response.json({ ok: true });
}
