import { NextResponse } from "next/server";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { PLAYER_GENDER_LABELS, type PlayerGender } from "@/lib/client-bot/registration";
import { loadActivePasses, summarizeFreePasses } from "@/lib/free-entries/passes";

export const dynamic = "force-dynamic";

type ProfileAnswers = {
  agreementAccepted?: boolean;
  birthDate?: string;
  discoverySource?: string;
  fullName?: string;
  invitedBy?: string;
  nickname?: string;
  notificationsConsent?: boolean;
  phone?: string;
  ratingConsent?: boolean;
};

/**
 * The questionnaire a player filled in when they joined, as the club stored it. The
 * admin reads it beside the sign-up: who is actually coming, how to reach them, and
 * whether they agreed to the rating and to being written to.
 */
export async function GET(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  // A player who joined through the web has no Telegram id at all, so the account is
  // what the questionnaire is looked up by; the id still works for anyone who has one.
  const params = new URL(request.url).searchParams;
  const userId = (params.get("userId") ?? "").trim();
  const telegramId = Number(params.get("telegramId"));
  const byTelegram = !userId && Number.isInteger(telegramId) && telegramId > 0;

  if (!userId && !byTelegram) {
    return NextResponse.json({ error: "Не выбран игрок" }, { status: 400 });
  }

  const query = auth.supabase
    .from("client_bot_users")
    .select(
      "id, telegram_id, username, display_name, gender, avatar_url, created_at, profile_submitted_at, pending_profile_answers, free_entries",
    );

  const { data, error } = await (byTelegram
    ? query.eq("telegram_id", telegramId)
    : query.eq("id", userId)
  ).maybeSingle();

  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Анкета не найдена" }, { status: 404 });

  const record = data as {
    avatar_url: string | null;
    created_at: string | null;
    display_name: string | null;
    free_entries: number | null;
    gender: PlayerGender | null;
    id?: string | null;
    pending_profile_answers: ProfileAnswers | null;
    profile_submitted_at: string | null;
    telegram_id: number | null;
    username: string | null;
  };
  const answers = record.pending_profile_answers ?? {};
  // A dealer seats players and needs to know who is who, not how to reach them.
  const showContacts = auth.role === "floor";
  const passSummary = record.id
    ? summarizeFreePasses({
        holds: [],
        passes: await loadActivePasses(auth.supabase, {
          free_entries: record.free_entries,
          id: record.id,
        }),
      })
    : null;

  return NextResponse.json({
    profile: {
      agreementAccepted: Boolean(answers.agreementAccepted),
      avatarUrl: record.avatar_url,
      birthDate: showContacts ? answers.birthDate ?? "" : "",
      discoverySource: answers.discoverySource ?? "",
      displayName: record.display_name,
      freeEntries: passSummary ? passSummary.totalActive : Number(record.free_entries ?? 0),
      legacyFreeEntries: passSummary?.legacy ?? 0,
      newFreeEntries: passSummary?.newCount ?? 0,
      fullName: answers.fullName ?? "",
      gender: showContacts && record.gender ? PLAYER_GENDER_LABELS[record.gender] : "",
      // The admin's eyes only: players never see who brought whom.
      invitedBy: answers.invitedBy ?? "",
      joinedAt: record.created_at,
      notificationsConsent: Boolean(answers.notificationsConsent),
      phone: showContacts ? answers.phone ?? "" : "",
      ratingConsent: Boolean(answers.ratingConsent),
      submittedAt: record.profile_submitted_at,
      telegramId: record.telegram_id,
      username: record.username,
    },
  });
}
