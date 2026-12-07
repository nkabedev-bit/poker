import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  getBot: vi.fn(),
  sent: vi.fn(),
  jobs: [] as Array<() => Promise<void>>,
}));

vi.mock("@/lib/client-tma/require-auth", () => ({ requireClientTmaAuth: mocks.requireAuth }));
vi.mock("@/lib/client-bot/broadcast", () => ({ getClientBot: mocks.getBot }));
vi.mock("@/lib/client-bot/review-command", () => ({ sendReviewToModerator: mocks.sent }));
vi.mock("next/server", async (original) => ({
  ...await original<typeof import("next/server")>(),
  after: (callback: () => Promise<void>) => mocks.jobs.push(callback),
}));

const { POST } = await import("@/app/api/client-tma/battle-pass/review/route");

function request(file: Blob) {
  const form = new FormData();
  form.set("screenshot", file, "review.png");
  return new Request("http://localhost/api/client-tma/battle-pass/review", { method: "POST", body: form });
}

describe("Wheel review uploads", () => {
  const insert = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.jobs.length = 0;
    vi.stubEnv("CLIENT_TELEGRAM_BOT_TOKEN", "test-bot-token");
    vi.stubEnv("CLIENT_TELEGRAM_WEBHOOK_SECRET", "test-webhook-secret");
    mocks.getBot.mockReturnValue({ api: "mock api" });
    insert.mockReturnValue({ select: () => ({
      single: async () => ({ data: { id: "request-id" }, error: null }),
    }) });
    mocks.requireAuth.mockResolvedValue({
      userId: "player-id",
      user: { display_name: "Player" },
      supabase: {
        from: () => ({ insert }),
        rpc: async () => ({ error: null, data: "2026-01-01T00:00:00Z" }),
      },
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("stores an authentic image before scheduling the message", async () => {
    const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: "gold" } }).png().toBuffer();
    const response = await POST(request(new Blob([new Uint8Array(png)], { type: "image/png" })));

    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledWith({
      account_id: "player-id", screenshot: expect.any(String), screenshot_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(mocks.sent).not.toHaveBeenCalled();
    await mocks.jobs[0]();
    expect(mocks.sent).toHaveBeenCalledWith("mock api", { id: "request-id", screenshot: expect.any(String) }, "Player");
  });

  it("rejects a file that merely claims to be an image", async () => {
    const response = await POST(request(new Blob(["not an image"], { type: "image/png" })));
    expect(response.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
    expect(mocks.jobs).toEqual([]);
  });
});
