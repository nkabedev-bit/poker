"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { YandexTrack } from "@/lib/music/yandex-tracks";

type QueueEntry = YandexTrack & { id: string; nickname: string | null };
const endpoint = "/admin/music/queue";

export function MusicPrizeQueue() {
  const [queue, setQueue] = useState<QueueEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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

  async function handleTrack(id: string, outcome: "queued" | "skipped") {
    if (busy) return;
    setBusy(true);
    setUpdateError(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "handle", id, outcome }),
      });
      if (response.redirected) throw new Error("Войдите в админку снова.");
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error ?? "Не удалось обновить очередь.");
      }
      setQueue((current) => current?.filter((item) => item.id !== id) ?? null);
      await refresh();
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : "Не удалось обновить очередь.");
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
          </>
        )}
        {updateError && <p className="form-error" role="alert">{updateError}</p>}
      </div>
    </section>
  );
}
