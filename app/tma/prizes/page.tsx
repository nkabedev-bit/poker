"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { physicalPrizeOrder, prizeTitles, type PrizeWin } from "@/lib/battle-pass/physical-prizes";
import { timeoutSignal } from "@/lib/timeout-signal";
import { useTMA } from "../layout";
import { MoreTabs } from "../more-tabs";
import { ScreenHeader, SectionLabel } from "../ui";

const wonAt = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
});

export default function PrizesPage() {
  const { canManagePrizes, initData } = useTMA();
  const [wins, setWins] = useState<PrizeWin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const writing = useRef(false);
  const revision = useRef(0);

  const reload = useCallback(async () => {
    if (!canManagePrizes || writing.current) return;
    const current = ++revision.current;
    try {
      const response = await fetch("/api/tma/prizes", {
        headers: { "X-Telegram-Init-Data": initData }, cache: "no-store", signal: timeoutSignal(15000),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (current === revision.current) {
        setWins(data.wins);
        setError(null);
      }
    } catch {
      if (current === revision.current) setError("Не удалось загрузить призы.");
    }
  }, [canManagePrizes, initData]);

  useEffect(() => {
    if (!canManagePrizes) return;
    const refresh = () => { if (!document.hidden) void reload(); };
    const timer = window.setTimeout(refresh, 0);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [canManagePrizes, reload]);

  async function mark(id: string, issued: boolean) {
    if (writing.current) return;
    writing.current = true;
    ++revision.current;
    setSaving(id);
    setError(null);
    try {
      const response = await fetch("/api/tma/prizes", {
        method: "PATCH",
        headers: { "X-Telegram-Init-Data": initData, "Content-Type": "application/json" },
        body: JSON.stringify({ id, issued }), signal: timeoutSignal(15000),
      });
      if (!response.ok) throw new Error();
      const saved = await response.json();
      setWins((rows) => rows?.map((row) => row.id === id ? { ...row, issued_at: saved.issued_at } : row) ?? null);
    } catch {
      setError("Не удалось подтвердить отметку. Обновите список.");
    } finally {
      writing.current = false;
      setSaving(null);
    }
  }

  if (!canManagePrizes) return <div className="tma-empty">Нет доступа к выдаче призов</div>;
  const pending = wins?.filter((win) => !win.issued_at) ?? [];
  const issued = wins?.filter((win) => win.issued_at) ?? [];
  return (
    <div className="tma-screen">
      <ScreenHeader title="Ещё" />
      <MoreTabs current="prizes" />
      {error && (
        <div className="tma-card" role="alert">
          {error}
          <button type="button" className="tma-btn" onClick={() => void reload()}>Обновить</button>
        </div>
      )}
      {!wins && !error && <div className="tma-empty">Загрузка…</div>}
      {wins && (
        <>
          <h2 className="tma-prizes-title">К выдаче · {pending.length}</h2>
          {pending.length ? <PrizeGroups rows={pending} saving={saving} mark={mark} /> : <div className="tma-empty">Все призы выданы</div>}
          <details className="tma-issued">
            <summary>Выдано · {issued.length} <ChevronDown size={20} aria-hidden /></summary>
            {issued.length ? <PrizeGroups rows={issued} saving={saving} mark={mark} /> : <div className="tma-empty">Выданных призов пока нет</div>}
          </details>
        </>
      )}
    </div>
  );
}

function PrizeGroups({ rows, saving, mark }: {
  rows: PrizeWin[];
  saving: string | null;
  mark: (id: string, issued: boolean) => Promise<void>;
}) {
  return physicalPrizeOrder.map((prize) => {
    const group = rows.filter((row) => row.prize === prize);
    if (!group.length) return null;
    return (
      <section key={prize} className="tma-list">
        <SectionLabel title={prizeTitles[prize]} meta={group.length} />
        <div className="tma-card tma-card--flush">
          {group.map((row) => {
            const date = wonAt.format(new Date(row.created_at));
            return (
              <label key={row.id} className="tma-row tma-prize">
                <span className="tma-row__body">
                  <span className="tma-prize__name">{row.player_name}</span>
                  <span className="tma-row__sub">{saving === row.id ? "Сохраняем…" : date}</span>
                </span>
                <input
                  type="checkbox"
                  checked={!!row.issued_at}
                  disabled={!!saving}
                  aria-label={`${prizeTitles[prize]} · ${row.player_name} · ${date}`}
                  onChange={(event) => void mark(row.id, event.target.checked)}
                />
              </label>
            );
          })}
        </div>
      </section>
    );
  });
}
