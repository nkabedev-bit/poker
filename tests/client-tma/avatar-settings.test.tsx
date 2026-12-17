/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClientSettingsPage from "@/app/client/profile/settings/page";
import { GIF_LOCK, MAX_GIF_BYTES } from "@/lib/players/photo";

const alert = vi.hoisted(() => vi.fn());
vi.mock("@/app/client/layout", () => ({
  getClientTelegramWebApp: () => undefined,
  showClientAlert: alert,
  useClientTMA: () => ({ initData: "test" }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function selectGif(tier: string, size = 6) {
  const post = vi.fn<(init: RequestInit) => Promise<Response>>(async () => Response.json({ avatarUrl: "stored" }));
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => url.endsWith("/me") ? Response.json({ tier }) : post(init));
  const { container } = render(<ClientSettingsPage />);
  await screen.findByText("Сменить фото");
  const file = new File([size === 6 ? "GIF89a" : new Uint8Array(size)], "avatar.gif", { type: "image/gif" });
  fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [file] } });
  return post;
}

describe("GIF picker", () => {
  it("explains the lock without uploading a static copy for a Core player", async () => {
    const post = await selectGif("core");
    expect(alert).toHaveBeenCalledWith(GIF_LOCK);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("rejects oversized GIFs before preview", async () => {
    const post = await selectGif("legend", MAX_GIF_BYTES + 1);
    expect(alert).toHaveBeenCalledWith(expect.stringContaining("3 МБ"));
    expect(post).not.toHaveBeenCalled();
  });

  it.each(["legend", "champion"])("preserves the original GIF and sends the chosen crop for %s", async (tier) => {
    const post = await selectGif(tier);
    const dialog = await screen.findByRole("dialog");
    const image = dialog.querySelector("img")!;
    expect(image.src).toBe("data:image/gif;base64,R0lGODlh");
    Object.defineProperties(image, { naturalWidth: { value: 400 }, naturalHeight: { value: 200 } });
    fireEvent.load(image);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "2" } });
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(post.mock.calls[0][0].body))).toEqual({
      dataUrl: image.src, crop: { x: 150, y: 50, side: 100 },
    });
    await screen.findByText("Вернуть фото из Telegram");
  });
});
