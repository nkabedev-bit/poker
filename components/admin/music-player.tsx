"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Shuffle } from "lucide-react";
import { yandexPlaylistBatchSize } from "@/lib/music/yandex-tracks";

type Track = { id: string; title: string; artist: string | null };
type NowPlaying = Track & { requestId: string | null; token: string };
type QueueEntry = { id: string; title: string | null; artist: string | null; nickname: string | null; playable: boolean; url: string | null };
type Playlist = { id: string; name: string };
type Library = {
  playlist: Track[];
  playlistId: string | null;
  playlists: Playlist[];
  activePlaylistId: string | null;
  shuffleEnabled: boolean;
  queue: QueueEntry[];
};
type Feedback = { text: string; error?: boolean };
type PlaylistImportResult = { added: number; existing: number; unavailable: number; failed: number };

const endpoint = "/admin/music/queue";
const playlistEndpoint = "/api/admin/music/yandex-playlist";
const emptyLibrary: Library = {
  playlist: [], playlistId: null, playlists: [], activePlaylistId: null, shuffleEnabled: false, queue: [],
};

class MusicRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function send<T>(
  input: Record<string, string | string[] | boolean | null>,
  options: { endpoint?: string; keepalive?: boolean } = {},
) {
  const response = await fetch(options.endpoint ?? endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    keepalive: options.keepalive,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || response.redirected) {
    throw new MusicRequestError(result?.error ?? "Войдите в админку и попробуйте ещё раз.", response.status);
  }
  return result as T;
}

function trackName(track: { artist: string | null; title: string | null }) {
  return [track.artist, track.title].filter(Boolean).join(" — ") || "Аудиофайл";
}

