import "server-only";

import { InlineKeyboard, InputFile, type Api, type Bot, type Context } from "grammy";
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeAnswerCallbackQuery } from "@/lib/client-bot/callback-query";

export const REVIEW_MODERATOR_ID = 384428007;
const PAGE_SIZE = 5;
const reviewAction = /^rgis:(approve|reject|next):([a-f0-9-]{36})$/;

type ReviewPhoto = { id: string; screenshot: string };

function isModerator(ctx: Context) {
  return ctx.chat?.type === "private" && ctx.chat.id === REVIEW_MODERATOR_ID && ctx.from?.id === REVIEW_MODERATOR_ID;
}

export async function sendReviewToModerator(api: Api, review: ReviewPhoto, name: string | null) {
  const keyboard = new InlineKeyboard()
    .text("Одобрить", `rgis:approve:${review.id}`)
    .text("Отклонить", `rgis:reject:${review.id}`);

  await api.sendPhoto(REVIEW_MODERATOR_ID, new InputFile(Buffer.from(review.screenshot, "base64"), "review.jpg"), {
    caption: `Отзыв в 2ГИС · ${name?.trim().slice(0, 120) || "Игрок"}\nЗаявка ${review.id}`,
    protect_content: true,
    reply_markup: keyboard,
  });
}

async function showPending(ctx: Context, supabase: SupabaseClient, cursor?: string) {
  let query = supabase.from("lucky_wheel_reviews")
    .select("id, screenshot, client_bot_users(display_name)")
    .eq("status", "pending").order("id").limit(PAGE_SIZE + 1);
  if (cursor) query = query.gt("id", cursor);

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as unknown as Array<ReviewPhoto & {
    client_bot_users: { display_name: string | null } | null;
  }>;
  if (!rows.length) {
    await ctx.reply(cursor ? "Следующих заявок нет." : "Новых заявок нет.");
    return;
  }

  for (const review of rows.slice(0, PAGE_SIZE)) {
    await sendReviewToModerator(ctx.api, review, review.client_bot_users?.display_name ?? null);
  }
  if (rows.length > PAGE_SIZE) {
    await ctx.reply("В очереди есть ещё заявки.", {
      reply_markup: new InlineKeyboard().text("Следующие заявки", `rgis:next:${rows[PAGE_SIZE - 1].id}`),
    });
  }
}

export function registerReviewCommands(bot: Bot<Context>, getSupabase: () => SupabaseClient) {
  bot.command("reviews", async (ctx) => {
    if (!isModerator(ctx)) return;

    try {
      await showPending(ctx, getSupabase());
    } catch (error) {
      console.error("Could not load 2GIS review requests", error);
      await ctx.reply("Не удалось загрузить заявки. Попробуйте /reviews ещё раз.");
    }
  });

  bot.callbackQuery(reviewAction, async (ctx) => {
    if (!isModerator(ctx)) {
      await safeAnswerCallbackQuery(ctx, "Нет доступа.");
      return;
    }

    const [, action, id] = ctx.match;
    const supabase = getSupabase();
    if (action === "next") {
      await safeAnswerCallbackQuery(ctx);
      try {
        await showPending(ctx, supabase, id);
      } catch (error) {
        console.error("Could not load the next 2GIS review requests", error);
        await ctx.reply("Не удалось загрузить заявки. Попробуйте /reviews ещё раз.");
      }
      return;
    }

    const status = action === "approve" ? "approved" : "rejected";
    const { data, error } = await supabase.from("lucky_wheel_reviews")
      .update({ status, decided_at: new Date().toISOString(), screenshot: null })
      .eq("id", id).eq("status", "pending").select("id").maybeSingle();

    if (error) {
      console.error("Could not decide the 2GIS review request", error);
      await safeAnswerCallbackQuery(ctx, "Не удалось записать решение. Попробуйте ещё раз.");
      return;
    }

    const outcome = !data ? "Заявка уже рассмотрена." : status === "approved"
      ? "Одобрено. Игрок получил 1 спин." : "Заявка отклонена.";
    await safeAnswerCallbackQuery(ctx, outcome);
    await ctx.editMessageCaption({
      caption: `${outcome}\nЗаявка ${id}`,
      reply_markup: { inline_keyboard: [] },
    }).catch((editError) => console.warn("Could not update the Telegram review card", editError));
  });
}
