import { gameQuery } from "@/lib/games/scope";
import { webhookCallback, type Context } from "grammy";
import { createBot } from "@/lib/telegram/bot-client";
import { adjustFreeEntries } from "@/lib/free-entries/adjust";
import { formatPassGrantNotice, MAX_NEW_PASSES } from "@/lib/free-entries/passes";
import { offerPassForNextSignup } from "@/lib/free-entries/pass-offer";
import { notifyClientUser } from "@/lib/client-bot/notify";
import { createClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import {
  getPersistedPlayerLabel,
  readStoredPlayerLabels,
  removePersistedPlayerLabel,
  setPersistedPlayerLabel,
} from "@/lib/player-labels";
import { readTierLabel } from "@/lib/players/tier";
import {
  ADMIN_BOT_MENU_COMMANDS,
  buildAdminCommandsMessage,
  buildBirthdayDigestMessage,
} from "@/lib/admin-bot/messages";
import { buildRoleChangedReply, parseRoleCommand, ROLE_COMMAND_HELP } from "@/lib/admin-bot/role-command";
import {
  buildCurrentStaffAvailabilityPhoto,
  notifyStaffAvailability,
} from "@/lib/admin-bot/staff-availability";
import {
  buildWebPasswordSavedReply,
  parseWebPasswordCommand,
} from "@/lib/admin-bot/web-password-command";
import { isAccessManager, readRole, ROLE_LABELS, type TmaRole } from "@/lib/tma/roles";
import { hashWebPassword, verifyWebPassword } from "@/lib/tma/web-session";
import { UPCOMING_BIRTHDAY_DAYS } from "@/lib/google-sheets";
import { readBirthdayAccounts } from "@/lib/client-bot/birthday-store";
import { pickUpcomingBirthdaysFromAccounts } from "@/lib/client-bot/birthdays";

function getAdminSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

import {
  canManageFreeEntries,
  describeFreeEntries,
  parseFreeEntryCommand,
} from "@/lib/free-entries/command";
import { findClientBotUserByNickname } from "@/lib/client-bot/nickname-match";

export const dynamic = "force-dynamic";
export const maxDuration = 30; // max 30s timeout

const bot = createBot(process.env.TELEGRAM_BOT_TOKEN || "mock");

bot.on("poll_answer", async (ctx) => {
  await notifyStaffAvailability(
    getAdminSupabase(),
    ctx.pollAnswer,
    ctx.update.update_id,
    (chatId, photo, caption) => ctx.api.sendPhoto(chatId, photo, { caption }),
  );
});

bot.command("shifts", async (ctx) => {
  const telegramId = ctx.from?.id;
  if (!telegramId || !isAccessManager(telegramId)) {
    return ctx.reply("Это могут только главные админы.");
  }

  try {
    const result = await buildCurrentStaffAvailabilityPhoto(getAdminSupabase());
    if (!result) {
      return ctx.reply("Опрос по сменам ещё не отправлялся.");
    }
    await ctx.replyWithPhoto(result.photo, { caption: result.caption });
  } catch (err: unknown) {
    console.error("Error in /shifts command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Не удалось собрать таблицу смен: ${message}`);
  }
});

bot.command("start", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  const { data: admin } = await supabase
    .from("tma_admins")
    .select("telegram_id")
    .eq("telegram_id", adminId)
    .maybeSingle();

  if (admin) {
    await ctx.reply("Привет! Вы авторизованы. Нажмите на кнопку ниже, чтобы открыть панель управления.\n\nВсе команды — /info", {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "Управление турниром",
              web_app: { url: `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}/tma/players` },
            },
          ],
        ],
      },
    });
  } else {
    await ctx.reply("У вас нет доступа к этой панели.");
  }
});

/** The admin's role, or null for someone who is not an admin at all. */
async function readAdminRole(
  supabase: ReturnType<typeof getAdminSupabase>,
  adminId: number,
): Promise<TmaRole | null> {
  const { data } = await supabase
    .from("tma_admins")
    .select("role")
    .eq("telegram_id", adminId)
    .maybeSingle();

  return data ? readRole(adminId, data.role) : null;
}

