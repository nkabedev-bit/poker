import { beforeEach, expect, it, vi } from "vitest";
import { fakeSupabase } from "../debts/fake-supabase";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tma/require-auth", () => ({ requireTmaAuth: auth }));
const { GET, PATCH } = await import("@/app/api/tma/prizes/route");
const { GET: me } = await import("@/app/api/tma/me/route");

const id = "11d1b3f2-4aa3-4f4e-9e03-b4533a86f986";
const other = "ff68cbb5-aa42-4f04-b8d3-d2234072d224";
const row = { player_name: "Ривер", created_at: "2026-12-07T23:00:00+03:00", issued_at: null };
const url = "https://example.test/api/tma/prizes";
function patch(issued: unknown, draw = id) {
  return PATCH(new Request(url, { method: "PATCH", body: JSON.stringify({ id: draw, issued }) }));
}

beforeEach(() => {
  const { client } = fakeSupabase({
    lucky_wheel_draws: [
      { ...row, prize: "deck", id },
      { ...row, prize: "deck", id: "another" },
      { ...row, prize: "track", id: other },
      { ...row, prize: "socks", id: "old", created_at: "2026-12-06T23:00:00+03:00" },
    ],
  });
  auth.mockResolvedValue({ userId: 384428007, role: "floor", supabase: client });
});

it.each([null, 511564749, 123])("denies prizes to other desks (%s)", async (userId) => {
  auth.mockResolvedValue({ userId, role: "floor" });
  expect((await (await me(new Request(url))).json()).canManagePrizes).toBe(false);
  expect((await GET(new Request(url))).status).toBe(403);
  expect((await patch(true)).status).toBe(403);
});

it("keeps a separate reversible state for each physical win since Dec 7", async () => {
  expect((await (await me(new Request(url))).json()).canManagePrizes).toBe(true);
  expect((await patch("yes")).status).toBe(400);
  expect((await patch(true, other)).status).toBe(404);
  expect((await patch(true)).status).toBe(200);
  const list = async () => (await (await GET(new Request(url))).json()).wins;
  expect(await list()).toEqual([
    { ...row, id, prize: "deck", issued_at: expect.any(String) },
    { ...row, id: "another", prize: "deck" },
  ]);
  expect((await patch(false)).status).toBe(200);
  expect((await list())[0].issued_at).toBeNull();
});
