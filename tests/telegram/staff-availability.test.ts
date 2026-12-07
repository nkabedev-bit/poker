import { createClient } from "@supabase/supabase-js";
import { GrammyError, type Api } from "grammy";
import { expect, it, vi } from "vitest";
import { dispatchStaffAvailability, notifyStaffAvailability } from "@/lib/admin-bot/staff-availability";

function database(fetcher: (url: URL, init?: RequestInit) => Response) {
  return createClient("https://db.example", "test-key", {
    global: { fetch: async (url, init) => fetcher(new URL(String(url)), init) },
  });
}

it("sends a single poll per employee at Moscow noon and falls back when the admin bot cannot reach them", async () => {
  const polls = new Map<number, string | null>();
  const db = database((url, init) => {
    const body = JSON.parse(String(init?.body));
    if (init?.method === "POST") {
      if (polls.has(body.telegram_id)) {
        return Response.json({ code: "23505" }, { status: 409 });
      }
      polls.set(body.telegram_id, null);
      return new Response(null, { status: 201 });
    }
    const recipient = Number(url.searchParams.get("telegram_id")?.slice(3));
    polls.set(recipient, body.poll_id);
    return new Response(null, { status: 204 });
  });
  const fallbackId = 947547907;
  const pollFor = (id: number) => ({ poll: { id: String(id) } }) as Awaited<ReturnType<Api["sendPoll"]>>;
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

  await dispatchStaffAvailability(db, admin, client, new Date("2026-12-07T08:59:59Z"));
  expect(admin.sendPoll).not.toHaveBeenCalled();

  const noon = new Date("2026-12-07T09:00:00Z");
  await expect(dispatchStaffAvailability(db, admin, client, noon)).resolves.toEqual({ sent: 8, skipped: 0, failed: 0 });
  expect(client.sendPoll).toHaveBeenCalledExactlyOnceWith(
    fallbackId,
    "Добрый день! Отметьте, пожалуйста, в какие дни на этой неделе вы готовы выйти на смену?",
    ["Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"],
    { is_anonymous: false, allows_multiple_answers: true, close_date: Date.parse("2026-12-13T21:00:00Z") / 1000 },
  );
  expect([...polls.values()]).toHaveLength(8);
  expect([...polls.values()]).not.toContain(null);
  await expect(dispatchStaffAvailability(db, admin, client, noon)).resolves.toEqual({ sent: 0, skipped: 8, failed: 0 });
  expect(admin.sendPoll).toHaveBeenCalledTimes(8);
});

it("reports selected days and withdrawals using the staff record and ignores duplicate updates", async () => {
  let lastUpdateId: number | null = null;
  const db = database((url, init) => {
    if (url.pathname.endsWith("/tma_admins")) return Response.json([{ name: "Лиза" }]);
    if (init?.method === "PATCH") {
      lastUpdateId = JSON.parse(String(init.body)).last_update_id;
      return Response.json([{ poll_id: "staff-poll" }]);
    }
    return Response.json([{ week_of: "2026-12-07", last_update_id: lastUpdateId }]);
  });
  const notify = vi.fn();
  const answer = {
    poll_id: "staff-poll",
    option_ids: [4, 0],
    user: { id: 1013152381, first_name: "Елизавета", is_bot: false as const },
  };

  await notifyStaffAvailability(db, answer, 10, notify);
  await notifyStaffAvailability(db, answer, 10, notify);
  await notifyStaffAvailability(db, { ...answer, option_ids: [] }, 11, notify);

  expect(notify.mock.calls).toEqual([
    [384428007, "Смены 09.12–13.12\nЛиза\nМожет выйти — среда, воскресенье."],
    [384428007, "Смены 09.12–13.12\nЛиза\nВсе отметки сняты."],
  ]);
});
