import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  notify: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/env", () => ({
  getServerEnv: () => ({
    CRON_SECRET: "test-secret",
    NEXT_PUBLIC_SUPABASE_URL: "http://localhost",
    SUPABASE_SERVICE_ROLE_KEY: "test-key",
  }),
}));
vi.mock("@/lib/client-bot/notify", () => ({ notifyClientUser: mocks.notify }));
vi.mock("@/lib/battle-pass/achievement-spins", () => ({ syncAchievementSpins: async () => {} }));
vi.mock("@/lib/battle-pass/prize-notices", () => ({
  sendWheelPrizeNotices: async () => {},
  sendWheelAdminDigest: async () => false,
}));

const { POST } = await import("@/app/api/cron/battle-pass/route");

describe("Battle Pass cron", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createClient.mockReturnValue({ rpc: mocks.rpc, from: mocks.from });
  });

  it("only lets the configured cron run the award job", async () => {
    const response = await POST(new Request("http://localhost/api/cron/battle-pass", { method: "POST" }));

    expect(response.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("awards before sending notifications and records only successful deliveries", async () => {
    const week = "2026-12-07T09:00:00Z";
    mocks.rpc
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({
        error: null,
        data: [3, 6, 9].map((milestone) => ({
          account_id: "player",
          week_start: week,
          milestone,
          attempts: 1,
        })),
      });
    mocks.notify.mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const update = vi.fn();
    const eq = vi.fn();
    eq.mockReturnValue({ eq });
    update.mockReturnValue({ eq });
    mocks.from.mockReturnValue({ update });

    const response = await POST(new Request("http://localhost/api/cron/battle-pass", {
      method: "POST",
      headers: { authorization: "Bearer test-secret" },
    }));

    expect(response.status).toBe(200);
    expect(mocks.rpc.mock.calls).toEqual([["award_battle_pass_rewards"], ["claim_battle_pass_notifications"]]);
    expect(mocks.notify.mock.calls.map((call) => call[2])).toEqual([
      expect.stringContaining("один спин"),
      expect.stringContaining("15 очков в рейтинг Series"),
      expect.stringContaining("две проходки на турниры"),
    ]);
    expect(update).toHaveBeenCalledTimes(2);
    expect(eq).toHaveBeenCalledWith("milestone", 3);
    expect(eq).toHaveBeenCalledWith("milestone", 9);
    expect(eq).not.toHaveBeenCalledWith("milestone", 6);
  });
});
