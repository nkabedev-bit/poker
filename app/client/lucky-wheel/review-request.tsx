"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { PrimaryButton } from "../_components/ui";
import { getClientTelegramWebApp, useClientTMA } from "../layout";
import styles from "./wheel.module.css";

type ReviewStatus = "pending" | "approved" | "rejected" | null;
const requestUrl = "/api/client-tma/battle-pass/review";

export function ReviewRequest() {
  const { initData } = useClientTMA();
  const [status, setStatus] = useState<ReviewStatus>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const revision = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const readStatus = () => {
      const requestRevision = revision.current;
      void fetch(requestUrl, {
        headers: { "X-Telegram-Init-Data": initData },
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (response) => {
          if (!response.ok) return;
          const result = await response.json() as { status: ReviewStatus };
          if (!controller.signal.aborted && requestRevision === revision.current) setStatus(result.status);
        })
        .catch(() => {});
    };
    readStatus();
    window.addEventListener("focus", readStatus);
    const timer = status === "pending" ? window.setInterval(readStatus, 60_000) : undefined;
    return () => {
      controller.abort();
      window.removeEventListener("focus", readStatus);
      window.clearInterval(timer);
    };
  }, [initData, status]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || sending) return;
    setSending(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("screenshot", file);
      const response = await fetch(requestUrl, {
        method: "POST",
        headers: { "X-Telegram-Init-Data": initData },
        body,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error ?? "Не удалось отправить заявку.");
      }
      revision.current++;
      setStatus("pending");
      setFile(null);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Не удалось отправить заявку.");
    } finally {
      setSending(false);
    }
  }

  return (
    <details className={styles.prizes}>
      <summary>1 спин за отзыв в 2ГИС</summary>
      <div className="pb-4 text-sm">
        {status === "pending" ? <p role="status">Заявка на проверке.</p> : null}
        {status === "approved" ? <p role="status">Отзыв подтверждён. Спин начислен.</p> : null}
        {status === null || status === "rejected" ? (
          <form onSubmit={submit} className="grid gap-3">
            {status === "rejected" ? <p role="status">Заявка отклонена. Можно отправить скриншот повторно.</p> : null}
            <a
              href="https://go.2gis.com/rnFrI"
              target="_blank"
              rel="noopener noreferrer"
              className="w-fit font-semibold text-club-gold underline underline-offset-4"
              onClick={(event) => {
                const telegram = initData ? getClientTelegramWebApp() : null;
                if (!telegram?.openLink) return;
                event.preventDefault();
                telegram.openLink(event.currentTarget.href);
              }}
            >
              Открыть карточку клуба в 2ГИС
            </a>
            <label className="grid gap-2">
              <span>Прикрепите скриншот опубликованного отзыва о клубе. Подойдёт любая оценка.</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="w-full text-xs text-club-muted file:mr-2 file:rounded-xl file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-club-text"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                required
              />
            </label>
            <PrimaryButton type="submit" disabled={!file} loading={sending}>Отправить на проверку</PrimaryButton>
          </form>
        ) : null}
        {error ? <p className="mt-2 text-club-rose" role="alert">{error}</p> : null}
      </div>
    </details>
  );
}
