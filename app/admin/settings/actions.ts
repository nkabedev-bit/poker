"use server";

import { gameQuery, selectedGame } from "@/lib/games/scope";

import { writeFile } from "fs/promises";
import { revalidatePath } from "next/cache";
import { gamePath } from "@/lib/games/admin";
import { redirect } from "next/navigation";
import { join } from "path";
import { z } from "zod";
import { loadDemoPublicState, saveDemoExtras, saveDemoTournamentSettings } from "@/lib/demo-overrides";
import { parseLogoDataUrl, prepareLogoImage, type LogoUploadPayload } from "@/lib/admin/logo-upload";
import { hasPublicEnv } from "@/lib/env";
import { findPresetPtsTemplates } from "@/lib/pts-rating";
import { broadcastPublicState } from "@/lib/realtime/broadcast";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import { MAX_ADDON_CHIPS } from "@/lib/timer/addons";
import { templateLevelsWithAntes } from "@/lib/timer/ante";
import { blindAlertSounds } from "@/lib/timer/blind-alert";
import { bountySpecialSchema, getBountySpecial, hasBountyAwards, splitNicknames } from "@/lib/timer/bounty-special";
import { isTournamentUnderway } from "@/lib/timer/calculate";
import { validateUnderwayShotoutChange } from "@/lib/timer/shotout";
import { tryStartShotoutFinal } from "@/lib/tma/shotout";
import type { TimerStatus, TournamentExtras, TournamentPresetName } from "@/lib/timer/types";
import { extname } from "path";

const SOUND_STORAGE_BUCKET = "tournament-sounds";
const MAX_SOUND_FILE_SIZE = 1024 * 1024;
const SOUND_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a"]);
const SOUND_MIME_TYPES = new Set([
  "audio/aac",
  "audio/mp3",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "audio/x-m4a",
  "audio/x-wav",
]);

const settingsSchema = z.object({
  addonChips: z.coerce.number().int().min(1).max(MAX_ADDON_CHIPS).optional(),
  addonEnabled: z.boolean(),
  addonMinutes: z.coerce.number().int().min(0),
  addonPrice: z.coerce.number().int().min(0),
  buyIn: z.coerce.number().int().min(0),
  duoBuyIn: z.coerce.number().int().min(0).default(0),
  doubleRebuyPrice: z.coerce.number().int().min(0).default(0),
  bountyMode: z.enum(["off", "standard", "mystery", "dealer", "wanted", "progressive"]).default("off"),
  funGame: z.boolean(),
  logoUrl: z.string().trim().url().or(z.literal("")).optional(),
  maxAddons: z.coerce.number().int().min(1).default(1),
  maxPlayersPerTable: z.coerce.number().int().positive(),
  maxReentries: z.coerce.number().int().min(1).default(1),
  name: z.string().trim().min(1).max(80),
  pointsGuarantee: z.coerce.number().int().nonnegative().optional(),
  rebuyPrice: z.coerce.number().int().min(0),
  cardsEnabled: z.enum(["yes", "no"]).default("yes"),
  reentryEnabled: z.enum(["yes", "no"]).default("no"),
  startingStack: z.coerce.number().int().positive(),
  tablesCount: z.coerce.number().int().positive(),
  tournamentFormat: z.enum(["regular", "phoenix", "deepstack", "freeroll", "shotout"]).default("regular"),
  shotoutFinalStack: z.coerce.number().int().positive().max(2147483647).optional(),
  shotoutFinalTemplate: z.string().min(1).optional(),
  tournamentPreset: z
    .enum(["phoenix", "deepstack", "bounty", "progressive", "mystery", "freeroll", "lastchance"])
    .or(z.literal(""))
    .default("")
    .transform((value) => value || null),
  registrationMinutes: z.coerce.number().int().min(0).max(1440),
  blindAlertSeconds: z.coerce.number().int().min(1).max(300).default(10),
  blindAlertSound: z.enum(blindAlertSounds).default("standard"),
}).refine((settings) => !settings.addonEnabled || settings.addonChips !== undefined)
  .refine((settings) => settings.tournamentFormat !== "shotout" || (
    [3, 4].includes(settings.tablesCount) && settings.shotoutFinalStack && settings.shotoutFinalTemplate
  ));

