"use client";

import { useState } from "react";
import { SeatingPicker } from "@/components/tma/seating-picker";
import { deskGame } from "@/lib/games/desk-fetch";
import { gameLabel, type DeskGame } from "@/lib/games/choices";
import type { SeatingPlayer } from "@/lib/tables/seating";

type Player = { id: string; accountId?: string | null; name: string };
type Ticket = { id: string; userId: string; seated: boolean; noShow?: boolean };
type Destination = {
  game: DeskGame; players: SeatingPlayer[]; tablesCount: number; tableFormats: number[];
  ticket?: Ticket;
};

export function TransferPlayer({ games, player, initData }: {
  games: DeskGame[]; player: Player; initData: string;
}) {
  const [target, setTarget] = useState<Destination | null>(null);
  const [seat, setSeat] = useState<{ seat: number; table: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const source = deskGame();
  const options = games.filter(g => g.id !== source && g.status !== "finished");
  if (!source || !options.length) return null;

  const headers = (game: string) => ({
    "X-Telegram-Init-Data": initData, "x-poker-game": game, "Content-Type": "application/json",
  });
  async function choose(game: DeskGame) {
    setBusy(true);
    setError("");
    setSeat(null);
    setTarget(null);
    try {
      const [room, list] = await Promise.all(["players", "event-signups"].map(async path => {
        const res = await fetch("/api/tma/" + path, { headers: headers(game.id), cache: "no-store" });
        if (!res.ok) throw Error("Не удалось прочитать состав турнира");
        return res.json();
      }));
      if (list.event?.id !== game.id || !list.event.seatingOpen) throw Error("Посадка в этот турнир закрыта");
      const ticket: Ticket | undefined = [...list.signups, ...list.waitlist].find(
        t => player.accountId && t.userId === player.accountId && !t.noShow);
      if (ticket?.seated) throw Error("Игрок уже участвовал. Откройте его карточку в этом турнире.");
      setTarget({ game, players: room.players, tablesCount: room.tablesCount, tableFormats: room.tableFormats, ticket });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Обновите список турниров");
    } finally { setBusy(false); }
  }
  async function confirm() {
    if (!target || !seat || busy) return;
    setBusy(true);
    setError("");
    try {
      const path = target.ticket ? "/event-signups/" + target.ticket.id + "/seat" : "/players";
      const result = await fetch("/api/tma" + path, {
        method: "POST", headers: headers(target.game.id),
        body: JSON.stringify({ ...seat, name: player.name, sourceGame: source, sourcePlayer: player.id }),
      });
      const data = await result.json();
      if (!result.ok) throw Error(data.error || "Не удалось посадить игрока");
      window.location.assign("/tma/players?game=" + target.game.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Проверьте рассадку перед повтором");
      setBusy(false);
    }
  }
  return <div className="tma-card">
    <strong>Посадить в другой турнир</strong>
    {options.map(g => <button className="tma-btn" key={g.id} disabled={busy} onClick={() => void choose(g)}>{gameLabel(g)}</button>)}
    {target && <>
      <p className="tma-hint">{target.game.title} · {target.ticket ? "по заявке" : "новый вход"}. Расчёты за первую игру сохранятся.</p>
      <SeatingPicker tablesCount={target.tablesCount} players={target.players} selected={seat}
        tableFormats={target.tableFormats} onSelect={setSeat} onTakenSeat={() => setError("Место уже занято")} />
      <button className="tma-btn tma-btn--primary" disabled={!seat || busy} onClick={() => void confirm()}>
        Посадить · {player.name}
      </button>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
