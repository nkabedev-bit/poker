import type { SupabaseClient } from "@supabase/supabase-js";
import { Bot } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { registerReviewCommands, REVIEW_MODERATOR_ID } from "@/lib/client-bot/review-command";

const reviewId = "00000000-0000-4000-8000-000000000001";
const botInfo = {
  id: 100, is_bot: true as const, username: "test_bot", first_name: "Bot",
  can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
  can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false,
  allows_users_to_create_topics: false, can_manage_bots: false,
};

function setup() {
  const bot = new Bot("100:unit-test", { botInfo });
  const api = vi.fn(async () => ({ ok: true, result: true }));
  bot.api.config.use(api as never);

  const record = {
    id: reviewId,
    account_id: "player",
    status: "pending",
    screenshot: Buffer.from("photo").toString("base64"),
    client_bot_users: { display_name: "Клубный ник" },
  };
  const apply = vi.fn();
  const db = {
    from: () => {
      let patch: object | undefined;
      const filters = new Map<string, unknown>();
      const query = {
        update(value: object) { patch = value; return query; },
        eq(column: string, value: unknown) { filters.set(column, value); return query; },
        select() { return query; },
        order() { return query; },
        async limit() { return { data: record.status === "pending" ? [record] : [] }; },
        async maybeSingle() {
          if (!patch || filters.get("status") !== record.status) return { data: null, error: null };
          apply(patch);
          Object.assign(record, patch);
          return { data: { id: record.id }, error: null };
        },
      };
      return query;
    },
  };
  registerReviewCommands(bot, () => db as unknown as SupabaseClient);

  function user(id: number) { return { id, is_bot: false, first_name: "Player" }; }
  function message(id: number) {
    return {
      message_id: 50, date: 1796250000,
      chat: { id, type: "private" as const, first_name: "Player" },
      from: user(id),
    };
  }
  function reviews(id: number) {
    return bot.handleUpdate({ update_id: 1, message: {
      ...message(id), text: "/reviews", entities: [{ type: "bot_command", offset: 0, length: 8 }],
    } });
  }
  function click(id: number, decision: "approve" | "reject") {
    return bot.handleUpdate({ update_id: 2, callback_query: {
      id: "callback", chat_instance: "test", message: message(id), from: user(id),
      data: `rgis:${decision}:${reviewId}`,
    } });
  }

  return { api, apply, click, record, reviews };
}

describe("Telegram review moderation", () => {
  it("shows pending screenshots and approves each application once", async () => {
    const { api, apply, click, record, reviews } = setup();
    await reviews(REVIEW_MODERATOR_ID);
    expect(api).toHaveBeenCalledWith(expect.anything(), "sendPhoto", expect.objectContaining({ chat_id: REVIEW_MODERATOR_ID }), undefined);
    await click(REVIEW_MODERATOR_ID, "approve");
    await click(REVIEW_MODERATOR_ID, "approve");
    expect(apply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "approved", screenshot: null }));
    expect(record.status).toBe("approved");
  });

  it("restricts the queue and decisions to the designated moderator", async () => {
    const { api, apply, click, record, reviews } = setup();
    await reviews(42);
    expect(api).not.toHaveBeenCalled();
    await click(42, "reject");
    expect(apply).not.toHaveBeenCalled();
    expect(record.status).toBe("pending");
    await click(REVIEW_MODERATOR_ID, "reject");
    expect(record.status).toBe("rejected");
  });
});
