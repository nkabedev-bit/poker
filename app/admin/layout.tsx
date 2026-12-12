import type { ReactNode } from "react";
import { resetTournament } from "@/app/admin/actions";
import { AdminHeaderActions } from "@/components/admin/admin-header-actions";
import { AdminNav } from "@/components/admin/admin-nav";
import { AdminScrollRestorer } from "@/components/admin/admin-scroll-restorer";
import { adminGameId } from "@/lib/games/admin";
import { GamePicker } from "@/components/admin/game-picker";
import { deskGames, gamesEnabled } from "@/lib/games/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadAdminState } from "@/lib/admin-state";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const state = await loadAdminState();
  const game = await adminGameId();
  if (game && !state) return <a href="/admin/settings">Игра не найдена. Вернуться к основной</a>;
  const games = gamesEnabled() ? await deskGames(await createSupabaseServerClient()) : [];
  const tournament = state?.tournament ?? null;
  const publicToken = tournament?.publicToken ?? "";
  const tournamentName = tournament?.name ?? "POKER CLUB / DEMO";
  const logoUrl = tournament?.logoUrl ?? null;

  return (
    <main className="admin-page">
      <AdminScrollRestorer />
      <header className="admin-header">
        <div className="admin-title-row">
          <div className="admin-logo">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt="Лейбл турнира" src={logoUrl} />
            ) : null}
          </div>
          <div>
            <h1>{tournamentName}</h1>
            <p>{game ? "Игра из афиши" : "🏆 Новый турнир"}</p>
          </div>
        </div>
        <AdminHeaderActions
          publicUrl={`/screen/${publicToken}`}
          resetAction={resetTournament}
          stateUrl={game ? `/tournament-state?game=${game}` : "/tournament-state"}
        />
      </header>
      <GamePicker games={games} game={game} />
      <AdminNav game={game} publicToken={publicToken} />
      <section className="admin-content">{children}</section>
    </main>
  );
}
