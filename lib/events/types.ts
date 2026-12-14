import type { LateEntryWindow } from "@/lib/events/late-entry";

const MOSCOW_TIME_ZONE = "Europe/Moscow";

export type TournamentEvent = {
  gameTemplateId?: string;
  gameRegistrationClosed?: boolean;
  badge: string | null;
  buyIn: number;
  /** What a "1+1" ticket costs for the two of them together. */
  duoBuyIn: number | null;
  featuresText: string;
  freeEntryForWomen: boolean;
  /**
   * A game paid for in money only — a side event at a set price: no free pass can be
   * written down for it, at sign-up or afterwards.
   */
  freePassExcluded: boolean;
  id: string;
  inviteOnly: boolean;
  isPublished: boolean;
  lateEntryStage?: string | null;
  lateEntryUntil: string | null;
  /** How many "1+1" tickets the club sells tonight; null means it sells none. */
  maxDuoTickets: number | null;
  /** Seats at the regular tables. */
  maxPlayers: number | null;
  posterUrl: string | null;
  rulesText: string;
  /**
   * Closes the poster to the top N of the season's rating — a satellite for the players
   * who do not reach the final on points. Null lets everybody in.
   */
  seasonTopExcluded: number | null;
  /**
   * Until this moment the poster is up but nobody can sign up or join the queue. Null
   * opens sign-ups the moment the poster is published.
   */
  signupOpensAt: string | null;
  startingStack: number | null;
  startsAt: string;
  title: string;
  venueAddress: string;
};

export function isWomenEntryWaived(event: Pick<TournamentEvent, "freeEntryForWomen">, gender: unknown) {
  return event.freeEntryForWomen === true && gender === "female";
}

/** Whether the regular entry is already free at this event. */
export function isEventEntryWaived(
  event: Pick<TournamentEvent, "freeEntryForWomen"> & { buyIn?: number },
  gender: unknown,
) {
  return event.buyIn === 0 || isWomenEntryWaived(event, gender);
}

export type EventSignupStatus =
  | "signed_up"
  | "cancelled"
  | "seated"
  | "waitlist"
  /** Signed up, never came, and their place went to somebody from the queue. */
  | "no_show"
  | "reserved";

/**
 * The statuses that take a seat.
 *
 * Standing in line is not one of them: the whole point of the queue is that the room is
 * already full, and counting it would make the poster look fuller still. Neither is a
 * no-show — their place was given away to the queue, and counting it twice would close
 * the poster on a seat somebody is already sitting in.
 */
export const SEAT_TAKING_STATUSES = ["signed_up", "seated", "reserved"] as const;

/**
 * Whether this sign-up is a ticket the player holds right now.
 *
 * Asked by name rather than by listing what it is not. The tournament screen used to
 * say "neither a place in line nor a held ticket", and every status added later fell
 * through that gap as a ticket — a no-show, whose seat had already gone to the queue,
 * was told they were signed up and offered a button to cancel with.
 */
export function holdsTicket(status: EventSignupStatus | null | undefined) {
  return status === "signed_up" || status === "seated";
}

/**
 * Whether it is too late for the player to give back the ticket they hold.
 *
 * Only once the desk has sat them down. From then on the seat is being played in — and
 * a player who has already gone out keeps the mark, since busting never touches the
 * sign-up — so giving it back would write a late cancellation against them and offer
 * the queue a chair nobody left. Until then the ticket stays theirs to give back, even
 * with the game under way: a player stuck on the road who says so frees the seat for
 * somebody in the queue while late entry is still open.
 */
export function isCancellationClosed(status: EventSignupStatus | null | undefined) {
  return status === "seated";
}

/**
 * Whether the club is holding a freed place for this player right now.
 *
 * The queue moves one at a time: a seat that comes free is offered to whoever has
 * waited longest, and until their half hour runs out nobody else can take it. The
 * deadline is what is written down rather than the moment of the offer — the length of
 * the window is the app's to decide, and the database only ever asks whether it passed.
 */
export function waitlistOfferIsLive(offerExpiresAt: string | null, now: Date) {
  return offerExpiresAt !== null && new Date(offerExpiresAt).getTime() > now.getTime();
}

/**
 * Whether this sign-up takes a seat out of the room.
 *
 * Standing in line takes none — that is the point of the queue — except while the club
 * is holding a freed place for that player: for those minutes the seat is as spoken for
 * as a ticket, or the first in line would lose it to whoever taps faster.
 */
