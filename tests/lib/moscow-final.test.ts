import { describe, expect, it } from "vitest";
import { formatQualifierReport, parseQualifierAnswer, qualifierQuestion } from "@/lib/events/moscow-final";
import { buildPlayerCharge, getFinancePrices } from "@/lib/finance/player-charge";

describe("Moscow final invitations", () => {
  it("uses the parallel-season place and the chosen entry price in the message", () => {
    expect(qualifierQuestion(3, 0)).toBe(
      "В пятницу пройдет финал отбора в Москву. Вы занимаете 3 место и входной билет для вас составляет 0 рублей. Укажите, пожалуйста, сможете ли вы участвовать в сегодняшней игре?",
    );
    expect(qualifierQuestion(18, 1250)).toContain("18 место и входной билет для вас составляет 1250 рублей");
  });

  it("recognizes the two invitation responses", () => {
    expect(parseQualifierAnswer("moscow-final:3:yes")).toEqual({ rank: 3, accept: true });
    expect(parseQualifierAnswer("moscow-final:18:no")).toEqual({ rank: 18, accept: false });
    expect(parseQualifierAnswer("moscow-final:0:yes")).toBeNull();
  });

  it("includes each response group and flags undelivered invitations", () => {
    expect(formatQualifierReport([
      { rank: 1, player_name: "Player A", answer: "no", delivery_failed: false },
      { rank: 3, player_name: "Player B", answer: "yes", delivery_failed: true },
      { rank: 14, player_name: "Player C", answer: "pending", delivery_failed: true },
      { rank: 18, player_name: "Player D", answer: "pending", delivery_failed: false },
      { rank: 19, player_name: "Player E", answer: "yes", delivery_failed: false },
    ])).toBe([
      "Финал отбора в Москву · Сводка на 12:00",
      "Подтвердили участие (2)\n№3 Player B\n№19 Player E",
      "Отказались (1)\n№1 Player A",
      "Ещё не ответили (2)\n№14 Player C (приглашение не доставлено)\n№18 Player D",
    ].join("\n\n"));
  });

  it.each([0, 1000, 1250])("charges the reserved entrance price (%s) at seating", (entryPriceOverride) => {
    const charge = buildPlayerCharge({
      addons: 1, entryPriceOverride, freePass: "regular", rebuys: 0, statusGames: 0,
    }, getFinancePrices({ buyIn: 1000, addonPrice: 300 }));
    expect(charge.ticket.sum).toBe(entryPriceOverride);
    expect(charge.total).toBe(entryPriceOverride + 300);
  });
});