function readShotoutSettings(settings: z.output<typeof settingsSchema>, extras: TournamentExtras) {
  if (settings.tournamentFormat !== "shotout") return {};

  const template = extras.blindTemplates.find(({ id }) => id === settings.shotoutFinalTemplate);
  if (!template || template.levels[0]?.isBreak !== false || !settings.shotoutFinalStack) {
    redirect("/admin/settings?error=shotout_template");
  }

  return {
    shotoutFinal: {
      stack: settings.shotoutFinalStack,
      templateId: template.id,
      levels: templateLevelsWithAntes(template),
    },
  };
}

type SoundUpload = {
  bytes: Buffer;
  name: string;
  size: number;
  type: string;
};

async function readBountySettings(
  formData: FormData,
  extras: TournamentExtras,
  preset: TournamentPresetName | null,
  bountyMode: string,
) {
  const template = bountyMode === "standard" && formData.get("applyPresetPts") === "yes" && preset
    ? findPresetPtsTemplates(extras.pts, preset).bounty : null;
  const pts = template ? { bountyPoints: template.bountyPoints } : {};
  const enabled = bountyMode === "standard" && formData.get("bountySpecial") === "yes";
  if (enabled !== Boolean(getBountySpecial(extras.settings)) && hasBountyAwards(extras.players)) {
    redirect(await gamePath("/admin/settings?error=bounty_special_started"));
  }
  if (!enabled) return { bountySpecial: null, pts };

  const result = bountySpecialSchema.safeParse({
    nicknames: splitNicknames(String(formData.get("bountySpecialNicknames") ?? "")),
    points: Number(String(formData.get("bountySpecialPoints") ?? "").replace(",", ".")),
  });
  if (!result.success || result.data.points <= (template?.bountyPoints ?? extras.pts.bountyPoints)) {
    redirect(await gamePath("/admin/settings?error=bounty_special"));
  }
  return { bountySpecial: result.data, pts };
}

function cleanFileName(name: string) {
  return name.replace(/[^\wа-яА-ЯёЁ .()-]/g, "").trim().slice(0, 80) || "custom-sound";
}

function getSoundExtension(upload: { name: string; type: string }) {
  const extension = extname(upload.name).toLowerCase();
  if (SOUND_EXTENSIONS.has(extension)) return extension;

  if (!SOUND_MIME_TYPES.has(upload.type)) return ".mp3";

  switch (upload.type) {
    case "audio/ogg":
      return ".ogg";
    case "audio/mp4":
    case "audio/x-m4a":
      return ".m4a";
    case "audio/wav":
    case "audio/x-wav":
      return ".wav";
    default:
      return ".mp3";
  }
}

async function getSoundUpload(formData: FormData): Promise<SoundUpload | null> {
  const file = formData.get("blindAlertFile");
  if (!(file instanceof File) || file.size === 0) return null;

  return {
    bytes: Buffer.from(await file.arrayBuffer()),
    name: cleanFileName(file.name),
    size: file.size,
    type: file.type || "audio/mpeg",
  };
}

async function getLogoUpload(formData: FormData): Promise<LogoUploadPayload | null> {
  const dataUrlUpload = parseLogoDataUrl({
    dataUrl: String(formData.get("logoDataUrl") ?? ""),
    name: String(formData.get("logoFileName") ?? "logo.png"),
    type: String(formData.get("logoFileType") ?? "image/png"),
  });

  if (dataUrlUpload) return dataUrlUpload;

  const logo = formData.get("logo");
  if (!(logo instanceof File) || logo.size === 0) return null;

  return {
    bytes: Buffer.from(await logo.arrayBuffer()),
    name: logo.name,
    type: logo.type || "image/png",
  };
}