export function MusicPlayer() {
  const [library, setLibrary] = useState(emptyLibrary);
  const [current, setCurrent] = useState<NowPlaying | null>(null);
  const [notice, setNotice] = useState<Feedback | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<Feedback | null>(null);
  const [fileCount, setFileCount] = useState(0);
  const [editingLibrary, setEditingLibrary] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<Feedback | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const device = useRef<string | null>(null);
  const selection = useRef<NowPlaying | null>(null);
  const switching = useRef(false);
  const latestRefresh = useRef<AbortController | null>(null);
  const editedPlaylistId = useRef<string | null>(null);
  const editingDisabled = editingLibrary || importing || uploading;
  const activePlaylist = library.playlists.find(({ id }) => id === library.activePlaylistId);

  const refresh = useCallback(async () => {
    latestRefresh.current?.abort();
    const controller = new AbortController();
    latestRefresh.current = controller;
    try {
      const selected = editedPlaylistId.current;
      const url = selected ? `${endpoint}?playlistId=${encodeURIComponent(selected)}` : endpoint;
      const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!response.ok || response.redirected) throw new Error();
      const data = await response.json() as Library;
      if (!controller.signal.aborted) {
        setLibrary(data);
        setLoadError(false);
      }
    } catch {
      if (!controller.signal.aborted) setLoadError(true);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
      const deviceId = device.current;
      if (deviceId && selection.current && !switching.current) {
        void send({ action: "ping", deviceId }).catch((error) => {
          if (device.current !== deviceId || !(error instanceof MusicRequestError) || error.status !== 409) return;
          audio.current?.pause();
          selection.current = null;
          device.current = null;
          setCurrent(null);
          setNotice({ text: error.message, error: true });
        });
      }
    }, 10_000);
    const leave = () => {
      const deviceId = device.current;
      if (deviceId) void send({ action: "stop", deviceId }, { keepalive: true }).catch(() => {});
    };
    window.addEventListener("pagehide", leave);
    window.addEventListener("focus", refresh);
    return () => {
      leave();
      latestRefresh.current?.abort();
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pagehide", leave);
    };
  }, [refresh]);

  async function next(finished: string | null = null, skip = false) {
    const player = audio.current;
    if (!player || switching.current) return;
    switching.current = true;
    setBusy(true);
    setNotice(null);
    const deviceId = device.current ??= crypto.randomUUID();

    try {
      const result = await send<{ track: NowPlaying | null }>({ action: "next", deviceId, finished, skip });
      selection.current = result.track;
      setCurrent(result.track);
      if (!result.track) {
        player.pause();
        player.removeAttribute("src");
        player.load();
        setNotice({ text: "Добавьте треки в плейлист или пришлите аудиофайл через /music." });
        return;
      }

      player.src = `/admin/music/audio/${result.track.id}`;
      try {
        await player.play();
      } catch {
        if (!player.error) setNotice({ text: "Нажмите ▶ на плеере, чтобы включить звук." });
      }
      void refresh();
    } catch (error) {
      if (error instanceof MusicRequestError && error.status === 409) {
        player.pause();
        selection.current = null;
        device.current = null;
        setCurrent(null);
      }
      setNotice({ text: error instanceof Error ? error.message : "Не удалось включить трек.", error: true });
    } finally {
      switching.current = false;
      setBusy(false);
    }
  }

  async function stop() {
    const deviceId = device.current;
    if (!deviceId || switching.current) return;
    setBusy(true);
    switching.current = true;
    audio.current?.pause();
    try {
      await send({ action: "stop", deviceId });
      selection.current = null;
      device.current = null;
      setCurrent(null);
      audio.current?.removeAttribute("src");
      setNotice({ text: "Музыка остановлена. Можно включить её на другом устройстве." });
    } catch {
      setNotice({ text: "Звук остановлен. Нажмите «Остановить» ещё раз, чтобы освободить плеер.", error: true });
    } finally {
      switching.current = false;
      setBusy(false);
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const playlistId = library.playlistId;
    if (editingDisabled || !playlistId) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const files = data.getAll("files").filter((file): file is File => file instanceof File && file.size > 0);
    if (!files.length) return;

    setUploading(true);
    setNotice(null);
    let count = 0;
    for (const file of files) {
      try {
        const body = new FormData();
        body.set("file", file);
        body.set("playlistId", playlistId);
        if (files.length === 1) {
          body.set("title", data.get("title") ?? "");
          body.set("yandexUrl", data.get("yandexUrl") ?? "");
        }
        const response = await fetch("/api/admin/music/audio", { method: "POST", body });
        if (response.redirected) throw new Error("Войдите в админку снова.");
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          throw new Error(result?.error ?? "Не удалось загрузить файл.");
        }
        count++;
      } catch (error) {
        setNotice({ text: `${file.name} — ${error instanceof Error ? error.message : "ошибка загрузки"} Загружено ${count} из ${files.length}.`, error: true });
        break;
      }
    }
    form.reset();
    setFileCount(0);
    if (count === files.length) setNotice({ text: `Загружено треков: ${count}.` });
    setUploading(false);
    void refresh();
  }

  async function importPlaylist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const playlistId = library.playlistId;
    if (editingDisabled || !playlistId) return;
    const url = String(new FormData(event.currentTarget).get("playlistUrl") ?? "").trim();
    if (!url) return;

    setImporting(true);
    setImportNotice({ text: "Открываю плейлист в Яндекс Музыке…" });
    const counts: PlaylistImportResult = { added: 0, existing: 0, unavailable: 0, failed: 0 };
    const options = { endpoint: playlistEndpoint };
    try {
      const { title, trackIds } = await send<{ title: string; trackIds: string[] }>({ action: "read", url }, options);
      if (!trackIds.length) {
        setImportNotice({ text: `Плейлист «${title}» пуст.` });
        return;
      }

      for (let offset = 0; offset < trackIds.length; offset += yandexPlaylistBatchSize) {
        setImportNotice({ text: `«${title}» — обработано ${offset} из ${trackIds.length}. Оставьте страницу открытой.` });
        const batch = await send<PlaylistImportResult>({
          action: "add",
          trackIds: trackIds.slice(offset, offset + yandexPlaylistBatchSize),
          playlistId,
        }, options);
        counts.added += batch.added;
        counts.existing += batch.existing;
        counts.unavailable += batch.unavailable;
        counts.failed += batch.failed;
        if (offset === 0 && batch.added) void refresh();
      }

      setImportNotice({
        text: [
          `«${title}» — добавлено ${counts.added} из ${trackIds.length}.`,
          counts.existing ? `Уже были в плейлисте — ${counts.existing}.` : "",
          counts.unavailable ? `Недоступно в Яндексе — ${counts.unavailable}.` : "",
          counts.failed ? `Ошибок загрузки — ${counts.failed}. Повторите импорт по той же ссылке.` : "",
        ].filter(Boolean).join(" "),
        error: counts.failed > 0,
      });
    } catch (error) {
      const message = error instanceof MusicRequestError ? error.message : "Импорт прервался. Повторите его по той же ссылке.";
      setImportNotice({ text: `${message}${counts.added ? ` Уже добавлено ${counts.added}.` : ""}`, error: true });
    } finally {
      setImporting(false);
      void refresh();
    }
  }

  async function updateList(action: "skip" | "remove", id: string) {
    try {
      await send(action === "remove" ? { action, id, playlistId: library.playlistId } : { action, id });
      void refresh();
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Не удалось обновить список.", error: true });
    }
  }

  async function changePlaylistSettings(
    input: { action: "createPlaylist"; name: string } | { action: "activatePlaylist"; playlistId: string } | { action: "shuffle"; enabled: boolean },
  ) {
    setEditingLibrary(true);
    setSettingsNotice(null);
    try {
      const result = await send<{ id?: string }>(input);
      if (input.action === "createPlaylist" && result.id) {
        editedPlaylistId.current = result.id;
        setImportNotice(null);
      }
      await refresh();
      return true;
    } catch (error) {
      setSettingsNotice({ text: error instanceof Error ? error.message : "Не удалось изменить настройки музыки.", error: true });
      return false;
    } finally {
      setEditingLibrary(false);
    }
  }

  async function createPlaylist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    if (!name || editingDisabled) return;
    if (await changePlaylistSettings({ action: "createPlaylist", name })) form.reset();
  }

  async function selectPlaylist(playlistId: string) {
    editedPlaylistId.current = playlistId;
    setEditingLibrary(true);
    setSettingsNotice(null);
    setImportNotice(null);
    try {
      await refresh();
    } finally {
      setEditingLibrary(false);
    }
  }

  return (
    <div className="settings-stack max-w-3xl">
      <section className="poker-panel form-stack" aria-labelledby="music-heading">
        <h2 className="text-xl font-bold" id="music-heading">Музыка</h2>
        <div>
          <p className="font-bold">{current ? trackName(current) : "Плеер остановлен"}</p>
          {current && <p className="muted">{current.requestId ? "Трек игрока" : "Фоновый плейлист"}</p>}
          {activePlaylist && <p className="muted text-sm">Активный плейлист — {activePlaylist.name}</p>}
        </div>
        <audio
          className="w-full"
          controls={Boolean(current)}
          onEnded={() => { if (selection.current) void next(selection.current.token); }}
          onError={() => { if (selection.current) setNotice({ text: "Этот файл не воспроизводится. Нажмите «Следующий трек».", error: true }); }}
          onPlay={() => setNotice(null)}
          preload="none"
          ref={audio}
        />
        <div className="button-row">
          {!current && <button className="gold-button" type="button" disabled={busy} onClick={() => void next()}>Воспроизводить здесь</button>}
          {current && (
            <>
              <button className="gold-outline-button" type="button" disabled={busy} onClick={() => void next(current.token, true)}>Следующий трек</button>
              <button className="ghost-button" type="button" disabled={busy} onClick={() => void stop()}>Остановить</button>
            </>
          )}
          <button
            aria-pressed={library.shuffleEnabled}
            className={library.shuffleEnabled ? "gold-outline-button" : "ghost-button"}
            disabled={editingDisabled || !library.activePlaylistId}
            onClick={() => void changePlaylistSettings({ action: "shuffle", enabled: !library.shuffleEnabled })}
            type="button"
          >
            <Shuffle aria-hidden="true" size={16} /> Вперемешку
          </button>
        </div>
        <p className="muted text-sm">Выберите колонку в настройках звука телефона или ноутбука. Заказы игроков звучат между песнями плейлиста.</p>
        {notice && <p className={notice.error ? "form-error" : "muted"} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
        {loadError && <p className="form-error" role="alert">Не удалось обновить списки музыки.</p>}
      </section>

      <section className="poker-panel form-stack" aria-labelledby="music-queue">
        <h2 className="text-lg font-bold" id="music-queue">Очередь игроков</h2>
        {library.queue.length === 0 && <p className="muted">Очередь пуста.</p>}
        <ol className="form-stack">
          {library.queue.map((track) => (
            <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 p-3" key={track.id}>
              <div className="min-w-0">
                <p className="break-words font-bold">{trackName(track)}</p>
                <p className="muted text-sm">{[track.nickname, track.id === current?.requestId ? "Играет" : track.playable ? null : "Нужен аудиофайл"].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="button-row">
                {!track.playable && track.url && <a className="gold-outline-button" href={track.url} target="_blank" rel="noopener noreferrer">Открыть в Яндексе</a>}
                {track.id !== current?.requestId && <button className="ghost-button" type="button" onClick={() => void updateList("skip", track.id)}>Убрать</button>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="poker-panel form-stack" aria-labelledby="music-playlist">
        <h2 className="text-lg font-bold" id="music-playlist">Фоновые плейлисты</h2>
        <label>
          Плейлист
          <select disabled={editingDisabled || !library.playlistId} onChange={(event) => void selectPlaylist(event.target.value)} value={library.playlistId ?? ""}>
            {library.playlists.map(({ id, name }) => (
              <option key={id} value={id}>{name}{id === library.activePlaylistId ? " (активный)" : ""}</option>
            ))}
          </select>
        </label>
        {library.playlistId && library.playlistId !== library.activePlaylistId && (
          <div className="button-row">
            <button
              className="gold-outline-button"
              disabled={editingDisabled}
              onClick={() => {
                if (library.playlistId) void changePlaylistSettings({ action: "activatePlaylist", playlistId: library.playlistId });
              }}
              type="button"
            >Включить плейлист</button>
          </div>
        )}
        <form className="form-stack" onSubmit={createPlaylist}>
          <label>Название нового плейлиста <input disabled={editingDisabled} maxLength={100} name="name" required /></label>
          <div className="button-row">
            <button className="gold-outline-button" disabled={editingDisabled || !library.playlistId} type="submit">Создать плейлист</button>
          </div>
        </form>
        {settingsNotice && <p className="form-error" role="alert">{settingsNotice.text}</p>}
        <form className="form-stack" onSubmit={importPlaylist}>
          <label>
            Ссылка на плейлист Яндекс Музыки
            <input disabled={editingDisabled || !library.playlistId} maxLength={2048} name="playlistUrl" placeholder="https://music.yandex.ru/playlists/…" required type="url" />
          </label>
          <div className="button-row">
            <button className="gold-outline-button" disabled={editingDisabled || !library.playlistId} type="submit">
              {importing ? "Импорт плейлиста…" : "Импортировать из Яндекс Музыки"}
            </button>
          </div>
          {importNotice && <p className={importNotice.error ? "form-error" : "muted"} role={importNotice.error ? "alert" : "status"}>{importNotice.text}</p>}
        </form>
        <form className="form-stack" onSubmit={upload}>
          <label>
            Аудиофайлы MP3 или M4A, до 20 МБ каждый
            <input accept=".mp3,.m4a,audio/mpeg,audio/mp4" disabled={editingDisabled || !library.playlistId} multiple name="files" onChange={(event) => setFileCount(event.target.files?.length ?? 0)} required type="file" />
          </label>
          {fileCount === 1 && (
            <>
              <label>Название трека <input disabled={uploading} maxLength={300} name="title" placeholder="Из имени файла" /></label>
              <label>Ссылка на этот трек в Яндекс Музыке <input disabled={uploading} maxLength={2048} name="yandexUrl" placeholder="Необязательно, для заказа через /music" type="url" /></label>
            </>
          )}
          <div className="button-row"><button className="gold-outline-button" disabled={editingDisabled || !library.playlistId || fileCount === 0} type="submit">{uploading ? "Загрузка…" : "Добавить в плейлист"}</button></div>
        </form>

        {library.playlist.length > 0 ? (
          <ol className="form-stack">
            {library.playlist.map((track, index) => (
              <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 p-3" key={track.id}>
                <span className="min-w-0 break-words">{index + 1}. {trackName(track)}</span>
                <button className="ghost-button" disabled={editingDisabled} type="button" onClick={() => void updateList("remove", track.id)}>Убрать из плейлиста</button>
              </li>
            ))}
          </ol>
        ) : <p className="muted">Добавьте музыку, которая будет играть между заказами.</p>}
      </section>
    </div>
  );
}
