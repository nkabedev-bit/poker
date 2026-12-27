"use server";

import { revalidatePath } from "next/cache";
import { gamePath } from "@/lib/games/admin";
import { redirect } from "next/navigation";
import { z } from "zod";
import { loadAdminExtras } from "@/lib/admin-state";
import { getBountySpecial } from "@/lib/timer/bounty-special";
import { loadDemoPublicState, saveDemoExtras } from "@/lib/demo-overrides";
import { hasPublicEnv } from "@/lib/env";
import {
  normalizePlacePoints,
  normalizePtsPresetTemplates,
  PTS_PLACE_COUNT,
} from "@/lib/pts-rating";
import { saveTournamentExtras } from "@/lib/tournament-extras";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { withStatusGames } from "@/lib/tournament-player-registration";
import { findClientBotUserByNickname } from "@/lib/client-bot/nickname-match";
import { listEvents, readSignupFreeReentry } from "@/lib/events/store";
import { selectedGame } from "@/lib/games/scope";
import { findEventForWalkIn, isWomenEntryWaived } from "@/lib/events/types";

const playerSchema = z.object({
  addons: z.number().int().min(0),
  addonChipAmounts: z.array(z.number().int().positive()).optional(),
  addonChipsTotal: z.number().min(0).optional(),
  bountyChipsTotal: z.number().min(0).optional(),
  bountyCount: z.number().min(0),
  earlySeatingBonusChips: z.number().int().positive().optional(),
  finishPlace: z.number().int().positive().nullable(),
  id: z.string(),
  mysteryBountyPoints: z.number().min(0).optional(),
  name: z.string().min(1),
  registrationNumber: z.number().int().positive().nullable().optional(),
  registeredVia: z.enum(["admin", "client_bot"]).optional(),
  rebuys: z.number().int().min(0),
  seat: z.number().int().positive().nullable(),
  stack: z.number().int().min(0),
  status: z.enum(["active", "eliminated"]),
  table: z.number().int().positive().nullable(),
  telegramId: z.number().int().nullable().optional(),
});

const prizeSchema = z.object({
  bonuses: z.array(z.string()),
  place: z.number().int().positive(),
});

function parseJsonArray<T>(value: FormDataEntryValue | null, schema: z.ZodType<T>) {
  return z.array(schema).parse(JSON.parse(String(value ?? "[]")));
}

export async function savePlayers(formData: FormData) {
  let players = parseJsonArray(formData.get("players"), playerSchema);
  if (!hasPublicEnv()) {
    const { blindLevels, extras, timerState } = await loadDemoPublicState();
    const firstLevel = blindLevels.find((level) => !level.isBreak && (level.bigBlind ?? 0) > 0);
    const bonus = 50 * (firstLevel?.bigBlind ?? 0);
    if (bonus > 0 && (timerState.status === "not_started" || timerState.status === "finished")) {
      const previousPlayers = new Map(extras.players.map((player) => [player.id, player]));
      players = players.map((player) => {
        const previous = previousPlayers.get(player.id);
        if (
          player.status !== "active" || !player.table || !player.seat ||
          player.earlySeatingBonusChips || previous?.earlySeatingBonusChips ||
          (previous?.table && previous.seat)
        ) return player;

        return { ...player, earlySeatingBonusChips: bonus, stack: player.stack + bonus };
      });
    }
    await saveExtras({ players }, "/admin/players");
  } else {
    const [extras, supabase] = await Promise.all([loadAdminExtras(), createSupabaseServerClient()]);
    const previousPlayers = new Map(extras.players.map((player) => [player.id, player]));
    const event = players.some((player) => !previousPlayers.has(player.id))
      ? findEventForWalkIn((await listEvents(supabase, { publishedOnly: true })).filter(e =>
          selectedGame(supabase) ? e.id === selectedGame(supabase) : !e.gameTemplateId), new Date())
      : undefined;
    const pricedPlayers = await Promise.all(
      players.map(async (player) => {
        const previous = previousPlayers.get(player.id);
        const match = !previous && event
          ? await findClientBotUserByNickname(supabase, player.name)
          : null;
        const entryWaived = event ? isWomenEntryWaived(event, match?.user?.gender) : false;
        const freeReentry = event && match?.user?.id
          ? await readSignupFreeReentry(supabase, event.id, match.user.id)
          : false;
        return withStatusGames(supabase, {
          ...previous,
          ...player,
          ...(match?.user?.id ? { accountId: match.user.id } : {}),
          ...(entryWaived ? { entryWaived } : {}),
          ...(freeReentry ? { freeReentry } : {}),
        });
      }),
    );
    await saveTournamentExtras({ players: pricedPlayers }, "/admin/players", supabase);
  }
  redirect(await gamePath("/admin/players?saved=1"));
}

