import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, POST } from "@/app/api/client-tma/avatar/route";
import { avatarPhotos, MAX_GIF_BYTES } from "@/lib/players/photo";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  games: vi.fn(),
  context: vi.fn(),
}));

vi.mock("@/lib/client-tma/require-auth", () => ({ requireClientTmaAuth: mocks.auth }));
vi.mock("@/lib/players/profile", () => ({ readPlayerGames: mocks.games }));
vi.mock("@/lib/client-bot/server", () => ({ loadCurrentTournamentContext: mocks.context }));

const user = { id: "my-account", display_name: "Player", telegram_id: 44 };
const files = new Map<string, Buffer>();
const update = vi.fn(() => ({ eq: async () => ({ error: null }) }));
const supabase = {
  from: () => ({ update }),
  storage: {
    from: () => ({
      upload: async (path: string, bytes: Buffer) => {
        files.set(path, bytes);
        return { error: null };
      },
      getPublicUrl: (path: string) => ({ data: { publicUrl: "https://club.example/" + path } }),
    }),
  },
};

// Left half black throughout, right half changes from red to blue.
function gif(delay = [120, 180]) {
  const pixels = Buffer.alloc(32 * 16 * 3 * delay.length);
  for (let frame = 0; frame < delay.length; frame++) {
    for (let y = 0; y < 16; y++) {
      for (let x = 16; x < 32; x++) {
        pixels[((frame * 16 + y) * 32 + x) * 3 + (frame % 2) * 2] = 255;
      }
    }
  }
  return sharp(pixels, { raw: { channels: 3, height: 16 * delay.length, pageHeight: 16, width: 32 } })
    .gif({ delay, loop: 1 })
    .toBuffer();
}

function upload(bytes: Buffer, extra = {}, mime = "image/gif") {
  return POST(new Request("http://localhost/api/client-tma/avatar", {
    method: "POST",
    body: JSON.stringify({ dataUrl: "data:" + mime + ";base64," + bytes.toString("base64"), ...extra }),
  }));
}

async function middlePixel(bytes: Buffer, page = 0) {
  const { data, info } = await sharp(bytes, { page }).raw().toBuffer({ resolveWithObject: true });
  const start = ((info.height / 2) * info.width + info.width / 2) * info.channels;
  return data.subarray(start, start + 3);
}

describe("custom avatar upload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    files.clear();
    mocks.auth.mockResolvedValue({ supabase, user });
    mocks.context.mockResolvedValue(null);
    mocks.games.mockResolvedValue(Array(50));
  });

  it("crops all frames of a Legend's GIF, loops the WebP and saves a still first frame", async () => {
    const response = await upload(await gif(), { crop: { x: 16, y: 0, side: 16 } });
    expect(response.status).toBe(200);
    const full = files.get("custom/44.webp")!;
    const thumb = files.get("custom/thumbs/44.webp")!;
    expect(full.byteLength).toBeLessThanOrEqual(500 * 1024);
    expect(await sharp(full).metadata()).toMatchObject({
      format: "webp", width: 192, height: 192, pages: 2, delay: [120, 180], loop: 0,
    });
    const still = await sharp(thumb).metadata();
    expect(still).toMatchObject({ format: "webp", width: 96, height: 96 });
    expect(still.pages ?? 1).toBe(1);
    expect((await middlePixel(full))[0]).toBeGreaterThan(240);
    expect((await middlePixel(full, 1))[2]).toBeGreaterThan(240);
    expect((await middlePixel(thumb))[0]).toBeGreaterThan(240);
    const { avatarUrl } = await response.json();
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      avatar_is_custom: true, avatar_thumb_url: expect.stringContaining("/thumbs/44.webp?v="), avatar_url: avatarUrl,
    }));
    expect(avatarPhotos({ avatar_url: avatarUrl, avatar_thumb_url: "still" }))
      .toEqual({ avatarUrl: "still", avatarAnimationUrl: avatarUrl });
  });

  it.each(["champion", "Легенда"])("honours a %s label even with no games", async (label) => {
    mocks.games.mockResolvedValue([]);
    mocks.context.mockResolvedValue({ extras: { playerLabels: { player: label } } });
    expect((await upload(await gif([1500, 1500]))).status).toBe(200);
  });

  it.each([0, 10, 49, 50])("checks actual GIF bytes and the club's tier at %i games", async (games) => {
    mocks.games.mockResolvedValue(Array(games));
    if (games === 50) mocks.context.mockResolvedValue({ extras: { playerLabels: { player: "core" } } });
    const response = await upload(await gif(), { tier: "legend" }, "image/jpeg");
    expect(response.status).toBe(403);
    expect(files.size).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects long, oversized, high-frame-count, malformed or incorrectly framed GIFs before writing", async () => {
    const bytes = await gif();
    for (const response of [
      await upload(await gif([1500, 1510])),
      await upload(Buffer.concat([bytes, Buffer.alloc(MAX_GIF_BYTES)])),
      await upload(await gif(Array(91).fill(30))),
      await upload(bytes.subarray(0, 9)),
      await upload(bytes, { crop: { x: 23, y: 0, side: 16 } }),
    ]) {
      expect(response.status).toBe(400);
    }
    expect(files.size).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps ordinary photos and reset available without a tier or Telegram account", async () => {
    mocks.auth.mockResolvedValue({ supabase, user: { ...user, telegram_id: null } });
    const jpg = await sharp(await gif()).jpeg().toBuffer();
    const response = await upload(jpg, {}, "image/jpeg");
    expect(response.status).toBe(200);
    expect((await response.json()).avatarUrl).not.toContain("animated");
    expect(await sharp(files.get("custom/my-account.webp")).metadata()).toMatchObject({ width: 320, height: 320 });
    expect((await DELETE(new Request("http://localhost/api/client-tma/avatar", { method: "DELETE" }))).status).toBe(200);
    expect(update).toHaveBeenLastCalledWith({
      avatar_is_custom: false, avatar_synced_at: null, avatar_url: null, avatar_thumb_url: null,
    });
    expect(mocks.games).not.toHaveBeenCalled();
    expect(mocks.context).not.toHaveBeenCalled();
  });
});
