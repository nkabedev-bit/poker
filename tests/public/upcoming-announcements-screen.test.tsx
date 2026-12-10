/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpcomingAnnouncementsScreen } from "@/components/public/upcoming-announcements-screen";
import {
  CLUB_CHANNEL_HANDLE,
  type UpcomingTournamentAnnouncement,
} from "@/lib/timer/upcoming-announcements";

afterEach(() => cleanup());

const NOW = new Date("2026-12-10T15:00:00.000Z");
const FAKE_QR = "data:image/png;base64,iVBORw0KGgo=";

function makeAnnouncement(
  overrides: Partial<UpcomingTournamentAnnouncement> = {},
): UpcomingTournamentAnnouncement {
  return {
    announcedSeats: 27,
    badge: null,
    buyIn: 2500,
    duoBuyIn: null,
    featuresText: "Секретные конверты за каждый нокаут.",
    freeDuoTickets: 0,
    freeEntryForWomen: false,
    freeRegularSeats: 6,
    id: "ev-1",
    inviteOnly: false,
    posterUrl: null,
    signupOpensAt: null,
    startingStack: 25000,
    startsAt: "2026-12-12T16:00:00.000Z",
    title: "MYSTERY BOUNTY",
    takenSeats: 21,
    ...overrides,
  };
}

describe("UpcomingAnnouncementsScreen", () => {
  it("shows the full-width Telegram channel QR hero when no events are in the afisha", () => {
    render(
      <UpcomingAnnouncementsScreen
        announcements={[]}
        channelQrDataUrl={FAKE_QR}
        isFullscreen={false}
        now={NOW}
        pageCount={1}
        pageIndex={0}
        primaryLabel="Правила"
        onToggleFullscreen={vi.fn()}
      />,
    );

    expect(screen.getByText("ПОДПИСЫВАЙСЯ НА MAJESTIC")).toBeTruthy();
    expect(screen.getAllByText(CLUB_CHANNEL_HANDLE).length).toBeGreaterThan(0);
    expect(screen.getByAltText(`QR-код канала ${CLUB_CHANNEL_HANDLE}`)).toBeTruthy();
  });

  it("shows event cards alongside the Telegram channel promo card when fewer than 3 events exist", () => {
    render(
      <UpcomingAnnouncementsScreen
        announcements={[
          makeAnnouncement({ id: "ev-1", title: "MYSTERY BOUNTY" }),
          makeAnnouncement({
            freeRegularSeats: 0,
            id: "ev-2",
            takenSeats: 27,
            title: "PROGRESSIVE BOUNTY",
          }),
        ]}
        channelQrDataUrl={FAKE_QR}
        isFullscreen={false}
        now={NOW}
        pageCount={1}
        pageIndex={0}
        primaryLabel="Правила"
        onToggleFullscreen={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "MYSTERY BOUNTY" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "PROGRESSIVE BOUNTY" })).toBeTruthy();
    expect(screen.getByText("Мест нет · лист ожидания")).toBeTruthy();
    expect(screen.getByText("Следи за анонсами")).toBeTruthy();
    expect(screen.getByAltText(`QR-код канала ${CLUB_CHANNEL_HANDLE}`)).toBeTruthy();
  });

  it("shows 3 cards with compact header QR and break countdown when rendered during a break", () => {
    render(
      <UpcomingAnnouncementsScreen
        announcements={[
          makeAnnouncement({ id: "ev-1", title: "GAME 1" }),
          makeAnnouncement({ id: "ev-2", title: "GAME 2" }),
          makeAnnouncement({ id: "ev-3", title: "GAME 3" }),
        ]}
        breakClock="08:42"
        channelQrDataUrl={FAKE_QR}
        isFullscreen={false}
        now={NOW}
        pageCount={1}
        pageIndex={0}
        primaryLabel="Чип-каунт"
        signupBotUsername="majestic_bot"
        signupQrDataUrl={FAKE_QR}
        onToggleFullscreen={vi.fn()}
      />,
    );

    expect(screen.getByText("08:42")).toBeTruthy();
    expect(screen.getByText("Перерыв")).toBeTruthy();
    expect(screen.getByText("Чип-каунт")).toBeTruthy();
    expect(screen.queryByText("Следи за анонсами")).toBeNull();
    expect(screen.getByAltText("QR-код @majestic_bot")).toBeTruthy();
  });
});
