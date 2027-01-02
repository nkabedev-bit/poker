import { describe, expect, it } from "vitest";
import {
  canMatchPassesToEvents,
  comparePassesByFifo,
  formatPassDate,
  formatPassGrantNotice,
  LEGACY_PASS_EXPIRES_AT,
  MAX_NEW_PASSES,
  summarizeFreePasses,
  type PlayerPass,
} from "@/lib/free-entries/passes";

function makePass(overrides: Partial<PlayerPass> & Pick<PlayerPass, "id" | "kind" | "expiresAt">): PlayerPass {
  return {
    grantedAt: "2027-01-02T10:00:00+03:00",
    ...overrides,
  };
}

describe("expiring and legacy passes", () => {
  const jan15 = new Date("2027-01-15T12:00:00+03:00");
  const mar02 = new Date("2027-03-02T12:00:00+03:00");

  it("orders legacy passes ahead of new passes, then earliest-expiring new passes first", () => {
    const passes: PlayerPass[] = [
      makePass({ id: "new-late", kind: "new", expiresAt: "2027-03-20T12:00:00+03:00" }),
      makePass({ id: "new-early", kind: "new", expiresAt: "2027-02-10T12:00:00+03:00" }),
      makePass({ id: "legacy-1", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
    ];

    const ordered = [...passes].sort(comparePassesByFifo).map((p) => p.id);
    expect(ordered).toEqual(["legacy-1", "new-early", "new-late"]);
  });

  it("drops expired legacy passes on and after March 1 00:00 MSK while keeping active new passes", () => {
    const passes: PlayerPass[] = [
      makePass({ id: "legacy-1", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
      makePass({ id: "legacy-2", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
      makePass({ id: "new-1", kind: "new", expiresAt: "2027-03-15T12:00:00+03:00" }),
    ];

    const beforeCutoff = summarizeFreePasses({ holds: [], now: jan15, passes });
    expect(beforeCutoff.legacy).toBe(2);
    expect(beforeCutoff.newCount).toBe(1);
    expect(beforeCutoff.totalActive).toBe(3);
    expect(beforeCutoff.regular).toBe(3);

    const afterCutoff = summarizeFreePasses({ holds: [], now: mar02, passes });
    expect(afterCutoff.legacy).toBe(0);
    expect(afterCutoff.legacyExpiresAt).toBeNull();
    expect(afterCutoff.newCount).toBe(1);
    expect(afterCutoff.totalActive).toBe(1);
    expect(afterCutoff.regular).toBe(1);
  });

  it("blocks using a legacy pass for an event starting after March 1", () => {
    const passes: PlayerPass[] = [
      makePass({ id: "legacy-1", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
      makePass({ id: "legacy-2", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
    ];

    const forFeb28 = summarizeFreePasses({
      eventStartsAt: "2027-02-28T19:00:00+03:00",
      holds: [],
      now: jan15,
      passes,
    });
    expect(forFeb28.regular).toBe(2);
    expect(forFeb28.expiredForEvent).toBe(false);

    const forMar01 = summarizeFreePasses({
      eventStartsAt: "2027-03-01T19:00:00+03:00",
      holds: [],
      now: jan15,
      passes,
    });
    expect(forMar01.regular).toBe(0);
    expect(forMar01.expiredForEvent).toBe(true);
  });

  it("uses EDF matching so a held post-March-1 event consumes the new pass and leaves the legacy pass for February", () => {
    const passes: PlayerPass[] = [
      makePass({ id: "legacy-1", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
      makePass({ id: "new-1", kind: "new", expiresAt: "2027-03-20T12:00:00+03:00" }),
    ];

    const holds = [
      { eventId: "mar-event", startsAt: "2027-03-10T19:00:00+03:00", title: "Мартовский" },
    ];

    // The March event must use the new pass, leaving the legacy pass free for February!
    const forFeb = summarizeFreePasses({
      eventStartsAt: "2027-02-20T19:00:00+03:00",
      holds,
      now: jan15,
      passes,
    });
    expect(forFeb.regular).toBe(1);
    expect(forFeb.expiredForEvent).toBe(false);

    // Another March event cannot use the remaining legacy pass.
    const forSecondMar = summarizeFreePasses({
      eventStartsAt: "2027-03-12T19:00:00+03:00",
      holds,
      now: jan15,
      passes,
    });
    expect(forSecondMar.regular).toBe(0);
    expect(forSecondMar.expiredForEvent).toBe(false);
  });

  it("uses EDF matching symmetrically when the February event is held first", () => {
    const passes: PlayerPass[] = [
      makePass({ id: "legacy-1", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
      makePass({ id: "new-1", kind: "new", expiresAt: "2027-03-20T12:00:00+03:00" }),
    ];

    const holds = [
      { eventId: "feb-event", startsAt: "2027-02-20T19:00:00+03:00", title: "Февральский" },
    ];

    // February event consumes the legacy pass, leaving the new pass free for March!
    const forMar = summarizeFreePasses({
      eventStartsAt: "2027-03-10T19:00:00+03:00",
      holds,
      now: jan15,
      passes,
    });
    expect(forMar.regular).toBe(1);
    expect(forMar.expiredForEvent).toBe(false);
  });

  it("canMatchPassesToEvents validates simultaneous event deadlines", () => {
    const passes: PlayerPass[] = [
      makePass({ id: "legacy-1", kind: "legacy", expiresAt: LEGACY_PASS_EXPIRES_AT }),
      makePass({ id: "new-1", kind: "new", expiresAt: "2027-03-20T12:00:00+03:00" }),
    ];

    expect(
      canMatchPassesToEvents(
        passes,
        ["2027-03-10T19:00:00+03:00", "2027-02-20T19:00:00+03:00"],
        jan15,
      ),
    ).toBe(true);

    expect(
      canMatchPassesToEvents(
        passes,
        ["2027-03-10T19:00:00+03:00", "2027-03-12T19:00:00+03:00"],
        jan15,
      ),
    ).toBe(false);
  });

  it("formats pass dates in Moscow timezone and grant notices with cap warnings", () => {
    expect(formatPassDate(LEGACY_PASS_EXPIRES_AT)).toBe("01.03.2027");

    const normalNotice = formatPassGrantNotice({
      baseMessage: "Поздравляем!",
      expiresAt: "2027-02-02T12:00:00+03:00",
      newCount: 2,
    });
    expect(normalNotice).toContain("Поздравляем!");
    expect(normalNotice).toContain("до 02.02.2027");
    expect(normalNotice).not.toContain("лимит");

    const evictedNotice = formatPassGrantNotice({
      baseMessage: "Поздравляем!",
      evicted: 1,
      expiresAt: "2027-02-02T12:00:00+03:00",
      newCount: MAX_NEW_PASSES,
    });
    expect(evictedNotice).toContain("до 02.02.2027");
    expect(evictedNotice).toContain("Достигнут лимит новых проходок (5/5)");
    expect(evictedNotice).toContain("самая ранняя проходка обновлена");
  });
});
