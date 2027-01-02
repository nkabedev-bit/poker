import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  claimEventSignup,
  SIGNUP_CLOSED,
  SIGNUP_FULL,
  SIGNUP_PASS_EXPIRED,
  SIGNUP_PASS_HELD,
  SIGNUP_WITHOUT_PASS,
} from "@/lib/events/claim-signup";
import { getEvent, getUserSignups } from "@/lib/events/store";
import {
  formatEventDayLabel,
  isEventOpenForSeating,
  isEventEntryWaived,
  type FreePassChoice,
  type TournamentEvent,
} from "@/lib/events/types";
import { loadEntryDiscounts, loadPassHolds } from "@/lib/free-entries/holds";
import { loadActivePasses, summarizeFreePasses } from "@/lib/free-entries/passes";
import { buildFreePassExcludedMessage } from "@/lib/events/signup-gates";
import type { PlayerGender } from "@/lib/client-bot/registration";

export type PassSwitchAccount = { entry_discounts?: number | null; free_entries?: number | null; gender?: PlayerGender | null; id: string };

export type PassSwitchError =
  | "closed"
  | "entry_waived"
  | "full"
  | "no_pass"
  | "not_found"
  | "not_regular"
  | "not_signed_up"
  | "pass_excluded"
  | "pass_expired"
  | "pass_held";

export type PassSwitchOutcome =
  | { event: TournamentEvent; ok: true; usePass: FreePassChoice }
  | { error: PassSwitchError; message: string; ok: false };

function refuse(error: PassSwitchError, message: string): PassSwitchOutcome {
  return { error, message, ok: false };
}

/**
 * Turns a regular ticket the player already holds into one paid with a pass, or back.
 *
 * Sign-ups open on Monday and the room is full minutes later, so a pass won on Tuesday
 * could not reach Thursday's game: cancelling to sign up again with it handed the seat to
 * the queue. Only what the ticket is paid with changes here — the seat stays the player's.
 *
 * A pass is still only spent at the door, so the ticket merely writes down which pass it
 * will be paid with, and the same pass cannot be written down for two games at once.
 */
export async function switchSignupPass(
  supabase: SupabaseClient,
  {
    account,
    eventId,
    now = new Date(),
    usePass,
  }: { account: PassSwitchAccount; eventId: string; now?: Date; usePass: FreePassChoice },
): Promise<PassSwitchOutcome> {
  const event = await getEvent(supabase, eventId);
  if (!event || !event.isPublished) return refuse("not_found", "Турнир не найден.");

  const mine = (await getUserSignups(supabase, account.id)).find(
    (signup) => signup.eventId === eventId,
  );

  // A seated player has paid at the door already; a reserved ticket or a place in line is
  // not a ticket yet. Either way there is nothing to switch.
  if (mine?.entryPriceOverride != null) {
    return refuse("not_regular", "Цена указана в вашем приглашении.");
  }
  if (mine?.status !== "signed_up") {
    return refuse("not_signed_up", `Вы не записаны на «${event.title}».`);
  }

  // A pass buys a single seat; the "1+1" has its own price.
  if (mine.ticketType !== "regular") {
    return refuse("not_regular", "Проходка закрывает только обычный билет.");
  }

  if (!isEventOpenForSeating(event, now)) {
    return refuse("closed", `«${event.title}» уже прошёл.`);
  }

  const discount = usePass === "discount";
  const waivedMessage = discount ? "Вход для вас бесплатный. Скидка сохранится." : "Вход для вас бесплатный. Проходка не нужна.";
  if (usePass !== "none" && isEventEntryWaived(event, account.gender)) {
    return refuse("entry_waived", waivedMessage);
  }

  if (mine.usePass === usePass) return { event, ok: true, usePass };

  // Letting a pass go needs no counting: it simply goes back to the account.
  if (usePass === "none") {
    const { error } = await supabase
      .from("event_signups")
      .update({ use_pass: "none" })
      .eq("event_id", eventId)
      .eq("user_id", account.id)
      .eq("status", "signed_up");

    if (error) throw error;

    return { event, ok: true, usePass };
  }

  // A side event at a set price takes money only; letting a pass go, above, stays open.
  if (event.freePassExcluded) {
    return refuse("pass_excluded", discount ? "Скидка 50% на этот турнир не действует." : buildFreePassExcludedMessage(event.buyIn));
  }

  if (discount) {
    const { discounts, discountHeldFor } = await loadEntryDiscounts(supabase, account, now, eventId);
    if (discounts <= 0) {
      const promised = discountHeldFor[0];
      return promised
        ? refuse("pass_held", `Скидка уже закреплена за записью на «${promised.title}».`)
        : refuse("no_pass", "Доступных скидок на вход нет.");
    }
  } else {
    const [activePasses, holds] = await Promise.all([
      loadActivePasses(supabase, account, now),
      loadPassHolds(supabase, account, now),
    ]);
    const passes = summarizeFreePasses({
      eventStartsAt: event.startsAt,
      exceptEventId: eventId,
      holds,
      now,
      passes: activePasses,
    });

    if (passes.regular <= 0) {
      if (passes.expiredForEvent) {
        return refuse("pass_expired", "Срок действия ваших проходок истекает до начала этого турнира.");
      }

      const promised = passes.heldFor[0];

      return promised
        ? refuse(
            "pass_held",
            `Проходка уже закреплена за записью на «${promised.title}» (${formatEventDayLabel(promised.startsAt)}). Переключите ту запись на обычный билет.`,
          )
        : refuse("no_pass", "Свободных проходок не осталось.");
    }
  }

  // Written through the same counting as a new sign-up, under the player's row lock: two
  // switches sent together with a single pass must not both take it. The player's own
  // row is left out of the room count, so their seat is never asked for twice.
  const claim = await claimEventSignup(supabase, {
    duoConfirmedAt: null,
    duoInviteToken: null,
    duoPartnerName: null,
    duoPartnerUserId: null,
    eventId,
    status: "signed_up",
    telegramId: mine.telegramId,
    ticketType: "regular",
    usePass,
    userId: account.id,
  });

  if (claim === SIGNUP_CLOSED) return refuse("closed", `Запись на «${event.title}» закрыта.`);

  if (claim === SIGNUP_WITHOUT_PASS) {
    return refuse("entry_waived", waivedMessage);
  }

  if (claim === SIGNUP_PASS_EXPIRED) {
    return refuse("pass_expired", "Срок действия ваших проходок истекает до начала этого турнира.");
  }

  if (claim === SIGNUP_PASS_HELD) {
    return refuse("pass_held", discount ? "Скидка уже закреплена за другой вашей записью." : "Проходка уже закреплена за другой вашей записью.");
  }

  // Only when the club cut the room below the tickets already sold.
  if (claim === SIGNUP_FULL) {
    return refuse("full", "Не получилось сменить билет — напишите в поддержку.");
  }

  return { event, ok: true, usePass };
}
