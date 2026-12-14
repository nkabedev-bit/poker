"use server";

import { revalidatePath } from "next/cache";
import { gamePath } from "@/lib/games/admin";
import { redirect } from "next/navigation";
import { loadAdminState } from "@/lib/admin-state";
import { getEvent } from "@/lib/events/store";
import { isEventOpenForSeating } from "@/lib/events/types";
import { isGameId, selectedGame } from "@/lib/games/scope";
import { gamesEnabled } from "@/lib/games/store";
import { gameSnapshot } from "@/lib/games/templates";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function manageGameTemplate(form: FormData) {
  if (!gamesEnabled()) throw Error("Шаблоны игр выключены");
  const db = await createSupabaseServerClient();
  const state = await loadAdminState();
  if (!state || state.tournament.id !== form.get("game")) throw Error("Обновите страницу");
  const name = String(form.get("name") ?? "").trim();
  const poster = String(form.get("poster") ?? "");
  const action = form.get("operation");
  const id = String(form.get("template") ?? "");
  if (action === "save" && name) {
    const config = gameSnapshot(state, poster ? await getEvent(db, poster) : null);
    const { error } = await db.from("game_templates").upsert({ name, config }, { onConflict: "name" });
    if (error) throw error;
  } else if (action === "apply" && id && !selectedGame(db)) {
    const { error } = await db.rpc("apply_game_template", { p_game: state.tournament.id, p_template: id });
    if (error) redirect(await gamePath("/admin/settings?error=game_template"));
    await broadcastPublicState(state.tournament.publicToken);
  } else if (action === "delete" && id) {
    const { error } = await db.from("game_templates").delete().eq("id", id);
    if (error) throw error;
  } else throw Error("Выберите шаблон или введите название");
  revalidatePath("/admin", "layout");
  redirect(await gamePath("/admin/settings?template=saved"));
}

export async function saveGameControl(form: FormData) {
  if (!gamesEnabled()) throw Error("Игры из афиши выключены");
  const db = await createSupabaseServerClient();
  const { error } = await db.from("game_control").update({
    allow_double_booking: form.has("bookings"),
  }).eq("singleton", true).select("singleton").single();
  if (error) throw error;
  revalidatePath("/admin", "layout");
  redirect(await gamePath("/admin/settings?template=saved"));
}

export async function preparePosterGame(form: FormData) {
  const event = String(form.get("event") ?? "");
  const template = String(form.get("template") ?? "");
  if (!gamesEnabled() || !isGameId(event) || (template && !isGameId(template))) {
    redirect("/admin/settings?error=poster");
  }
  const db = await createSupabaseServerClient();
  const state = await loadAdminState();
  const poster = await getEvent(db, event);
  if (!state || !poster || !isEventOpenForSeating(poster, new Date())) {
    redirect("/admin/settings?error=poster");
  }
  if (poster.gameTemplateId) redirect("/admin/settings?game=" + event);
  const retry = await gamePath("/admin/settings?poster=" + event);
  if (!template && (!state.blindLevels.length || state.blindLevels[0].isBreak)) {
    redirect(retry + "&error=levels");
  }
  const { error } = await db.rpc("prepare_poster_game", {
    p_event: event, p_template: template || null, p_config: template ? null : gameSnapshot(state),
  });
  if (error) {
    redirect(retry + (error.message.includes("Этап закрытия") ? "&error=levels" : "&error=poster"));
  }
  revalidatePath("/admin", "layout");
  redirect("/admin/settings?game=" + event);
}
