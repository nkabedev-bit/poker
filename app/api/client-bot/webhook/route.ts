import { issueLoginLink, LOGIN_LINK_MINUTES } from "@/lib/auth/one-time";
import { dispatchDecemberInvitations, parseDecemberAnswer } from "@/lib/events/december-final";
import { answerStartAttendance, parseStartAttendance } from "@/lib/events/start-attendance";
import { after } from "next/server";
import { webhookCallback, type Context } from "grammy";
import { createBot } from "@/lib/telegram/bot-client";
import { createClient } from "@supabase/supabase-js";
import { notifyStaffAvailability } from "@/lib/admin-bot/staff-availability";
import {
  buildClientWelcomeReplyMarkup,
  CLIENT_BOT_GREETING,
  CLIENT_BOT_WELCOME_TEXT,
  GET_PASSWORD_CALLBACK_DATA,
} from "@/lib/client-bot/registration";
import { buildPasswordReply, issueClientLoginPassword } from "@/lib/client-bot/password-command";
import { safeAnswerCallbackQuery, safeEditMessageText } from "@/lib/client-bot/callback-query";
import {
  dispatchMoscowInvitations, parseQualifierAnswer, qualifierPosterButton, saveQualifierAnswer,
} from "@/lib/events/moscow-final";
import { registerMusicCommand } from "@/lib/client-bot/music-command";
import { registerReviewCommands } from "@/lib/client-bot/review-command";
import { shouldRefreshAvatar } from "@/lib/client-bot/avatar-policy";
import { syncClientBotAvatar } from "@/lib/client-bot/avatar";
import {
  parsePassOfferCallback,
  passOfferAnswerText,
  type PassOfferAnswer,
} from "@/lib/free-entries/pass-offer";
import { switchSignupPass } from "@/lib/free-entries/switch-pass";
import {
  findRescheduleNotice,
  parseRescheduleCallback,
  rescheduleAnswerText,
  type RescheduleAnswer,
} from "@/lib/events/reschedule-notice";
import { answerRescheduleNotice } from "@/lib/events/reschedule-answers";
import {
  answerPassRefusalNotice,
  findPassRefusalNotice,
  parsePassRefusalCallback,
  passRefusalAnswerText,
  type PassRefusalAnswer,
} from "@/lib/events/pass-refusal-notice";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// The bot is a doorway, nothing more: everything a player does — the questionnaire,
// the tournament schedule, signing up, the profile — lives in the mini-app. The bot
// still owns the client_bot_users row, which is what the mini-app authenticates
// against, what the broadcasts are sent to, and where the avatar shown in the club
// standings comes from.
function getAdminSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

function getBotToken() {
  return process.env.CLIENT_TELEGRAM_BOT_TOKEN || "mock";
}

async function upsertClientBotUser(ctx: Context) {
  if (ctx.chat?.type && ctx.chat.type !== "private") return;
  const telegramId = ctx.from?.id;
  const chatId = ctx.chat?.id;
  if (!telegramId || !chatId) return;

  const from = ctx.from;
  const supabase = getAdminSupabase();

  await supabase.from("client_bot_users").upsert(
    {
      chat_id: chatId,
      first_name: from?.first_name ?? null,
      last_name: from?.last_name ?? null,
      telegram_id: telegramId,
      username: from?.username ?? null,
    },
    { onConflict: "telegram_id" },
  );

  // Telegram only hands the mini-app the photo of whoever opened it, so every other
  // face in the rating table has to be fetched here and stored. It runs after the
  // reply is sent: a slow download must never delay the bot.
  const { data } = await supabase
    .from("client_bot_users")
    .select("id, avatar_synced_at, avatar_is_custom")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (!data?.avatar_is_custom && shouldRefreshAvatar(data?.avatar_synced_at ?? null, new Date())) {
    after(async () => {
      try {
        await syncClientBotAvatar({ supabase, telegramId, token: getBotToken() });
      } catch (error) {
        console.error("Non-critical avatar sync error:", error);
      }
    });
  }
  return data?.id as string | undefined;
}

