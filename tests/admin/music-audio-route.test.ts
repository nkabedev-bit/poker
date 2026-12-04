import { expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({
  hasSession: vi.fn(),
  createSignedUrl: vi.fn(),
}));
vi.mock("@/lib/music/admin-session", () => ({ hasMusicAdminSession: stub.hasSession }));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_column: string, id: string) => ({
          maybeSingle: async () => ({ data: { object_path: `${id}.mp3` } }),
        }),
      }),
    }),
    storage: { from: () => ({ createSignedUrl: stub.createSignedUrl }) },
  }),
}));

const { GET } = await import("@/app/admin/music/audio/[id]/route");

it("serves audio files with a hash-derived identifier to the music admin", async () => {
  const id = "79fbc589-dadd-2bea-0877-e2eb5e325a18";
  const request = new Request(`https://example.com/admin/music/audio/${id}`);
  const params = Promise.resolve({ id });
  stub.hasSession.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const signedUrl = "https://example.com/storage/signed-track.mp3";
  stub.createSignedUrl.mockResolvedValue({ data: { signedUrl } });
  expect((await GET(request, { params })).status).toBe(401);
  const response = await GET(request, { params });
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe(signedUrl);
  expect(stub.createSignedUrl).toHaveBeenCalledExactlyOnceWith(`${id}.mp3`, 21600);
});
