import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeAnswerCallbackQuery, safeEditMessageText } from "@/lib/client-bot/callback-query";
import { resolveYandexTrack, searchYandexTracks } from "@/lib/music/yandex-catalog";
import { parseYandexTrackUrl, type YandexTrack } from "@/lib/music/yandex-tracks";

const testers = new Set([511564749, 384428007]);
const prompt = "Пришлите в ответ название и исполнителя или ссылку на трек из Яндекс Музыки.";
const confirmPrefix = "music:";
const confirmationText = "Трек добавлен в очередь клуба. Для нового трека отправьте /music.";

function canRequestMusic(ctx: Context, secret: string): ctx is Context & { from: NonNullable<Context["from"]> } {
  return Boolean(secret && ctx.chat?.type === "private" && ctx.from && testers.has(ctx.from.id));
}

function signTrack(testerId: number, track: string, secret: string) {
  return createHmac("sha256", secret).update(`music:${testerId}:${track}`).digest("base64url").slice(0, 12);
}

function readSelection(input: string, testerId: number, secret: string) {
  const match = /^music:(\d{0,20}):(\d{1,20}):([\w-]{12})$/.exec(input);
  if (!match) return null;
  const [, albumId, trackId, signature] = match;
  const expected = signTrack(testerId, `${albumId}:${trackId}`, secret);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  return `https://music.yandex.ru${albumId ? `/album/${albumId}` : ""}/track/${trackId}`;
}

function submissionId(chatId: number, messageId: number) {
  const digest = createHash("sha256").update(`telegram:music:${chatId}:${messageId}`).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
}

function askForTrack(ctx: Context) {
  return ctx.reply(prompt, { reply_markup: { force_reply: true, input_field_placeholder: "Название или ссылка" } });
}

async function offerTracks(ctx: Context, value: string, secret: string, fromId: number) {
  const input = value.trim();
  if (!input) {
    await askForTrack(ctx);
    return;
  }

  const isLink = /^https?:\/\//i.test(input);
  if (input.length < 2 || input.length > (isLink ? 2048 : 150)) {
    await ctx.reply("Проверьте название трека или ссылку и повторите команду /music.");
    return;
  }

  try {
    let tracks: YandexTrack[];
    if (isLink) {
      const track = await resolveYandexTrack(input);
      tracks = track ? [track] : [];
    } else {
      tracks = await searchYandexTracks(input);
    }

    const keyboard = new InlineKeyboard();
    const results: string[] = [];
    for (const track of tracks) {
      const parsed = parseYandexTrackUrl(track.url);
      if (!parsed) continue;
      const selection = `${parsed.albumId ?? ""}:${parsed.trackId}`;
      const signature = signTrack(fromId, selection, secret);
      const label = [track.artist, track.title].filter(Boolean).join(" — ") || track.url;
      results.push(label);
      keyboard.text(tracks.length === 1 ? "Подтвердить трек" : `Подтвердить №${results.length}`, `${confirmPrefix}${selection}:${signature}`).row();
    }

    if (!results.length) {
      await ctx.reply("Доступный трек не найден. Отправьте /music и уточните название или вставьте ссылку на сам трек.");
      return;
    }
    const choices = results.length === 1 ? results[0] : results.map((text, index) => `${index + 1}. ${text}`).join("\n");
    await ctx.reply(`${results.length === 1 ? "Это тот трек?" : "Какой трек поставить?"}\n\n${choices}`, {
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  } catch (error) {
    console.error("Music catalog search failed", error);
    await ctx.reply("Поиск сейчас недоступен. Отправьте /music и вставьте ссылку на трек из Яндекс Музыки.");
  }
}

export function registerMusicCommand(bot: Bot<Context>, getSupabase: () => SupabaseClient) {
  const secret = process.env.CLIENT_TELEGRAM_WEBHOOK_SECRET ?? "";

  bot.command("music", async (ctx) => {
    if (!canRequestMusic(ctx, secret)) return;
    await offerTracks(ctx, ctx.match, secret, ctx.from.id);
  });

  bot.on("message:text", async (ctx, next) => {
    const source = ctx.message.reply_to_message;
    if (!canRequestMusic(ctx, secret) || source?.from?.id !== ctx.me.id || source.text !== prompt) {
      return next();
    }
    await offerTracks(ctx, ctx.message.text, secret, ctx.from.id);
  });

  bot.callbackQuery(/^music:/, async (ctx) => {
    if (!canRequestMusic(ctx, secret) || !ctx.chat || !ctx.callbackQuery.message) {
      await safeAnswerCallbackQuery(ctx);
      return;
    }

    const url = readSelection(ctx.callbackQuery.data, ctx.from.id, secret);
    if (!url) {
      await safeAnswerCallbackQuery(ctx, "Откройте свежий запрос через /music.");
      return;
    }

    await safeAnswerCallbackQuery(ctx);
    try {
      const supabase = getSupabase();
      const { data: account, error: accountError } = await supabase.from("client_bot_users")
        .select("id").eq("telegram_id", ctx.from.id).maybeSingle();
      if (accountError) throw accountError;
      if (!account) {
        await ctx.reply("Сначала откройте профиль клуба через /start.");
        return;
      }

      const track = await resolveYandexTrack(url);
      if (!track) {
        await ctx.reply("Трек недоступен в Яндекс Музыке. Отправьте /music и выберите другой.");
        return;
      }

      const { error } = await supabase.from("music_track_prizes").upsert({
        account_id: account.id,
        submission_id: submissionId(ctx.chat.id, ctx.callbackQuery.message.message_id),
        submitted_at: new Date().toISOString(),
        track_url: track.url,
        track_title: track.title,
        track_artist: track.artist,
      }, { onConflict: "submission_id", ignoreDuplicates: true });
      if (error) throw error;
      await safeEditMessageText(ctx, confirmationText, { inline_keyboard: [] });
    } catch (error) {
      console.error("Could not queue Telegram music request", error);
      await ctx.reply("Не удалось добавить трек. Попробуйте нажать кнопку ещё раз.");
    }
  });
}