async function sendWelcome(ctx: Context, accountId?: string) {
  // Telegram rejects web_app buttons in groups and keeps retrying the update.
  if (ctx.chat?.type && ctx.chat.type !== "private") return;
  let loginUrl: string | undefined;
  if (accountId && ctx.chat?.type === "private" && ctx.chat.id === ctx.from?.id) {
    try {
      loginUrl = await issueLoginLink(getAdminSupabase(), accountId);
    } catch {
      console.error("Could not issue login link for /start");
    }
  }
  const welcome = loginUrl
    ? `${CLIENT_BOT_GREETING}\n\n«Войти на сайт» откроет твой профиль без пароля. Ссылка одноразовая, действует ${LOGIN_LINK_MINUTES} минут. Не пересылай её. Для новой ссылки отправь /start.`
    : CLIENT_BOT_WELCOME_TEXT;
  await ctx.reply(welcome, {
    protect_content: Boolean(loginUrl),
    reply_markup: buildClientWelcomeReplyMarkup(loginUrl),
  });
}

const bot = createBot(getBotToken());

bot.on("poll_answer", async (ctx) => {
  await notifyStaffAvailability(
    getAdminSupabase(),
    ctx.pollAnswer,
    ctx.update.update_id,
    (chatId, photo, caption) => {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
      return createBot(token).api.sendPhoto(chatId, photo, { caption });
    },
  );
});

/** The pass a "1+1" link carries: t.me/<bot>?start=duo_<token>. */
const DUO_INVITE_PREFIX = "duo_";
/** Deep link from the web login page: t.me/<bot>?start=password. */
const PASSWORD_START_PAYLOAD = "password";

bot.command("start", async (ctx) => {
  const accountId = await upsertClientBotUser(ctx);

  // Somebody arriving on a friend's link is here for one reason. The account exists by
  // now — upsert made it — so the ticket's second half is theirs before they are even
  // shown the door into the app.
  const payload = String(ctx.match ?? "").trim();
  if (payload === PASSWORD_START_PAYLOAD) {
    await replyWithLoginPassword(ctx);
    return;
  }

  if (payload.startsWith(DUO_INVITE_PREFIX)) {
    await takeUpDuoInvite(ctx, payload.slice(DUO_INVITE_PREFIX.length));
  }

  await sendWelcome(ctx, accountId);
});

/**
 * Hands the invitation to whoever followed the link.
 *
 * Never stops the welcome: a token already spent, or one the club no longer has, is
 * worth a line of explanation rather than a door that fails to open.
 */
async function takeUpDuoInvite(ctx: Context, token: string) {
  const telegramId = ctx.from?.id;
  if (!telegramId || !token) return;

  const supabase = getAdminSupabase();
  const { data } = await supabase
    .from("client_bot_users")
    .select("id")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  const userId = (data as { id?: string } | null)?.id;
  if (!userId) return;

  try {
    const { claimDuoInvite } = await import("@/lib/events/duo");
    const outcome = await claimDuoInvite(supabase, { token, userId });

    await ctx.reply(
      outcome.error === null
        ? "Вас зовут вторым игроком по билету 1+1 — откройте приложение и подтвердите."
        : outcome.error === "taken"
          ? "Вас уже зовут вторым игроком на этот турнир."
          : "Приглашение больше не действует — возможно, его уже приняли.",
    );
  } catch (error) {
    console.error("Could not take up the pair invitation", error);
  }
}

registerMusicCommand(bot, getAdminSupabase);
const secretToken = process.env.CLIENT_TELEGRAM_WEBHOOK_SECRET;
if (secretToken) registerReviewCommands(bot, getAdminSupabase);

/**
 * Issues a personal web login password for this player so they can sign in on the
 * website from a regular browser without Yandex ID or Telegram's mini-app.
 */
