"use client";

import { gameLabel, type DeskGame } from "@/lib/games/choices";

export function GamePicker({ games, game, desk = false }: {
  games: DeskGame[]; game: string | null; desk?: boolean;
}) {
  if (!games.length && !game) return null;
  return <label className={desk ? "tma-game-picker" : "poker-panel game-picker"}>
    <span>Турнир</span>
    <select value={game ?? ""} onChange={event => {
      const path = window.location.pathname;
      const next = new URL(desk && !["/tma/players", "/tma/control", "/tma/signups", "/tma/cards", "/tma/eliminations", "/tma/chips"].includes(path)
        ? "/tma/players" : path, window.location.origin);
      if (event.target.value || desk) next.searchParams.set("game", event.target.value);
      window.location.assign(next.href);
    }}>
      <option value="">Основной · без привязки</option>
      {game && !games.some(g => g.id === game) && <option value={game}>Выбранная игра вне расписания</option>}
      {games.map(g => <option key={g.id} value={g.id}>{gameLabel(g)}</option>)}
    </select>
  </label>;
}