/**
 * Lets a command through for a floor. A dealer is told the command is the floor's, and
 * anyone else that they have no access — the same refusal they got before roles.
 */
async function allowFloorCommand(ctx: Context, supabase = getAdminSupabase()) {
  const adminId = ctx.from?.id;
  if (!adminId) return false;

  const role = await readAdminRole(supabase, adminId);
  if (role === "floor") return true;

  await ctx.reply(
    role === "dealer"
      ? "Эта команда доступна только флору. Дилеру — /start и /info."
      : "У вас нет прав для выполнения этой команды.",
  );
  return false;
}

bot.command("info", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const role = await readAdminRole(getAdminSupabase(), adminId);
  if (!role) {
    return ctx.reply("У вас нет прав для выполнения этой команды.");
  }

  await ctx.reply(buildAdminCommandsMessage({ manager: isAccessManager(adminId), role }));
});

// Who has a birthday coming up, read straight from the "анкеты" sheet — the same source
// the nightly notification uses.
bot.command("birthday", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  if (!(await allowFloorCommand(ctx))) return;

  try {
    const accounts = await readBirthdayAccounts(getAdminSupabase());

    await ctx.reply(
      buildBirthdayDigestMessage(
        pickUpcomingBirthdaysFromAccounts(accounts, new Date(), UPCOMING_BIRTHDAY_DAYS),
      ),
    );
  } catch (err: unknown) {
    console.error("Error in /birthday command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Не удалось прочитать лист «анкеты»: ${message}`);
  }
});

// Who dropped out and when, so the desk knows whether a seat came free — and which
// evening it came free from. Reads only.
bot.command("cancel", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  if (!(await allowFloorCommand(ctx))) return;

  try {
    const { buildCancelledSignupsMessage, readCancelledSignups } = await import(
      "@/lib/admin-bot/cancellations"
    );

    await ctx.reply(buildCancelledSignupsMessage(await readCancelledSignups(getAdminSupabase())));
  } catch (err: unknown) {
    console.error("Error in /cancel command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Не удалось прочитать отмены: ${message}`);
  }
});

// Who changed their nickname in the app in the last month, so the desk still knows who
// "Chura" is when the regular it used to call "Mr.Fish" walks in. Reads only.
bot.command("changes", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  if (!(await allowFloorCommand(ctx))) return;

  try {
    const { buildNicknameChangesMessage, readNicknameChanges } = await import(
      "@/lib/admin-bot/nickname-changes"
    );

    await ctx.reply(buildNicknameChangesMessage(await readNicknameChanges(getAdminSupabase())));
  } catch (err: unknown) {
    console.error("Error in /changes command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Не удалось прочитать смены ников: ${message}`);
  }
});

// Bars a player from signing up for a week, and takes the bar off again. The club's
// answer to seats held and given back at the last minute; the door itself stays open.
async function changeSignupBan(ctx: Context, banned: boolean) {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  if (!(await allowFloorCommand(ctx, supabase))) return;

  const { banPlayerSignups, buildBanReply, parseBanCommand, unbanPlayerSignups } = await import(
    "@/lib/admin-bot/signup-ban-command"
  );

  const nickname = parseBanCommand(ctx.message?.text || "");
  if (!nickname) {
    return ctx.reply(banned ? "Использование: /ban <ник>" : "Использование: /unban <ник>");
  }

  try {
    if (!banned) {
      const lifted = await unbanPlayerSignups(supabase, nickname);
      return ctx.reply(
        lifted.ok
          ? `«${lifted.displayName}» снова может записываться на игры. Игроку написали в бот.`
          : lifted.error,
      );
    }

    const outcome = await banPlayerSignups(supabase, nickname);
    return ctx.reply(outcome.ok ? buildBanReply(outcome) : outcome.error);
  } catch (err: unknown) {
    console.error("Error in /ban command:", err);
    const message = err instanceof Error ? err.message : String(err);
    return ctx.reply(`Не удалось изменить запрет: ${message}`);
  }
}

bot.command("ban", async (ctx) => {
  await changeSignupBan(ctx, true);
});

