import { describe, expect, it } from "vitest";
import {
  attendanceBreakdown,
  attendanceGameBreakdown,
  attendanceSegment,
  attendanceWeekdayBreakdown,
  newcomerConversion,
  selectAttendance,
  type AttendanceEntry,
} from "@/lib/analytics/attendance";
import {
  revenueArticleBreakdown,
  revenueCategory,
  revenueCategoryBreakdown,
  revenueGameBreakdown,
  revenuePlayerBreakdown,
  revenueSummary,
  revenueTimeline,
  selectRevenue,
  type RevenueEntry,
} from "@/lib/analytics/revenue";
import {
  isLateCancellation,
  LATE_CANCELLATION_HOURS,
  offenderBreakdown,
  selectCancellations,
  selectSignups,
  signupsSummary,
  signupStatusBreakdown,
  ticketTypeBreakdown,
  type SignupCancellation,
  type SignupEntry,
  type SignupEventSummary,
} from "@/lib/analytics/signups";

const p1 = "00000000-0000-4000-8000-000000000001";
const p2 = "00000000-0000-4000-8000-000000000002";
const p3 = "00000000-0000-4000-8000-000000000003";

// 2026-12-07 is Monday in Moscow (UTC+3).
// 2026-12-07T21:00:00Z is 2026-12-08 00:00:00 MSK (Tuesday).
const gameMon = "2026-12-07T16:00:00Z"; // Mon 19:00 MSK
const gameTue = "2026-12-07T21:30:00Z"; // Tue 00:30 MSK
const gameFri = "2026-12-11T17:00:00Z"; // Fri 20:00 MSK

describe("Attendance & Retention analytics", () => {
  const entries: AttendanceEntry[] = [
    {
      account_id: p1,
      player_name: "Туз",
      game_start: gameMon,
      game_title: "Понедельник KO",
      place: 1,
      knockouts: 5,
      rebuys: 1,
      early: true,
      career_game_number: 1,
      next_game_start: gameFri, // returned within 4 days
    },
    {
      account_id: p2,
      player_name: "Дама",
      game_start: gameMon,
      game_title: "Понедельник KO",
      place: 2,
      knockouts: 2,
      rebuys: 0,
      early: false,
      career_game_number: 3,
      next_game_start: null,
    },
    {
      account_id: null,
      player_name: "Гость Иван",
      game_start: gameMon,
      game_title: "Понедельник KO",
      place: 3,
      knockouts: 0,
      rebuys: 2,
      early: false,
      career_game_number: 1,
      next_game_start: null,
    },
    {
      account_id: p3,
      player_name: "Король",
      game_start: gameTue,
      game_title: "Ночной турбо",
      place: 1,
      knockouts: 4,
      rebuys: 0,
      early: true,
      career_game_number: 1,
      next_game_start: "2027-01-20T17:00:00Z", // returned after > 30 days
    },
    {
      account_id: p1,
      player_name: "Туз",
      game_start: gameFri,
      game_title: "Пятничный Deep",
      place: 4,
      knockouts: 1,
      rebuys: 1,
      early: true,
      career_game_number: 6,
      next_game_start: null,
    },
  ];

  it("classifies attendance segments correctly", () => {
    expect(attendanceSegment(entries[0])).toBe("first");
    expect(attendanceSegment(entries[1])).toBe("returning");
    expect(attendanceSegment(entries[2])).toBe("guest");
    expect(attendanceSegment(entries[4])).toBe("regular");
  });

  it("filters attendance by query, player, segment, and game", () => {
    expect(selectAttendance(entries, { q: "туз", player: "", item: "", game: "" })).toHaveLength(2);
    expect(selectAttendance(entries, { q: "", player: p1, item: "regular", game: "" })).toEqual([entries[4]]);
    expect(selectAttendance(entries, { q: "", player: "", item: "guest", game: gameMon })).toEqual([entries[2]]);
  });

  it("computes segment and per-game breakdowns", () => {
    const segs = attendanceBreakdown(entries);
    expect(segs.find((s) => s.id === "first")).toMatchObject({ count: 2, players: 2 });
    expect(segs.find((s) => s.id === "guest")).toMatchObject({ count: 1, players: 1 });
    expect(segs.find((s) => s.id === "regular")).toMatchObject({ count: 1, players: 1 });

    const games = attendanceGameBreakdown(entries);
    expect(games.map((g) => g.title)).toEqual(["Пятничный Deep", "Ночной турбо", "Понедельник KO"]);
    expect(games[2]).toMatchObject({ players: 3, newcomers: 1, early: 1, rebuys: 3 });
  });

  it("computes newcomer conversion overall and within 30 days", () => {
    const conv = newcomerConversion(entries);
    expect(conv.totalNewcomers).toBe(2);
    expect(conv.returned).toBe(2);
    expect(conv.returnedWithin30d).toBe(1);
    expect(conv.rate).toBe(1);
    expect(conv.rate30d).toBe(0.5);
    expect(conv.rows.map((r) => r.account_id)).toEqual([p3, p1]);

    expect(newcomerConversion([])).toEqual({
      totalNewcomers: 0,
      returned: 0,
      returnedWithin30d: 0,
      rate: null,
      rate30d: null,
      rows: [],
    });
  });

  it("groups weekdays in Moscow timezone (Mon..Sun)", () => {
    const weekdays = attendanceWeekdayBreakdown(entries);
    expect(weekdays).toHaveLength(7);
    expect(weekdays[0]).toMatchObject({ dayIndex: 0, label: "Пн", games: 1, entries: 3, avgPlayers: 3 });
    // gameTue is 2026-12-07T21:30:00Z -> Tuesday 00:30 MSK
    expect(weekdays[1]).toMatchObject({ dayIndex: 1, label: "Вт", games: 1, entries: 1, avgPlayers: 1 });
    expect(weekdays[4]).toMatchObject({ dayIndex: 4, label: "Пт", games: 1, entries: 1, avgPlayers: 1 });
    expect(weekdays[6]).toMatchObject({ dayIndex: 6, label: "Вс", games: 0, entries: 0, avgPlayers: 0 });
  });
});

