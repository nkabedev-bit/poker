// A full navigation swaps the desk, so pending requests keep their original game.
let tabGame: string | null = null;
export function deskGame() {
  if (typeof window === "undefined") return null;
  const game = new URLSearchParams(window.location.search).get("game");
  if (game !== null) tabGame = game || null;
  try {
    if (game !== null) {
      if (game) sessionStorage.setItem("poker.desk.game", game);
      else sessionStorage.removeItem("poker.desk.game");
      return game || null;
    }
    tabGame = sessionStorage.getItem("poker.desk.game");
    return tabGame;
  } catch {
    // Embedded browsers can disable storage. Keep the explicit selection in this tab.
    return tabGame;
  }
}

export function deskFetch(url: string, init?: RequestInit) {
  const game = deskGame();
  if (!game || !url.startsWith("/api/tma/")) return fetch(url, init);
  const headers = new Headers(init?.headers);
  headers.set("x-poker-game", game);
  return fetch(url, { ...init, headers });
}
