import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeAnswerCallbackQuery, safeEditMessageText } from "@/lib/client-bot/callback-query";
import { maxMusicBytes, MusicFileError, readMusicBytes, readMusicPlaylist, saveMusicAudio, type MusicTrack } from "@/lib/music/audio";
import { downloadYandexTrack, hasYandexMusicToken, searchYandexCatalog } from "@/lib/music/yandex-catalog";
import { parseYandexTrackUrl } from "@/lib/music/yandex-tracks";
import { telegramApiRoot } from "@/lib/telegram/bot-client";

const testers = new Set([511564749, 384428007]);
const prompt = "Пришлите название трека, ссылку из Яндекс Музыки или аудиофайл MP3/M4A в ответ на это сообщение.";
const confirmationText = "Трек добавлен в очередь клуба. Для нового трека отправьте /music.";

function canRequestMusic(ctx: Context, secret: string): ctx is Context & { from: NonNullable<Context["from"]> } {
  return Boolean(secret && ctx.chat?.type === "private" && ctx.from && testers.has(ctx.from.id));
}

function repliesToMusicPrompt(ctx: Context) {
  const source = ctx.message?.reply_to_message;
  return source?.from?.id === ctx.me.id && source.text?.endsWith(prompt);
}

function signTrack(testerId: number, trackId: string, secret: string) {
  return createHmac("sha256", secret).update(`music:${testerId}:${trackId}`).digest("base64url").slice(0, 12);
}

function readSelection(input: string, testerId: number, secret: string) {
  const match = /^music:([a-f0-9-]{36}|y:\d{1,20}):([\w-]{12})$/.exec(input);
  if (!match) return null;
  const [, trackId, signature] = match;
  const expected = signTrack(testerId, trackId, secret);
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? trackId : null;
}

function musicId(key: string) {
  const digest = createHash("sha256").update(key).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
}

function submissionId(chatId: number, messageId: number, kind: "catalog" | "file") {
  return musicId(`telegram:music:${kind}:${chatId}:${messageId}`);
}

function askForTrack(ctx: Context, message?: string) {
  return ctx.reply(message ? `${message}\n\n${prompt}` : prompt, {
    reply_markup: { force_reply: true, input_field_placeholder: "Название, ссылка или файл" },
  });
}

function trackName(track: { artist: string | null; title: string }) {
  return [track.artist, track.title].filter(Boolean).join(" — ");
}

function words(value: string) {
  return value.toLocaleLowerCase("ru").replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? [];
}

async function offerTracks(ctx: Context, value: string, secret: string, fromId: number, getSupabase: () => SupabaseClient) {
  const input = value.trim();
  if (!input) {
    await askForTrack(ctx);
    return;
  }

  const isLink = /^https?:\/\//i.test(input);
  const link = isLink ? parseYandexTrackUrl(input) : null;
  if (input.length < 2 || input.length > (isLink ? 2048 : 150) || (isLink && !link)) {
    await askForTrack(ctx, "Проверьте название трека или ссылку.");
    return;
  }

  try {
    const playlist = await readMusicPlaylist(getSupabase());
    const terms = words(input);
    const localMatches = playlist.filter((track) => {
      if (link) return track.yandex_track_id === link.trackId;
      const name = words(trackName(track)).join(" ");
      return terms.length > 0 && terms.every((term) => name.includes(term));
    }).slice(0, 5);
    const matches = localMatches.map((track) => ({ id: track.id, artist: track.artist, title: track.title }));
    const searchCatalog = hasYandexMusicToken() && (link ? matches.length === 0 : matches.length < 5);
    if (searchCatalog) {
      try {
        const catalog = await searchYandexCatalog(link ? { trackId: link.trackId } : { query: input });
        const seen = new Set(localMatches.map((track) => track.yandex_track_id));
        for (const track of catalog) {
          if (matches.length === 5) break;
          if (seen.has(track.id)) continue;
          seen.add(track.id);
          matches.push({ ...track, id: `y:${track.id}` });
        }
      } catch (error) {
        if (matches.length === 0) throw error;
        console.error("Yandex Music search failed", error);
      }
    }

    if (matches.length === 0) {
      await askForTrack(ctx, searchCatalog
        ? "Трек не найден. Можно прислать ссылку на него или аудиофайл."
        : "В плейлисте клуба нет аудиофайла этого трека. Его можно прислать файлом.");
      return;
    }

    const keyboard = new InlineKeyboard();
    const results = matches.map((track, index) => {
      const signature = signTrack(fromId, track.id, secret);
      keyboard.text(matches.length === 1 ? "Подтвердить трек" : `Подтвердить №${index + 1}`, `music:${track.id}:${signature}`).row();
      return matches.length === 1 ? trackName(track) : `${index + 1}. ${trackName(track)}`;
    });

    await ctx.reply(`${results.length === 1 ? "Это тот трек?" : "Какой трек поставить?"}\n\n${results.join("\n")}`, { reply_markup: keyboard });
  } catch (error) {
    console.error("Music library search failed", error);
    await askForTrack(ctx, "Поиск сейчас недоступен. Можно прислать файл.");
  }
}

