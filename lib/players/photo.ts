import type { PlayerTier } from "./tier";

export const MAX_GIF_BYTES = 3 * 1024 * 1024;
export const MAX_GIF_SECONDS = 3;
export const GIF_LOCK = "GIF-аватарки доступны игрокам LEGEND и CHAMPION.";

export function canUploadGif(tier: PlayerTier | null | undefined) {
  return tier === "legend" || tier === "champion";
}

// Both sizes use the existing WebP paths. The versioned full URL records whether
// it moves, so every screen can default to the still without inspecting the file.
export const ANIMATION_MARKER = "&animated=1";

export function avatarPhotos(account?: {
  avatar_url: string | null;
  avatar_thumb_url: string | null;
} | null) {
  if (account?.avatar_url?.endsWith(ANIMATION_MARKER)) {
    return { avatarUrl: account.avatar_thumb_url, avatarAnimationUrl: account.avatar_url };
  }
  return { avatarUrl: account?.avatar_url ?? null };
}

/**
 * The picture to show for a player.
 *
 * The club's stored copy wins. It is served from the club's own domain, while the photo
 * Telegram hands the mini-app lives on t.me, which Russian ISPs filter like telegram.org:
 * without a VPN the request hangs and the player gets an empty circle for a face. A
 * photo uploaded in the app is a stored copy too, so it shows at once; one changed in
 * Telegram catches up at the weekly sync. Telegram's own photo is for a player the club
 * has no copy of yet.
 */
export function pickPlayerPhoto({
  avatarUrl,
  telegramPhotoUrl,
}: {
  avatarUrl?: string | null;
  telegramPhotoUrl?: string | null;
}) {
  return avatarUrl || telegramPhotoUrl || undefined;
}
