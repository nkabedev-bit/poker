import { expect, it } from "vitest";
import { gameTabNames, gameTabPlan } from "@/lib/games/sheet-tabs";

const a = { id: "abcdef12-0000-0000-0000-000000000001", title: "Classic", starts_at: "2026-12-13T21:30:00Z" };
const b = { ...a, id: "abcdef12-0000-0000-0000-000000000002", title: "Knockout", starts_at: "2026-12-14T16:00:00Z" };
const day = { date: "14/12", id: b.id, games: [a,b] };

it("renames the existing date tab in place and adds the second game", () => {
  const first = gameTabPlan({ ...day, id: a.id, games: [a] }, []);
  expect(first.title).toBe("14/12");
  const properties = first.requests[0].addSheet!.properties!;
  const developerMetadata = [first.requests[1].createDeveloperMetadata!.developerMetadata!];
  const next = gameTabPlan(day, [{ properties, developerMetadata }]);
  expect(next.title).toBe("14/12 · Knockout");
  expect(next.requests[1].updateSheetProperties?.properties).toEqual({ sheetId: properties.sheetId, title: "14/12 · Classic" });
  expect(next.requests[2].addSheet?.properties?.sheetId).not.toBe(properties.sheetId);
  expect(next.requests[3].createDeveloperMetadata?.developerMetadata?.metadataValue).toBe(b.id);
  const updated = { properties: { ...properties, title: "14/12 · Classic" }, developerMetadata };
  expect(gameTabPlan({ ...day, id: a.id }, [updated]).requests).toEqual([]);
});

it("uses Moscow time only for matching titles, including long titles", () => {
  for (const title of ["Classic", "X".repeat(150)]) {
    const names = gameTabNames({ ...day, games: [{ ...a,title }, { ...b,title }] });
    expect(names.get(a.id)).toMatch(/ · 00:30$/);
    expect(names.get(b.id)).toMatch(/ · 19:00$/);
    expect(names.get(b.id)!.length).toBeLessThanOrEqual(100);
  }
});

it("keeps unrelated tabs and reuses a previous UUID tab without losing its contents", () => {
  const other = { properties: { sheetId: 0, title: "14/12" } };
  const old = { properties: { sheetId: 99, title: "14/12 · " + b.id } };
  const plan = gameTabPlan({ ...day, games: [b] }, [other, old]);
  expect(plan.title).toBe("14/12 · Knockout");
  expect(plan.requests.some(r => r.addSheet)).toBe(false);
  expect(plan.requests[0].createDeveloperMetadata?.developerMetadata?.location?.sheetId).toBe(99);
});

it("sanitizes labels and avoids case-insensitive collisions", () => {
  const names = gameTabNames({ ...day, games: [a, { ...b, title: "King's [KO] / ?" }] }, ["14/12 · classic"]);
  expect(names.get(a.id)).toBe("14/12 · Classic · 2");
  expect(names.get(b.id)).toBe("14/12 · King’s KO");
});
