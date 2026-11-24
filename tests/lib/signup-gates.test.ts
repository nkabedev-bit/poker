import { describe, expect, it } from "vitest";
import {
  buildFreePassExcludedMessage,
  buildSeasonTopMessage,
  describeSignupOpening,
  findOwnStanding,
  formatSignupOpensPill,
  isSignupOpen,
} from "@/lib/events/signup-gates";

describe("isSignupOpen", () => {
  const now = new Date("2026-11-25T09:00:00.000Z");

  it("is open at once when the poster names no hour", () => {
    expect(isSignupOpen({ signupOpensAt: null }, now)).toBe(true);
  });

  it("opens on the stroke of the hour, not a moment later", () => {
    expect(isSignupOpen({ signupOpensAt: "2026-11-25T09:00:00.000Z" }, now)).toBe(true);
    expect(isSignupOpen({ signupOpensAt: "2026-11-25T09:00:01.000Z" }, now)).toBe(false);
  });
});

describe("the hour sign-ups open, as the player reads it", () => {
  // Moscow wall time whatever the zone of the server or the phone.
  it("names the weekday the way the club says it", () => {
    expect(describeSignupOpening("2026-11-25T09:00:00.000Z")).toBe("в среду, 25 ноября, в 12:00");
    expect(describeSignupOpening("2026-11-24T09:00:00.000Z")).toBe("во вторник, 24 ноября, в 12:00");
    expect(describeSignupOpening("2026-11-27T09:00:00.000Z")).toBe("в пятницу, 27 ноября, в 12:00");
  });

  it("keeps the card's plate short", () => {
    expect(formatSignupOpensPill("2026-11-25T09:00:00.000Z")).toBe("Запись с 25 ноября, 12:00");
  });

  it("tells a player in the top why the game is closed to them", () => {
    expect(buildSeasonTopMessage(9, 4)).toBe(
      "Эта игра — для игроков вне топ-9 рейтинга сезона. Вы сейчас на 4-м месте, поэтому записаться не получится.",
    );
  });
});

describe("findOwnStanding", () => {
  const standings = [
    { place: 1, playerName: "Smartrichstyle", telegramId: 101 },
    { place: 2, playerName: "Seller", telegramId: null },
    { place: 3, playerName: "Gal", telegramId: 303 },
  ];

  it("finds the line by the player's account", () => {
    expect(findOwnStanding(standings, { nickname: "renamed", telegramId: 303 })?.place).toBe(3);
  });

  // A web sign-in has no Telegram id, and games typed in by hand may carry none.
  it("falls back to the nickname, written any way", () => {
    expect(findOwnStanding(standings, { nickname: "SELLER", telegramId: null })?.place).toBe(2);
  });

  // Matching on the name alone once put a stranger's points on a player's account.
  it("never takes a line another account owns by its nickname", () => {
    expect(findOwnStanding(standings, { nickname: "Gal", telegramId: 999 })).toBeNull();
    expect(findOwnStanding(standings, { nickname: "Gal", telegramId: null })).toBeNull();
  });

  it("finds nothing for a player without games or a name", () => {
    expect(findOwnStanding(standings, { nickname: "Новичок", telegramId: 777 })).toBeNull();
    expect(findOwnStanding(standings, { nickname: null, telegramId: null })).toBeNull();
  });
});

describe("a side event that takes no pass", () => {
  it("says so with the price the player pays instead", () => {
    expect(buildFreePassExcludedMessage(2500)).toBe(
      "На эту игру нельзя записаться по проходке. Вход — 2\u00a0500 ₽.",
    );
  });

  it("leaves the price out when the poster has none", () => {
    expect(buildFreePassExcludedMessage(0)).toBe("На эту игру нельзя записаться по проходке.");
  });
});