export function takesSeat(
  status: EventSignupStatus | null | undefined,
  offerExpiresAt: string | null,
  now: Date,
) {
  if (status === "waitlist") return waitlistOfferIsLive(offerExpiresAt, now);

  return SEAT_TAKING_STATUSES.some((taking) => taking === status);
}

export type EventSignup = {
  createdAt: string;
  /** When the invited member said yes; a guest's pair is settled the moment it is made. */
  duoConfirmedAt: string | null;
  /** On the +1's row: the account that bought the ticket for the two of them. */
  duoHostUserId: string | null;
  /** On the buyer's row: the guest they are bringing, when the +1 has no account. */
  duoPartnerName: string | null;
  /** On the buyer's row: the member they invited, when the +1 plays at the club. */
  duoPartnerUserId: string | null;
  /** The link's pass, while the buyer is waiting for somebody new to open it. */
  duoInviteToken: string | null;
  /** When the club told this player their ticket was waiting; null until the poster is up. */
  notifiedAt: string | null;
  eventId: string;
  entryPriceOverride?: number | null;
  id: string;
  status: EventSignupStatus;
  /** Null on a sign-up made from the web: those players have no Telegram at all. */
  telegramId: number | null;
  /** Whose sign-up this is, whichever door they came through. */
  userId: string;
  /** The ticket the player asked for; it decides which seat they are counted against. */
  ticketType: EventTicketType;
  /** Which free entry the player asked to pay with; spent only when they are seated. */
  usePass: FreePassChoice;
  /** Until when a freed place is held for this player in the queue; null when none is. */
  waitlistOfferExpiresAt: string | null;
  /** When the queue last reached this player — what keeps a silent one at its tail. */
  waitlistOfferedAt: string | null;
};

/**
 * A "1+1" is two rows of one ticket: `duo` is the player who paid for both, and
 * `duo_plus_one` is the member who came on their invitation. Only the first is counted
 * against the poster's allotment — the seat of the second is inside the same ticket.
 */
export type EventTicketType = "regular" | "duo" | "duo_plus_one";

export type FreePassChoice = "none" | "regular" | "discount";

/**
 * The tickets the club can hold for somebody who asked ahead. A "1+1" is one of them:
 * the seat is promised, and who fills its second half is the player's to say when they
 * confirm.
 */
export type ReservableTicket = "regular" | "duo";

export function isReservableTicket(value: unknown): value is ReservableTicket {
  return value === "regular" || value === "duo";
}

export function isEventTicketType(value: unknown): value is EventTicketType {
  return value === "regular" || value === "duo" || value === "duo_plus_one";
}

/** Both halves of a "1+1", as against a ticket bought for one player. */
export function isDuoTicket(ticket: EventTicketType) {
  return ticket === "duo" || ticket === "duo_plus_one";
}

export function isFreePassChoice(value: unknown): value is FreePassChoice {
  return value === "none" || value === "regular" || value === "discount";
}


function optionalText(value: unknown) {
  const text = typeof value === "string" ? value.trim() : "";
  return text || null;
}