bot.command("unban", async (ctx) => {
  await changeSignupBan(ctx, false);
});

// Lets a player who owes for an evening sign up anyway for a few days, and takes that
// back. The debt itself stays until it is paid or written off in «Касса → Долги».
async function changeDebtAllowance(ctx: Context, allowed: boolean) {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  if (!(await allowFloorCommand(ctx, supabase))) return;

  const { allowPlayerDebt, denyPlayerDebt, parseDebtCommand } = await import(
    "@/lib/admin-bot/debt-allow-command"
  );

  const rest = parseDebtCommand(ctx.message?.text || "");
  if (!rest) {
    return ctx.reply(allowed ? "Использование: /allowdebt <ник> [дней]" : "Использование: /denydebt <ник>");
  }

  try {
    return ctx.reply(
      allowed
        ? await allowPlayerDebt(supabase, { adminId, rest })
        : await denyPlayerDebt(supabase, rest),
    );
  } catch (err: unknown) {
    console.error("Error in /allowdebt command:", err);
    const message = err instanceof Error ? err.message : String(err);
    return ctx.reply(`Не удалось изменить разрешение: ${message}`);
  }
}

bot.command("allowdebt", async (ctx) => {
  await changeDebtAllowance(ctx, true);
});

bot.command("denydebt", async (ctx) => {
  await changeDebtAllowance(ctx, false);
});

// Registers the command list with Telegram so new commands show up in the "/" menu
// without a manual trip to BotFather.
bot.command("setupmenu", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  if (!(await allowFloorCommand(ctx))) return;

  try {
    await ctx.api.setMyCommands(ADMIN_BOT_MENU_COMMANDS);
    await ctx.reply(`Меню команд обновлено (${ADMIN_BOT_MENU_COMMANDS.length}). Нажмите «/» в поле ввода.`);
  } catch (err: unknown) {
    console.error("Error in /setupmenu command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Не удалось обновить меню: ${message}`);
  }
});

bot.command("addadmin", async (ctx) => {
  const telegramId = ctx.from?.id;
  if (!telegramId || !isAccessManager(telegramId)) {
    return ctx.reply("Это могут только главные админы.");
  }

  const text = ctx.message?.text || "";
  const parts = text.split(" ");
  if (parts.length !== 3) {
    return ctx.reply("Использование: /addadmin <telegram_id> <Имя>");
  }

  const newAdminId = parseInt(parts[1], 10);
  const name = parts.slice(2).join(" ");
  
  if (isNaN(newAdminId)) {
    return ctx.reply("Неверный ID");
  }

  const supabase = getAdminSupabase();
  const { error } = await supabase
    .from("tma_admins")
    .insert({ telegram_id: newAdminId, name, added_by: telegramId });

  if (error) {
    return ctx.reply(`Ошибка: ${error.message}`);
  }

  await ctx.reply(
    `Администратор ${name} (${newAdminId}) добавлен как дилер: «Зал» и «Вылеты». ` +
      `Полный доступ — /role ${newAdminId} флор`,
  );
});

bot.command("admins", async (ctx) => {
  const telegramId = ctx.from?.id;
  if (!telegramId || !isAccessManager(telegramId)) {
    return ctx.reply("Это могут только главные админы.");
  }

  const supabase = getAdminSupabase();
  const { data, error } = await supabase.from("tma_admins").select("*");

  if (error) return ctx.reply("Ошибка загрузки");

  if (!data || data.length === 0) {
    return ctx.reply("Список пуст.");
  }

  const msg = data
    .map((d) => `- ${d.name} (${d.telegram_id}) — ${ROLE_LABELS[readRole(d.telegram_id, d.role)]}`)
    .join("\n");
  await ctx.reply(`Список администраторов:\n${msg}\n\nСменить роль — /role <telegram_id> флор|дилер`);
});

