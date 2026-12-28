import { createClient } from "@supabase/supabase-js";
import { GrammyError, InputFile, type Api } from "grammy";
import { expect, it, vi } from "vitest";
import {
  buildCurrentStaffAvailabilityPhoto,
  dispatchStaffAvailability,
  getMoscowWeekMonday,
  HEAD_ADMIN_ID,
  isValidWeekMonday,
  loadSchedulableStaff,
  notifyStaffAvailability,
  resolveScheduleWeekMonday,
  shiftScheduleWeekMonday,
  StaffNotOnRosterError,
  syncStaffAvailabilitySummaryPhoto,
  updateStaffAvailabilityFromApp,
} from "@/lib/admin-bot/staff-availability";
import { renderStaffAvailabilityImage } from "@/lib/admin-bot/staff-availability-image";

function database(fetcher: (url: URL, init?: RequestInit) => Response) {
  return createClient("https://db.example", "test-key", {
    global: { fetch: async (url, init) => fetcher(new URL(String(url)), init) },
  });
}

const staffNames: Record<number, string> = {
  5699661824: "Елена",
  449127805: "Кирилл",
  773271508: "Даня",
  757715517: "Петр",
  5079025064: "Денис",
  945913292: "Кристалл",
  1013152381: "Лиза",
  947547907: "Анастасия",
};

const STAFF_IDS = Object.keys(staffNames).map(Number);

function createInMemoryDb(extraAdmins: Array<{ telegram_id: number; name: string; role?: string }> = []) {
  type PollRow = {
    week_of: string;
    telegram_id: number;
    poll_id: string | null;
    poll_claimed_at?: string | null;
    last_update_id: number | null;
    selected_days: number[] | null;
  };
  const polls: PollRow[] = [];
  const summaries = new Map<string, { week_of: string; reason: string }>();

  const db = database((url, init) => {
    const table = url.pathname.split("/").pop();
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    if (table === "staff_availability_roster") {
      return Response.json([
        ...Object.entries(staffNames).map(([id, name]) => ({
          telegram_id: Number(id),
          name,
          role: Number(id) === 5079025064 ? "floor" : "dealer",
        })),
        ...extraAdmins.map((admin) => ({ role: "dealer", ...admin })),
      ]);
    }

    if (table === "staff_availability_summaries") {
      if (method === "POST") {
        if (summaries.has(body.week_of)) {
          return Response.json({ code: "23505" }, { status: 409 });
        }
        summaries.set(body.week_of, { week_of: body.week_of, reason: body.reason });
        return new Response(null, { status: 201 });
      }
      if (method === "DELETE") {
        const weekOf = url.searchParams.get("week_of")?.slice(3);
        if (weekOf) summaries.delete(weekOf);
        return new Response(null, { status: 204 });
      }
      const weekOf = url.searchParams.get("week_of")?.slice(3);
      const found = weekOf ? summaries.get(weekOf) : null;
      return Response.json(found ? [found] : []);
    }

    if (table === "claim_staff_availability_poll") {
      const { p_week_of: week_of, p_telegram_id: telegram_id } = body;
      const row = polls.find((p) => p.week_of === week_of && p.telegram_id === telegram_id);
      if (row?.poll_id || row?.poll_claimed_at) return Response.json(false);
      const poll_claimed_at = new Date().toISOString();
      if (row) row.poll_claimed_at = poll_claimed_at;
      else polls.push({ week_of, telegram_id, poll_claimed_at, poll_id: null, last_update_id: null, selected_days: null });
      return Response.json(true);
    }

    if (table === "staff_availability_polls") {
      if (method === "POST") {
        const exists = polls.some((p) => p.week_of === body.week_of && p.telegram_id === body.telegram_id);
        if (exists) return Response.json({ code: "23505" }, { status: 409 });
        polls.push({
          week_of: body.week_of,
          telegram_id: body.telegram_id,
          poll_id: null,
          last_update_id: null,
          selected_days: body.selected_days ?? null,
        });
        return new Response(null, { status: 201 });
      }
      if (method === "PATCH") {
        const pollIdEq = url.searchParams.get("poll_id")?.slice(3);
        const weekEq = url.searchParams.get("week_of")?.slice(3);
        const userEq = url.searchParams.get("telegram_id")?.slice(3);
        const matched = polls.filter((p) => {
          if (pollIdEq && p.poll_id !== (pollIdEq === "null" ? null : pollIdEq)) return false;
          if (weekEq && p.week_of !== weekEq) return false;
          if (userEq && p.telegram_id !== Number(userEq)) return false;
          return true;
        });
        for (const row of matched) {
          if ("poll_id" in body) row.poll_id = body.poll_id;
          if ("poll_claimed_at" in body) row.poll_claimed_at = body.poll_claimed_at;
          if ("last_update_id" in body) row.last_update_id = body.last_update_id;
          if ("selected_days" in body) row.selected_days = body.selected_days;
        }
        const prefer = (init?.headers as Record<string, string> | undefined)?.Prefer ?? "";
        if (prefer.includes("return=representation") || url.searchParams.has("select")) {
          return Response.json(matched);
        }
        return new Response(null, { status: 204 });
      }
      if (method === "DELETE") {
        const weekEq = url.searchParams.get("week_of")?.slice(3);
        const userEq = url.searchParams.get("telegram_id")?.slice(3);
        const idx = polls.findIndex((p) => p.week_of === weekEq && p.telegram_id === Number(userEq));
        if (idx >= 0) polls.splice(idx, 1);
        return new Response(null, { status: 204 });
      }
      // GET
      let rows = [...polls];
      const pollIdParam = url.searchParams.get("poll_id");
      const weekParam = url.searchParams.get("week_of");
      const userParam = url.searchParams.get("telegram_id");
      if (pollIdParam?.startsWith("eq.")) rows = rows.filter((p) => p.poll_id === pollIdParam.slice(3));
      if (weekParam?.startsWith("eq.")) rows = rows.filter((p) => p.week_of === weekParam.slice(3));
      if (userParam?.startsWith("eq.")) rows = rows.filter((p) => p.telegram_id === Number(userParam.slice(3)));
      if (url.searchParams.get("order")?.includes("week_of.desc")) {
        rows.sort((a, b) => b.week_of.localeCompare(a.week_of));
      }
      const limit = Number(url.searchParams.get("limit"));
      if (limit > 0) rows = rows.slice(0, limit);
      return Response.json(rows);
    }

    return Response.json([]);
  });

  return { db, polls, summaries };
}

