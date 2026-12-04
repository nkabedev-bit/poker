/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MusicPlayer } from "@/components/admin/music-player";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("imports a playlist URL in batches from the background playlist form", async () => {
  const url = "https://music.yandex.ru/playlists/lk.test";
  const actions: object[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/admin/music/queue") return Response.json({ playlist: [], queue: [] });
    expect(path).toBe("/api/admin/music/yandex-playlist");
    const body = JSON.parse(String(init?.body));
    actions.push(body);
    if (body.action === "read") return Response.json({ title: "Тестовый плейлист", trackIds: ["11", "22", "33", "44"] });
    return Response.json({ added: body.trackIds.length, existing: 0, unavailable: 0, failed: 0 });
  }));
  render(<MusicPlayer />);
  fireEvent.change(screen.getByLabelText("Ссылка на плейлист Яндекс Музыки"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Импортировать из Яндекс Музыки" }));
  expect(await screen.findByText("«Тестовый плейлист» — добавлено 4 из 4.")).toBeTruthy();
  expect(actions).toEqual([
    { action: "read", url },
    { action: "add", trackIds: ["11", "22", "33"] },
    { action: "add", trackIds: ["44"] },
  ]);
});
