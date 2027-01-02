import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventSignupStatus, EventTicketType } from "@/lib/events/types";

export type SignupClaim = {
  duoConfirmedAt: string | null;
  duoInviteToken: string | null;
  duoPartnerName: string | null;
  duoPartnerUserId: string | null;
  eventId: string;
  status: EventSignupStatus;
  telegramId: number | null;
  ticketType: EventTicketType;
  usePass: string;
  userId: string;
};

/** The poster was full by the time the write reached the room. */
export const SIGNUP_FULL = "full" as const;
export const SIGNUP_CLOSED = "closed" as const;

export function isEventRegistrationClosed(error: unknown) {
  return typeof error === "object" && error !== null &&
    ["Event registration is closed", "Event registration is by invitation only"].includes(
      String((error as { message?: unknown }).message ?? ""),
    );
}

/** The pass the player chose went to another of their games by the time the write landed. */
export const SIGNUP_PASS_HELD = "pass_held" as const;

/** All of the player's active passes expire before this event begins. */
export const SIGNUP_PASS_EXPIRED = "pass_expired" as const;

/** The entry was already free by the time the write landed. */
export const SIGNUP_WITHOUT_PASS = "without_pass" as const;

function isMissingRpc(error: unknown) {
  if (!error || typeof error !== "object") return false;

  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === "PGRST202" || String(message ?? "").includes("claim_event_signup");
}

function isEventFull(error: unknown) {
  if (!error || typeof error !== "object") return false;

  return String((error as { message?: unknown }).message ?? "").includes("Event is full");
}

function isPassHeld(error: unknown) {
  if (!error || typeof error !== "object") return false;

  return String((error as { message?: unknown }).message ?? "").includes("Free pass already held");
}

function isPassExpired(error: unknown) {
  if (!error || typeof error !== "object") return false;

  return String((error as { message?: unknown }).message ?? "").includes("Free pass expired for event");
}

/**
 * Writes a sign-up, counting the room in the same breath.
 *
 * Reading the free seats and writing the sign-up were two trips to the database, and
 * between them the last place could go to somebody else: two players tapping at once
 * both read "one left" and both got it, so the club sold one more seat than it opened.
 * The database counts under the poster's own row lock and refuses the loser — the same
 * defence the seating plan already has, so two taps cannot fill one chair.
 *
 * The pass is counted there as well, under the player's row lock: two sign-ups sent
 * together with a single pass would otherwise both read it as free.
 *
 * Returns "full" or "pass_held" on refusal, "without_pass" when the write saved an
 * already-free entry without the requested pass, and null when saved as requested.
 */
export async function claimEventSignup(
  supabase: SupabaseClient,
  claim: SignupClaim,
): Promise<
  | "other_game"
  | typeof SIGNUP_FULL
  | typeof SIGNUP_PASS_HELD
  | typeof SIGNUP_PASS_EXPIRED
  | typeof SIGNUP_WITHOUT_PASS
  | typeof SIGNUP_CLOSED
  | null
> {
  const discount = claim.usePass === "discount";
  const { data, error } = await (discount
    ? supabase.rpc("claim_discounted_event_signup", {
        p_event_id: claim.eventId,
        p_user_id: claim.userId,
        p_status: claim.status,
        p_telegram_id: claim.telegramId,
      })
    : supabase.rpc("claim_event_signup", {
        p_duo_confirmed_at: claim.duoConfirmedAt,
        p_duo_invite_token: claim.duoInviteToken,
        p_duo_partner_name: claim.duoPartnerName,
        p_duo_partner_user_id: claim.duoPartnerUserId,
        p_event_id: claim.eventId,
        p_status: claim.status,
        p_telegram_id: claim.telegramId,
        p_ticket_type: claim.ticketType,
        p_use_pass: claim.usePass,
        p_user_id: claim.userId,
      }));

  if (!error) {
    return claim.usePass !== "none" && data?.use_pass === "none" ? SIGNUP_WITHOUT_PASS : null;
  }
  if (error?.message === "Other game booked") return "other_game";
  if (isEventRegistrationClosed(error)) return SIGNUP_CLOSED;
  if (isEventFull(error)) return SIGNUP_FULL;
  if (isPassExpired(error)) return SIGNUP_PASS_EXPIRED;
  if (isPassHeld(error)) return SIGNUP_PASS_HELD;
  // The function is applied by hand, so a deploy can land before it exists. Until then
  // the plain write stands in: the race is rarer than a sign-up that cannot be made.
  if (discount || !isMissingRpc(error)) throw error;

  return writeWithoutCounting(supabase, claim);
}

/** What the route did before the function existed. Kept only as a fallback. */
async function writeWithoutCounting(supabase: SupabaseClient, claim: SignupClaim) {
  const { error } = await supabase.from("event_signups").upsert(
    {
      duo_confirmed_at: claim.duoConfirmedAt,
      duo_invite_token: claim.duoInviteToken,
      duo_partner_name: claim.duoPartnerName,
      duo_partner_user_id: claim.duoPartnerUserId,
      event_id: claim.eventId,
      status: claim.status,
      telegram_id: claim.telegramId,
      ticket_type: claim.ticketType,
      use_pass: claim.usePass,
      user_id: claim.userId,
    },
    { onConflict: "event_id,user_id" },
  );

  if (error?.message === "Other game booked") return "other_game";
  if (isEventRegistrationClosed(error)) return SIGNUP_CLOSED;
  if (error) throw error;

  return null;
}