async function replyWithLoginPassword(ctx: Context) {
  if (ctx.chat?.type !== "private") {
    await ctx.reply("Напишите мне в личные сообщения, чтобы получить пароль для входа.");
    return;
  }

  await upsertClientBotUser(ctx);

  const telegramId = ctx.from?.id;
  if (!telegramId) {
    await ctx.reply("Не удалось определить ваш аккаунт.");
    return;
  }

  const outcome = await issueClientLoginPassword(getAdminSupabase(), {
    secret: process.env.SESSION_SECRET,
    telegramId,
  });

  if (!outcome.ok) {
    const message =
      outcome.reason === "not_configured"
        ? "Вход по паролю пока не настроен на сервере."
        : outcome.reason === "account_missing"
          ? "Аккаунт не найден. Нажмите /start, чтобы зарегистрироваться."
          : "Не удалось создать пароль. Попробуйте позже.";
    await ctx.reply(message);
    return;
  }

  const { replyMarkup, text } = buildPasswordReply(outcome);
  await ctx.reply(text, { parse_mode: "HTML", reply_markup: replyMarkup });
}

bot.command("password", replyWithLoginPassword);

bot.on("message", async (ctx) => {
  await upsertClientBotUser(ctx);
  await sendWelcome(ctx);
});

/**
 * The answer to "use the pass on your next game?" — the one question the bot still asks
 * itself, because a pass won after the poster filled up is worth a tap, not a trip into
 * the app. The question is replaced by what came of it, so it cannot be answered twice.
 */
async function answerPassOffer(ctx: Context, answer: PassOfferAnswer) {
  await safeAnswerCallbackQuery(ctx);

  const telegramId = ctx.from?.id;
  if (!answer.accept || !telegramId) {
    await safeEditMessageText(ctx, passOfferAnswerText(answer, null));
    return;
  }

  const supabase = getAdminSupabase();
  const { data: account } = await supabase
    .from("client_bot_users")
    .select("id, free_entries, gender")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  const holder = account;
  let outcome = null;
  try {
    outcome = holder
      ? await switchSignupPass(supabase, {
          account: holder,
          eventId: answer.eventId,
          usePass: "regular",
        })
      : null;
  } catch (error) {
    console.error("Could not switch the ticket to the pass", error);
    await safeEditMessageText(ctx, "Не получилось сменить билет. Попробуйте в афише.");
    return;
  }

  await safeEditMessageText(ctx, passOfferAnswerText(answer, outcome));
}

/**
 * "Can you still come?" after a game moved to another hour. The question is replaced
 * by what came of the answer, so it cannot be answered twice; when the answer could
 * not be saved, the buttons stay for another tap.
 */
async function answerReschedule(ctx: Context, answer: RescheduleAnswer) {
  await safeAnswerCallbackQuery(ctx);

  const notice = findRescheduleNotice(answer.eventId);
  const telegramId = ctx.from?.id;
  if (!notice || !telegramId) return;

  try {
    const outcome = await answerRescheduleNotice(getAdminSupabase(), { answer, telegramId });
    if (!outcome) return;

    console.info("Reschedule answer", {
      accept: answer.accept,
      eventId: answer.eventId,
      outcome: outcome.kind,
      telegramId,
    });
    await safeEditMessageText(ctx, rescheduleAnswerText(notice, outcome));
  } catch (error) {
    console.error("Could not save the answer to the reschedule notice", {
      answer,
      error,
      telegramId,
    });
    await ctx.reply("Не получилось записать ответ. Нажмите кнопку ещё раз чуть позже.");
  }
}

/**
 * "Keep the seat at its price?" after a side event turned out to take no pass. The
 * question is replaced by what came of the answer, so it cannot be answered twice; when
 * the answer could not be saved, the buttons stay for another tap.
 */
async function answerPassRefusal(ctx: Context, answer: PassRefusalAnswer) {
  await safeAnswerCallbackQuery(ctx);

  const notice = findPassRefusalNotice(answer.eventId);
  const telegramId = ctx.from?.id;
  if (!notice || !telegramId) return;

  try {
    const outcome = await answerPassRefusalNotice(getAdminSupabase(), { answer, telegramId });
    if (!outcome) return;

    console.info("Pass refusal answer", {
      accept: answer.accept,
      eventId: answer.eventId,
      outcome: outcome.kind,
      telegramId,
    });
    await safeEditMessageText(ctx, passRefusalAnswerText(notice, outcome));
  } catch (error) {
    console.error("Could not save the answer to the pass refusal notice", {
      answer,
      error,
      telegramId,
    });
    await ctx.reply("Не получилось записать ответ. Нажмите кнопку ещё раз чуть позже.");
  }
}

