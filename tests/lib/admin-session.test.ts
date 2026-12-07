import { beforeEach, describe, expect, it, vi } from "vitest";
import { readAdminSession } from "@/lib/admin-session";

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env", () => ({ hasPublicEnv: () => true }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser } }),
}));

describe("Analytics staff session", () => {
  beforeEach(() => {
    vi.stubEnv("ADMIN_EMAIL", "organizer@example.test");
    return () => vi.unstubAllEnvs();
  });

  it("denies a signed-in player who stored an admin role in their own profile metadata", async () => {
    getUser.mockResolvedValue({ data: { user: {
      app_metadata: {}, user_metadata: { role: "admin" }, email: "player@example.test",
    } }, error: null });
    expect(await readAdminSession()).toBe("forbidden");
  });

  it("recognizes either the trusted role or the confirmed configured organizer", async () => {
    getUser.mockResolvedValueOnce({ data: { user: { app_metadata: { role: "admin" } } }, error: null });
    getUser.mockResolvedValueOnce({ data: { user: {
      app_metadata: {}, email_confirmed_at: "2026-12-01T10:00:00Z", email: "Organizer@example.test",
    } }, error: null });
    expect(await readAdminSession()).toBe("admin");
    expect(await readAdminSession()).toBe("admin");
  });
});