export async function updateTournamentSettings(formData: FormData) {
  const addonEnabled = formData.get("addonEnabled") === "yes";
  const parsed = settingsSchema.safeParse({
    addonChips: addonEnabled ? formData.get("addonChips") : undefined,
    addonEnabled,
    addonMinutes: formData.get("addonMinutes"),
    addonPrice: formData.get("addonPrice"),
    buyIn: formData.get("buyIn"),
    duoBuyIn: formData.get("duoBuyIn") ?? 0,
    doubleRebuyPrice: formData.get("doubleRebuyPrice") ?? 0,
    bountyMode: formData.get("bountyMode") ?? "off",
    funGame: formData.get("funGame") === "yes",
    logoUrl: formData.get("logoUrl"),
    maxAddons: formData.get("maxAddons") ?? 1,
    maxPlayersPerTable: formData.get("maxPlayersPerTable"),
    maxReentries: formData.get("maxReentries") ?? 1,
    name: formData.get("name"),
    pointsGuarantee: formData.get("pointsGuarantee") ?? undefined,
    rebuyPrice: formData.get("rebuyPrice"),
    cardsEnabled: formData.get("cardsEnabled") === "no" ? "no" : "yes",
    reentryEnabled: formData.get("reentryEnabled") === "yes" ? "yes" : "no",
    startingStack: formData.get("startingStack"),
    tablesCount: formData.get("tablesCount"),
    tournamentFormat: formData.get("tournamentFormat") ?? "regular",
    shotoutFinalStack: formData.get("shotoutFinalStack") ?? undefined,
    shotoutFinalTemplate: formData.get("shotoutFinalTemplate") ?? undefined,
    tournamentPreset: formData.get("tournamentPreset") ?? "",
    registrationMinutes: formData.get("registrationMinutes"),
    blindAlertSeconds: formData.get("blindAlertSeconds"),
    blindAlertSound: formData.get("blindAlertSound"),
  });

  if (!parsed.success) {
    redirect(await gamePath("/admin/settings?error=invalid_settings"));
  }
  const addonSettings = {
    addonEnabled,
    ...(parsed.data.addonChips === undefined ? {} : { addonChips: parsed.data.addonChips }),
  };

  if (!hasPublicEnv()) {
    const { extras: existingExtras, timerState } = await loadDemoPublicState();
    const bounty = await readBountySettings(formData, existingExtras, parsed.data.tournamentPreset, parsed.data.bountyMode);
    if (isTournamentUnderway(timerState.status)) {
      const shotoutError = validateUnderwayShotoutChange(parsed.data, existingExtras);
      if (shotoutError) redirect(await gamePath(`/admin/settings?error=${shotoutError}`));
    }
    const shotoutSettings = readShotoutSettings(parsed.data, existingExtras);
    let logoUrl = parsed.data.logoUrl || null;
    let customSoundUrl: string | null = null;
    let customSoundName: string | null = null;

    const logo = await getLogoUpload(formData);
    if (logo) {
      const resized = await prepareLogoImage(logo.bytes);
      const destPath = join(process.cwd(), "public", "demo-logo.png");
      await writeFile(destPath, resized);
      logoUrl = "/demo-logo.png";
    }

    const sound = await getSoundUpload(formData);
    if (sound) {
      if (sound.size > MAX_SOUND_FILE_SIZE) {
        redirect(await gamePath("/admin/settings?error=sound_too_large"));
      }
      const extension = getSoundExtension(sound);
      const destPath = join(process.cwd(), "public", `demo-alert-sound${extension}`);
      await writeFile(destPath, sound.bytes);
      customSoundUrl = `/demo-alert-sound${extension}`;
      customSoundName = sound.name;
    }

    await saveDemoTournamentSettings({
      logoUrl,
      name: parsed.data.name,
      startingStack: parsed.data.startingStack,
      registrationMinutes: parsed.data.registrationMinutes,
    });

    const finalSoundUrl = customSoundUrl || existingExtras.settings.blindAlertCustomSoundUrl;
    const finalSoundName = customSoundName || existingExtras.settings.blindAlertCustomSoundName;

    await saveDemoExtras({
      settings: {
        ...addonSettings,
        ...shotoutSettings,
        addonMinutes: parsed.data.addonMinutes,
        addonPrice: parsed.data.addonPrice,
        buyIn: parsed.data.buyIn,
        duoBuyIn: parsed.data.duoBuyIn,
        doubleRebuyPrice: parsed.data.doubleRebuyPrice,
        bountyType: parsed.data.bountyMode === "off" ? "standard" : parsed.data.bountyMode,
        bountySpecial: bounty.bountySpecial,
        funGame: parsed.data.funGame,
        isBounty: parsed.data.bountyMode !== "off",
        maxAddons: parsed.data.maxAddons,
        maxPlayersPerTable: parsed.data.maxPlayersPerTable,
        maxReentries: parsed.data.maxReentries,
        ...(parsed.data.pointsGuarantee === undefined ? {} : { pointsGuarantee: parsed.data.pointsGuarantee }),
        rebuyPrice: parsed.data.rebuyPrice,
        cardsEnabled: parsed.data.cardsEnabled === "yes",
        reentryEnabled: parsed.data.reentryEnabled === "yes",
        tablesCount: parsed.data.tablesCount,
        tournamentFormat: parsed.data.tournamentFormat,
        tournamentPreset: parsed.data.tournamentPreset,
        blindAlertSeconds: parsed.data.blindAlertSeconds,
        blindAlertSound: sound ? "custom" : parsed.data.blindAlertSound,
        ...(sound || existingExtras.settings.blindAlertCustomSoundUrl ? {
          blindAlertCustomSoundUrl: finalSoundUrl,
          blindAlertCustomSoundName: finalSoundName,
        } : {}),
      },
      pts: bounty.pts,
    });
    revalidatePath("/admin/settings");
    revalidatePath("/screen/demo");
    redirect(await gamePath("/admin/settings?saved=1"));
  }

  const supabase = await createSupabaseServerClient();
  const { data: tournament } = await gameQuery(supabase, "id, public_token, logo_url, name, starting_stack")
    .single();

  if (!tournament) {
    redirect(await gamePath("/admin/settings?error=no_tournament"));
  }

  const existingExtras = await loadTournamentExtras(tournament.id, supabase);
  const bounty = await readBountySettings(formData, existingExtras, parsed.data.tournamentPreset, parsed.data.bountyMode);
  if (selectedGame(supabase) && (
    parsed.data.name !== tournament.name || parsed.data.startingStack !== tournament.starting_stack ||
    parsed.data.buyIn !== existingExtras.settings.buyIn || parsed.data.duoBuyIn !== existingExtras.settings.duoBuyIn
  )) redirect(await gamePath("/admin/settings?error=poster_settings"));
  const shotoutError = validateUnderwayShotoutChange(parsed.data, existingExtras);
  if (shotoutError) {
    const { data: timer, error } = await supabase.from("timer_state").select("status").eq("tournament_id", tournament.id).single();
    if (error) throw error;
    if (isTournamentUnderway(timer.status as TimerStatus)) redirect(await gamePath(`/admin/settings?error=${shotoutError}`));
  }
  const shotoutSettings = readShotoutSettings(parsed.data, existingExtras);

  let logoUrl = parsed.data.logoUrl || null;
  const logo = await getLogoUpload(formData);

  if (logo) {
    const resized = await prepareLogoImage(logo.bytes);
    const path = `${tournament.id}/${Date.now()}.png`;
    const { error: uploadError } = await supabase.storage
      .from("tournament-logos")
      .upload(path, resized, { upsert: true, contentType: "image/png" });

    if (uploadError) {
      redirect(await gamePath("/admin/settings?error=logo_upload"));
    }

    const { data } = supabase.storage.from("tournament-logos").getPublicUrl(path);
    logoUrl = data.publicUrl;
  }

  let customSoundUrl: string | null = null;
  let customSoundName: string | null = null;
  const sound = await getSoundUpload(formData);

  if (sound) {
    if (sound.size > MAX_SOUND_FILE_SIZE) {
      redirect(await gamePath("/admin/settings?error=sound_too_large"));
    }
    const extension = getSoundExtension(sound);
    const path = `${tournament.id}/${Date.now()}-${crypto.randomUUID()}${extension}`;
    const { error: uploadError } = await supabase.storage
      .from(SOUND_STORAGE_BUCKET)
      .upload(path, sound.bytes, {
        contentType: sound.type || "audio/mpeg",
        upsert: true,
      });

    if (uploadError) {
      redirect(await gamePath("/admin/settings?error=sound_upload"));
    }

    const { data } = supabase.storage.from(SOUND_STORAGE_BUCKET).getPublicUrl(path);
    customSoundUrl = data.publicUrl;
    customSoundName = sound.name;
  }

  await supabase
    .from("tournaments")
    .update({
      ...(!selectedGame(supabase) ? { name: parsed.data.name, starting_stack: parsed.data.startingStack } : {}),
      registration_minutes: parsed.data.registrationMinutes,
      logo_url: logoUrl,
    })
    .eq("id", tournament.id);

  const finalSoundUrl = customSoundUrl || existingExtras.settings.blindAlertCustomSoundUrl;
  const finalSoundName = customSoundName || existingExtras.settings.blindAlertCustomSoundName;

  const { error: settingsError } = await supabase.rpc("patch_tournament_settings", {
    p_tournament_id: tournament.id,
    p_settings: {
      ...addonSettings,
      ...shotoutSettings,
      addonMinutes: parsed.data.addonMinutes,
      addonPrice: parsed.data.addonPrice,
      ...(!selectedGame(supabase) ? { buyIn: parsed.data.buyIn, duoBuyIn: parsed.data.duoBuyIn } : {}),
      doubleRebuyPrice: parsed.data.doubleRebuyPrice,
      bountyType: parsed.data.bountyMode === "off" ? "standard" : parsed.data.bountyMode,
      bountySpecial: bounty.bountySpecial,
      funGame: parsed.data.funGame,
      isBounty: parsed.data.bountyMode !== "off",
      maxAddons: parsed.data.maxAddons,
      maxPlayersPerTable: parsed.data.maxPlayersPerTable,
      maxReentries: parsed.data.maxReentries,
      ...(parsed.data.pointsGuarantee === undefined ? {} : { pointsGuarantee: parsed.data.pointsGuarantee }),
      rebuyPrice: parsed.data.rebuyPrice,
      cardsEnabled: parsed.data.cardsEnabled === "yes",
      reentryEnabled: parsed.data.reentryEnabled === "yes",
      tablesCount: parsed.data.tablesCount,
      tournamentFormat: parsed.data.tournamentFormat,
      tournamentPreset: parsed.data.tournamentPreset,
      blindAlertSeconds: parsed.data.blindAlertSeconds,
      blindAlertSound: sound ? "custom" : parsed.data.blindAlertSound,
      ...(sound || existingExtras.settings.blindAlertCustomSoundUrl ? {
        blindAlertCustomSoundUrl: finalSoundUrl,
        blindAlertCustomSoundName: finalSoundName,
      } : {}),
    },
    p_pts: bounty.pts,
  });
  if (settingsError) throw settingsError;

  if (
    parsed.data.tournamentFormat === "shotout" &&
    !existingExtras.shotoutFinalStartedAt &&
    parsed.data.tablesCount < existingExtras.settings.tablesCount
  ) {
    await tryStartShotoutFinal(createSupabaseAdminClient(), { tournamentId: tournament.id });
  }

  await broadcastPublicState(tournament.public_token as string);
  revalidatePath("/admin/settings");
  revalidatePath("/screen/[token]", "page");
  revalidatePath(`/screen/${tournament.public_token}`);
  redirect(await gamePath("/admin/settings"));
}