bot.command("removeadmin", async (ctx) => {
  const telegramId = ctx.from?.id;
  if (!telegramId || !isAccessManager(telegramId)) {
    return ctx.reply("Это могут только главные админы.");
  }

  const parts = ctx.message?.text?.split(" ") || [];
  if (parts.length !== 2) {
    return ctx.reply("Использование: /removeadmin <telegram_id>");
  }

  const rmId = parseInt(parts[1], 10);
  if (isNaN(rmId)) return ctx.reply("Неверный ID");
  if (isAccessManager(rmId)) return ctx.reply("Главного админа удалить нельзя.");

  const supabase = getAdminSupabase();
  await supabase.from("tma_admins").delete().eq("telegram_id", rmId);
  await ctx.reply(`Админ ${rmId} удален.`);
});

// Floor or dealer. Only the two who run the staff decide, and their own role never moves.
bot.command("role", async (ctx) => {
  const telegramId = ctx.from?.id;
  if (!telegramId || !isAccessManager(telegramId)) {
    return ctx.reply("Это могут только главные админы.");
  }

  const command = parseRoleCommand(ctx.message?.text || "");
  if (!command) return ctx.reply(ROLE_COMMAND_HELP);

  if (isAccessManager(command.telegramId)) {
    return ctx.reply("У главного админа всегда полный доступ — его роль не меняется.");
  }

  const { data, error } = await getAdminSupabase()
    .from("tma_admins")
    .update({ role: command.role })
    .eq("telegram_id", command.telegramId)
    .select("name")
    .maybeSingle();

  if (error) return ctx.reply(`Ошибка: ${error.message}`);
  if (!data) {
    return ctx.reply(`Админа с ID ${command.telegramId} нет. Список — /admins, добавить — /addadmin.`);
  }

  await ctx.reply(buildRoleChangedReply(data.name, command.telegramId, command.role));
});

// The two shared passwords of the browser desk. The message carrying one is deleted
// before anything else happens, so the password never stays in the chat.
bot.command("webpass", async (ctx) => {
  const telegramId = ctx.from?.id;
  if (!telegramId || !isAccessManager(telegramId)) {
    return ctx.reply("Это могут только главные админы.");
  }

  const text = ctx.message?.text || "";
  await ctx.deleteMessage().catch((err: unknown) => {
    console.error("Failed to delete the /webpass message:", err);
  });

  const command = parseWebPasswordCommand(text);
  if ("error" in command) return ctx.reply(command.error);

  const supabase = getAdminSupabase();
  const otherRole: TmaRole = command.role === "floor" ? "dealer" : "floor";
  const { data: other, error: readError } = await supabase
    .from("tma_web_passwords")
    .select("password_hash")
    .eq("role", otherRole)
    .maybeSingle();

  if (readError) return ctx.reply(`Ошибка: ${readError.message}`);
  // One word for both would let whoever logs in first decide which role they got.
  if (other && verifyWebPassword(command.password, other.password_hash)) {
    return ctx.reply("Пароли флора и дилера должны различаться. Сообщение удалено, пришлите другой.");
  }

  const { error } = await supabase.from("tma_web_passwords").upsert({
    password_hash: hashWebPassword(command.password),
    role: command.role,
    updated_at: new Date().toISOString(),
    updated_by: telegramId,
  });

  if (error) return ctx.reply(`Ошибка: ${error.message}`);

  await ctx.reply(
    buildWebPasswordSavedReply(command.role, `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}/tma`),
  );
});

