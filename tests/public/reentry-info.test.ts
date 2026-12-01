import { describe, expect, it } from "vitest";
import { getReentryInfoRows } from "@/components/public/public-screen";

describe("getReentryInfoRows", () => {
  it("shows the configured addon amount in the regular format", () => {
    const rows = getReentryInfoRows({ tournamentFormat: "regular", addonEnabled: true, addonChips: 8500 });

    expect(rows.map((row) => row.label)).toEqual([
      "Повторный вход",
      "Вход ×2 стек",
      `Аддон ${(8500).toLocaleString("ru-RU")} фишек`,
    ]);
    expect(rows[2].note).toBe("пауза 9–10 ур.");
  });

  it("hides the addon when it is off", () => {
    const rows = getReentryInfoRows({ tournamentFormat: "regular", addonEnabled: false, addonChips: 8500 });

    expect(rows.map((row) => row.label)).toEqual([
      "Повторный вход",
      "Вход ×2 стек",
    ]);
  });

  it("keeps only the single re-entry row in the PHOENIX format", () => {
    const rows = getReentryInfoRows({ tournamentFormat: "phoenix", addonEnabled: false, addonChips: 8500 });

    expect(rows.map((row) => row.label)).toEqual(["Повторный вход"]);
  });

  it("shows an explicitly enabled addon in DEEP STACK with the single re-entry row", () => {
    const rows = getReentryInfoRows({ tournamentFormat: "deepstack", addonEnabled: true, addonChips: 12000 });

    expect(rows.map((row) => row.label)).toEqual([
      "Повторный вход",
      `Аддон ${(12000).toLocaleString("ru-RU")} фишек`,
    ]);
  });

  it("falls back to the regular rows when the format is missing in old tournaments", () => {
    const rows = getReentryInfoRows({ tournamentFormat: undefined, addonEnabled: true, addonChips: 8500 });

    expect(rows).toHaveLength(3);
  });
});
