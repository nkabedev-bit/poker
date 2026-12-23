import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env";
import { hashLoginCode, isAsciiLoginCode, normalizeLoginCode } from "@/lib/auth/login-code";
import { playerLoginResponse } from "@/lib/auth/player-login";

export const dynamic = "force-dynamic";

const MAX_FAILED_ATTEMPTS = 10;
const FAILED_WINDOW_MS = 10 * 60 * 1000;
const FAILED_SWEEP_SIZE = 1000;

const failedAttempts = new Map<string, { count: number; resetAt: number }>();

function clientAddress(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",").pop()?.trim() || request.headers.get("x-real-ip") || "unknown";
}

function isLockedOut(address: string, now: number) {
  const entry = failedAttempts.get(address);
  if (!entry || entry.resetAt <= now) return false;
  return entry.count >= MAX_FAILED_ATTEMPTS;
}

function countFailed(address: string, now: number) {
  if (failedAttempts.size >= FAILED_SWEEP_SIZE) {
    for (const [key, entry] of failedAttempts) {
      if (entry.resetAt <= now) failedAttempts.delete(key);
    }
  }

  const entry = failedAttempts.get(address);
  if (!entry || entry.resetAt <= now) {
    failedAttempts.set(address, { count: 1, resetAt: now + FAILED_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

/**
 * Exchanges a personal login password from `/password` in the Telegram bot for a web
 * session cookie.
 *
 * Ten wrong guesses from one address close the door for ten minutes. On success, the
 * player keeps their password until they request a new one — so they can also sign in
 * again after installing the app on their iPhone home screen.
 */
export async function POST(request: Request) {
  const now = Date.now();
  const address = clientAddress(request);
  if (isLockedOut(address, now)) {
    return NextResponse.json(
      { error: "Слишком много попыток. Попробуйте через 10 минут." },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { code?: unknown; password?: unknown };
  const rawInput =
    typeof body.code === "string"
      ? body.code
      : typeof body.password === "string"
        ? body.password
        : "";
  const normalized = normalizeLoginCode(rawInput);

  if (!normalized || normalized.length > 32) {
    return NextResponse.json({ error: "Введите пароль" }, { status: 400 });
  }

  if (!isAsciiLoginCode(normalized)) {
    return NextResponse.json(
      { error: "Проверьте раскладку: пароль состоит из латинских букв и цифр" },
      { status: 400 },
    );
  }

  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch {
    return NextResponse.json({ error: "Сервер не настроен" }, { status: 503 });
  }

  if (!env.SESSION_SECRET) {
    return NextResponse.json({ error: "Нет SESSION_SECRET" }, { status: 503 });
  }

  const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const hash = hashLoginCode(normalized, env.SESSION_SECRET);

  const { data, error } = await supabase
    .from("client_login_codes")
    .select("account_id")
    .eq("code_hash", hash)
    .maybeSingle();

  if (error) {
    console.error("Failed to look up login password:", error.message);
    return NextResponse.json({ error: "Не удалось проверить пароль" }, { status: 500 });
  }

  if (!data) {
    countFailed(address, now);
    return NextResponse.json({ error: "Неверный пароль" }, { status: 401 });
  }

  const row = data as { account_id: string };

  const response = await playerLoginResponse(supabase, row.account_id, env.SESSION_SECRET);
  if (response.ok) failedAttempts.delete(address);
  return response;
}