bot.command("clearsheet", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  if (!(await allowFloorCommand(ctx, supabase))) return;

  try {
    const { data: tournament } = await gameQuery(supabase, "id, public_token")
      .single();

    if (!tournament) {
      return ctx.reply("Ошибка: турнир не найден.");
    }

    const { getEliminationSheetName, getMoscowDayRange, clearTournamentSheet } = await import("@/lib/google-sheets");
    const spreadsheetId = process.env.GOOGLE_SHEET_ID;

    const { data: extrasData } = await supabase
      .from("tournament_extras")
      .select("data")
      .eq("tournament_id", tournament.id)
      .maybeSingle();
    const extras = extrasData?.data as { players?: unknown; settings?: { sheetsSessionStartedAt?: unknown } } | null | undefined;
    const sessionStartedAt = typeof extras?.settings?.sheetsSessionStartedAt === "string"
      ? extras.settings.sheetsSessionStartedAt
      : null;
    const { startIso, endIso } = getMoscowDayRange();
    const sheetName = getEliminationSheetName(sessionStartedAt);

    // 1. Delete bounty logs only for the current tournament sheet window
    await supabase
      .from("bounty_log")
      .delete()
      .eq("tournament_id", tournament.id)
      .gte("recorded_at", sessionStartedAt ?? startIso)
      .lt("recorded_at", sessionStartedAt ? new Date().toISOString() : endIso);

    // 2. Clear players in tournament_extras
    if (extras) {
      const currentPlayers = Array.isArray(extras.players)
        ? extras.players as Record<string, unknown>[]
        : [];
      const nextPlayers = currentPlayers.map((player) => ({
        ...player,
        status: "active",
        finishPlace: null,
        rebuys: 0,
        addons: 0,
        bountyCount: 0,
        mysteryBountyPoints: 0,
      }));
      const nextData = {
        ...extras,
        settings: extras.settings ?? {},
        players: nextPlayers,
      };
      await supabase
        .from("tournament_extras")
        .update({ data: nextData })
        .eq("tournament_id", tournament.id);
    }

    // 3. Reset timer state to not_started
    await supabase
      .from("timer_state")
      .update({
        status: "not_started",
        current_level_index: 0,
        level_started_at: null,
        paused_remaining_seconds: null,
        registration_closes_at: null,
        finished_at: null,
      })
      .eq("tournament_id", tournament.id);

    // 4. Clear Google Sheet today's sheet
    if (spreadsheetId) {
      await clearTournamentSheet(spreadsheetId, sheetName);
    }

    const { broadcastPublicState } = await import("@/lib/realtime/broadcast");
    await broadcastPublicState(tournament.public_token);

    revalidatePath("/admin/players");
    revalidatePath("/admin/timer");
    revalidatePath("/admin/settings");
    revalidatePath("/screen/[token]", "page");

    await ctx.reply(`Лист "${sheetName}" в Google Таблице и база данных турнира успешно очищены.`);
  } catch (err: unknown) {
    console.error("Error in /clearsheet command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Ошибка при очистке: ${message}`);
  }
});

// Rebuild the club's attendance tab on demand. The tab is rewritten on its own after every
// finish, so this is the first load (before any game has ended under the new code) and the
// repair when a finish happened while Google Sheets was unavailable. Reads only.
bot.command("visits", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  if (!(await allowFloorCommand(ctx, supabase))) return;

  try {
    const { syncAttendanceSheet, syncCancellationsSheet } = await import("@/lib/google-sheets");
    const result = await syncAttendanceSheet(supabase);

    // The cancellations tab is read beside attendance and rebuilt with it, so /visits
    // is the one command that brings both up to date.
    let cancellations: Awaited<ReturnType<typeof syncCancellationsSheet>> = null;
    try {
      cancellations = await syncCancellationsSheet(supabase);
    } catch (cancelError) {
      console.error("Failed to rebuild the cancellations sheet", cancelError);
    }

    if (!result) {
      return ctx.reply("Google Sheets не настроен: нет GOOGLE_SHEET_ID или GOOGLE_SERVICE_ACCOUNT_KEY.");
    }

    if (result.skipped) {
      return ctx.reply(`Лист «${result.sheetName}» не переписан: ${result.skipped}.`);
    }

    await ctx.reply(
      `Лист «${result.sheetName}» пересобран из базы.\n`
      + `Игроков: ${result.playerCount}`
      + (cancellations
        ? `\nЛист «${cancellations.sheetName}»: ${cancellations.playerCount}`
        : "\nЛист «отмены» пересобрать не удалось."),
    );
  } catch (err: unknown) {
    console.error("Error in /visits command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Ошибка при сборке листа посещений: ${message}`);
  }
});

