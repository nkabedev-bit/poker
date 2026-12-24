import { describe, expect, it } from "vitest";
import { decemberInvitation, isDecemberSaturday, parseDecemberAnswer } from "@/lib/events/december-final";

describe("December final", () => {
  it("uses the Moscow start date even for games finishing after midnight", () => {
    expect(isDecemberSaturday(new Date("2026-12-25T20:59Z"))).toBe(false);
    expect(isDecemberSaturday(new Date("2026-12-26T20:59Z"))).toBe(true);
    expect(isDecemberSaturday(new Date("2026-12-26T21:00Z"))).toBe(false);
  });

  it("distinguishes the reserve and round-trips both buttons", () => {
    expect(decemberInvitation(10).text).toContain("в топ-10 рейтинга за декабрь");
    const invite = decemberInvitation(11);
    expect(invite.text).toContain("11-е место");
    expect(invite.text).not.toContain("топ-10");
    const buttons = invite.reply_markup.inline_keyboard[0];
    expect(buttons.map(b => b.text)).toEqual(["Да", "Нет"]);
    expect(buttons.map(b => parseDecemberAnswer(b.callback_data))).toEqual([
      { rank: 11, accept: true }, { rank: 11, accept: false },
    ]);
    expect(parseDecemberAnswer("moscow-final:3:yes")).toBeNull();
    expect(parseDecemberAnswer("dec26-final:0:no")).toBeNull();
  });
});
