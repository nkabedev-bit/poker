import { afterEach, expect, it, vi } from "vitest";
import { issueLoginLink } from "@/lib/auth/one-time";
import { readSessionToken } from "@/lib/auth/session";
import { POST } from "@/app/api/auth/one-time/route";
import { createClient } from "@supabase/supabase-js";

const state = vi.hoisted(() => ({
  link: null as null | { token_hash: string; expires_at: string; account_id: string },
  submitted: true,
}));

vi.mock("@/lib/env", () => ({ getServerEnv: () => ({ SESSION_SECRET: "test-secret" }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === "client_bot_users") return {
        select: () => ({ eq: (_: string, id: string) => ({
          maybeSingle: () => ({ data: { id, profile_submitted_at: state.submitted ? "2026-01-01" : null } }),
        }) }),
      };
      return {
        upsert: (row: typeof state.link) => {
          state.link = row;
          return { error: null };
        },
        delete: () => ({ eq: (_: string, hash: string) => ({
          gt: (_: string, now: string) => ({ select: () => ({
            maybeSingle: () => {
              const data = state.link?.token_hash === hash && state.link.expires_at > now ? state.link : null;
              if (data) state.link = null;
              return { data };
            },
          }) }),
        }) }),
      };
    },
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function redeem(url: string) {
  return POST(new Request("https://club.test/api/auth/one-time", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: new URL(url).hash.slice(1) }),
  }));
}

it.each([true, false])("rotates, expires and consumes a link once (profile submitted %s)", async submitted => {
  state.submitted = submitted;
  vi.stubEnv("CLIENT_TMA_URL", "https://club.test/client");
  vi.stubEnv("SESSION_SECRET", "test-secret");
  vi.useFakeTimers();
  const issue = async () => (await issueLoginLink(createClient("", ""), "player"))!;
  const old = await issue();
  const current = await issue();
  expect((await redeem(old)).status).toBe(401);
  const responses = await Promise.all([redeem(current), redeem(current)]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 401]);
  const success = responses.find(r => r.ok)!;
  const cookie = success.headers.get("set-cookie")!.split(";")[0].split("=")[1];
  expect(readSessionToken(cookie, "test-secret")).toBe("player");
  expect(await success.json()).toEqual({ redirect: submitted ? "/client" : "/client/onboarding" });
  const expired = await issue();
  vi.advanceTimersByTime(600_000);
  expect((await redeem(expired)).status).toBe(401);
});
