"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { YandexTrack } from "@/lib/music/yandex-tracks";

type QueueEntry = YandexTrack & { id: string; nickname: string | null };
type Message = { text: string; error?: boolean };
const endpoint = "/admin/music/queue";

export function MusicPrizeQueue() {
  const [queue, setQueue] = useState<QueueEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nickname, setNickname] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const grantId = useRef<string | null>(null);
  const latestRefresh = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    latestRefresh.current?.abort();
    const controller = new AbortController();
    latestRefresh.current = controller;
    try {
      const response = await fetch(endpoint, { signal: controller.signal });
      if (!response.ok) throw new Error("Очередь недоступна.");
      const data = await response.json() as { queue: QueueEntry[] };
      if (!controller.signal.aborted) {
        setQueue(data.queue);
        setLoadError(null);
      }
    } catch {
      if (!controller.signal.aborted) setLoadError("Не удалось загрузить очередь. Обновите страницу или войдите в админку снова.");
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 10_000);
    window.addEventListener("focus", refresh);
    return () => {
      latestRefresh.current?.abort();
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  async function send(input: Record<string, string>) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (response.redirected) throw new Error("Войдите в админку снова.");
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? "Не удалось сохранить изменение.");
    return body;
  }

  async function grantPrize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !nickname.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      grantId.current ??= crypto.randomUUID();
      const data = await send({ action: "grant", nickname, id: grantId.current });
      setMessage({ text: `Приз выдан игроку ${data.nickname}.` });
      setNickname("");
      grantId.current = null;
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Не удалось выдать приз.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function handleTrack(id: string, outcome: "queued" | "skipped") {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await send({ action: "handle", id, outcome });
      setQueue((current) => current?.filter((item) => item.id !== id) ?? null);
      await refresh();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Не удалось обновить очередь.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="poker-panel max-w-3xl" aria-labelledby="music-queue-heading">
      <header className="panel-heading">
        <h2 id="music-queue-heading">Треки игроков</h2>
      </header>
      <div className="form-stack">
        {loadError && <p className="form-error" role="alert">{loadError}</p>}
        {queue !== null && (
          <>
            {queue.length === 0 && <p className="muted">Очередь пуста.</p>}
            {queue.length > 0 && (
              <>
                <p className="muted">Обрабатывайте заявки сверху вниз. Для ближайшего трека выберите «Играть следующим» в Яндекс Музыке.</p>
                <ol className="form-stack" aria-label="Очередь треков игроков">
                  {queue.map((track) => (
                    <li key={track.id} className="space-y-2 rounded-lg border border-white/10 p-3">
                      <p className="break-words font-bold">{[track.artist, track.title].filter(Boolean).join(" — ") || "Трек по ссылке"}</p>
                      {track.nickname && <p className="muted">{track.nickname}</p>}
                      <div className="button-row">
                        <a className="gold-button" href={track.url} target="_blank" rel="noopener noreferrer">Открыть трек</a>
                        <button className="gold-outline-button" type="button" disabled={busy} onClick={() => handleTrack(track.id, "queued")}>Уже в очереди Яндекса</button>
                        <button className="ghost-button" type="button" disabled={busy} onClick={() => handleTrack(track.id, "skipped")}>Пропустить</button>
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            )}
            <form className="form-stack" onSubmit={grantPrize}>
              <label>
                Ник победителя рулетки
                <input autoComplete="off" value={nickname} maxLength={100} disabled={busy} required onChange={(event) => {
                  setNickname(event.target.value);
                  grantId.current = null;
                  setMessage(null);
                }} />
              </label>
              <div className="button-row">
                <button className="gold-outline-button" type="submit" disabled={busy || !nickname.trim()}>Выдать приз «Поставить свой трек»</button>
              </div>
            </form>
          </>
        )}
        {message && <p className={message.error ? "form-error" : "muted"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      </div>
    </section>
  );
}
