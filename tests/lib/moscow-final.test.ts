import { describe, expect, it } from "vitest";
import { parseQualifierAnswer, qualifierQuestion } from "@/lib/events/moscow-final";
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

  it.each([0, 1000, 1250])("charges the reserved entrance price (%s) at seating", (entryPriceOverride) => {
    const charge = buildPlayerCharge({
      addons: 1, entryPriceOverride, freePass: "regular", rebuys: 0, statusGames: 0,
    }, getFinancePrices({ buyIn: 1000, addonPrice: 300 }));
    expect(charge.ticket.sum).toBe(entryPriceOverride);
    expect(charge.total).toBe(entryPriceOverride + 300);
  });
});
