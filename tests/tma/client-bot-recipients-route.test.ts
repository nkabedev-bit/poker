import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireTmaAuth: vi.fn(),
}));

vi.mock("@/lib/tma/require-auth", () => ({ requireTmaAuth: mocks.requireTmaAuth }));
vi.mock("next/server", () => ({
  NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
}));

const { GET } = await import("@/app/api/tma/client-bot/recipients/route");

function makeSupabase(rows: Array<Record<string, unknown>>) {
  const likes: unknown[][] = [];
  const query = {
    like: (...args: unknown[]) => {
      likes.push(args);
      return query;
    },
    limit: async () => ({ data: rows, error: null }),
    not: () => query,
    select: () => query,
  };

  return { likes, supabase: { from: () => query } };
}

describe("GET /api/tma/client-bot/recipients", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an empty list when the query is shorter than two key characters", async () => {
    const { supabase } = makeSupabase([]);
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });

    const res = await GET(new Request("http://localhost/api/tma/client-bot/recipients?q=a"));
    expect(await res.json()).toEqual({ players: [] });
  });

  it("matches by normalized nickname key and ranks players with bot chat and exact match first", async () => {
    const { likes, supabase } = makeSupabase([
      {
        avatar_thumb_url: null,
        avatar_url: "https://cdn.example/web.jpg",
        chat_id: null,
        display_name: "Ace_Web",
        id: "u-web",
        nickname_key: "aceweb",
      },
      {
        avatar_thumb_url: "https://cdn.example/thumb.jpg",
        avatar_url: "https://cdn.example/full.jpg",
        chat_id: 9001,
        display_name: "SuperAce",
        id: "u-sub",
        nickname_key: "superace",
      },
      {
        avatar_thumb_url: null,
        avatar_url: null,
        chat_id: 9002,
        display_name: "Ace",
        id: "u-exact",
        nickname_key: "ace",
      },
    ]);
    mocks.requireTmaAuth.mockResolvedValue({ supabase, userId: 1 });

    const res = await GET(new Request("http://localhost/api/tma/client-bot/recipients?q=A_c%20e"));
    expect(likes).toEqual([["nickname_key", "%ace%"]]);
    expect(await res.json()).toEqual({
      players: [
        { avatarUrl: null, hasChat: true, id: "u-exact", key: "ace", name: "Ace" },
        {
          avatarUrl: "https://cdn.example/thumb.jpg",
          hasChat: true,
          id: "u-sub",
          key: "superace",
          name: "SuperAce",
        },
        {
          avatarUrl: "https://cdn.example/web.jpg",
          hasChat: false,
          id: "u-web",
          key: "aceweb",
          name: "Ace_Web",
        },
      ],
    });
  });
});
