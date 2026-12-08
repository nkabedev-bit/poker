import "server-only";

import crypto from "crypto";

/**
 * Personal login passwords that let a Telegram player sign in on the web.
 *
 * The bot generates an 8-character password formatted as `XXXX-XXXX`, hashes it with
 * HMAC-SHA256 under `SESSION_SECRET`, and stores the hash in `client_login_codes`.
 * The password stays valid until the player asks `/password` for a new one — so a user
 * who signs in on Safari and then installs the iOS home-screen PWA (which keeps a
 * separate cookie jar) can enter the same password there without going back to Telegram.
 */

/** Eight uppercase letters and digits, no look-alikes (0/O, 1/I/L). */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** How many characters the password carries (split in two halves by a hyphen). */
const CODE_LENGTH = 8;

/** Strips spaces and hyphens and uppercases so `k7m3-p9wq` and `K7M3P9WQ` match. */
export function normalizeLoginCode(value: string) {
  return value.replace(/[\s-]+/g, "").toUpperCase();
}

/** True when a normalized code uses only Latin alphanumeric characters. */
export function isAsciiLoginCode(normalized: string) {
  return /^[A-Z0-9]+$/.test(normalized);
}

/** Generates a fresh 8-character password displayed as `XXXX-XXXX`. */
export function generateLoginCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let raw = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    raw += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/**
 * The form stored in the database and looked up on sign-in.
 *
 * Keyed with `SESSION_SECRET` under its own label so an offline copy of the database
 * cannot be searched without the server secret.
 */
export function hashLoginCode(code: string, secret: string) {
  if (!secret) {
    throw new Error("SESSION_SECRET is required to hash a login password");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`login-code:${normalizeLoginCode(code)}`)
    .digest("base64url");
}
