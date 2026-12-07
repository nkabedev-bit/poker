import type { SupabaseClient } from "@supabase/supabase-js";
import { GrammyError } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readBroadcastChats, readBroadcastChatsByUserIds, sendToChats } from "@/lib/client-bot/broadcast";

/** The accounts table with `count` chats, handing out the page it is asked for. */
function subscribers(count: number) {
  const rows = Array.from({ length: count }, (_, index) => ({ chat_id: 1000 + index }));
  const query = {
    not: () => query,
    order: () => query,
    range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
    select: () => query,
  };

  return { from: () => query } as unknown as SupabaseClient;
}

function tooManyRequests(retryAfter: number) {
  return new GrammyError(
    "Too Many Requests",
    {
      description: "Too Many Requests: retry after " + retryAfter,
      error_code: 429,
      ok: false,
      parameters: { retry_after: retryAfter },
    },
    "sendMessage",
    {},
  );
}

describe("readBroadcastChats", () => {
  // Past a thousand subscribers, one request quietly left the newest out.
  it("reaches every subscriber, past a thousand", async () => {
    const chats = await readBroadcastChats(subscribers(2345));

    expect(chats).toHaveLength(2345);
    expect(chats.at(-1)).toBe(1000 + 2344);
  });

  // The questionnaire asks whether the player wants to hear about upcoming games; a
  // "no" there has to keep them out of every broadcast.
  it("leaves out the players who said no to notifications", async () => {
    const filters: unknown[][] = [];
    const query = {
      not: (...args: unknown[]) => {
        filters.push(args);
        return query;
      },
      order: () => query,
      range: async () => ({ data: [], error: null }),
      select: () => query,
    };

    await readBroadcastChats({ from: () => query } as unknown as SupabaseClient);

    expect(filters).toContainEqual([
      "pending_profile_answers",
      "cs",
      JSON.stringify({ notificationsConsent: false }),
    ]);
  });
});

describe("readBroadcastChatsByUserIds", () => {
  it("returns empty without querying when no ids are given", async () => {
    const from = vi.fn();
    expect(await readBroadcastChatsByUserIds({ from } as unknown as SupabaseClient, [])).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it("deduplicates ids and returns only numeric chats for those accounts", async () => {
    const inCalls: unknown[][] = [];
    const query = {
      in: (...args: unknown[]) => {
        inCalls.push(args);
        return query;
      },
      not: async () => ({
        data: [{ chat_id: "7001" }, { chat_id: 7002 }, { chat_id: 7001 }],
        error: null,
      }),
      select: () => query,
    };

    const chats = await readBroadcastChatsByUserIds(
      { from: () => query } as unknown as SupabaseClient,
      ["u1", "u2", "u1", "  "],
    );

    expect(inCalls).toEqual([["id", ["u1", "u2"]]]);
    expect(chats).toEqual([7001, 7002]);
  });
});

describe("sendToChats", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("writes to every chat, twenty-five a second rather than one at a time", async () => {
    const chats = Array.from({ length: 60 }, (_, index) => index + 1);
    const send = vi.fn(async (chatId: number) => chatId);

    const delivery = sendToChats(chats, send);
    // The first batch goes out at once; the next waits for the second to turn.
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(25);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(50);
    await vi.advanceTimersByTimeAsync(1000);

    expect(await delivery).toEqual({ failed: 0, sent: 60 });
    expect(new Set(send.mock.calls.map(([chatId]) => chatId)).size).toBe(60);
  });

  it("waits as long as Telegram asks and tries once more", async () => {
    const send = vi.fn().mockRejectedValueOnce(tooManyRequests(3)).mockResolvedValue(undefined);

    const delivery = sendToChats([1], send);
    await vi.advanceTimersByTimeAsync(3000);

    expect(await delivery).toEqual({ failed: 0, sent: 1 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  // A player who blocked the bot is a failure to count, not a reason to stop.
  it("counts a chat that will not take the message and goes on", async () => {
    const send = vi.fn(async (chatId: number) => {
      if (chatId === 2) throw new Error("Forbidden: bot was blocked by the user");
    });

    expect(await sendToChats([1, 2, 3], send)).toEqual({ failed: 1, sent: 2 });
  });
});