it("sends weekly polls at Moscow noon, falls back to client bot, and sends deadline photo at 16:00 once", async () => {
  const { db, polls } = createInMemoryDb();
  const fallbackId = 947547907;
  const pollFor = (id: number) => ({ poll: { id: `poll-${id}` } }) as Awaited<ReturnType<Api["sendPoll"]>>;
  const admin = {
    sendPoll: vi.fn<Api["sendPoll"]>(async (id) => {
      if (id === fallbackId) {
        throw new GrammyError("sendPoll", { ok: false, error_code: 400, description: "Bad Request: chat not found" },
          "sendPoll", {});
      }
      return pollFor(Number(id));
    }),
  };
  const client = { sendPoll: vi.fn<Api["sendPoll"]>(async (id) => pollFor(Number(id))) };
  const sendPhoto = vi.fn();
  const fakeRender = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));

  await dispatchStaffAvailability(db, admin, client, new Date("2026-12-07T08:59:59Z"), sendPhoto, fakeRender);
  expect(admin.sendPoll).not.toHaveBeenCalled();

  const noon = new Date("2026-12-07T09:00:00Z");
  await expect(dispatchStaffAvailability(db, admin, client, noon, sendPhoto, fakeRender)).resolves.toEqual({
    sent: 8,
    skipped: 0,
    failed: 0,
    summarySent: false,
  });
  expect(client.sendPoll).toHaveBeenCalledExactlyOnceWith(
    fallbackId,
    "Добрый день! Отметьте, пожалуйста, в какие дни на этой неделе вы готовы выйти на смену?",
    ["Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"],
    { is_anonymous: false, allows_multiple_answers: true, close_date: Date.parse("2026-12-13T21:00:00Z") / 1000 },
  );
  expect(polls).toHaveLength(8);
  expect(sendPhoto).not.toHaveBeenCalled();

  // At 16:00 MSK (13:00 UTC), sends deadline summary once
  const deadline = new Date("2026-12-07T13:00:00Z");
  await expect(dispatchStaffAvailability(db, admin, client, deadline, sendPhoto, fakeRender)).resolves.toEqual({
    sent: 0,
    skipped: 8,
    failed: 0,
    summarySent: true,
  });
  expect(sendPhoto).toHaveBeenCalledTimes(1);
  expect(sendPhoto.mock.calls[0][0]).toBe(HEAD_ADMIN_ID);
  expect(sendPhoto.mock.calls[0][1]).toBeInstanceOf(InputFile);
  expect(sendPhoto.mock.calls[0][2]).toBe("Смены 09.12–13.12 · дедлайн 16:00 (ответили 0 из 8)");

  // Retry at 16:05 MSK does not send a duplicate photo
  await expect(
    dispatchStaffAvailability(db, admin, client, new Date("2026-12-07T13:05:00Z"), sendPhoto, fakeRender),
  ).resolves.toEqual({ sent: 0, skipped: 8, failed: 0, summarySent: false });
  expect(sendPhoto).toHaveBeenCalledTimes(1);
});

