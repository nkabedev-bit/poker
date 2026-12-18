/** A missing rating or game history must not discard the profile and its avatar. */
export async function readProfileSection<T>(
  path: "me" | `players/${string}` | "rating" | "games",
  initData: string,
  signal: AbortSignal,
): Promise<T | null> {
  const attempts = path === "rating" || path === "games" ? 1 : 2;
  for (let attempt = 0; attempt < attempts && !signal.aborted; attempt++) {
    try {
      const response = await fetch(`/api/client-tma/${path}`, {
        cache: "no-store",
        headers: { "X-Telegram-Init-Data": initData },
        signal,
      });
      if (response.ok) return await response.json();
      if (response.status < 500) return null;
    } catch {
      // The connection can drop before the response or halfway through its JSON.
    }
  }
  return null;
}

/**
 * Saves the player's favourite hand, or takes it off with null. Both the profile's card
 * and the settings open the picker, so the request lives here.
 */
export async function postFavoriteHand(
  initData: string,
  hand: string | null,
): Promise<{ hand: string | null } | { error: string }> {
  try {
    const res = await fetch("/api/client-tma/favorite-hand", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": initData },
      body: JSON.stringify({ hand }),
    });
    const data = await res.json().catch(() => null);

    if (!res.ok) return { error: data?.message ?? "Не удалось сохранить руку. Попробуйте ещё раз." };
    return { hand: (data?.hand as string | null | undefined) ?? null };
  } catch {
    return { error: "Нет связи с сервером. Попробуйте ещё раз." };
  }
}