/** Zero is a real answer here: the poster keeps the price but sells none tonight. */
function optionalSeatCount(value: unknown) {
  if (value === null || value === undefined || value === "") return null;

  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function optionalTelegramId(value: unknown) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** A price the poster may leave unset — zero is a freeroll, not "no such ticket". */
function optionalPrice(value: unknown) {
  if (value === null || value === undefined || value === "") return null;

  const price = Number(value);
  return Number.isFinite(price) ? Math.max(0, price) : null;
}

function optionalPositiveInt(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function mapEventRow(row: Record<string, unknown>): TournamentEvent {
  return {
    ...(row.game_template_id ? { gameTemplateId: String(row.game_template_id) } : {}),
    ...(row.game_template_id && row.late_entry_finished_at ? { gameRegistrationClosed: true } : {}),
    badge: optionalText(row.badge),
    buyIn: Math.max(0, Number(row.buy_in) || 0),
    duoBuyIn: optionalPrice(row.duo_buy_in),
    featuresText: String(row.features_text ?? ""),
    freeEntryForWomen: row.free_entry_for_women === true,
    freePassExcluded: row.free_pass_excluded === true,
    id: String(row.id),
    inviteOnly: row.invite_only === true,
    isPublished: Boolean(row.is_published),
    lateEntryStage: optionalText(row.late_entry_stage),
    lateEntryUntil: optionalText(row.late_entry_until),
    // Zero is a real answer: the poster keeps the price but sells no pair tonight.
    maxDuoTickets: optionalSeatCount(row.max_duo_tickets),
    maxPlayers: optionalPositiveInt(row.max_players),
    posterUrl: optionalText(row.poster_url),
    rulesText: String(row.rules_text ?? ""),
    seasonTopExcluded: optionalPositiveInt(row.season_top_excluded),
    signupOpensAt: optionalText(row.signup_opens_at),
    startingStack: optionalPositiveInt(row.starting_stack),
    startsAt: String(row.starts_at),
    title: String(row.title ?? ""),
    venueAddress: String(row.venue_address ?? ""),
  };
}

export function mapSignupRow(row: Record<string, unknown>): EventSignup {
  return {
    createdAt: String(row.created_at),
    duoConfirmedAt: optionalText(row.duo_confirmed_at),
    duoHostUserId: optionalText(row.duo_host_user_id),
    duoPartnerName: optionalText(row.duo_partner_name),
    duoInviteToken: optionalText(row.duo_invite_token),
    notifiedAt: optionalText(row.notified_at),
    duoPartnerUserId: optionalText(row.duo_partner_user_id),
    eventId: String(row.event_id),
    ...(row.entry_price_override != null ? { entryPriceOverride: Number(row.entry_price_override) } : {}),
    id: String(row.id),
    status: (row.status as EventSignupStatus) ?? "signed_up",
    telegramId: optionalTelegramId(row.telegram_id),
    userId: String(row.user_id),
    ticketType: isEventTicketType(row.ticket_type) ? row.ticket_type : "regular",
    usePass: isFreePassChoice(row.use_pass) ? row.use_pass : "none",
    waitlistOfferExpiresAt: optionalText(row.waitlist_offer_expires_at),
    waitlistOfferedAt: optionalText(row.waitlist_offered_at),
  };
}

export function toEventRow(event: Omit<TournamentEvent, "id">) {
  return {
    ...(event.gameTemplateId ? { game_template_id: event.gameTemplateId } : {}),
    badge: event.badge,
    buy_in: event.buyIn,
    duo_buy_in: event.duoBuyIn,
    features_text: event.featuresText,
    free_entry_for_women: event.freeEntryForWomen,
    free_pass_excluded: event.freePassExcluded,
    invite_only: event.inviteOnly,
    is_published: event.isPublished,
    late_entry_stage: event.lateEntryStage ?? null,
    late_entry_until: event.lateEntryUntil,
    max_duo_tickets: event.maxDuoTickets,
    max_players: event.maxPlayers,
    poster_url: event.posterUrl,
    rules_text: event.rulesText,
    season_top_excluded: event.seasonTopExcluded,
    signup_opens_at: event.signupOpensAt,
    starting_stack: event.startingStack,
    starts_at: event.startsAt,
    title: event.title,
    venue_address: event.venueAddress,
  };
}

// The club lives in Moscow and the posters quote Moscow wall time, so every label is
// rendered in that zone regardless of where the server (or the player) sits.
export function formatEventDayLabel(iso: string) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: MOSCOW_TIME_ZONE,
  }).format(new Date(iso));
}

export function formatEventTimeLabel(iso: string) {
  return new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: MOSCOW_TIME_ZONE,
  }).format(new Date(iso));
}

/** "Сб, 4 октября" — the day of a poster with its weekday, as a chip says it. */
export function formatEventShortDateLabel(iso: string) {
  const weekday = new Intl.DateTimeFormat("ru-RU", { weekday: "short", timeZone: MOSCOW_TIME_ZONE })
    .format(new Date(iso))
    .replace(".", "");

  return `${weekday.slice(0, 1).toUpperCase()}${weekday.slice(1)}, ${formatEventDayLabel(iso)}`;
}

/** The three lines of a calendar tile: "Вт", "06", "окт". */
export function formatEventDateParts(iso: string) {
  const date = new Date(iso);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("ru-RU", { ...options, timeZone: MOSCOW_TIME_ZONE }).format(date).replace(".", "");
  const weekday = part({ weekday: "short" });

  return {
    day: part({ day: "2-digit" }),
    month: part({ month: "short" }),
    weekday: `${weekday.slice(0, 1).toUpperCase()}${weekday.slice(1)}`,
  };
}

export function formatEventWeekdayLabel(iso: string) {
  return new Intl.DateTimeFormat("ru-RU", {
    weekday: "long",
    timeZone: MOSCOW_TIME_ZONE,
  }).format(new Date(iso));
}