it("stays quiet until all 8 answer, sends one photo, and sends updated photo on later changes", async () => {
  const { db, polls } = createInMemoryDb();
  for (const id of STAFF_IDS) {
    polls.push({ week_of: "2026-12-07", telegram_id: id, poll_id: `poll-${id}`, last_update_id: null, selected_days: null });
  }
  const sendPhoto = vi.fn();
  const fakeRender = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));

  // First 7 employees answer -> no photo yet
  for (let i = 0; i < 7; i += 1) {
    const id = STAFF_IDS[i];
    await notifyStaffAvailability(
      db,
      { poll_id: `poll-${id}`, option_ids: [0, 2], user: { id, first_name: staffNames[id], is_bot: false } },
      100 + i,
      sendPhoto,
      fakeRender,
    );
  }
  expect(sendPhoto).not.toHaveBeenCalled();

  // 8th employee answers -> summary photo sent!
  const lastId = STAFF_IDS[7];
  await notifyStaffAvailability(
    db,
    { poll_id: `poll-${lastId}`, option_ids: [4, 0], user: { id: lastId, first_name: staffNames[lastId], is_bot: false } },
    107,
    sendPhoto,
    fakeRender,
  );
  expect(sendPhoto).toHaveBeenCalledTimes(1);
  expect(sendPhoto.mock.calls[0][0]).toBe(HEAD_ADMIN_ID);
  expect(sendPhoto.mock.calls[0][2]).toBe("Смены 09.12–13.12 · все заполнили (8/8)");

  // Duplicate update_id is ignored
  await notifyStaffAvailability(
    db,
    { poll_id: `poll-${lastId}`, option_ids: [4, 0], user: { id: lastId, first_name: staffNames[lastId], is_bot: false } },
    107,
    sendPhoto,
    fakeRender,
  );
  expect(sendPhoto).toHaveBeenCalledTimes(1);

  // Employee changes vote after summary -> updated photo sent with who changed
  await notifyStaffAvailability(
    db,
    { poll_id: "poll-1013152381", option_ids: [], user: { id: 1013152381, first_name: "Елизавета", is_bot: false } },
    120,
    sendPhoto,
    fakeRender,
  );
  expect(sendPhoto).toHaveBeenCalledTimes(2);
  expect(sendPhoto.mock.calls[1][2]).toBe("Смены 09.12–13.12 · изменение: Лиза\nВсе отметки сняты.");
});

