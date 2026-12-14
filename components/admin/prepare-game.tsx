"use client";

import { useState } from "react";
import { preparePosterGame } from "@/app/admin/settings/game-actions";
import { SubmitButton } from "./submit-button";

type Poster = { id: string; label: string; info: string };

export function PrepareGame({ posters, templates, initial, source }: {
  posters: Poster[];
  templates: { id: string; name: string }[];
  initial?: string;
  source: string;
}) {
  const [id, setId] = useState(initial ?? "");
  const selected = posters.find(p => p.id === id);
  if (!posters.length) return <div className="button-row">
    <span>Нет свободных афиш на ближайшие турниры.</span>
    <a className="ghost-button" href="/admin/events">Создать афишу</a>
  </div>;
  return <form action={preparePosterGame} className="prepare-game">
    <label>Выберите афишу турнира
      <select required name="event" value={selected?.id ?? ""} onChange={e => setId(e.target.value)}>
        <option value="" disabled>Дата, время и название</option>
        {posters.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
    {selected && <>
      <p>{selected.info}</p>
      {templates.length ? <label>Правила и блайнды
        <select name="template">
          <option value="">Как в «{source}»</option>
          {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label> : <p>Скопируем сохранённые правила и блайнды из «{source}». Их можно изменить после создания.</p>}
      <p>Заявки останутся в этой афише. После создания сменить афишу нельзя.</p>
      <div><SubmitButton className="gold-button" pendingText="Создаём…">Создать турнир</SubmitButton></div>
    </>}
  </form>;
}