async function accountId(supabase: SupabaseClient, telegramId: number) {
  const { data, error } = await supabase.from("client_bot_users")
    .select("id").eq("telegram_id", telegramId).maybeSingle();
  if (error) throw error;
  return data?.id as string | undefined;
}

async function enqueueTrack(supabase: SupabaseClient, input: { id: string; userId: string; track: Pick<MusicTrack, "id" | "title" | "artist"> }) {
  const { error } = await supabase.from("music_track_prizes").upsert({
    account_id: input.userId,
    submission_id: input.id,
    submitted_at: new Date().toISOString(),
    audio_track_id: input.track.id,
    track_title: input.track.title,
    track_artist: input.track.artist,
  }, { onConflict: "submission_id", ignoreDuplicates: true });
  if (error) throw error;
}

async function downloadMusic(filePath: string) {
  const token = process.env.CLIENT_TELEGRAM_BOT_TOKEN;
  if (!token || !/^[-\w]+\/[\w.-]+$/.test(filePath)) throw new Error("Missing Telegram file path");

  const response = await fetch(`${telegramApiRoot()}/file/bot${token}/${filePath}`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  }).catch(() => { throw new Error("Telegram file download failed"); });
  if (!response.ok) throw new Error(`Telegram file download returned ${response.status}`);
  return readMusicBytes(response);
}

async function queueYandexTrack(ctx: Context, getSupabase: () => SupabaseClient, trackId: string, id: string, telegramId: number) {
  try {
    const supabase = getSupabase();
    const userId = await accountId(supabase, telegramId);
    if (!userId) {
      await ctx.reply("Сначала откройте профиль клуба через /start.");
      return;
    }
    const existing = await supabase.from("music_track_prizes").select("id")
      .eq("submission_id", id).maybeSingle();
    if (existing.error) throw existing.error;
    if (!existing.data) {
      const audioId = musicId(`yandex:music:${trackId}`);
      const saved = await supabase.from("music_audio_tracks")
        .select("id, title, artist").eq("id", audioId).maybeSingle();
      if (saved.error) throw saved.error;
      let track = saved.data as Pick<MusicTrack, "id" | "title" | "artist"> | null;
      if (!track) {
        const download = await downloadYandexTrack(trackId);
        if (!download) {
          await askForTrack(ctx, "Яндекс не отдаёт полную версию этого трека. Пришлите аудиофайл.");
          return;
        }
        track = { id: audioId, title: download.track.title, artist: download.track.artist };
        await saveMusicAudio(supabase, {
          ...track, artist: track.artist ?? undefined, bytes: download.bytes,
          name: `${trackId}.mp3`, inPlaylist: false, yandexTrackId: trackId,
        });
      }
      await enqueueTrack(supabase, { id, userId, track });
    }
    await safeEditMessageText(ctx, confirmationText, { inline_keyboard: [] });
  } catch (error) {
    console.error("Could not queue Yandex Music track", error);
    await askForTrack(ctx, error instanceof MusicFileError ? error.message
      : "Не удалось получить аудио из Яндекса. Можно прислать файл или выбрать другой трек.");
  }
}