it("builds current photo for /shifts command and renders a real PNG image", async () => {
  const { db, polls } = createInMemoryDb();
  expect(await buildCurrentStaffAvailabilityPhoto(db)).toBeNull();

  for (const id of STAFF_IDS) {
    polls.push({
      week_of: "2026-12-07",
      telegram_id: id,
      poll_id: `poll-${id}`,
      last_update_id: id === 1013152381 ? 10 : null,
      selected_days: id === 1013152381 ? [0, 3, 4] : null,
    });
  }

  const result = await buildCurrentStaffAvailabilityPhoto(db);
  expect(result).not.toBeNull();
  expect(result?.caption).toBe("Смены 09.12–13.12 · ответили 1 из 8");
  expect(result?.photo).toBeInstanceOf(InputFile);

  const png = await renderStaffAvailabilityImage({
    weekOf: "2026-12-07",
    datesRange: "09.12–13.12",
    days: [
      { short: "Ср", full: "Среда", date: "09.12" },
      { short: "Чт", full: "Четверг", date: "10.12" },
      { short: "Пт", full: "Пятница", date: "11.12" },
      { short: "Сб", full: "Суббота", date: "12.12" },
      { short: "Вс", full: "Воскресенье", date: "13.12" },
    ],
    rows: [
      { telegramId: 1013152381, name: "Лиза", status: "answered", selectedDays: [0, 3, 4] },
      { telegramId: 449127805, name: "Кирилл", status: "pending", selectedDays: [] },
    ],
    answeredCount: 1,
    totalCount: 2,
  });
  // Valid PNG signature: 89 50 4E 47
  expect(Array.from(png.slice(0, 4))).toEqual([137, 80, 78, 71]);
  expect(png.byteLength).toBeGreaterThan(5000);
});

it("computes and validates Moscow week Mondays", () => {
  // Thu Dec 10 2026 05:00 MSK -> Mon Dec 7 2026
  expect(getMoscowWeekMonday(new Date("2026-12-10T02:00:00Z"))).toBe("2026-12-07");
  // Sun Dec 13 2026 23:30 MSK -> still Mon Dec 7 2026
  expect(getMoscowWeekMonday(new Date("2026-12-13T20:30:00Z"))).toBe("2026-12-07");
  // Mon Dec 14 2026 00:05 MSK -> Mon Dec 14 2026
  expect(getMoscowWeekMonday(new Date("2026-12-13T21:05:00Z"))).toBe("2026-12-14");

  expect(isValidWeekMonday("2026-12-07")).toBe(true);
  expect(isValidWeekMonday("2026-12-08")).toBe(false); // Tuesday
  expect(isValidWeekMonday("not-a-date")).toBe(false);
});

it("updates staff availability from TMA without breaking poll_id/last_update_id and syncs summary PNG", async () => {
  const { db, polls, summaries } = createInMemoryDb();
  for (const id of STAFF_IDS) {
    polls.push({
      week_of: "2026-12-07",
      telegram_id: id,
      poll_id: `poll-${id}`,
      last_update_id: id === 1013152381 ? 42 : null,
      selected_days: id === 1013152381 ? [0] : null,
    });
  }

  // Liza edits her poll response in TMA: last_update_id and poll_id stay intact
  const edited = await updateStaffAvailabilityFromApp(db, {
    telegramId: 1013152381,
    weekOf: "2026-12-07",
    selectedDays: [4, 1, 1],
  });
  expect(edited.selectedDays).toEqual([1, 4]);
  const lizaRow = polls.find((row) => row.telegram_id === 1013152381);
  expect(lizaRow?.poll_id).toBe("poll-1013152381");
  expect(lizaRow?.last_update_id).toBe(42);
  expect(lizaRow?.selected_days).toEqual([1, 4]);

  // Kirill answers directly in TMA before answering in the bot (last_update_id is null)
  const kirillEdited = await updateStaffAvailabilityFromApp(db, {
    telegramId: 449127805,
    weekOf: "2026-12-07",
    selectedDays: [0, 2],
  });
  expect(kirillEdited.schedule.answeredCount).toBe(2);
  expect(
    kirillEdited.schedule.rows.find((row) => row.telegramId === 449127805),
  ).toMatchObject({ status: "answered", selectedDays: [0, 2] });

  // Once a summary has already been sent, editing in TMA sends an updated PNG to head admin
  summaries.set("2026-12-07", { week_of: "2026-12-07", reason: "deadline" });
  const sendPhoto = vi.fn().mockResolvedValue({});
  const fakeRender = vi.fn().mockResolvedValue(new Uint8Array([137, 80, 78, 71]));
  await syncStaffAvailabilitySummaryPhoto(
    db,
    {
      telegramId: 449127805,
      weekOf: "2026-12-07",
      selectedDays: [0, 2],
      schedule: kirillEdited.schedule,
    },
    sendPhoto,
    fakeRender,
  );

  expect(sendPhoto).toHaveBeenCalledTimes(1);
  expect(sendPhoto.mock.calls[0]?.[0]).toBe(HEAD_ADMIN_ID);
  expect(sendPhoto.mock.calls[0]?.[2]).toBe(
    "Смены 09.12–13.12 · изменение: Кирилл\nМожет выйти — среда, пятница.",
  );
});