export async function savePrizes(formData: FormData) {
  const prizes = parseJsonArray(formData.get("prizes"), prizeSchema);
  await saveExtras({ prizes }, "/admin/settings");
  redirect(await gamePath("/admin/settings?prizes=1"));
}

export async function savePtsSettings(formData: FormData) {
  const placePoints = parsePlacePoints(formData);
  const bountyPoints = parseNumber(formData.get("bountyPoints"));
  const pts = {
    bountyPoints,
    firstPlace: placePoints[0] ?? 0,
    placePoints,
    ...readPresetTemplates(formData),
    secondPlace: placePoints[1] ?? 0,
    thirdPlace: placePoints[2] ?? 0,
  };

  await saveExtras({ pts }, "/admin/pts");
  redirect(await gamePath("/admin/pts?saved=1"));
}

export async function savePtsTemplate(formData: FormData) {
  const name = String(formData.get("templateName") ?? "").trim();
  if (!name) {
    redirect(await gamePath("/admin/pts?template=missing_name"));
  }

  const placeTemplates = z.array(z.object({
    id: z.string(),
    name: z.string(),
    placePoints: z.array(z.number()),
  })).catch([]).parse(JSON.parse(String(formData.get("placeTemplates") ?? "[]")));
  const bountyTemplates = z.array(z.object({
    bountyPoints: z.number(),
    id: z.string(),
    name: z.string(),
  })).catch([]).parse(JSON.parse(String(formData.get("bountyTemplates") ?? "[]")));

  const placePoints = parsePlacePoints(formData);
  const bountyPoints = parseNumber(formData.get("bountyPoints"));
  const kind = formData.get("templateKind") === "bounty" ? "bounty" : "places";
  const nextPlaceTemplates =
    kind === "places"
      ? [
          ...placeTemplates.filter((item) => item.name !== name),
          { id: crypto.randomUUID(), name, placePoints },
        ]
      : placeTemplates;
  const nextBountyTemplates =
    kind === "bounty"
      ? [
          ...bountyTemplates.filter((item) => item.name !== name),
          { bountyPoints, id: crypto.randomUUID(), name },
        ]
      : bountyTemplates;

  const pts = {
    bountyPoints,
    bountyTemplates: nextBountyTemplates,
    firstPlace: placePoints[0] ?? 0,
    placePoints,
    placeTemplates: nextPlaceTemplates,
    ...readPresetTemplates(formData),
    secondPlace: placePoints[1] ?? 0,
    thirdPlace: placePoints[2] ?? 0,
  };

  await saveExtras({ pts }, "/admin/pts");
  redirect(await gamePath("/admin/pts?template=saved"));
}

export async function checkTelegramConnection(formData: FormData) {
  const chatId = String(formData.get("chatId") ?? "").trim();
  const suffix = chatId ? "telegram=ready" : "telegram=missing_chat";

  revalidatePath("/admin/pts");
  redirect(await gamePath(`/admin/pts?${suffix}`));
}

export async function awardPtsToRating() {
  revalidatePath("/admin/pts");
  revalidatePath("/admin/leaderboard");
  redirect(await gamePath("/admin/pts?awarded=1"));
}

export async function refreshLeaderboard() {
  revalidatePath("/admin/pts");
  revalidatePath("/admin/leaderboard");
  redirect(await gamePath("/admin/leaderboard?refresh=1"));
}

async function saveExtras(
  patch: Parameters<typeof saveTournamentExtras>[0],
  path: string,
) {
  if (patch.pts?.bountyPoints !== undefined) {
    const special = getBountySpecial((await loadAdminExtras()).settings);
    if (special && (patch.pts.bountyPoints < 0 || patch.pts.bountyPoints >= special.points)) {
      redirect(await gamePath("/admin/pts?error=bounty_special"));
    }
  }
  if (!hasPublicEnv()) {
    await saveDemoExtras(patch);
    revalidatePath(path);
    revalidatePath("/screen/demo");
    return;
  }

  await saveTournamentExtras(patch, path);
}

function parseNumber(value: FormDataEntryValue | null) {
  const next = Number(String(value ?? 0).replace(",", "."));
  return Number.isFinite(next) ? next : 0;
}

// A form without the bindings (a page opened before they existed) leaves them as they are.
function readPresetTemplates(formData: FormData) {
  const raw = formData.get("presetTemplates");
  if (typeof raw !== "string") return {};

  try {
    return { presetTemplates: normalizePtsPresetTemplates(JSON.parse(raw)) };
  } catch {
    return {};
  }
}

function parsePlacePoints(formData: FormData) {
  const values = Array.from({ length: PTS_PLACE_COUNT }, (_, index) =>
    parseNumber(formData.get(`place_${index + 1}`)),
  );
  return normalizePlacePoints(values);
}
