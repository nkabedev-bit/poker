import type { EventSignupCount } from "@/lib/events/store";
import { countAnnouncedSeats, countFreeSeats, offersDuoTicket } from "@/lib/events/seats";
import { isEventPlayingToday, type TournamentEvent } from "@/lib/events/types";

export const ANNOUNCEMENT_ROTATION_MS = 15_000;
export const ANNOUNCEMENTS_PER_SLIDE = 3;
export const CLUB_CHANNEL_URL = "https://t.me/majesticpokerptz";
export const CLUB_CHANNEL_HANDLE = "@majesticpokerptz";

export type UpcomingTournamentAnnouncement = {
  announcedSeats: number | null;
  badge: string | null;
  buyIn: number;
  duoBuyIn: number | null;
  featuresText: string;
  freeDuoTickets: number;
  freeEntryForWomen: boolean;
  freeRegularSeats: number | null;
  id: string;
  inviteOnly: boolean;
  posterUrl: string | null;
  signupOpensAt: string | null;
  startingStack: number | null;
  startsAt: string;
  takenSeats: number;
  title: string;
};

/**
 * Picks all published future club posters after tonight's game, regardless of whether
 * seats are still free or registration has opened yet.
 */
export function selectUpcomingAnnouncements(
  events: readonly TournamentEvent[],
  signupCounts: ReadonlyMap<string, EventSignupCount>,
  now: Date,
): UpcomingTournamentAnnouncement[] {
  return events
    .filter((event) => {
      if (!event.isPublished) return false;
      if (isEventPlayingToday(event, now)) return false;

      const startsAtMs = new Date(event.startsAt).getTime();
      return Number.isFinite(startsAtMs) && startsAtMs > now.getTime();
    })
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime() || a.id.localeCompare(b.id))
    .map((event) => {
      const taken = signupCounts.get(event.id);
      const announced = countAnnouncedSeats(event);
      const free = countFreeSeats(event, taken);

      return {
        announcedSeats: announced?.total ?? null,
        badge: event.badge,
        buyIn: event.buyIn,
        duoBuyIn: offersDuoTicket(event) ? event.duoBuyIn : null,
        featuresText: event.featuresText.trim(),
        freeDuoTickets: offersDuoTicket(event) ? free.duo : 0,
        freeEntryForWomen: event.freeEntryForWomen,
        freeRegularSeats: free.regular,
        id: event.id,
        inviteOnly: Boolean((event as { inviteOnly?: boolean }).inviteOnly),
        posterUrl: event.posterUrl,
        signupOpensAt: event.signupOpensAt,
        startingStack: event.startingStack,
        startsAt: event.startsAt,
        takenSeats: taken?.total ?? 0,
        title: event.title,
      };
    });
}

/**
 * Splits upcoming announcements into TV slides of up to `pageSize` cards each.
 */
export function chunkAnnouncements(
  announcements: readonly UpcomingTournamentAnnouncement[],
  pageSize: number = ANNOUNCEMENTS_PER_SLIDE,
): UpcomingTournamentAnnouncement[][] {
  if (announcements.length === 0) return [];
  const safePageSize = Math.max(1, Math.trunc(pageSize));
  const pages: UpcomingTournamentAnnouncement[][] = [];

  for (let index = 0; index < announcements.length; index += safePageSize) {
    pages.push(announcements.slice(index, index + safePageSize));
  }

  return pages;
}

/**
 * Total remaining seats across regular seats and "1+1" pairs (each pair brings 2 players).
 * Returns null when the poster sets no regular seat limit.
 */
export function countAnnouncementRemainingSeats(
  announcement: Pick<UpcomingTournamentAnnouncement, "freeDuoTickets" | "freeRegularSeats">,
): number | null {
  if (announcement.freeRegularSeats === null) return null;

  return announcement.freeRegularSeats + announcement.freeDuoTickets * 2;
}
