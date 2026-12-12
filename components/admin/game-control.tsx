import { saveGameControl } from "@/app/admin/settings/game-actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GameControl() {
  const db = await createSupabaseServerClient();
  const { data, error } = await db.from("game_control")
    .select("parallel_enabled,allow_double_booking").eq("singleton", true).single();
  if (error) throw error;

  return <form action={saveGameControl} className="poker-panel settings-stack">
    <h2>Параллельные турниры</h2>
    <p className="muted">Настройки всего клуба. Для параллельной игры создайте два турнира из афиш. У каждого будет свой таймер, экран и список игроков.</p>
    <label className="game-option">
      <input type="checkbox" name="parallel" defaultChecked={data.parallel_enabled} />
      Разрешить запуск двух турниров одновременно
    </label>
    <label className="game-option">
      <input type="checkbox" name="bookings" defaultChecked={data.allow_double_booking} />
      Разрешить предварительную запись на несколько игр одного дня
    </label>
    <p className="muted">Один игрок может сидеть только в одной игре. Отключение параллельного запуска сохранит текущие игры и заявки.</p>
    <div><button className="gold-button">Сохранить настройки клуба</button></div>
  </form>;
}
