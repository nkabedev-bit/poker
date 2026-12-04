/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MusicPlayer } from "@/components/admin/music-player";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("imports a playlist URL in batches from the background playlist form", async () => {
  const playlistId = "00000000-0000-4000-8000-000000000001";
  const url = "https://music.yandex.ru/playlists/lk.test";
  const actions: object[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/admin/music/queue") return Response.json({
      playlist: [], queue: [], playlistId, activePlaylistId: playlistId,
      playlists: [{ id: playlistId, name: "Фоновый плейлист" }], shuffleEnabled: false,
    });
    expect(path).toBe("/api/admin/music/yandex-playlist");
    const body = JSON.parse(String(init?.body));
    actions.push(body);
    if (body.action === "read") return Response.json({ title: "Тестовый плейлист", trackIds: ["11", "22", "33", "44"] });
    return Response.json({ added: body.trackIds.length, existing: 0, unavailable: 0, failed: 0 });
  }));
  render(<MusicPlayer />);
  await screen.findByText("Активный плейлист — Фоновый плейлист");
  fireEvent.change(screen.getByLabelText("Ссылка на плейлист Яндекс Музыки"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Импортировать из Яндекс Музыки" }));
  expect(await screen.findByText("«Тестовый плейлист» — добавлено 4 из 4.")).toBeTruthy();
  expect(actions).toEqual([
    { action: "read", url },
    { action: "add", trackIds: ["11", "22", "33"], playlistId },
    { action: "add", trackIds: ["44"], playlistId },
  ]);
});

it("creates a playlist without switching playback, then activates it and enables shuffle", async () => {
  let activePlaylistId = "first";
  let shuffleEnabled = false;
  const playlists = [{ id: activePlaylistId, name: "Фоновый плейлист" }];
  const actions: object[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method !== "POST") {
      const requested = new URL(path, "https://example.test").searchParams.get("playlistId");
      return Response.json({
        playlist: [], queue: [], playlistId: requested ?? activePlaylistId, activePlaylistId,
        playlists, shuffleEnabled,
      });
    }
    const body = JSON.parse(String(init.body));
    actions.push(body);
    if (body.action === "createPlaylist") {
      playlists.push({ id: "second", name: body.name });
      return Response.json({ id: "second" });
    }
    if (body.action === "activatePlaylist") activePlaylistId = body.playlistId;
    if (body.action === "shuffle") shuffleEnabled = body.enabled;
    return Response.json({ ok: true });
  }));
  render(<MusicPlayer />);
  await screen.findByText("Активный плейлист — Фоновый плейлист");
  fireEvent.change(screen.getByLabelText("Название нового плейлиста"), { target: { value: "Пятница" } });
  fireEvent.click(screen.getByRole("button", { name: "Создать плейлист" }));
  const activate = await screen.findByRole("button", { name: "Включить плейлист" });
  expect(screen.getByText("Активный плейлист — Фоновый плейлист")).toBeTruthy();
  fireEvent.click(activate);
  await screen.findByText("Активный плейлист — Пятница");
  const shuffle = screen.getByRole("button", { name: "Вперемешку" });
  fireEvent.click(shuffle);
  await waitFor(() => expect(shuffle.getAttribute("aria-pressed")).toBe("true"));
  expect(actions).toEqual([
    { action: "createPlaylist", name: "Пятница" },
    { action: "activatePlaylist", playlistId: "second" },
    { action: "shuffle", enabled: true },
  ]);
});
