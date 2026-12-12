import { manageGameTemplate } from "@/app/admin/settings/game-actions";
import { listEvents } from "@/lib/events/store";
import { formatEventDayLabel } from "@/lib/events/types";
import { listGameTemplates } from "@/lib/games/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GameTemplates({ game, canApply }: { game: string; canApply: boolean }) {
  const db = await createSupabaseServerClient();
  const [templates, events] = await Promise.all([listGameTemplates(db), listEvents(db)]);
  return <section className="poker-panel settings-stack">
    <h2>Шаблоны турниров</h2>
    <p className="muted">Сначала сохраните настройки, блайнды и призы. Повторное сохранение под тем же именем заменяет шаблон. Созданные игры сохранят свои настройки.</p>
    <form action={manageGameTemplate} className="events-form-row">
      <input type="hidden" name="game" value={game} />
      <label>Название<input name="name" required maxLength={64} placeholder="Вечерний баунти" /></label>
      <label>Текст, обложка и правила записи<select name="poster">
        <option value="">Без афиши</option>
        {events.slice().reverse().map(e => <option key={e.id} value={e.id}>{formatEventDayLabel(e.startsAt)} · {e.title}</option>)}
      </select></label>
      <button className="primary-button" name="operation" value="save">Сохранить текущую игру</button>
    </form>
    {templates.length > 0 && <form action={manageGameTemplate} className="events-form-row">
      <input type="hidden" name="game" value={game} />
      <label>Сохранённые игры<select name="template" required defaultValue="">
        <option value="" disabled>Выберите шаблон</option>
        {templates.map(t => <option key={t.id} value={t.id}>{t.name} · {t.config.stack} фишек · {t.config.levels.length} этапов</option>)}
      </select></label>
      {canApply && <button className="ghost-button" name="operation" value="apply">Заменить настройки и блайнды</button>}
      <button className="ghost-button" name="operation" value="delete">Удалить шаблон</button>
    </form>}
  </section>;
}