describe("Revenue & Cash analytics", () => {
  const rows: RevenueEntry[] = [
    {
      id: "r1",
      account_id: p1,
      player_name: "Туз",
      game_start: gameMon,
      game_title: "Понедельник KO",
      ticket_type: "regular",
      free_entry: false,
      free_reason: null,
      tier: "standard",
      ticket_sum: 2000,
      reentries_count: 1,
      reentries_sum: 2000,
      double_reentries_count: 0,
      double_reentries_sum: 0,
      addons_count: 1,
      addons_sum: 1000,
      total_sum: 5000,
      paid: true,
      payment_method: "transfer",
      paid_at: gameMon,
    },
    {
      id: "r2",
      account_id: p2,
      player_name: "Дама",
      game_start: gameMon,
      game_title: "Понедельник KO",
      ticket_type: "duo",
      free_entry: false,
      free_reason: null,
      tier: "standard",
      ticket_sum: 1500,
      reentries_count: 0,
      reentries_sum: 0,
      double_reentries_count: 1,
      double_reentries_sum: 3000,
      addons_count: 0,
      addons_sum: 0,
      total_sum: 4500,
      paid: false,
      payment_method: null,
      paid_at: null,
    },
    {
      id: "r3",
      account_id: p3,
      player_name: "Король",
      game_start: gameTue,
      game_title: "Ночной турбо",
      ticket_type: "free",
      free_entry: true,
      free_reason: "free_pass",
      tier: null,
      ticket_sum: 0,
      reentries_count: 0,
      reentries_sum: 0,
      double_reentries_count: 0,
      double_reentries_sum: 0,
      addons_count: 0,
      addons_sum: 0,
      total_sum: 0,
      paid: true,
      payment_method: null,
      paid_at: gameTue,
    },
    {
      id: "r4",
      account_id: p1,
      player_name: "Туз",
      game_start: gameFri,
      game_title: "Пятничный Deep",
      ticket_type: "regular",
      free_entry: false,
      free_reason: null,
      tier: "standard",
      ticket_sum: 2500,
      reentries_count: 0,
      reentries_sum: 0,
      double_reentries_count: 0,
      double_reentries_sum: 0,
      addons_count: 0,
      addons_sum: 0,
      total_sum: 2500,
      paid: true,
      payment_method: "cash",
      paid_at: gameFri,
    },
  ];

  it("categorizes revenue rows accurately", () => {
    expect(revenueCategory(rows[0])).toBe("transfer");
    expect(revenueCategory(rows[1])).toBe("unpaid");
    expect(revenueCategory(rows[2])).toBe("free");
    expect(revenueCategory(rows[3])).toBe("cash");
  });

  it("filters revenue entries", () => {
    expect(selectRevenue(rows, { q: "", player: "", item: "unpaid", game: "" })).toEqual([rows[1]]);
    expect(selectRevenue(rows, { q: "туз", player: p1, item: "", game: gameFri })).toEqual([rows[3]]);
  });

  it("summarizes revenue, articles, categories, games, and players", () => {
    const summary = revenueSummary(rows);
    expect(summary).toEqual({
      billed: 12000,
      collected: 7500,
      unpaid: 4500,
      players: 3,
      entries: 4,
      avgCheck: 3000,
      extrasSum: 6000,
      extrasShare: 0.5,
      freeCount: 1,
      ticketSum: 6000,
      reentriesSum: 2000,
      doubleReentriesSum: 3000,
      addonsSum: 1000,
    });

    const cats = revenueCategoryBreakdown(rows);
    expect(cats[0]).toMatchObject({ id: "transfer", count: 1, sum: 5000, players: 1 });
    expect(cats[1]).toMatchObject({ id: "unpaid", count: 1, sum: 4500, players: 1 });
    expect(cats[2]).toMatchObject({ id: "cash", count: 1, sum: 2500, players: 1 });

    const articles = revenueArticleBreakdown(rows);
    expect(articles).toEqual([
      { id: "ticket", label: "Входы", count: 3, sum: 6000 },
      { id: "reentries", label: "Реэнтри", count: 1, sum: 2000 },
      { id: "double_reentries", label: "Двойные реэнтри", count: 1, sum: 3000 },
      { id: "addons", label: "Аддоны", count: 1, sum: 1000 },
    ]);

    const games = revenueGameBreakdown(rows);
    expect(games.map((g) => g.title)).toEqual(["Пятничный Deep", "Ночной турбо", "Понедельник KO"]);
    expect(games[2]).toMatchObject({ players: 2, billed: 9500, collected: 5000, unpaid: 4500, extrasSum: 6000 });

    const players = revenuePlayerBreakdown(rows);
    expect(players[0]).toMatchObject({ id: p1, name: "Туз", games: 2, billed: 7500, collected: 7500, unpaid: 0, avgCheck: 3750 });
    expect(players[1]).toMatchObject({ id: p2, name: "Дама", games: 1, billed: 4500, collected: 0, unpaid: 4500 });
  });

  it("buckets revenue timeline in Moscow days summing total_sum", () => {
    const bars = revenueTimeline(rows, { from: "2026-12-07", to: "2026-12-11" });
    expect(bars.map((b) => ({ from: b.from, count: b.count }))).toEqual([
      { from: "2026-12-07", count: 9500 },
      { from: "2026-12-08", count: 0 }, // r3 has total_sum = 0
      { from: "2026-12-09", count: 0 },
      { from: "2026-12-10", count: 0 },
      { from: "2026-12-11", count: 2500 },
    ]);
  });
});

