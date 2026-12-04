import { z } from "zod";
import { hasMusicAdminSession } from "@/lib/music/admin-session";
import { musicBucket } from "@/lib/music/audio";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!await hasMusicAdminSession()) return new Response(null, { status: 401 });
  const { id } = await params;
  // Telegram audio IDs are derived from hashes, which do not set UUID version bits.
  if (!z.guid().safeParse(id).success) return new Response(null, { status: 404 });

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.from("music_audio_tracks")
    .select("object_path").eq("id", id).maybeSingle();
  if (error) return new Response(null, { status: 503 });
  if (!data) return new Response(null, { status: 404 });
  const signed = await supabase.storage.from(musicBucket).createSignedUrl(data.object_path, 6 * 60 * 60);
  if (signed.error) return new Response(null, { status: 503 });
  return new Response(null, { status: 307, headers: { Location: signed.data.signedUrl, "Cache-Control": "private, no-store" } });
}
