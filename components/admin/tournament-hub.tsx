import { countActiveSignups, listEvents } from "@/lib/events/store";
import { formatEventDayLabel, formatEventTimeLabel, isEventOpenForSeating } from "@/lib/events/types";
import { deskGames, listGameTemplates } from "@/lib/games/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CopyPublicLinkButton } from "./copy-public-link-button";
import { PrepareGame } from "./prepare-game";

const phases = { not_started: "Подготовка", running: "Идёт", paused: "Пауза", break: "Перерыв", finished: "Завершён" };

export async function TournamentHub({ game, poster, source, screen }: {
  game: string | null; poster?: string; source: string; screen: string;
}) {
  const db = await createSupabaseServerClient();
  const [events, games, templates] = await Promise.all([listEvents(db), deskGames(db), listGameTemplates(db)]);
  const now = new Date();
  const statuses = new Map(games.map(g => [g.id, g.status]));
  const available = events.filter(e => isEventOpenForSeating(e, now) || statuses.has(e.id) || e.id === game);
  const counts = await countActiveSignups(db, available.map(e => e.id));
  const rows = available.map(e => ({
    ...e,
    time: formatEventDayLabel(e.startsAt) + " · " + formatEventTimeLabel(e.startsAt),
    seats: "Записано " + (counts.get(e.id)?.total ?? 0) + (e.maxPlayers ? " из " + e.maxPlayers : ""),
  }));
  const current = rows.find(e => e.id === game);
  const linked = rows.filter(e => e.gameTemplateId);
  const choices = rows.filter(e => !e.gameTemplateId).map(e => ({
    id: e.id, label: e.time + " · " + e.title + (e.isPublished ? "" : " · Черновик"),
    info: [e.seats, e.buyIn + " ₽", e.startingStack ? e.startingStack + " фишек" : "Стек из настроек"].join(" · "),
  }));
  const form = <PrepareGame posters={choices} initial={poster} source={source}
    templates={templates.map(({ id, name }) => ({ id, name }))} />;
  return <section className="poker-panel tournament-hub">
    <div className="panel-heading">
      <h2>Турниры</h2>
      <a href="/admin/events" className="ghost-button">Афиши</a>
    </div>
    {linked.length > 0 && <nav aria-label="Настройки турниров" className="tournament-cards">
      {linked.map(e => {
        const status = statuses.get(e.id);
        return <a key={e.id} href={"/admin/settings?game=" + e.id} aria-current={game === e.id ? "page" : undefined}>
          <span>{e.time}</span>
          <strong>{e.title}</strong>
          <span>{e.seats} · <b>{!e.isPublished ? "Черновик" : status ? phases[status] : "Вне расписания"}</b></span>
        </a>;
      })}
    </nav>}
    {game || linked.length ? <details open={!!poster} className="game-disclosure">
      <summary>+ Добавить турнир</summary>{form}
    </details> : form}
    {current && !current.isPublished && <p role="status">Перед запуском опубликуйте афишу в разделе «Афиши».</p>}
    <div className="game-screen">
      <div>
        <strong>{current ? current.title : "Основной турнир без афиши"}</strong>
        <a href={screen} target="_blank" rel="noopener noreferrer">{screen}</a>
      </div>
      <div className="button-row">
        <CopyPublicLinkButton value={screen} />
        <a className="ghost-button" target="_blank" rel="noopener noreferrer" href={screen}>Открыть экран</a>
        {current && <a className="ghost-button" href={"/admin/events?event=" + game + "&game=" + game + "#signups"}>{current.seats}</a>}
        <a className="gold-button" href={"/admin/timer" + (game ? "?game=" + game : "")}>Перейти к таймеру</a>
      </div>
    </div>
  </section>;
}
