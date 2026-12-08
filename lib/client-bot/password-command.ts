import type { SupabaseClient } from "@supabase/supabase-js";
import { generateLoginCode, hashLoginCode } from "@/lib/auth/login-code";
import { getClientLoginUrl } from "@/lib/client-bot/registration";

const MAX_COLLISION_RETRIES = 3;

export type IssuePasswordOutcome =
  | { ok: true; password: string; loginUrl: string }
  | { ok: false; reason: "not_configured" | "account_missing" | "storage_error" };

/**
 * Generates and stores a personal web login password for a known `client_bot_users.id`.
 *
 * Replaces any previous password for this account so the player always has one active
 * password and can rotate it anytime by requesting a new one.
 */
export async function issueClientLoginPasswordForAccount(
  supabase: SupabaseClient,
  { accountId, secret }: { accountId: string; secret: string | undefined },
): Promise<IssuePasswordOutcome> {
  const trimmedSecret = secret?.trim();
  if (!trimmedSecret) {
    return { ok: false, reason: "not_configured" };
  }

  const nowIso = new Date().toISOString();

  for (let attempt = 0; attempt < MAX_COLLISION_RETRIES; attempt += 1) {
    const password = generateLoginCode();
    const { error } = await supabase.from("client_login_codes").upsert(
      {
        account_id: accountId,
        code_hash: hashLoginCode(password, trimmedSecret),
        updated_at: nowIso,
      },
      { onConflict: "account_id" },
    );

    if (!error) {
      return { ok: true, password, loginUrl: getClientLoginUrl() };
    }

    // Retry only if another player happens to hold the exact same code hash.
    if (error.code === "23505") continue;

    console.error("Failed to save login password:", error.message);
    return { ok: false, reason: "storage_error" };
  }

  return { ok: false, reason: "storage_error" };
}

/**
 * Generates and stores a personal web login password for a Telegram player.
 *
 * Replaces any previous password for this account so the player always has one active
 * password and can rotate it anytime by running `/password` again.
 */
export async function issueClientLoginPassword(
  supabase: SupabaseClient,
  { telegramId, secret }: { telegramId: number; secret: string | undefined },
): Promise<IssuePasswordOutcome> {
  const trimmedSecret = secret?.trim();
  if (!trimmedSecret) {
    return { ok: false, reason: "not_configured" };
  }

  const { data: account, error: accountError } = await supabase
    .from("client_bot_users")
    .select("id")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (accountError) {
    console.error("Failed to look up player for /password:", accountError.message);
    return { ok: false, reason: "storage_error" };
  }

  if (!account) {
    return { ok: false, reason: "account_missing" };
  }

  return issueClientLoginPasswordForAccount(supabase, {
    accountId: (account as { id: string }).id,
    secret: trimmedSecret,
  });
}

/** Escapes HTML special characters for Telegram HTML parse_mode. */
function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Builds the Telegram message and optional browser button for `/password`. */
export function buildPasswordReply({ password, loginUrl }: { password: string; loginUrl: string }) {
  let hostLabel = "pokerptz.ru";
  if (loginUrl) {
    try {
      hostLabel = new URL(loginUrl).host;
    } catch {
      // Keep default label if URL cannot be parsed.
    }
  }

  const siteLine = loginUrl
    ? `1. Откройте <a href="${escapeHtml(loginUrl)}">${escapeHtml(hostLabel)}</a> в обычном браузере (Safari или Chrome)`
    : `1. Откройте сайт ${hostLabel} в обычном браузере (Safari или Chrome)`;

  const text =
    `Ваш пароль для входа на сайте:\n\n` +
    `<code>${escapeHtml(password)}</code>\n` +
    `<i>Нажмите на пароль, чтобы скопировать</i>\n\n` +
    `${siteLine}\n` +
    `2. Нажмите «Войти по паролю из Telegram» и введите его\n\n` +
    `Пароль сохраняется за вашим профилем — при следующем запросе старый заменится новым.`;

  const replyMarkup =
    loginUrl && loginUrl.startsWith("https://")
      ? {
          inline_keyboard: [[{ text: "🌐 Открыть вход в браузере", url: loginUrl }]],
        }
      : undefined;

  return { text, replyMarkup };
}
