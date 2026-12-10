import { describe, expect, it } from "vitest";
import type { EventSignupCount } from "@/lib/events/store";
import type { TournamentEvent } from "@/lib/events/types";
import {
  chunkAnnouncements,
  countAnnouncementRemainingSeats,
  selectUpcomingAnnouncements,
} from "@/lib/timer/upcoming-announcements";

function makeEvent(overrides: Partial<TournamentEvent> & { inviteOnly?: boolean } = {}): TournamentEvent {
  return {
    badge: null,
    buyIn: 2500,
    duoBuyIn: null,
    featuresText: "",
    freeEntryForWomen: false,
    freePassExcluded: false,
    id: "event-1",
    isPublished: true,
    lateEntryUntil: null,
    maxDuoTickets: null,
    maxPlayers: 27,
    posterUrl: null,
    rulesText: "",
    seasonTopExcluded: null,
    signupOpensAt: null,
    startingStack: 25000,
    startsAt: "2026-12-12T16:00:00.000Z",
    title: "MYSTERY BOUNTY",
    venueAddress: "",
    ...overrides,
  } as TournamentEvent;
}

describe("selectUpcomingAnnouncements", () => {
  const now = new Date("2026-12-10T15:00:00.000Z"); // 18:00 Moscow

  it("keeps all published future posters after tonight's game, even when full or closed", () => {
    const events: TournamentEvent[] = [
      // Past event -> excluded
      makeEvent({ id: "past", startsAt: "2026-12-09T16:00:00.000Z", title: "PAST" }),
      // Today's event (later tonight) -> excluded because it's tonight's game
      makeEvent({ id: "today", startsAt: "2026-12-10T16:00:00.000Z", title: "TONIGHT" }),
      // Unpublished future event -> excluded
      makeEvent({ id: "draft", isPublished: false, startsAt: "2026-12-12T16:00:00.000Z", title: "DRAFT" }),
      // Published future event with 0 free seats -> included!
      makeEvent({ id: "full", maxPlayers: 20, startsAt: "2026-12-13T16:00:00.000Z", title: "FULL GAME" }),
      // Published future invite-only event -> included!
      makeEvent({ id: "invite", inviteOnly: true, startsAt: "2026-12-11T16:00:00.000Z", title: "INVITE GAME" }),
      // Published future event with signup opening later -> included!
      makeEvent({
        id: "soon",
        signupOpensAt: "2026-12-12T09:00:00.000Z",
        startsAt: "2026-12-14T16:00:00.000Z",
        title: "SOON GAME",
      }),
    ];

    const counts = new Map<string, EventSignupCount>([
      ["full", { duo: 0, regular: 20, total: 20 }],
    ]);

    const selected = selectUpcomingAnnouncements(events, counts, now);

    expect(selected.map((e) => e.id)).toEqual(["invite", "full", "soon"]);
    expect(selected[1].freeRegularSeats).toBe(0);
    expect(selected[1].takenSeats).toBe(20);
    expect(selected[1].announcedSeats).toBe(20);
  });

  it("counts regular and 1+1 seats accurately", () => {
    const event = makeEvent({
      duoBuyIn: 4000,
      id: "duo-game",
      maxDuoTickets: 3,
      maxPlayers: 20,
      startsAt: "2026-12-12T16:00:00.000Z",
    });
    const counts = new Map<string, EventSignupCount>([
      ["duo-game", { duo: 1, regular: 10, total: 12 }],
    ]);

    const [announcement] = selectUpcomingAnnouncements([event], counts, now);

    expect(announcement.announcedSeats).toBe(26);
    expect(announcement.freeRegularSeats).toBe(10);
    expect(announcement.freeDuoTickets).toBe(2);
    expect(countAnnouncementRemainingSeats(announcement)).toBe(14);
  });

  it("splits announcements into slides of 3", () => {
    const items = Array.from({ length: 5 }, (_, i) =>
      selectUpcomingAnnouncements(
        [makeEvent({ id: `e-${i}`, startsAt: `2026-12-${12 + i}T16:00:00.000Z` })],
        new Map(),
        now,
      )[0],
    );

    const pages = chunkAnnouncements(items, 3);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toHaveLength(3);
    expect(pages[1]).toHaveLength(2);
  });
});
