export type DeskGame = {
  id: string;
  starts_at: string;
  status: "running" | "break" | "paused" | "not_started" | "finished";
  title: string;
  players: number;
};
export function gameLabel(game: DeskGame) {
  const phase = { running: "в игре", break: "перерыв", paused: "пауза", not_started: "до старта", finished: "завершён" };
  const time = new Date(game.starts_at).toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
  return game.title + " · " + time + " · " + phase[game.status] + (game.players ? " · " + game.players + " игр." : "");
}