// Rebuild the current game's sheet from bounty_log. The per-elimination sync runs in the
// background and its failures are swallowed, so a Google Sheets outage (a write-quota burst
// during rapid knockouts, most of all) silently leaves the sheet behind the database. The
// sync is a full rewrite, so a single successful run restores the sheet — this command is
// that run, on demand. Unlike /clearsheet it only READS the database; nothing is deleted.
bot.command("resync", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  if (!(await allowFloorCommand(ctx, supabase))) return;

  try {
    const { data: tournament } = await gameQuery(supabase, "id")
      .single();

    if (!tournament) {
      return ctx.reply("Ошибка: турнир не найден.");
    }

    const { getEffectiveSessionStart, syncTournamentToSheets } = await import("@/lib/google-sheets");

    const { data: extrasData } = await supabase
      .from("tournament_extras")
      .select("data")
      .eq("tournament_id", tournament.id)
      .maybeSingle();
    const extras = extrasData?.data as { settings?: { sheetsSessionStartedAt?: unknown } } | null | undefined;
    const rawSessionStart = typeof extras?.settings?.sheetsSessionStartedAt === "string"
      ? extras.settings.sheetsSessionStartedAt
      : null;
    // A stale session start makes the sync fall back to the current Moscow day, which after
    // midnight targets a different sheet than the game being restored. Say so explicitly:
    // the admin can still read the reported sheet name and see it is the wrong one.
    const sessionExpired = Boolean(rawSessionStart) && getEffectiveSessionStart(rawSessionStart) === null;

    const result = await syncTournamentToSheets(supabase, tournament.id);

    if (!result) {
      return ctx.reply("Google Sheets не настроен: нет GOOGLE_SHEET_ID или GOOGLE_SERVICE_ACCOUNT_KEY.");
    }

    const warning = sessionExpired
      ? "\n\nВнимание: сессия игры устарела (>12 часов), лист выбран по текущей дате."
      : "";

    await ctx.reply(
      `Лист "${result.sheetName}" пересобран из базы.\n`
      + `Вылетов: ${result.eliminationCount}\n`
      + `Игроков в зачёте: ${result.standingsCount}${warning}`,
    );
  } catch (err: unknown) {
    console.error("Error in /resync command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Ошибка при пересинхронизации: ${message}`);
  }
});

type ExtrasPlayer = Record<string, unknown> & { name?: unknown; label?: unknown };

async function loadTournamentAndPlayers(supabase: ReturnType<typeof getAdminSupabase>) {
  const { data: tournament } = await gameQuery(supabase, "id, public_token")
    .single();

  if (!tournament) return null;

  const { data: extrasData } = await supabase
    .from("tournament_extras")
    .select("data")
    .eq("tournament_id", tournament.id)
    .maybeSingle();

  const extras = (extrasData?.data ?? {}) as Record<string, unknown> & { players?: unknown };
  const players = Array.isArray(extras.players) ? (extras.players as ExtrasPlayer[]) : [];

  return { tournament, extras, players };
}

function findPlayersByName(players: ExtrasPlayer[], nickname: string) {
  const target = nickname.trim().toLowerCase();
  return players.filter(
    (player) => typeof player.name === "string" && player.name.trim().toLowerCase() === target,
  );
}

function isMissingSetPlayerLabelRpcError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = String((error as { message?: unknown }).message ?? "");
  return code === "PGRST202" || message.includes("set_player_label");
}

