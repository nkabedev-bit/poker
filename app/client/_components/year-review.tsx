"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { PrimaryButton } from "./ui";

// The server checks the current club session. Never put a nickname or a player ID in a link.
export function YearReview({ initData }: { initData: string }) {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/club-year-2026/me?edition=all&check=1", {
      method: "POST",
      headers: initData ? { "X-Telegram-Init-Data": initData } : {},
      credentials: initData ? "omit" : "same-origin",
      cache: "no-store",
      signal,
    }).then((response) => {
      if (!signal.aborted) setAvailable(response.status === 204);
    }).catch(() => {
      if (!signal.aborted) setAvailable(false);
    });
    return () => controller.abort();
  }, [initData]);

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  if (!available) return null;
  return (
    <>
      <PrimaryButton type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Смотреть мои итоги 2026 года
      </PrimaryButton>
      {open && (
        <dialog
          aria-label="Итоги 2026 года"
          className="fixed inset-0 m-auto h-dvh max-h-dvh w-full max-w-[500px] bg-[#0b090b] p-0 text-white backdrop:bg-black/85"
          ref={dialog}
          onClose={() => setOpen(false)}
        >
          <div className="flex h-full flex-col pt-[env(safe-area-inset-top)]">
            <button type="button" className="flex min-h-11 items-center gap-2 self-end px-4 text-sm" onClick={() => dialog.current?.close()}>
              Закрыть <X size={18} aria-hidden />
            </button>
            <iframe title="Твой год за столом" className="min-h-0 w-full flex-1 border-0" src="/club-year-2026?edition=all" />
          </div>
        </dialog>
      )}
    </>
  );
}