describe("Signups, Show-up & Cancellations analytics", () => {
  const events: SignupEventSummary[] = [
    {
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      max_players: 20,
      buy_in: 2000,
      signed_up: 0,
      seated: 2,
      no_show: 1,
      cancelled: 1,
      waitlist: 0,
      reserved: 0,
      duo_count: 2,
      pass_count: 1,
    },
  ];

  const entries: SignupEntry[] = [
    {
      id: "s1",
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      account_id: p1,
      player_name: "Туз",
      status: "seated",
      ticket_type: "duo",
      use_pass: "none",
      created_at: "2026-12-06T12:00:00Z",
      updated_at: gameMon,
    },
    {
      id: "s2",
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      account_id: p2,
      player_name: "Дама",
      status: "seated",
      ticket_type: "duo_plus_one",
      use_pass: "none",
      created_at: "2026-12-06T12:05:00Z",
      updated_at: gameMon,
    },
    {
      id: "s3",
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      account_id: p3,
      player_name: "Король",
      status: "no_show",
      ticket_type: "regular",
      use_pass: "regular",
      created_at: "2026-12-06T13:00:00Z",
      updated_at: gameMon,
    },
    {
      id: "s4",
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      account_id: p1,
      player_name: "Туз",
      status: "cancelled",
      ticket_type: "regular",
      use_pass: "none",
      created_at: "2026-12-06T14:00:00Z",
      updated_at: "2026-12-07T14:00:00Z",
    },
  ];

  const cancellations: SignupCancellation[] = [
    {
      id: "c1",
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      account_id: p1,
      player_name: "Туз",
      cancelled_at: "2026-12-07T14:00:00Z",
      hours_before_start: 2.0, // late (<= 3h)
    },
    {
      id: "c2",
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      account_id: p2,
      player_name: "Дама",
      cancelled_at: "2026-12-06T16:00:00Z",
      hours_before_start: 24.0, // not late
    },
    {
      id: "c3",
      event_id: "e1",
      game_start: gameMon,
      game_title: "Понедельник KO",
      account_id: p3,
      player_name: "Король",
      cancelled_at: "2026-12-07T13:00:00Z",
      hours_before_start: LATE_CANCELLATION_HOURS, // exact boundary -> late
    },
  ];

  it("identifies late cancellations accurately at boundary values", () => {
    expect(isLateCancellation(cancellations[0])).toBe(true);
    expect(isLateCancellation(cancellations[1])).toBe(false);
    expect(isLateCancellation(cancellations[2])).toBe(true);
    expect(isLateCancellation({ ...cancellations[0], hours_before_start: 0 })).toBe(true);
    expect(isLateCancellation({ ...cancellations[0], hours_before_start: -0.5 })).toBe(true);
    expect(isLateCancellation({ ...cancellations[0], hours_before_start: 3.1 })).toBe(false);
    expect(isLateCancellation({ ...cancellations[0], hours_before_start: null })).toBe(false);
  });

  it("filters signups and cancellations", () => {
    expect(selectSignups(entries, { q: "", player: "", item: "no_show", game: "" })).toEqual([entries[2]]);
    expect(selectCancellations(cancellations, { q: "туз", player: p1, game: gameMon })).toEqual([cancellations[0]]);
  });

  it("computes summary, status breakdown, ticket type breakdown, and offenders", () => {
    const summary = signupsSummary(events, entries, cancellations);
    expect(summary).toEqual({
      eventsCount: 1,
      totalSeats: 20,
      seatedCount: 2,
      cappedSeatedCount: 2,
      fillRate: 0.1,
      showUpRate: 2 / 3,
      noShowCount: 1,
      explicitNoShowCount: 1,
      unseatedPastCount: 0,
      noShowRate: 1 / 3,
      cancellationsCount: 3,
      lateCancellationsCount: 2,
    });

    const statuses = signupStatusBreakdown(entries);
    expect(statuses[0]).toMatchObject({ id: "seated", count: 2, players: 2 });
    expect(statuses.find((s) => s.id === "no_show")).toMatchObject({ count: 1, players: 1 });

    const tickets = ticketTypeBreakdown(entries);
    expect(tickets.find((t) => t.id === "pass")).toMatchObject({ count: 1, players: 1 });
    expect(tickets.find((t) => t.id === "duo")).toMatchObject({ count: 1, players: 1 });
    expect(tickets.find((t) => t.id === "duo_plus_one")).toMatchObject({ count: 1, players: 1 });
    expect(tickets.find((t) => t.id === "regular")).toMatchObject({ count: 1, players: 1 });

    const offenders = offenderBreakdown(entries, cancellations);
    // p3: 1 no_show + 1 late cancellation -> score 3
    // p1: 0 no_show + 1 late cancellation -> score 1
    // p2: 0 no_show + 0 late cancellation -> excluded
    expect(offenders).toEqual([
      {
        id: p3,
        name: "Король",
        noShows: 1,
        lateCancellations: 1,
        totalCancellations: 1,
        seated: 0,
        score: 3,
      },
      {
        id: p1,
        name: "Туз",
        noShows: 0,
        lateCancellations: 1,
        totalCancellations: 1,
        seated: 1,
        score: 1,
      },
    ]);
  });
});
