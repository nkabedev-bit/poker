"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useClientTMA } from "../layout";
import { PrimaryButton } from "./ui";
import type { YandexTrack } from "@/lib/music/yandex-tracks";

type PrizeAccess = { unlimited: boolean; prizeId: string | null };
type Selection = { track: YandexTrack; submissionId: string };
type CatalogueResult = { tracks?: YandexTrack[]; track?: YandexTrack };
const endpoint = "/api/client-tma/music-prizes";

function trackLabel(track: YandexTrack) {
  return [track.artist, track.title].filter(Boolean).join(" — ") || "Трек по ссылке";
}

export function MusicPrize({ className, showAccessNotice = false }: { className?: string; showAccessNotice?: boolean }) {
  const { initData } = useClientTMA();
  const [access, setAccess] = useState<PrizeAccess | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<YandexTrack[]>([]);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [busy, setBusy] = useState<"search" | "submit" | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const refreshAccess = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(endpoint, { headers: { "X-Telegram-Init-Data": initData }, signal });
      const current = response.ok ? await response.json() as PrizeAccess : null;
      const error = response.status === 401 || response.status === 403
        ? "Откройте мини-приложение через Telegram, чтобы проверить доступ."
        : response.ok ? null : "Не удалось проверить доступ. Попробуем ещё раз.";
      if (!signal?.aborted) {
        setAccess(current);
        setAccessError(error);
      }
    } catch {
      // Keep the last known prize when the network is temporarily unavailable.
      if (!signal?.aborted) setAccessError("Не удалось проверить доступ. Попробуем ещё раз.");
    }
  }, [initData]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshAccess(controller.signal);
    };
    const initial = window.setTimeout(() => void refreshAccess(controller.signal), 0);
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [refreshAccess]);

  const canChoose = Boolean(access?.unlimited || access?.prizeId);
  if (!canChoose && !message && !showAccessNotice) return null;

  async function send<T>(input: Record<string, string | null>) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": initData },
      body: JSON.stringify(input),
    });
    const body = await response.json();
    if (!response.ok) {
      if (response.status === 403 || response.status === 409) void refreshAccess();
      throw new Error(body.error ?? "Запрос не удалось отправить.");
    }
    return body as T;
  }

  async function findTrack(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const input = query.trim();
    if (input.length < 2) return;

    setBusy("search");
    setSelected(null);
    setMatches([]);
    setMessage(null);
    try {
      const result = await send<CatalogueResult>(/^https?:\/\//i.test(input)
        ? { action: "resolve", url: input }
        : { action: "search", query: input });
      const tracks = result.tracks ?? (result.track ? [result.track] : []);
      if (!tracks.length) {
        setMessage({ text: "Трек не найден. Уточните название и исполнителя или вставьте ссылку.", error: true });
        return;
      }
      setMatches(tracks);
      setSelected({ track: tracks[0], submissionId: crypto.randomUUID() });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Не удалось найти трек.", error: true });
    } finally {
      setBusy(null);
    }
  }

  async function submitTrack() {
    if (!selected || !access || busy) return;
    setBusy("submit");
    setMessage(null);
    try {
      await send({ action: "submit", url: selected.track.url, prizeId: access.prizeId, submissionId: selected.submissionId });
      setMessage({ text: "Трек добавлен в очередь клуба." });
      setSelected(null);
      setMatches([]);
      setQuery("");
      await refreshAccess();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Не удалось отправить трек.", error: true });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={className} aria-labelledby="track-prize-title">
      <h2 className="pb-2 text-sm font-bold" id="track-prize-title">Поставить свой трек</h2>
      <div className="space-y-3">
        {showAccessNotice && !canChoose && !message && (
          <p className="text-sm text-club-muted" role="status">
            {accessError ?? (access ? "Сейчас у вас нет доступа к отправке треков." : "Проверяем доступ…")}
          </p>
        )}
        {canChoose && (
          <>
            {access?.unlimited && <p className="text-xs text-club-gold">Тестовый доступ без лимита</p>}
            <form className="space-y-2" onSubmit={findTrack}>
              <label>
                Название и исполнитель или ссылка на трек
                <input
                  type="text"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setSelected(null);
                    setMatches([]);
                    setMessage(null);
                  }}
                  placeholder="Daft Punk — One More Time"
                  maxLength={2048}
                  disabled={Boolean(busy)}
                  required
                />
              </label>
              <PrimaryButton type="submit" loading={busy === "search"} disabled={Boolean(busy) || query.trim().length < 2}>
                Найти трек
              </PrimaryButton>
            </form>
            {selected && (
              <div className="space-y-2 rounded-xl border border-club-line p-3">
                <p className="text-sm font-extrabold">Это тот трек?</p>
                <p className="break-words text-sm">{trackLabel(selected.track)}</p>
                {!selected.track.title && <p className="break-all text-xs text-club-muted">{selected.track.url}</p>}
                <a className="text-xs text-club-gold underline" href={selected.track.url} target="_blank" rel="noopener noreferrer">
                  Проверить в Яндекс Музыке
                </a>
                <PrimaryButton type="button" onClick={submitTrack} loading={busy === "submit"}>
                  Подтвердить и отправить
                </PrimaryButton>
              </div>
            )}
            {matches.length > 1 && (
              <ul className="space-y-1" aria-label="Другие результаты Яндекс Музыки">
                {matches.filter(({ url }) => url !== selected?.track.url).map((track) => (
                  <li key={track.url}>
                    <button className="w-full break-words rounded-lg border border-club-line px-3 py-2 text-left text-xs" type="button" disabled={Boolean(busy)} onClick={() => {
                      setSelected({ track, submissionId: crypto.randomUUID() });
                      setMessage(null);
                    }}>
                      {trackLabel(track)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {message && <p className={message.error ? "form-error" : "text-sm text-club-gold"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      </div>
    </section>
  );
}
