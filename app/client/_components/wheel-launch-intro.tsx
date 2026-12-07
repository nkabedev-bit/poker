"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ludoplateProfileHref, ludoplateWheelAsset } from "@/lib/battle-pass/public";
import { GhostButton, PrimaryButton } from "./ui";

const introUrl = "/api/client-tma/battle-pass/intro";
type Notice = { kind: "launch" } | { kind: "plate"; drawId: string };

export function WheelLaunchIntro({ initData }: { initData: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const acknowledged = useRef(new Set<string>());
  const [notice, setNotice] = useState<Notice | null>(null);
  const router = useRouter();

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let checking = false;

    async function check() {
      if (checking) return;
      checking = true;
      window.clearTimeout(timer);
      try {
        const response = await fetch(introUrl, {
          headers: { "X-Telegram-Init-Data": initData },
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) return;
        const { show, pending, plateDrawId } = await response.json() as {
          show: boolean; pending?: boolean; plateDrawId?: string | null;
        };
        if (controller.signal.aborted) return;

        const next: Notice | null = plateDrawId && !acknowledged.current.has(plateDrawId)
          ? { kind: "plate", drawId: plateDrawId }
          : show && !acknowledged.current.has("launch") ? { kind: "launch" } : null;
        if (next) setNotice((current) => current ?? next);
        if (pending) timer = window.setTimeout(() => void check(), 30_000);
      } catch {
        // The next app entry can retry a notice when connectivity returns.
      } finally {
        checking = false;
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [initData]);

  useEffect(() => {
    const popup = dialog.current;
    if (!popup) return;
    if (notice && !popup.open) popup.showModal();
    if (!notice && popup.open) popup.close();
  }, [notice]);

  function dismiss() {
    if (!notice) return;
    const plateDrawId = notice.kind === "plate" ? notice.drawId : null;
    acknowledged.current.add(plateDrawId ?? "launch");
    setNotice(null);
    void fetch(introUrl, {
      method: "POST",
      headers: {
        "X-Telegram-Init-Data": initData,
        ...(plateDrawId ? { "Content-Type": "application/json" } : {}),
      },
      ...(plateDrawId ? { body: JSON.stringify({ plateDrawId }) } : {}),
      keepalive: true,
    }).catch(() => {});
  }

  const plateWon = notice?.kind === "plate";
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
      {plateWon ? (
        <>
          <Image alt="" className="mx-auto mb-4" src={ludoplateWheelAsset} width={72} height={72} unoptimized />
          <h2 id="wheel-launch-title" className="text-center font-display text-2xl font-semibold">Вы выиграли Лудоплашку!</h2>
          <p id="wheel-launch-description" className="mt-3 text-center text-sm leading-relaxed text-club-muted">
            Она уже в вашем профиле. Откройте «Мою плашку» и выберите её для экрана в зале.
          </p>
          <div className="mt-5 grid gap-2">
            <PrimaryButton type="button" onClick={() => { dismiss(); router.push(ludoplateProfileHref); }}>
              Моя плашка
            </PrimaryButton>
            <GhostButton type="button" onClick={dismiss}>Понятно</GhostButton>
          </div>
        </>
      ) : (
        <>
          <h2 id="wheel-launch-title" className="font-display text-2xl font-semibold">Колесо удачи уже в приложении!</h2>
          <div id="wheel-launch-description" className="mt-4 space-y-3 text-sm leading-relaxed text-club-muted">
            <p>Спасибо, что вы с нами! За каждые три новых достижения вы получаете один спин и шанс выиграть клубный приз.</p>
            <p>Достижения, заработанные до запуска, тоже засчитываются. Спины за них будут начисляться автоматически, до трёх в неделю, пока вы не получите все заработанные.</p>
          </div>
          <PrimaryButton className="mt-5" type="button" onClick={dismiss}>Понятно</PrimaryButton>
        </>
      )}
    </dialog>
  );
}
