import { NextResponse } from "next/server";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";
import { loadCurrentTournamentContext } from "@/lib/client-bot/server";
import { getPersistedPlayerLabel } from "@/lib/player-labels";
import { AvatarUploadError, uploadPlayerAvatar } from "@/lib/players/avatar-upload";
import { readPlayerGames } from "@/lib/players/profile";
import { resolvePlayerTier } from "@/lib/players/tier";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Stores the photo a player chose for their profile. */
export async function POST(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));

  try {
    const avatar = await uploadPlayerAvatar(auth.supabase, {
      dataUrl: typeof body?.dataUrl === "string" ? body.dataUrl : "",
      crop: body?.crop,
      // Only a GIF needs the profile's tier. Never take it from the request.
      getTier: async () => {
        const [context, played] = await Promise.all([
          loadCurrentTournamentContext(auth.supabase),
          readPlayerGames(auth.supabase, {
            nickname: auth.user.display_name ?? "",
            telegramId: auth.user.telegram_id,
          }),
        ]);
        return resolvePlayerTier({
          games: played.length,
          label: getPersistedPlayerLabel(context?.extras.playerLabels, auth.user.display_name),
        });
      },
      // Named by the Telegram id where there is one, so photos uploaded before the web
      // door existed keep the file they are already stored under.
      owner: String(auth.user.telegram_id ?? auth.user.id),
    });

    // Marked as the player's own, so the weekly Telegram sync leaves it alone.
    const { error } = await auth.supabase
      .from("client_bot_users")
      .update({
        avatar_is_custom: true,
        avatar_synced_at: new Date().toISOString(),
        avatar_thumb_url: avatar.thumbUrl,
        avatar_url: avatar.url,
      })
      .eq("id", auth.user.id);

    if (error) {
      const missingColumn = String(error.message ?? "").includes("avatar_is_custom");

      return NextResponse.json(
        {
          error: missingColumn
            ? "Миграция 202609040004 не применена — фото не сохраняется"
            : (error.message ?? "Не удалось сохранить фото"),
        },
        { status: 500 },
      );
    }

    return NextResponse.json({ avatarUrl: avatar.url });
  } catch (error) {
    if (error instanceof AvatarUploadError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    console.error("Failed to store a profile photo", error);
    return NextResponse.json({ error: "Не удалось сохранить фото" }, { status: 500 });
  }
}

/** Goes back to the Telegram photo: the next sync fetches it again. */
export async function DELETE(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const { error } = await auth.supabase
    .from("client_bot_users")
    .update({
      avatar_is_custom: false,
      avatar_synced_at: null,
      avatar_thumb_url: null,
      avatar_url: null,
    })
    .eq("id", auth.user.id);

  if (error) throw error;

  return NextResponse.json({ avatarUrl: null });
}