it("polls the live roster of either role, including employees added between runs", async () => {
  const newcomers = [
    { telegram_id: 999888777, name: "Юра", role: "dealer" },
    { telegram_id: 999888778, name: "Сергей", role: "floor" },
  ];
  const { db } = createInMemoryDb(newcomers);
  const expected = [...STAFF_IDS, ...newcomers.map((member) => member.telegram_id)];
  const staff = await loadSchedulableStaff(db);
  expect(new Set(staff.map((m) => m.telegramId))).toEqual(new Set(expected));

  const sendPoll = vi.fn<Api["sendPoll"]>(async (id) =>
    ({ poll: { id: `poll-${id}` } }) as Awaited<ReturnType<Api["sendPoll"]>>);
  const monday = new Date("2026-12-21T09:00:00Z");
  await dispatchStaffAvailability(db, { sendPoll }, null, monday);
  expect(new Set(sendPoll.mock.calls.map(([id]) => id))).toEqual(new Set(expected));

  newcomers.push({ telegram_id: 999888779, name: "Саша", role: "dealer" });
  sendPoll.mockClear();
  await dispatchStaffAvailability(db, { sendPoll }, null, new Date("2026-12-21T09:05:00Z"));
  expect(sendPoll.mock.calls.map(([id]) => id)).toEqual([999888779]);
});

it("ignores old polls and rejects app edits for accounts outside the roster", async () => {
  const { db, polls } = createInMemoryDb();
  const telegramId = 999888780;
  const weekOf = "2026-12-21";
  polls.push({ telegram_id: telegramId, week_of: weekOf, poll_id: "old", selected_days: null, last_update_id: null });
  const sendPhoto = vi.fn();
  await notifyStaffAvailability(db, {
    user: { id: telegramId, first_name: "test", is_bot: false }, poll_id: "old", option_ids: [1],
  }, 50, sendPhoto);
  await expect(updateStaffAvailabilityFromApp(db, { telegramId, weekOf, selectedDays: [2] }))
    .rejects.toThrow(StaffNotOnRosterError);
  expect(polls[0]).toMatchObject({ selected_days: null, last_update_id: null });
  expect(sendPhoto).not.toHaveBeenCalled();
});

it("preserves early app answers through a rejected send, retries once and avoids duplicate polls", async () => {
  const { db, polls } = createInMemoryDb();
  const telegramId = STAFF_IDS[0];
  const weekOf = "2026-12-21";
  await updateStaffAvailabilityFromApp(db, { telegramId, weekOf, selectedDays: [1, 3] });
  const row = () => polls.find((p) => p.telegram_id === telegramId);
  const sendPoll = vi.fn<Api["sendPoll"]>(async (id) =>
    ({ poll: { id: `poll-${id}` } }) as Awaited<ReturnType<Api["sendPoll"]>>);
  let reject = true;
  const admin = {
    sendPoll: vi.fn<Api["sendPoll"]>(async (id, ...args) => {
      if (id === telegramId && reject) {
        throw new GrammyError("sendPoll", { ok: false, error_code: 429, description: "Too Many Requests" },
          "sendPoll", {});
      }
      return sendPoll(id, ...args);
    }),
  };
  const monday = new Date("2026-12-21T09:00:00Z");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(dispatchStaffAvailability(db, admin, null, monday)).resolves.toMatchObject({
      sent: STAFF_IDS.length - 1, failed: 1, skipped: 0,
    });
  } finally {
    log.mockRestore();
  }
  expect(row()).toMatchObject({ selected_days: [1, 3], poll_id: null });
  reject = false;
  await Promise.all([1, 2].map(() => dispatchStaffAvailability(db, admin, null, monday)));
  expect(sendPoll.mock.calls.filter(([id]) => id === telegramId)).toHaveLength(1);
  expect(row()).toMatchObject({ selected_days: [1, 3], poll_id: `poll-${telegramId}` });
});