// Set (label is a string) or remove (label is null) a player's display label.
// Goes through the set_player_label RPC, which locks the tournament_extras row and
// patches ONLY the label data — so a registration/elimination/add-on committing at the
// same moment can never be clobbered. If the migration is not deployed yet, falls back
// to the legacy whole-extras rewrite (which carries the old lost-update risk) so the
// commands keep working regardless of deploy order.
// Returns the number of live roster players the label was applied to, or null when
// there is no tournament.
async function applyPlayerLabelChange(
  supabase: ReturnType<typeof getAdminSupabase>,
  nickname: string,
  label: string | null,
): Promise<number | null> {
  const { data: tournament } = await gameQuery(supabase, "id, public_token")
    .single();

  if (!tournament) return null;

  let matched: number;
  const { data, error } = await supabase.rpc("set_player_label", {
    p_tournament_id: tournament.id,
    p_nickname: nickname,
    p_label: label,
  });

  if (!error) {
    matched = Number((data as { matched?: unknown } | null)?.matched ?? 0);
  } else if (isMissingSetPlayerLabelRpcError(error)) {
    console.warn("set_player_label RPC is unavailable; falling back to legacy label write", error);
    const context = await loadTournamentAndPlayers(supabase);
    if (!context) return null;

    context.extras.playerLabels =
      label === null
        ? removePersistedPlayerLabel(
          context.extras.playerLabels as Record<string, string> | undefined,
          nickname,
        )
        : setPersistedPlayerLabel(
          context.extras.playerLabels as Record<string, string> | undefined,
          nickname,
          label,
        );
    const matches = findPlayersByName(context.players, nickname);
    for (const player of matches) player.label = label;

    const nextData = { ...context.extras, players: context.players };
    await supabase
      .from("tournament_extras")
      .update({ data: nextData })
      .eq("tournament_id", tournament.id);
    matched = matches.length;
  } else {
    throw error;
  }

  const { broadcastPublicState } = await import("@/lib/realtime/broadcast");
  await broadcastPublicState(tournament.public_token);

  return matched;
}

/** The label a nickname carries before a change; null when it has none or cannot be read. */
async function readLabelBeforeChange(
  supabase: ReturnType<typeof getAdminSupabase>,
  nickname: string,
) {
  try {
    return getPersistedPlayerLabel(await readStoredPlayerLabels(supabase), nickname);
  } catch (error) {
    console.error("Failed to read the player's label before changing it", error);
    return null;
  }
}

// The attendance tab shows each player's status, and a tier label (how a champion is
// crowned) wins over the count of games. A change that gives or takes one rebuilds the
// tab at once rather than at the next finish. Any other label ("дилер") leaves the tab
// alone: those are given during play, when the sheet's writes are spoken for.
function refreshStatusesAfterLabelChange(
  supabase: ReturnType<typeof getAdminSupabase>,
  labels: Array<string | null>,
) {
  if (!labels.some((label) => readTierLabel(label) !== null)) return;

  // After the response: a slow spreadsheet must not hold up the bot's answer.
  after(async () => {
    try {
      const { syncAttendanceSheet } = await import("@/lib/google-sheets");
      await syncAttendanceSheet(supabase);
    } catch (error) {
      console.error("Failed to refresh statuses in the attendance sheet", error);
    }
  });
}

bot.command("givecolor", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  if (!(await allowFloorCommand(ctx, supabase))) return;

  const text = ctx.message?.text || "";
  const match = text.match(/^\/givecolor(?:@\S+)?\s+(.+?)\s+to\s+(.+)$/i);
  if (!match) {
    return ctx.reply("Использование: /givecolor <метка> to <ник>");
  }

  const label = match[1].trim();
  const nickname = match[2].trim();

  try {
    // Always stores the label by nickname (works even when no game is running) and
    // applies it to any matching player(s) currently in the roster.
    const previousLabel = await readLabelBeforeChange(supabase, nickname);
    const matched = await applyPlayerLabelChange(supabase, nickname, label);
    if (matched === null) return ctx.reply("Ошибка: турнир не найден.");
    refreshStatusesAfterLabelChange(supabase, [previousLabel, label]);

    const liveNote =
      matched > 0
        ? `Применено в текущей игре (${matched}).`
        : "Сейчас игрок не в игре — метка применится при регистрации.";
    await ctx.reply(`Метка "${label}" сохранена для "${nickname}". ${liveNote}`);
  } catch (err: unknown) {
    console.error("Error in /givecolor command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Ошибка: ${message}`);
  }
});

