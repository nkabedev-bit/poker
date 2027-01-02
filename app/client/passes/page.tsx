"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Clock, Ticket, TriangleAlert } from "lucide-react";
import { useClientTMA } from "../layout";
import { GhostLink, LoadingScreen, PageHeading, SectionHeader } from "../_components/ui";
import { CountUp } from "../_components/count-up";
import { formatEventDateParts } from "@/lib/events/types";
import { describeFreeEntries } from "@/lib/free-entries/command";
import { formatPassDate, MAX_NEW_PASSES } from "@/lib/free-entries/passes";

/** A pass written down for a game the player signed up for and has not played yet. */
type PassHold = { eventId: string; startsAt: string; title: string };

type NewPassItem = { expiresAt: string; grantedAt: string; id: string };

type FreeEntries = {
  discountHeldFor: PassHold[];
  discounts: number;
  heldFor: PassHold[];
  legacy: number;
  legacyExpiresAt: string | null;
  newCount: number;
  newLimit: number;
  newPasses: NewPassItem[];
  regular: number;
};

const EMPTY_FREE_ENTRIES: FreeEntries = {
  discountHeldFor: [],
  discounts: 0,
  heldFor: [],
  legacy: 0,
  legacyExpiresAt: null,
  newCount: 0,
  newLimit: MAX_NEW_PASSES,
  newPasses: [],
  regular: 0,
};

function groupPassesByDate(passes: NewPassItem[]): Array<{ count: number; dateLabel: string; expiresAt: string }> {
  const groups = new Map<string, { count: number; dateLabel: string; expiresAt: string }>();
  for (const pass of passes) {
    const dateLabel = formatPassDate(pass.expiresAt);
    const existing = groups.get(dateLabel);
    if (existing) {
      existing.count += 1;
    } else {
      groups.set(dateLabel, { count: 1, dateLabel, expiresAt: pass.expiresAt });
    }
  }
  return Array.from(groups.values());
}

export default function ClientPassesPage() {
  const { initData } = useClientTMA();
  const [freeEntries, setFreeEntries] = useState<FreeEntries>(EMPTY_FREE_ENTRIES);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/client-tma/me", {
        headers: { "X-Telegram-Init-Data": initData },
      });

      if (res.ok) {
        const data = await res.json();
        const fe = data.freeEntries ?? {};
        setFreeEntries({
          discountHeldFor: Array.isArray(fe.discountHeldFor) ? fe.discountHeldFor : [],
          discounts: Number(fe.discounts ?? 0),
          heldFor: Array.isArray(fe.heldFor) ? fe.heldFor : [],
          legacy: Number(fe.legacy ?? 0),
          legacyExpiresAt: typeof fe.legacyExpiresAt === "string" ? fe.legacyExpiresAt : null,
          newCount: Number(fe.newCount ?? 0),
          newLimit: Number(fe.newLimit ?? MAX_NEW_PASSES),
          newPasses: Array.isArray(fe.newPasses) ? fe.newPasses : [],
          regular: Number(fe.regular ?? 0),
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
  const groupedNewPasses = groupPassesByDate(freeEntries.newPasses);

  return (
    // On a computer the stubs and the passes held for games share a row, and what
    // follows spans the width.
    <div className="client-stagger flex flex-col gap-6 pt-1 md:pt-0 desk:grid desk:grid-cols-3 desk:items-start desk:gap-x-4 desk:gap-y-8">
      <div className="desk:col-span-3">
        <PageHeading title="Проходки и скидки" />
      </div>

      <div className={`flex flex-col gap-3 ${held.length > 0 ? "desk:col-span-2" : "desk:col-span-3"}`}>
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 desk:gap-4">
          {freeEntries.legacy > 0 ? (
            <PassStub
              accent
              count={freeEntries.legacy}
              subtitle={
                freeEntries.legacyExpiresAt
                  ? `До ${formatPassDate(freeEntries.legacyExpiresAt)} · первыми`
                  : "До 01.03.2027 · первыми"
              }
              title="Старые проходки"
            />
          ) : null}
          <PassStub
            count={freeEntries.newCount}
            limit={freeEntries.newLimit}
            subtitle="Срок 1 месяц"
            title="Новые проходки"
          />
          <PassStub count={freeEntries.discounts} title="Скидки 50%" />
        </div>

        {groupedNewPasses.length > 0 ? (
          <section className="flex flex-col gap-2">
            <SectionHeader title="Сроки действия новых проходок" />
            <div className="flex flex-col gap-2 rounded-[18px] border border-club-line bg-club-surface p-3.5">
              {groupedNewPasses.map((group) => (
                <div
                  key={group.dateLabel}
                  className="flex items-center justify-between gap-3 rounded-[12px] bg-club-raised/60 px-3 py-2"
                >
                  <div className="flex items-center gap-2 text-[14px] font-bold">
                    <Clock className="shrink-0 text-club-muted" size={15} />
                    <span>{describeFreeEntries(group.count)}</span>
                  </div>
                  <span className="text-[13px] font-semibold text-club-muted">
                    до {group.dateLabel}
                  </span>
                </div>
              ))}
              {freeEntries.newCount >= freeEntries.newLimit ? (
                <p className="px-1 pt-1 text-[12px] leading-relaxed text-club-muted">
                  Достигнут лимит новых проходок ({freeEntries.newCount}/{freeEntries.newLimit}).
                  При получении ещё одной проходки обновится срок самой ранней.
                </p>
              ) : null}
            </div>
          </section>
        ) : null}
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
          <Step number={2}>Её спишут при посадке на игру — старые проходки (до 1 марта) списываются первыми</Step>
          <Step number={3}>Новые проходки действуют 1 месяц, максимум 5 на аккаунте — при получении сверх лимита обновляется срок самой ранней</Step>
        </div>
        <div className="flex gap-3 rounded-[18px] border border-club-rose/35 bg-club-crimson/10 px-4 py-3.5">
          <TriangleAlert className="mt-px shrink-0 text-club-rose" size={18} />
          <p className="text-[13px] leading-relaxed">
            Проходки и скидки действуют на обычный входной билет. Ре-энтри и аддоны оплачиваются отдельно.
            Нельзя записаться по проходке на турнир, который начнётся после окончания её срока действия.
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
function PassStub({
  accent = false,
  count,
  limit,
  subtitle,
  title,
}: {
  accent?: boolean;
  count: number;
  limit?: number;
  subtitle?: string;
  title: string;
}) {
  const edge = accent ? "border-club-rose/45" : "border-club-line";

  return (
    <div
      className={`relative flex min-h-[150px] flex-1 basis-0 flex-col justify-between overflow-hidden rounded-[20px] border bg-club-surface p-[18px] text-club-text md:min-h-[180px] md:p-6 ${edge}`}
    >
      <span className={`absolute -left-[11px] top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border bg-club-ink ${edge}`} />
      <span className={`absolute -right-[11px] top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border bg-club-ink ${edge}`} />
      <div className="flex items-center justify-between gap-1">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em]">{title}</p>
        <Ticket className={accent ? "shrink-0 text-club-rose" : "shrink-0"} size={18} />
      </div>
      <div className="flex flex-col gap-1">
        <p className="font-display text-[44px] font-semibold leading-none md:text-[48px]">
          <CountUp value={count} />
          {limit != null ? (
            <span className="ml-1 text-[22px] font-medium text-club-muted">/{limit}</span>
          ) : null}
        </p>
        {subtitle ? <p className="text-[11px] font-semibold text-club-muted">{subtitle}</p> : null}
      </div>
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
