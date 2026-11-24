import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env";
import { findPassRefusalNotice, sendPassRefusalNotice } from "@/lib/events/pass-refusal-notice";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Takes the pass off every sign-up to a side event that takes none, and asks those
 * players whether to keep the seat at its price.
 *
 * Started once, by pg_cron or by hand from the server: body `{ "eventId": "...", "send": true }`.
 * Without `send` it is a dry run that only lists who would be asked — the question goes
 * out to real players and cannot be taken back, so the list is read first.
 */
export async function POST(request: Request) {
  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch {
    return NextResponse.json({ error: "Server env not configured" }, { status: 503 });
  }

  if (!env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { eventId?: unknown; send?: unknown };
  const eventId = typeof body.eventId === "string" ? body.eventId : "";
  if (!findPassRefusalNotice(eventId)) {
    return NextResponse.json({ error: "No pass refusal notice is set for this event" }, { status: 404 });
  }

  const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const dryRun = body.send !== true;
  const report = await sendPassRefusalNotice(supabase, eventId, { dryRun });

  // Read back in the container's log, since pg_cron does not keep the answer it got.
  console.info("Pass refusal notice", { dryRun, eventId, ...report });

  return NextResponse.json({ dryRun, ...report });
}
