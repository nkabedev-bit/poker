import { TournamentHub } from "@/components/admin/tournament-hub";
import { updateTournamentSettings } from "@/app/admin/settings/actions";
import { savePrizes } from "@/app/admin/extras/actions";
import {
  saveBlindTemplate,
  saveBlindLevels,
} from "@/app/admin/blinds/actions";
import { BlindsEditor } from "@/components/admin/blinds-editor";
import { PrizesEditor } from "@/components/admin/prizes-editor";
import { SettingsForm } from "@/components/admin/settings-form";
import { GameControl } from "@/components/admin/game-control";
import { GameTemplates } from "@/components/admin/game-templates";
import { adminGameId } from "@/lib/games/admin";
import { gamesEnabled } from "@/lib/games/store";
import { loadAdminState } from "@/lib/admin-state";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; template?: string; poster?: string }> }) {
  const state = await loadAdminState();
  const game = await adminGameId();
  const { error, template, poster } = await searchParams;

  if (!state) {
    return <div className="poker-panel">Турнир не найден.</div>;
  }

  return (
    <div className="settings-stack">
      {error === "bounty_special" && (
        <p role="alert" className="poker-panel">Укажите хотя бы один ник и награду Bounty special выше обычного баунти.</p>
      )}
      {error === "bounty_special_started" && (
        <p role="alert" className="poker-panel">В этом турнире уже есть выбивания. Чтобы сохранить выданные очки, включать и выключать Bounty special можно до первого начисления. Ники и награду можно менять для следующих вылетов.</p>
      )}
      {error === "shotout_template" && (
        <p role="alert" className="poker-panel">Выберите шаблон финала, который начинается с игрового уровня.</p>
      )}
      {error === "shotout_running" && (
        <p role="alert" className="poker-panel">Формат Shotout, блайнды и стек финала задаются до старта турнира. Число столов можно уменьшить только на отборочном этапе.</p>
      )}
      {error === "shotout_tables_occupied" && (
        <p role="alert" className="poker-panel">Нельзя уменьшить число столов: за убираемым столом уже есть игроки.</p>
      )}
      {gamesEnabled() && <>
        {error === "poster_settings" && <p role="alert">Название, стоимость входа и стартовый стек связанной игры меняются в афише до начала посадки.</p>}
        {error === "game_template" && <p role="alert">Не удалось применить шаблон. Проверьте, что игра ещё не идёт и список игроков пуст.</p>}
        {template && <p role="status">Изменения сохранены</p>}
        {error === "poster" && <p role="alert">Не удалось создать турнир. Проверьте дату афиши и доступность шаблона.</p>}
        {error === "levels" && <p role="alert">Проверьте первый уровень и этап закрытия регистрации в структуре блайндов.</p>}
        <TournamentHub game={game} poster={poster} source={state.tournament.name} screen={`/screen/${state.tournament.publicToken}`} />
      </>}
      <SettingsForm
        linked={!!game}
        showScreen={!gamesEnabled()}
        key={state.tournament.id}
        action={updateTournamentSettings}
        extras={state.extras}
        publicUrl={`/screen/${state.tournament.publicToken}`}
        tournament={state.tournament}
      />
      <BlindsEditor
        blindTemplates={state.extras.blindTemplates}
        levels={state.blindLevels}
        reentryEnabled={state.extras.settings.reentryEnabled}
        returnTo="/admin/settings"
        saveBlindTemplate={saveBlindTemplate}
        saveLevels={saveBlindLevels}
      />
      <details className="poker-panel game-disclosure">
        <summary>Призы</summary>
        <PrizesEditor initialPlaces={state.extras.prizes} saveAction={savePrizes} />
      </details>
      {gamesEnabled() && <>
        <details className="poker-panel game-disclosure">
          <summary>Шаблоны турниров</summary>
          <GameTemplates game={state.tournament.id} canApply={!game && ["finished", "not_started"].includes(state.timerState.status) && !state.extras.players.length} />
        </details>
        <details className="poker-panel game-disclosure">
          <summary>Предварительная запись</summary>
          <GameControl />
        </details>
      </>}
    </div>
  );
}