// An event stays "upcoming" until late entry closes (or, without a late-entry time,
// until it starts) — a player arriving at 21:00 for a 19:00 game still needs the card.
/**
 * How long the desk keeps seating players after midnight has passed.
 *
 * An evening game is still being played in the small hours, and the calendar turning
 * over is no reason to take its list off the screen.
 */
const SEATING_HOURS_AFTER_START = 6;

/**
 * How long the game stays on the players' own screens.
 *
 * Longer than the desk's window, and for a different reason. The club plays from seven
 * in the evening until one in the morning, and sometimes past it — the desk stops
 * seating long before the last hand, but the phones in the room are following the game
 * itself, and it is over when the clock says so, not when a window expires.
 *
 * What actually takes the card away is the tournament being finished; this only decides
 * how long a poster is worth watching for. Wide enough that an evening running late
 * never hits it, and short enough that yesterday's game is gone by the time the club
 * opens again.
 */
const EVENING_HOURS_AFTER_START = 18;

function isWithinHoursOfStart(event: TournamentEvent, now: Date, hours: number) {
  const started = new Date(event.startsAt);
  if (moscowDay(started) === moscowDay(now)) return true;

  // Past midnight the day no longer matches, and the game is still going. Only ever
  // forwards: an evening still to come has not begun.
  const since = now.getTime() - started.getTime();
  return since >= 0 && since < hours * 60 * 60 * 1000;
}

const moscowDayFormat = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  timeZone: MOSCOW_TIME_ZONE,
  year: "numeric",
});

/** The club's day, which is the one on the posters: Moscow, whatever the server thinks. */
function moscowDay(time: Date) {
  return moscowDayFormat.format(time);
}

/**
 * Whether this is the evening being played — the one whose players are sat down now.
 *
 * The club counts by the day, not by the clock: a game announced for four o'clock is
 * the evening's game until that day is over, and a player who turns up at half past
 * five — or at eleven — is seated from the same list.
 */
export function isEventPlayingToday(event: TournamentEvent, now: Date) {
  return isWithinHoursOfStart(event, now, SEATING_HOURS_AFTER_START);
}

/** The current poster for manual registration, including seating before the advertised start. */
export function findEventForWalkIn(events: TournamentEvent[], now: Date) {
  const today = moscowDay(now);
  const started = events.filter((event) => isEventPlayingToday(event, now)).at(-1);
  if (started) return started;

  return events.find((event) => isUpcomingEvent(event, now) && moscowDay(new Date(event.startsAt)) === today);
}

/**
 * Whether this poster is the game the club's phones should still be following.
 *
 * The desk's window closes six hours in, which is one in the morning for a game that
 * started at seven — exactly when the last table is often still playing. A player
 * watching the clock would have lost it mid-hand. This one holds the evening open
 * until the morning; what ends the card is the tournament finishing.
 */
export function isEventEveningOpen(event: TournamentEvent, now: Date) {
  return isWithinHoursOfStart(event, now, EVENING_HOURS_AFTER_START);
}

/**
 * Whether the desk should still be working this event: tonight's game, and every poster
 * still ahead of it.
 *
 * Late entry closing means the club takes no more sign-ups — not that the evening is
 * over. Everyone who asked in time still has to be let in and sat down.
 */
export function isEventOpenForSeating(event: TournamentEvent, now: Date) {
  return isUpcomingEvent(event, now) || isEventPlayingToday(event, now);
}

export function isUpcomingEvent(event: TournamentEvent, now: Date, lateEntryWindow?: LateEntryWindow | null) {
  if (event.gameRegistrationClosed) return false;
  if (event.lateEntryStage && lateEntryWindow !== undefined) return lateEntryWindow?.open === true;
  const deadline = new Date(event.lateEntryUntil ?? event.startsAt);
  return deadline.getTime() >= now.getTime();
}

/**
 * The posters the desk still works from, and the last game it finished.
 *
 * Every evening the club ever announced stayed on the admin's list, and the next game was
 * found by scrolling past a month of old ones. The game just played stays in sight — its
 * players are still being settled with — and the ones before it stay in the database, not
 * on the screen. A draft whose date passed without being published never happened.
 */
export function keepLatestPastEvent(events: TournamentEvent[], now: Date) {
  const latestPast = events
    .filter((event) => event.isPublished && !isEventOpenForSeating(event, now))
    .reduce<TournamentEvent | null>(
      (latest, event) =>
        !latest || new Date(event.startsAt) > new Date(latest.startsAt) ? event : latest,
      null,
    );

  return events.filter((event) => event === latestPast || isEventOpenForSeating(event, now));
}
