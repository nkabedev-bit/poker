import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getClientLoginUrl } from "@/lib/client-bot/registration";

export const LOGIN_LINK_MINUTES = 10;

export function hashLoginLink(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueLoginLink(db: SupabaseClient, accountId: string) {
  const login = getClientLoginUrl();
  if (!login.startsWith("https://") || !process.env.SESSION_SECRET) return;

  const token = randomBytes(32).toString("base64url");
  const { error } = await db.from("client_login_links").upsert({
    account_id: accountId,
    token_hash: hashLoginLink(token),
    expires_at: new Date(Date.now() + LOGIN_LINK_MINUTES * 60_000).toISOString(),
  }, { onConflict: "account_id" });
  if (error) {
    console.error("Could not issue login link", error.code);
    return;
  }
  // The fragment stays out of HTTP request logs and link preview requests.
  return new URL("/enter#" + token, login).href;
}
