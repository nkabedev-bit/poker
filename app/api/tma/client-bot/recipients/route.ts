import { NextResponse } from "next/server";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { buildNicknameKey } from "@/lib/players/nickname-key";

export const dynamic = "force-dynamic";

const MATCHES_SHOWN = 8;

type UserRow = {
  avatar_thumb_url: string | null;
  avatar_url: string | null;
  chat_id: number | string | null;
  display_name: string | null;
  id: string;
  nickname_key: string | null;
};

/**
 * Club accounts looked up by nickname for targeted broadcasts from the admin TMA.
 * Returns whether the account has a bot chat so the desk sees why a web-only player
 * cannot receive a Telegram message.
 */
export async function GET(request: Request) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const query = new URL(request.url).searchParams.get("q") ?? "";
  const key = buildNicknameKey(query);
  if (key.length < 2) return NextResponse.json({ players: [] });

  const { data, error } = await auth.supabase
    .from("client_bot_users")
    .select("id, display_name, avatar_url, avatar_thumb_url, nickname_key, chat_id")
    .not("display_name", "is", null)
    .like("nickname_key", `%${key}%`)
    .limit(MATCHES_SHOWN + 4);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const players = ((data ?? []) as UserRow[])
    .map((record) => ({
      avatarUrl: record.avatar_thumb_url ?? record.avatar_url,
      hasChat: record.chat_id !== null && record.chat_id !== undefined,
      id: record.id,
      key: record.nickname_key ?? "",
      name: record.display_name ?? "",
    }))
    .filter((player) => player.id && player.key && player.name)
    .sort((a, b) => {
      if (a.hasChat !== b.hasChat) return a.hasChat ? -1 : 1;
      const aExact = a.key === key ? 0 : a.key.startsWith(key) ? 1 : 2;
      const bExact = b.key === key ? 0 : b.key.startsWith(key) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
      return a.name.localeCompare(b.name, "ru");
    })
    .slice(0, MATCHES_SHOWN);

  return NextResponse.json({ players });
}
