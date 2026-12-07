"use client";

import { useEffect, useRef } from "react";
import { PrimaryButton } from "./ui";

const introUrl = "/api/client-tma/battle-pass/intro";

export function WheelLaunchIntro({ initData }: { initData: string }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    function check() {
      void fetch(introUrl, {
        headers: { "X-Telegram-Init-Data": initData },
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (response) => {
          if (!response.ok) return;
          const { show, pending } = await response.json() as { show: boolean; pending?: boolean };
          if (controller.signal.aborted) return;
          if (show && !dialog.current?.open) dialog.current?.showModal();
          if (pending) timer = window.setTimeout(check, 30_000);
        })
        .catch(() => {});
    }

    check();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [initData]);

  function dismiss() {
    dialog.current?.close();
    void fetch(introUrl, {
      method: "POST",
      headers: { "X-Telegram-Init-Data": initData },
      keepalive: true,
    }).catch(() => {});
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="wheel-launch-title"
      aria-describedby="wheel-launch-description"
      className="fixed inset-0 m-auto max-h-[85dvh] w-11/12 max-w-md overflow-y-auto rounded-3xl border border-club-line bg-club-surface p-6 text-club-text backdrop:bg-black/75"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id="wheel-launch-title" className="font-display text-2xl font-semibold">Колесо удачи уже в приложении!</h2>
      <div id="wheel-launch-description" className="mt-4 space-y-3 text-sm leading-relaxed text-club-muted">
        <p>Спасибо, что вы с нами! За каждые три новых достижения вы получаете один спин и шанс выиграть клубный приз.</p>
        <p>Достижения, заработанные до запуска, тоже засчитываются. Спины за них будут начисляться автоматически, до трёх в неделю, пока вы не получите все заработанные.</p>
      </div>
      <PrimaryButton className="mt-5" type="button" onClick={dismiss}>Понятно</PrimaryButton>
    </dialog>
  );
}
