import { revalidatePath } from "next/cache";
import { loadAdminState } from "@/lib/admin-state";
import { saveDemoExtras } from "@/lib/demo-overrides";
import { hasPublicEnv } from "@/lib/env";
import { gamePath } from "@/lib/games/admin";
import { gameQuery } from "@/lib/games/scope";
import { asReveal, awardDetails, initialScreenDeck, isScreenAward, mysteryScreenSchema } from "@/lib/mystery/screen";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { resolveEffectiveBigBlind } from "@/lib/timer/calculate";
import { DeckEditor } from "./editor";
import styles from "./editor.module.css";

async function saveDeck(tournamentId: string, input: unknown) {
  "use server";
  const mysteryScreen = mysteryScreenSchema.parse(input);
  if (!hasPublicEnv()) {
    await saveDemoExtras({ settings: { mysteryScreen } });
  } else {
    const db = await createSupabaseServerClient();
    const { data: tournament } = await gameQuery(db, "id,public_token").single();
    if (!tournament || tournament.id !== tournamentId) throw Error("Турнир изменился");
    const { error } = await db.rpc("patch_game_data", {
      p_game: tournament.id,
      p_patch: { settings: { mysteryScreen } },
    });
    if (error) throw error;
    await broadcastPublicState(tournament.public_token);
  }
  revalidatePath("/admin/mystery-bounty");
  revalidatePath("/screen/[token]", "page");
}

async function currentWins(tournamentId: string, session: string | null) {
  const wins: { key: string; id: string; name: string; label: string; details: string; time: string }[] = [];
  if (!hasPublicEnv() || !session) return wins;
  const db = await createSupabaseServerClient();
  const logs = await readAllPages<{ id: string; killers: unknown[]; recorded_at: string }>((from, to) =>
    db.from("bounty_log").select("id,killers,recorded_at")
      .eq("tournament_id", tournamentId).eq("cancelled", false)
      .eq("killers->0->screenCard->>session", session)
      .order("recorded_at", { ascending: false }).order("id").range(from, to),
  );
  for (const log of logs) {
    for (const [index, winner] of log.killers.entries()) {
      if (!isScreenAward(winner)) continue;
      wins.push({
        key: `${log.id}-${index}`, id: winner.screenCard.id, name: winner.name, label: winner.screenCard.label,
        details: awardDetails(asReveal(winner)),
        time: new Date(log.recorded_at).toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow" }),
      });
    }
  }
  return wins;
}

export default async function MysteryBountyPage() {
  const state = await loadAdminState();
  if (!state) return null;
  const { settings } = state.extras;
  const inPlay = !["not_started", "finished"].includes(state.timerState.status);
  const history = await currentWins(state.tournament.id,
    state.timerState.status === "not_started" ? null : settings.sheetsSessionStartedAt);
  const counts: Record<string, number> = Object.create(null);
  for (const win of history) counts[win.id] = (counts[win.id] ?? 0) + 1;
  return (
    <div className="settings-stack">
      <DeckEditor key={state.tournament.id}
        initial={settings.mysteryScreen ?? initialScreenDeck}
        active={settings.isBounty && settings.bountyType === "mystery"}
        settingsUrl={await gamePath("/admin/settings")}
        counts={{ ...counts }} inPlay={inPlay}
        blind={resolveEffectiveBigBlind(state.blindLevels, state.timerState.currentLevelIndex)}
        save={saveDeck.bind(null, state.tournament.id)}
      />
      <section className={`poker-panel ${styles.history}`}>
        <h2>Выигрыши за турнир</h2>
        {!history.length && <p>Здесь появятся имена игроков и выпавшие карты.</p>}
        {history.map(win => (
          <div key={win.key}>
            <time>{win.time}</time>
            <strong>{win.name}</strong>
            <span>{win.label}</span>
            <span>{win.details}</span>
          </div>
        ))}
      </section>
    </div>
  );
}
