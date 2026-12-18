/** @vitest-environment jsdom */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClientProfilePage from "@/app/client/profile/page";
import ClientPlayerPage from "@/app/client/players/[key]/page";
import { readProfileSection } from "@/app/client/_components/profile-requests";

vi.mock("@/app/client/layout", () => ({
  getClientTelegramWebApp: () => undefined,
  useClientTMA: () => ({ initData: "test", telegramUser: { photo_url: "/telegram.jpg" } }),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ key: "player" }) }));

const photos = { avatarUrl: "/still.webp?v=7", avatarAnimationUrl: "/face.webp?v=7&animated=1" };
const me = { ...photos, displayName: "Player", stats: {}, history: { active: [], past: [] } };
const player = { ...photos, name: "Player", stats: {}, games: [], medals: {} };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("profile avatars", () => {
  it.each([
    ["own profile", ClientProfilePage, "/me", me],
    ["profile from the rating", ClientPlayerPage, "/players/player", { player }],
  ] as const)("keeps the animation on %s if the rating request fails", async (_, Page, path, body) => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/rating")) throw new TypeError("Network error");
      return Response.json(url.endsWith(path) ? body : { games: [] });
    });
    const { container } = render(<Page />);
    await waitFor(() => expect(container.querySelector("source")?.srcset).toBe(photos.avatarAnimationUrl));
    expect(container.querySelector("picture img")?.getAttribute("src")).toBe(photos.avatarUrl);
  });

  it("uses the club avatar even when the game history request fails", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/games")) throw new TypeError("Network error");
      return Response.json(url.endsWith("/me") ? me : { players: [], me: null });
    });
    const { container } = render(<ClientProfilePage />);
    await waitFor(() => expect(container.querySelector("source")?.srcset).toBe(photos.avatarAnimationUrl));
  });

  it("recovers the stored animation after a dropped profile request without waiting for the rating", async () => {
    const getMe = vi.fn().mockRejectedValueOnce(new TypeError("Network error")).mockResolvedValueOnce(Response.json(me));
    vi.stubGlobal("fetch", (url: string) => url.endsWith("/me") ? getMe() : new Promise(() => {}));
    const { container } = render(<ClientProfilePage />);
    await waitFor(() => expect(container.querySelector("source")?.srcset).toBe(photos.avatarAnimationUrl));
    expect(getMe).toHaveBeenCalledTimes(2);
  });

  it.each([[502, 2], [403, 1], [404, 1]])("limits attempts for a %i profile response", async (status, attempts) => {
    const fetchMock = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(readProfileSection("players/player", "test", new AbortController().signal)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(attempts);
  });
});
