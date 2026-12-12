import { finishRetry } from "@/lib/games/finish";
import { TimerControls } from "@/components/admin/timer-controls";
import { adminGameId } from "@/lib/games/admin";
import { loadAdminState } from "@/lib/admin-state";

export const dynamic = "force-dynamic";

export default async function TimerPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const state = await loadAdminState();

  if (!state) return <div className="poker-panel">Турнир не найден.</div>;

  return (
    <>
    {error === "game_finish" && <p className="poker-panel" role="alert">{finishRetry}</p>}
    {error === "game_start" && <p className="poker-panel" role="alert">Запуск отклонён. Проверьте публикацию афиши, статус игры и лимит параллельных турниров.</p>}
    <TimerControls
      linked={!!(await adminGameId())}
      blindLevels={state.blindLevels}
      extras={state.extras}
      registrationStatus={state.tournament.registrationStatus}
      timerState={state.timerState}
      serverNowIso={new Date().toISOString()}
    />
    </>
  );
}
