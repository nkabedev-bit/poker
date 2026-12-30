/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EventCard, type EventCardData } from "@/app/client/_components/event-card";

afterEach(cleanup);

/** A poster like the club's: 25 regular seats and one "1+1" ticket. */
function event(overrides: Partial<EventCardData> = {}): EventCardData {
  return {
    badge: "Глубина 400BB",
    buyIn: 1250,
    duoBuyIn: 2000,
    id: "e1",
    maxDuoTickets: 1,
    maxPlayers: 25,
    posterUrl: null,
    signedUp: false,
    signupsCount: 20,
    startsAt: "2026-09-08T19:00:00+03:00",
    title: "DEEP STACK",
    ...overrides,
  } as EventCardData;
}

describe("EventCard", () => {
  it.each([null, 1500])("keeps a freeroll free with a paid duo ticket and override %s", (entryPriceOverride) => {
    const poster = event({ buyIn: 0, duoBuyIn: 2000, entryPriceOverride, badge: null });
    const { rerender } = render(<EventCard event={poster} featured />);
    expect(screen.getByText("0 ₽")).toBeTruthy();

    rerender(<EventCard event={poster} />);
    expect(screen.getByText("Вход · 0 ₽")).toBeTruthy();
  });

  it.each([
    { duoBuyIn: 2000, maxDuoTickets: 0 },
    { duoBuyIn: 2000, maxDuoTickets: 1 },
    { duoBuyIn: null, maxDuoTickets: null },
  ])("shows free regular entry on the featured poster with %o", (duo) => {
    render(<EventCard event={event({ buyIn: 0, signedUp: true, ...duo })} featured />);

    expect(screen.getByText("вход")).toBeTruthy();
    expect(screen.getByText("0 ₽")).toBeTruthy();
    expect(screen.queryByText("2 000 ₽")).toBeNull();
  });

  it("only includes the 1+1 price when the poster offers that ticket", () => {
    const poster = event({ buyIn: 2500, duoBuyIn: 2000, maxDuoTickets: 0 });
    const { rerender } = render(<EventCard event={poster} featured />);

    expect(screen.getByText("вход от")).toBeTruthy();
    expect(screen.getByText("2 500 ₽")).toBeTruthy();

    rerender(<EventCard event={{ ...poster, maxDuoTickets: 1 }} featured />);
    expect(screen.getByText("2 000 ₽")).toBeTruthy();
  });

  it("shows a personalized zero price on the featured poster and calendar rows", () => {
    const poster = event({ buyIn: 1250, womenEntryWaived: true });
    const { rerender } = render(<EventCard event={poster} featured />);

    expect(screen.getByText("0 ₽")).toBeTruthy();

    rerender(<EventCard event={poster} />);
    expect(screen.getByText("Вход для вас · 0 ₽")).toBeTruthy();
  });

  // Scrolling the afisha, a player decides by how full the evening already is — the size
  // of the room on its own tells them nothing.
  it("shows the seats taken out of the seats announced", () => {
    render(<EventCard event={event()} />);

    expect(screen.getByText("20 из 27")).toBeTruthy();
  });

  it("says nothing about seats when the poster names no limit", () => {
    render(<EventCard event={event({ maxPlayers: null })} />);

    expect(screen.queryByText(/ из \d/)).toBeNull();
  });

  // The Sochi team is picked by the rating up to 10 November; the poster says so beside
  // its own plate.
  it.each([
    ["the featured poster", true],
    ["a row further down", false],
  ])("marks %s of a game up to 10 November as a Sochi qualifier", (_card, featured) => {
    render(<EventCard event={event({ startsAt: "2026-11-10T19:00:00+03:00" })} featured={featured} />);

    expect(screen.getByText("Отбор в Сочи")).toBeTruthy();
  });

  it("leaves the Sochi plate off a game after 10 November", () => {
    render(<EventCard event={event({ startsAt: "2026-11-11T19:00:00+03:00" })} featured />);

    expect(screen.queryByText("Отбор в Сочи")).toBeNull();
  });

  // The poster is up days ahead of its sign-ups, and the card says when they open.
  it.each([
    ["the featured card", true],
    ["a row", false],
  ])("names the hour sign-ups open on %s", (_card, featured) => {
    render(
      <EventCard event={event({ signupOpensAt: "2999-11-25T09:00:00.000Z" })} featured={featured} />,
    );

    expect(screen.getByText(/Запись с 25 ноября, 12:00/)).toBeTruthy();
  });

  it("offers to read the poster rather than to sign up before sign-ups open", () => {
    render(<EventCard event={event({ signupOpensAt: "2999-11-25T09:00:00.000Z" })} featured />);

    expect(screen.getByText("Подробнее")).toBeTruthy();
    expect(screen.queryByText("Записаться")).toBeNull();
  });

  it("shows the published closed poster with details and the invitation label", () => {
    render(<EventCard event={event({ inviteOnly: true })} featured />);

    expect(screen.getByText("По приглашению")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Подробнее" }).getAttribute("href")).toBe("/client/events/e1");
    expect(screen.queryByText("Записаться")).toBeNull();
  });

  it("drops the hour once sign-ups are open", () => {
    render(<EventCard event={event({ signupOpensAt: "2020-11-25T09:00:00.000Z" })} featured />);

    expect(screen.queryByText(/Запись с/)).toBeNull();
    expect(screen.getByText("Записаться")).toBeTruthy();
  });

  it("says who a satellite is for", () => {
    render(<EventCard event={event({ seasonTopExcluded: 9 })} />);

    expect(screen.getByText("Для игроков вне топ-9")).toBeTruthy();
  });
});
