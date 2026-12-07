"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Ticket, TriangleAlert } from "lucide-react";
import { useClientTMA } from "../layout";
import { GhostLink, LoadingScreen, PageHeading, SectionHeader } from "../_components/ui";
import { CountUp } from "../_components/count-up";
import { formatEventDateParts } from "@/lib/events/types";

/** A pass written down for a game the player signed up for and has not played yet. */
type PassHold = { eventId: string; startsAt: string; title: string };

type FreeEntries = { heldFor: PassHold[]; regular: number; discounts: number; discountHeldFor: PassHold[] };

export default function ClientPassesPage() {
  const { initData } = useClientTMA();
  const [freeEntries, setFreeEntries] = useState<FreeEntries>({ heldFor: [], regular: 0, discounts: 0, discountHeldFor: [] });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/client-tma/me", {
        headers: { "X-Telegram-Init-Data": initData },
      });

      if (res.ok) {
        const data = await res.json();
        setFreeEntries({
          heldFor: Array.isArray(data.freeEntries?.heldFor) ? data.freeEntries.heldFor : [],
          regular: Number(data.freeEntries?.regular ?? 0),
          discounts: Number(data.freeEntries?.discounts ?? 0),
          discountHeldFor: Array.isArray(data.freeEntries?.discountHeldFor) ? data.freeEntries.discountHeldFor : [],
        });
      }
    } finally {
      setLoading(false);
    }
  }, [initData]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timeout);
  }, [load]);

  if (loading) return <LoadingScreen />;

  const total = freeEntries.regular + freeEntries.discounts;
  const held = [
    ...freeEntries.heldFor.map((hold) => ({ ...hold, label: "Проходка" })),
    ...freeEntries.discountHeldFor.map((hold) => ({ ...hold, label: "Скидка 50%" })),
  ];

  return (
    // On a computer the two stubs and the passes held for games share a row, and what
    // follows spans the width.
    <div className="client-stagger flex flex-col gap-6 pt-1 md:pt-0 desk:grid desk:grid-cols-3 desk:items-start desk:gap-x-4 desk:gap-y-8">
      <div className="desk:col-span-3">
        <PageHeading title="Проходки и скидки" />
      </div>

      <div className={`flex gap-2.5 desk:gap-4 ${held.length > 0 ? "desk:col-span-2" : "desk:col-span-3"}`}>
        <PassStub count={freeEntries.regular} title="Проходки" />
        <PassStub count={freeEntries.discounts} title="Скидки 50%" />
      </div>

      {/* A pass written down for a game is taken out of the count above, and the page
          says where it went — otherwise it would simply look lost. */}
      {held.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <SectionHeader title="Закреплены за записями" />
          {held.map((hold) => {
            const date = formatEventDateParts(hold.startsAt);

            return (
              <Link
                key={hold.eventId}
                className="flex items-center gap-3.5 rounded-[18px] border border-club-line bg-club-surface px-4 py-3.5"
                href={`/client/events/${hold.eventId}`}
              >
                <div className="flex h-[72px] w-[60px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl bg-club-raised">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-club-faint">{date.weekday}</span>
                  <span className="font-display text-[24px] font-semibold leading-none">{date.day}</span>
                  <span className="text-[11px] font-bold text-club-muted">{date.month}</span>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="truncate text-[15px] font-extrabold">{hold.title}</p>
                  <p className="text-[13px] text-club-muted">{hold.label}</p>
                </div>
              </Link>
            );
          })}
          <p className="text-[12px] leading-relaxed text-club-muted">
            Если отмените запись или пропустите игру, проходка или скидка снова станет доступна.
          </p>
        </section>
      ) : null}

      <section className="flex flex-col gap-2.5 desk:col-span-3">
        <SectionHeader title="Как это работает" />
        <div className="flex flex-col gap-3.5 rounded-[20px] border border-club-line bg-club-surface p-4 md:grid md:grid-cols-2 md:gap-6 md:p-5">
          {total === 0 && held.length === 0 ? (
            <Step number={0}>Полученные проходки и скидки появятся здесь.</Step>
          ) : null}
          <Step number={1}>Выберите проходку или скидку при записи на турнир</Step>
          <Step number={2}>Её спишут при посадке на игру</Step>
        </div>
        <div className="flex gap-3 rounded-[18px] border border-club-rose/35 bg-club-crimson/10 px-4 py-3.5">
          <TriangleAlert className="mt-px shrink-0 text-club-rose" size={18} />
          <p className="text-[13px] leading-relaxed">
            Проходки и скидки действуют на обычный входной билет. Ре-энтри и аддоны оплачиваются отдельно.
          </p>
        </div>
      </section>

      <div className="desk:col-span-3 md:w-80">
        <GhostLink href="/client/tournaments">К расписанию турниров</GhostLink>
      </div>
    </div>
  );
}

/** A pass count on a ticket stub: the two notches in its sides are what make it a ticket. */
function PassStub({ count, title }: { count: number; title: string }) {
  const edge = "border-club-line";

  return (
    <div
      className={`relative flex h-[150px] flex-1 basis-0 flex-col justify-between overflow-hidden rounded-[20px] border bg-club-surface p-[18px] text-club-text md:h-[180px] md:p-6 ${edge}`}
    >
      <span className={`absolute -left-[11px] top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border bg-club-ink ${edge}`} />
      <span className={`absolute -right-[11px] top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border bg-club-ink ${edge}`} />
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em]">{title}</p>
        <Ticket size={18} />
      </div>
      <p className="font-display text-[48px] font-semibold leading-none">
        <CountUp value={count} />
      </p>
    </div>
  );
}

/** One numbered line of "how it works". Zero is a note without a number. */
function Step({ children, number }: { children: ReactNode; number: number }) {
  return (
    <div className="flex gap-3.5">
      {number > 0 ? (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-club-raised font-display text-[13px] font-semibold">
          {number}
        </span>
      ) : null}
      <p className="text-[14px] leading-relaxed text-club-muted">{children}</p>
    </div>
  );
}