it("dispatches the Jan 2–10 holiday 9-day poll on 2026-12-28, skips 2027-01-04, and sends summary/changes to Mark", async () => {
  const { db } = createInMemoryDb();
  const pollFor = (id: number) => ({ poll: { id: `ny-poll-${id}` } }) as Awaited<ReturnType<Api["sendPoll"]>>;
  const admin = { sendPoll: vi.fn<Api["sendPoll"]>(async (id) => pollFor(Number(id))) };
  const sendPhoto = vi.fn();
  const fakeRender = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));

  await expect(
    dispatchStaffAvailability(db, admin, null, new Date("2026-12-28T10:40:00Z"), sendPhoto, fakeRender),
  ).resolves.toEqual({ sent: 8, skipped: 0, failed: 0, summarySent: false });

  expect(admin.sendPoll).toHaveBeenCalledTimes(8);
  expect(admin.sendPoll.mock.calls[0]?.[1]).toBe(
    "Добрый день! Отметьте, пожалуйста, в какие дни со 2 по 10 января вы готовы выйти на смену?",
  );
  expect(admin.sendPoll.mock.calls[0]?.[2]).toEqual([
    "Суббота, 2 января",
    "Воскресенье, 3 января",
    "Понедельник, 4 января",
    "Вторник, 5 января",
    "Среда, 6 января",
    "Четверг, 7 января",
    "Пятница, 8 января",
    "Суббота, 9 января",
    "Воскресенье, 10 января",
  ]);
  expect(admin.sendPoll.mock.calls[0]?.[3]).toEqual({
    is_anonymous: false,
    allows_multiple_answers: true,
    close_date: Date.parse("2027-01-10T21:00:00Z") / 1000,
  });

  // One employee answers days including index 8 (Jan 10)
  await notifyStaffAvailability(
    db,
    { poll_id: "ny-poll-1013152381", option_ids: [0, 4, 8], user: { id: 1013152381, first_name: "Лиза", is_bot: false } },
    501,
    sendPhoto,
    fakeRender,
  );
  expect(sendPhoto).not.toHaveBeenCalled();

  // At 16:00 MSK on Dec 28, sends deadline summary for 02.01–10.01 to Mark
  await expect(
    dispatchStaffAvailability(db, admin, null, new Date("2026-12-28T13:00:00Z"), sendPhoto, fakeRender),
  ).resolves.toEqual({ sent: 0, skipped: 8, failed: 0, summarySent: true });
  expect(sendPhoto).toHaveBeenCalledTimes(1);
  expect(sendPhoto.mock.calls[0]?.[0]).toBe(HEAD_ADMIN_ID);
  expect(sendPhoto.mock.calls[0]?.[2]).toBe("Смены 02.01–10.01 · дедлайн 16:00 (ответили 1 из 8)");

  // Later vote change formats holiday day labels cleanly
  await notifyStaffAvailability(
    db,
    { poll_id: "ny-poll-1013152381", option_ids: [1, 8], user: { id: 1013152381, first_name: "Лиза", is_bot: false } },
    502,
    sendPhoto,
    fakeRender,
  );
  expect(sendPhoto).toHaveBeenCalledTimes(2);
  expect(sendPhoto.mock.calls[1]?.[2]).toBe(
    "Смены 02.01–10.01 · изменение: Лиза\nМожет выйти — 3 января (вс), 10 января (вс).",
  );

  // Next Monday 2027-01-04 is already covered by 02.01–10.01, so no duplicate poll is dispatched
  admin.sendPoll.mockClear();
  sendPhoto.mockClear();
  await expect(
    dispatchStaffAvailability(db, admin, null, new Date("2027-01-04T09:00:00Z"), sendPhoto, fakeRender),
  ).resolves.toEqual({ sent: 0, skipped: 0, failed: 0, summarySent: false });
  expect(admin.sendPoll).not.toHaveBeenCalled();

  // Week resolution and navigation skip the absorbed Monday 2027-01-04
  expect(resolveScheduleWeekMonday("2027-01-04")).toBe("2026-12-28");
  expect(shiftScheduleWeekMonday("2026-12-28", 1)).toBe("2027-01-11");
  expect(shiftScheduleWeekMonday("2027-01-11", -1)).toBe("2026-12-28");

  // Renders real 9-column PNG image via /shifts helper
  const shiftsPhoto = await buildCurrentStaffAvailabilityPhoto(db);
  expect(shiftsPhoto?.caption).toBe("Смены 02.01–10.01 · ответили 1 из 8");
});