export function registerMusicCommand(bot: Bot<Context>, getSupabase: () => SupabaseClient) {
  const secret = process.env.CLIENT_TELEGRAM_WEBHOOK_SECRET ?? "";

  bot.command("music", async (ctx) => {
    if (!canRequestMusic(ctx, secret)) return;
    await offerTracks(ctx, ctx.match, secret, ctx.from.id, getSupabase);
  });

  bot.on("message:text", async (ctx, next) => {
    if (!canRequestMusic(ctx, secret) || !repliesToMusicPrompt(ctx)) return next();
    await offerTracks(ctx, ctx.message.text, secret, ctx.from.id, getSupabase);
  });

  bot.on(["message:audio", "message:document"], async (ctx, next) => {
    if (!canRequestMusic(ctx, secret)) return next();
    if (!repliesToMusicPrompt(ctx) && ctx.message.caption?.trim() !== "/music") {
      await askForTrack(ctx, "Отправьте файл в ответ на /music или добавьте /music в подпись к файлу.");
      return;
    }

    const audio = ctx.message.audio;
    const file = audio ?? ctx.message.document;
    if (!file) return;
    if (file.file_size && file.file_size > maxMusicBytes) {
      await askForTrack(ctx, "Файл должен быть до 20 МБ.");
      return;
    }
    const telegramId = ctx.from.id;
    const id = submissionId(ctx.chat.id, ctx.message.message_id, "file");

    after(async () => {
      try {
        const supabase = getSupabase();
        const userId = await accountId(supabase, telegramId);
        if (!userId) {
          await ctx.reply("Сначала откройте профиль клуба через /start.");
          return;
        }

        const { file_path: filePath } = await ctx.api.getFile(file.file_id).catch(() => {
          throw new Error("Telegram getFile failed");
        });
        if (!filePath) throw new Error("Telegram did not return a file path");
        const filename = file.file_name || filePath.split("/").at(-1) || "";
        const title = audio?.title?.trim() || filename.replace(/\.(mp3|m4a)$/i, "");
        const artist = audio?.performer?.trim() || null;
        const bytes = await downloadMusic(filePath);
        await saveMusicAudio(supabase, { bytes, id, name: filename, title, artist: artist ?? undefined, inPlaylist: false });
        await enqueueTrack(supabase, { id, userId, track: { id, title, artist } });
        await ctx.reply(confirmationText);
      } catch (error) {
        if (error instanceof MusicFileError) {
          await askForTrack(ctx, error.message);
        } else {
          console.error("Could not save Telegram music file", error);
          await askForTrack(ctx, "Не удалось загрузить файл. Отправьте его ещё раз.");
        }
      }
    });
  });

  bot.callbackQuery(/^music:/, async (ctx) => {
    if (!canRequestMusic(ctx, secret) || !ctx.chat || !ctx.callbackQuery.message) {
      await safeAnswerCallbackQuery(ctx);
      return;
    }

    const trackId = readSelection(ctx.callbackQuery.data, ctx.from.id, secret);
    if (!trackId) {
      await safeAnswerCallbackQuery(ctx, "Отправьте /music, чтобы заново выбрать трек.");
      return;
    }

    await safeAnswerCallbackQuery(ctx);
    const id = submissionId(ctx.chat.id, ctx.callbackQuery.message.message_id, "catalog");
    const telegramId = ctx.from.id;
    if (trackId.startsWith("y:")) {
      after(() => queueYandexTrack(ctx, getSupabase, trackId.slice(2), id, telegramId));
      return;
    }

    try {
      const supabase = getSupabase();
      const userId = await accountId(supabase, telegramId);
      if (!userId) {
        await ctx.reply("Сначала откройте профиль клуба через /start.");
        return;
      }

      const { data: track, error } = await supabase.from("music_audio_tracks")
        .select("id, title, artist").eq("id", trackId).eq("in_playlist", true).maybeSingle();
      if (error) throw error;
      if (!track) {
        await askForTrack(ctx, "Этот трек убрали из фонового плейлиста. Можно прислать файл.");
        return;
      }

      await enqueueTrack(supabase, { id, userId, track });
      await safeEditMessageText(ctx, confirmationText, { inline_keyboard: [] });
    } catch (error) {
      console.error("Could not queue Telegram music request", error);
      await ctx.reply("Не удалось добавить трек. Попробуйте нажать кнопку ещё раз.");
    }
  });
}
