"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { MusicPrizeQueue } from "@/components/admin/music-prize-queue";

const storageKey = "poker.admin.music.yandexPlaylistUrl";
const playlistChanged = "poker:music-playlist-changed";
const playlistHosts = new Set(["music.yandex.ru", "next.music.yandex.ru"]);
const playlistPath = /^\/(?:playlists\/[\w.-]+|users\/[\w.-]+\/playlists\/[\w.-]+)\/?$/;

function parsePlaylistUrl(value: string) {
  let url: URL;

  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  if (
    url.protocol !== "https:" ||
    !playlistHosts.has(url.hostname) ||
    url.port ||
    url.username ||
    url.password ||
    !playlistPath.test(url.pathname)
  ) {
    return null;
  }

  return url.href;
}

function readPlaylist() {
  try {
    const storedUrl = window.localStorage.getItem(storageKey);
    return storedUrl ? parsePlaylistUrl(storedUrl) : null;
  } catch {
    return null;
  }
}

function subscribeToPlaylist(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) onChange();
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener(playlistChanged, onChange);

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(playlistChanged, onChange);
  };
}

type Feedback = { kind: "invalid" | "error" | "success"; text: string };

export default function MusicPage() {
  const savedPlaylistUrl = useSyncExternalStore(subscribeToPlaylist, readPlaylist, () => null);
  const [draft, setDraft] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const inputValue = draft ?? savedPlaylistUrl ?? "";

  function savePlaylist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = parsePlaylistUrl(inputValue);

    if (!url) {
      setFeedback({ kind: "invalid", text: "Вставьте ссылку на плейлист с music.yandex.ru." });
      return;
    }

    updatePlaylist(url);
  }

  function updatePlaylist(url: string | null) {
    try {
      if (url) {
        window.localStorage.setItem(storageKey, url);
      } else {
        window.localStorage.removeItem(storageKey);
      }
    } catch {
      setFeedback({ kind: "error", text: "Браузер заблокировал сохранение настроек музыки." });
      return;
    }

    window.dispatchEvent(new Event(playlistChanged));
    setDraft(null);
    setFeedback({ kind: "success", text: url ? "Ссылка сохранена." : "Ссылка удалена." });
  }

  return (
    <div className="settings-stack">
      <section className="poker-panel max-w-3xl" aria-labelledby="music-heading">
        <header className="panel-heading">
          <h2 id="music-heading">Музыка</h2>
        </header>

        <form className="form-stack" noValidate onSubmit={savePlaylist}>
          <label>
            Ссылка на плейлист Яндекс Музыки
            <input
              aria-describedby={
                feedback?.kind === "invalid" ? "playlist-help playlist-feedback" : "playlist-help"
              }
              aria-invalid={feedback?.kind === "invalid"}
              autoComplete="off"
              maxLength={2048}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setFeedback(null);
              }}
              placeholder="https://music.yandex.ru/playlists/…"
              required
              spellCheck={false}
              type="url"
              value={inputValue}
            />
          </label>
          <p className="field-help" id="playlist-help">
            Скопируйте ссылку через «Поделиться» или из адресной строки. Она сохранится в этом браузере.
          </p>

          <div className="button-row">
            {savedPlaylistUrl && (
              <a className="gold-button" href={savedPlaylistUrl} rel="noopener noreferrer" target="_blank">
                Открыть плейлист
              </a>
            )}
            <button className={savedPlaylistUrl ? "gold-outline-button" : "gold-button"} type="submit">
              Сохранить ссылку
            </button>
            {savedPlaylistUrl && (
              <button className="ghost-button" type="button" onClick={() => updatePlaylist(null)}>
                Удалить ссылку
              </button>
            )}
          </div>

          {feedback && (
            <p
              className={feedback.kind === "success" ? "muted" : "form-error"}
              id="playlist-feedback"
              role={feedback.kind === "success" ? "status" : "alert"}
            >
              {feedback.text}
            </p>
          )}

          <p className="muted">
            Откройте плейлист на ноутбуке, подключённом к колонке, и нажмите «Слушать» в новой вкладке Яндекс Музыки.
            Для приватного плейлиста войдите в Яндекс под аккаунтом владельца.
          </p>
        </form>
      </section>
      <MusicPrizeQueue />
    </div>
  );
}