// Menus from before the mini-app take-over may still be sitting in old chats. Answer
// the callback so Telegram stops spinning, then point the player at the app.
bot.on("callback_query", async (ctx) => {
  if (ctx.callbackQuery.data === GET_PASSWORD_CALLBACK_DATA) {
    await safeAnswerCallbackQuery(ctx);
    await replyWithLoginPassword(ctx);
    return;
  }

  const attendance = parseStartAttendance(ctx.callbackQuery.data);
  if (attendance && ctx.from) {
    let reply;
    try {
      reply = await answerStartAttendance(getAdminSupabase(), ctx.from.id, attendance);
    } catch (error) {
      console.error("Could not save tournament attendance", error);
      await safeAnswerCallbackQuery(ctx, "Не удалось записать ответ. Попробуйте ещё раз.");
      return;
    }
    await safeAnswerCallbackQuery(ctx, reply ?? "Вопрос больше не актуален.");
    if (reply) await safeEditMessageText(ctx, reply);
    return;
  }

  const december = parseDecemberAnswer(ctx.callbackQuery.data);
  if (december && ctx.from) {
    await safeAnswerCallbackQuery(ctx);
    const db = getAdminSupabase();
    try {
      const { data, error } = await db.rpc("answer_december_invite", {
        p_rank: december.rank, p_telegram: ctx.from.id, p_accept: december.accept,
      });
      if (error?.message === "Other game booked") {
        await ctx.reply("Вы уже записаны на другой турнир в воскресенье. Чтобы перейти в турнир топ-10, отмените прежнюю запись и снова нажмите «Да».");
        return;
      }
      if (error) throw error;
      if (data === "full") {
        await ctx.reply("Все места заняты. Обратитесь к администратору.");
        return;
      }
      if (data === "no") after(() => dispatchDecemberInvitations(db));
      await safeEditMessageText(ctx, data === "yes"
        ? "Вы записаны на воскресный турнир с повышенной гарантией очков."
        : data === "no" ? "Спасибо, записали ваш отказ." : "Это приглашение больше не действует.");
    } catch (error) {
      console.error("December invitation answer failed", error);
      await ctx.reply("Не удалось подтвердить ответ. Нажмите кнопку ещё раз чуть позже.");
    }
    return;
  }

  const qualifier = parseQualifierAnswer(ctx.callbackQuery.data);
  if (qualifier && ctx.from) {
    await safeAnswerCallbackQuery(ctx);
    const supabase = getAdminSupabase();
    try {
      const answer = await saveQualifierAnswer(supabase, qualifier.rank, ctx.from.id, qualifier.accept);
      if (answer === "yes") {
        await safeEditMessageText(ctx, "Вы записаны на финал отбора в Москву.", qualifierPosterButton());
      } else {
        await safeEditMessageText(ctx, answer === "no"
          ? "Спасибо, записали ваш отказ."
          : "Это приглашение больше не действует.");
      }
      after(async () => {
        try {
          await dispatchMoscowInvitations(supabase);
        } catch (error) {
          console.error("Could not dispatch the Moscow final updates", error);
        }
      });
    } catch (error) {
      console.error("Could not save an answer to the Moscow final invitation", error);
      await ctx.reply("Не получилось записать ответ. Нажмите кнопку ещё раз чуть позже.");
    }
    return;
  }

  const passOffer = parsePassOfferCallback(ctx.callbackQuery.data);
  if (passOffer) {
    await answerPassOffer(ctx, passOffer);
    return;
  }

  const reschedule = parseRescheduleCallback(ctx.callbackQuery.data);
  if (reschedule) {
    await answerReschedule(ctx, reschedule);
    return;
  }

  const passRefusal = parsePassRefusalCallback(ctx.callbackQuery.data);
  if (passRefusal) {
    await answerPassRefusal(ctx, passRefusal);
    return;
  }

  await safeAnswerCallbackQuery(ctx);
  await upsertClientBotUser(ctx);
  await sendWelcome(ctx);
});

export const POST = webhookCallback(bot, "std/http", {
  secretToken,
});