async function changeFreeEntries(ctx: Context, direction: 1 | -1) {
  if (!canManageFreeEntries(ctx.from?.id, direction)) {
    return ctx.reply("Нет прав на эту команду.");
  }

  const parsed = parseFreeEntryCommand(ctx.message?.text || "");
  if (!parsed) {
    return ctx.reply(
      direction === 1
        ? "Использование: /free <ник> [сколько]"
        : "Использование: /delete free <ник> [сколько]",
    );
  }

  const supabase = getAdminSupabase();
  const match = await findClientBotUserByNickname(supabase, parsed.nickname);

  if (match.ambiguous) {
    return ctx.reply(`Ник «${parsed.nickname}» встречается у нескольких игроков — уточните.`);
  }
  if (!match.user) {
    return ctx.reply(`Игрок «${parsed.nickname}» не найден среди анкет.`);
  }

  // Counted inside the write: two admins handing out passes at once used to leave the
  // player with whatever the slower one had read a moment earlier. Taking away more
  // than a player holds still leaves them at zero rather than in debt.
  let change;
  try {
    change = await adjustFreeEntries(supabase, {
      delta: direction * parsed.count,
      holder: { accountId: match.user.id },
      source: "admin",
    });
  } catch (error) {
    console.error("Failed to change free entries", error);
    return ctx.reply("Не удалось изменить проходки. Попробуйте ещё раз.");
  }

  if (!change) {
    return ctx.reply("Не удалось изменить проходки. Попробуйте ещё раз.");
  }

  const next = change.after;
  const changed = direction === 1 ? parsed.count : Math.abs(change.after - change.before);
  const action = direction === 1 ? "Выдано" : "Снято";

  // Notify the player about the new pass expiration & cap, then offer it for their next game.
  if (direction === 1) {
    const playerNotice = formatPassGrantNotice({
      baseMessage: `🎟 Вам начислена проходка: ${describeFreeEntries(parsed.count)}.`,
      evicted: change.evicted,
      expiresAt: change.expiresAt,
      newCount: change.newAfter,
    });
    try {
      await notifyClientUser(supabase, match.user.id, playerNotice);
    } catch (notifyError) {
      console.error("Failed to notify player about admin free pass", notifyError);
    }
    await offerPassForNextSignup(supabase, { accountId: match.user.id });
  }

  const breakdown =
    typeof change.legacyAfter === "number" && typeof change.newAfter === "number"
      ? ` (legacy: ${change.legacyAfter}, новых: ${change.newAfter}/${MAX_NEW_PASSES})`
      : "";
  const capNote =
    direction === 1 && (change.evicted ?? 0) > 0
      ? `\nЛимит новых проходок (${MAX_NEW_PASSES}/${MAX_NEW_PASSES}): самые ранние обновлены с новым сроком действия.`
      : "";

  return ctx.reply(
    `${action}: ${describeFreeEntries(changed)} игроку «${match.user.displayName}».\n` +
      `Теперь у него ${next} проходок${breakdown}.${capNote}`,
  );
}

bot.command("free", async (ctx) => {
  await changeFreeEntries(ctx, 1);
});

// Telegram cannot register "/delete free" as one command, so the text is matched.
bot.hears(/^\/(?:delete\s*free|deletefree)(?:@\S+)?\b/i, async (ctx) => {
  await changeFreeEntries(ctx, -1);
});

bot.command("removecolor", async (ctx) => {
  const adminId = ctx.from?.id;
  if (!adminId) return;

  const supabase = getAdminSupabase();
  if (!(await allowFloorCommand(ctx, supabase))) return;

  const text = ctx.message?.text || "";
  const match = text.match(/^\/removecolor(?:@\S+)?\s+(.+)$/i);
  if (!match) {
    return ctx.reply("Использование: /removecolor <ник>");
  }

  const nickname = match[1].trim();

  try {
    // Always clears the stored label (works even when no game is running) and clears
    // it from any matching player(s) currently in the roster.
    const previousLabel = await readLabelBeforeChange(supabase, nickname);
    const matched = await applyPlayerLabelChange(supabase, nickname, null);
    if (matched === null) return ctx.reply("Ошибка: турнир не найден.");
    refreshStatusesAfterLabelChange(supabase, [previousLabel]);

    await ctx.reply(`Метка снята с "${nickname}" — и в текущей игре, и на будущих.`);
  } catch (err: unknown) {
    console.error("Error in /removecolor command:", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Ошибка: ${message}`);
  }
});

export const POST = webhookCallback(bot, "std/http", { secretToken: process.env.TELEGRAM_WEBHOOK_SECRET });
