"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { getTelegramWebApp, useTMA } from "../layout";
import { MoreTabs } from "../more-tabs";
import { ScreenHeader } from "../ui";
import type { TmaRole } from "@/lib/tma/roles";

type ScheduleDay = {
  index: number;
  full: string;
  short: string;
  date: string;
  isoDate: string;
  eventTitles: string[];
};

type ScheduleRow = {
  telegramId: number;
  name: string;
  role: TmaRole;
  status: "answered" | "withdrawn" | "pending" | "unknown";
  selectedDays: number[];
};

type ScheduleResponse = {
  weekOf: string;
  currentWeekOf: string;
  prevWeekOf?: string;
  nextWeekOf?: string;
  datesRange: string;
  days: ScheduleDay[];
  rows: ScheduleRow[];
  answeredCount: number;
  totalCount: number;
  viewer: {
    telegramId: number | null;
    role: TmaRole;
    canEdit: boolean;
  };
};

function shiftWeekMonday(weekOf: string, deltaWeeks: number): string {
  const date = new Date(`${weekOf}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaWeeks * 7);
  return date.toISOString().slice(0, 10);
}

export default function TMASchedulePage() {
  const { initData, role } = useTMA();
  const [selectedWeekOf, setSelectedWeekOf] = useState<string | null>(null);
  const [data, setData] = useState<ScheduleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"table" | "days">("table");
  const requestSeqRef = useRef(0);

  const loadSchedule = useCallback(
    async (weekOf: string | null, opts: { silent?: boolean } = {}) => {
      const seq = ++requestSeqRef.current;
      if (opts.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const query = weekOf ? `?weekOf=${encodeURIComponent(weekOf)}` : "";
        const res = await fetch(`/api/tma/schedule${query}`, {
          headers: { "X-Telegram-Init-Data": initData },
          cache: "no-store",
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(payload?.error || "Не удалось загрузить график");
        }
        const payload = (await res.json()) as ScheduleResponse;
        if (seq !== requestSeqRef.current) return;
        setData(payload);
        setSelectedWeekOf(payload.weekOf);
      } catch (err: unknown) {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : "Не удалось загрузить график");
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [initData],
  );

  useEffect(() => {
    void loadSchedule(selectedWeekOf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initData]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && selectedWeekOf) {
        void loadSchedule(selectedWeekOf, { silent: true });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [loadSchedule, selectedWeekOf]);

  const handleChangeWeek = (nextWeekOf: string) => {
    setSelectedWeekOf(nextWeekOf);
    void loadSchedule(nextWeekOf);
  };

  const handleToggleDay = async (dayIndex: number) => {
    if (!data || !data.viewer.canEdit || data.viewer.telegramId === null || saving) return;

    const myId = data.viewer.telegramId;
    const currentRow = data.rows.find((row) => row.telegramId === myId);
    const currentDays = currentRow?.selectedDays ?? [];
    const exists = currentDays.includes(dayIndex);
    const nextDays = exists
      ? currentDays.filter((item) => item !== dayIndex)
      : [...currentDays, dayIndex].sort((a, b) => a - b);

    getTelegramWebApp()?.HapticFeedback.impactOccurred("light");

    const previous = data;
    const optimisticRows: ScheduleRow[] = data.rows.map((row) =>
      row.telegramId === myId
        ? {
            ...row,
            selectedDays: nextDays,
            status: nextDays.length > 0 ? "answered" : "withdrawn",
          }
        : row,
    );
    const optimisticAnswered = optimisticRows.filter((row) => row.status !== "pending").length;
    setData({ ...data, rows: optimisticRows, answeredCount: optimisticAnswered });
    setSaving(true);
    setError(null);

    try {
      const res = await fetch("/api/tma/schedule", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Init-Data": initData,
        },
        body: JSON.stringify({ weekOf: data.weekOf, selectedDays: nextDays }),
      });

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "Не удалось сохранить");
      }

      const updated = (await res.json()) as ScheduleResponse;
      setData(updated);
    } catch (err: unknown) {
      setData(previous);
      const message = err instanceof Error ? err.message : "Не удалось сохранить";
      setError(message);
      getTelegramWebApp()?.HapticFeedback.notificationOccurred("error");
      getTelegramWebApp()?.showAlert(message);
    } finally {
      setSaving(false);
    }
  };

  const myRow =
    data && data.viewer.telegramId !== null
      ? data.rows.find((row) => row.telegramId === data.viewer.telegramId) ?? null
      : null;
  const unansweredRows = data ? data.rows.filter((row) => row.status === "pending") : [];

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-3">
      {role === "floor" ? <MoreTabs current="schedule" /> : null}

      <ScreenHeader
        actions={
          data ? (
            <button
              aria-label="Обновить график"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[var(--tma-surface)] text-[var(--tma-hint)]"
              disabled={refreshing}
              type="button"
              onClick={() => void loadSchedule(data.weekOf, { silent: true })}
            >
              <RefreshCw className={refreshing ? "animate-spin" : ""} size={16} />
            </button>
          ) : null
        }
        title={
          <div>
            <div>График стаффа</div>
            <div className="text-xs font-normal text-[var(--tma-hint)]">
              {data
                ? `${data.days.length === 5 ? "Ср–Вс" : data.datesRange} · ответили ${data.answeredCount} из ${data.totalCount}`
                : "График смен"}
            </div>
          </div>
        }
      />

      {/* Week navigation */}
      {data ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[var(--tma-surface)] px-2 py-1.5">
          <button
            aria-label="Предыдущая неделя"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--tma-surface-2)] text-[var(--tma-text)]"
            type="button"
            onClick={() => handleChangeWeek(data.prevWeekOf ?? shiftWeekMonday(data.weekOf, -1))}
          >
            <ChevronLeft size={18} />
          </button>

          <div className="flex flex-col items-center">
            <span className="text-sm font-semibold">{data.datesRange}</span>
            {data.weekOf !== data.currentWeekOf ? (
              <button
                className="text-[11px] font-medium text-[var(--tma-link)]"
                type="button"
                onClick={() => handleChangeWeek(data.currentWeekOf)}
              >
                Вернуться к текущей неделе
              </button>
            ) : (
              <span className="text-[11px] text-[var(--tma-hint)]">Текущая неделя</span>
            )}
          </div>

          <button
            aria-label="Следующая неделя"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--tma-surface-2)] text-[var(--tma-text)]"
            type="button"
            onClick={() => handleChangeWeek(data.nextWeekOf ?? shiftWeekMonday(data.weekOf, 1))}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-xl border border-[var(--tma-danger)]/50 bg-[var(--tma-danger)]/15 px-3 py-2.5 text-xs text-[var(--tma-danger-text)]">
          {error}
        </div>
      ) : null}

      {loading && !data ? (
        <div className="tma-empty">Загрузка графика…</div>
      ) : data ? (
        <>
          {/* My days quick strip */}
          {data.viewer.canEdit && myRow ? (
            <section className="rounded-xl border border-white/10 bg-[var(--tma-surface)] p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--tma-text)]">Мои дни · {myRow.name}</span>
                <span className="text-[var(--tma-hint)]">
                  {saving
                    ? "Сохраняю…"
                    : myRow.status === "pending"
                      ? "не отмечено"
                      : `выбрано: ${myRow.selectedDays.length}`}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {data.days.map((day) => {
                  const isAvailable = myRow.selectedDays.includes(day.index);
                  return (
                    <button
                      key={day.index}
                      aria-pressed={isAvailable}
                      className={
                        isAvailable
                          ? "flex flex-col items-center rounded-lg border border-[#3ecf6a]/50 bg-[#3ecf6a]/15 px-1 py-2 text-[#3ecf6a] transition active:scale-95"
                          : "flex flex-col items-center rounded-lg border border-white/10 bg-[var(--tma-surface-2)] px-1 py-2 text-[var(--tma-hint)] transition active:scale-95"
                      }
                      disabled={saving}
                      type="button"
                      onClick={() => void handleToggleDay(day.index)}
                    >
                      <span className="text-xs font-bold">{day.short}</span>
                      <span className="text-[11px] opacity-80">{day.date.slice(0, 2)}</span>
                      <span className="mt-0.5 text-xs font-bold">{isAvailable ? "✓" : "—"}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-[var(--tma-hint)]">
                Ответы из опроса в боте уже здесь. Нажмите на день, чтобы переключить «Могу / Не могу».
              </p>
            </section>
          ) : data.viewer.telegramId === null ? (
            <div className="rounded-xl border border-white/10 bg-[var(--tma-surface)] px-3 py-2 text-xs text-[var(--tma-hint)]">
              Вход через браузер: показан общий график. Чтобы менять свои дни, откройте админку в Telegram.
            </div>
          ) : null}

          {/* All staff view header + toggle */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--tma-hint)]">
              Весь стафф
            </span>
            <div className="inline-flex rounded-lg border border-white/10 bg-[var(--tma-surface)] p-0.5 text-xs font-semibold">
              <button
                className={
                  viewMode === "table"
                    ? "rounded-md bg-[var(--tma-surface-2)] px-2.5 py-1 text-[var(--tma-text)]"
                    : "rounded-md px-2.5 py-1 text-[var(--tma-hint)]"
                }
                type="button"
                onClick={() => setViewMode("table")}
              >
                Таблица
              </button>
              <button
                className={
                  viewMode === "days"
                    ? "rounded-md bg-[var(--tma-surface-2)] px-2.5 py-1 text-[var(--tma-text)]"
                    : "rounded-md px-2.5 py-1 text-[var(--tma-hint)]"
                }
                type="button"
                onClick={() => setViewMode("days")}
              >
                По дням
              </button>
            </div>
          </div>

          {viewMode === "table" ? (
            <div className="overflow-x-auto rounded-xl border border-white/10 bg-[var(--tma-surface)]">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-[var(--tma-hint)]">
                    <th className="px-3 py-2 text-left font-medium">Сотрудник</th>
                    {data.days.map((day) => (
                      <th key={day.index} className="px-1.5 py-2 text-center font-medium">
                        <div>{day.short}</div>
                        <div className="text-[10px] font-normal">{day.date.slice(0, 2)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => {
                    const isMe = data.viewer.telegramId === row.telegramId;
                    return (
                      <tr
                        key={row.telegramId}
                        className={`border-b border-white/10 last:border-0 ${
                          isMe ? "bg-[#2472c8]/15" : ""
                        }`}
                      >
                        <td className="whitespace-nowrap px-3 py-2">
                          <span className={isMe ? "font-semibold text-[var(--tma-accent-soft)]" : "font-medium"}>
                            {row.name}
                          </span>
                          {isMe ? (
                            <span className="ml-1 text-[10px] text-[var(--tma-link)]">вы</span>
                          ) : null}
                        </td>
                        {data.days.map((day) => {
                          if (row.status === "pending") {
                            return (
                              <td key={day.index} className="px-1 py-1.5 text-center">
                                <span className="inline-block h-6 w-6 rounded-md bg-[var(--tma-surface-2)] leading-6 text-[var(--tma-hint)]">
                                  ·
                                </span>
                              </td>
                            );
                          }
                          if (row.status === "unknown") {
                            return (
                              <td key={day.index} className="px-1 py-1.5 text-center">
                                <span className="inline-block h-6 w-6 rounded-md bg-[var(--tma-surface-2)] leading-6 text-[var(--tma-hint)]">
                                  ?
                                </span>
                              </td>
                            );
                          }
                          const yes = row.selectedDays.includes(day.index);
                          return (
                            <td key={day.index} className="px-1 py-1.5 text-center">
                              {yes ? (
                                <span className="inline-block h-6 w-6 rounded-md border border-[#3ecf6a]/45 bg-[#3ecf6a]/15 font-bold leading-6 text-[#3ecf6a]">
                                  ✓
                                </span>
                              ) : (
                                <span className="inline-block h-6 w-6 rounded-md border border-[#ff8080]/25 bg-[#b83434]/15 leading-6 text-[#ff8080]/80">
                                  —
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  <tr className="bg-white/[0.03] font-semibold">
                    <td className="px-3 py-2 text-[var(--tma-hint)]">Итого могут</td>
                    {data.days.map((day) => {
                      const count = data.rows.filter(
                        (row) => row.status === "answered" && row.selectedDays.includes(day.index),
                      ).length;
                      return (
                        <td key={day.index} className="px-1 py-2 text-center text-[#3ecf6a]">
                          {count}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {data.days.map((day) => {
                const available = data.rows.filter(
                  (row) => row.status === "answered" && row.selectedDays.includes(day.index),
                );
                const unavailable = data.rows.filter(
                  (row) =>
                    (row.status === "answered" || row.status === "withdrawn") &&
                    !row.selectedDays.includes(day.index),
                );
                return (
                  <div
                    key={day.index}
                    className="rounded-xl border border-white/10 bg-[var(--tma-surface)] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">
                          {day.full}, {day.date}
                        </div>
                        {day.eventTitles.length > 0 ? (
                          <div className="truncate text-xs text-[var(--tma-hint)]">
                            {day.eventTitles.join(" · ")}
                          </div>
                        ) : null}
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-[#3ecf6a]">
                        {available.length} чел.
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {available.length > 0 ? (
                        available.map((row) => (
                          <span
                            key={row.telegramId}
                            className="rounded-md border border-[#3ecf6a]/45 bg-[#3ecf6a]/15 px-2 py-0.5 text-xs font-medium text-[#3ecf6a]"
                          >
                            {row.name}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-[var(--tma-hint)]">Пока никто не отметился</span>
                      )}
                    </div>

                    {unavailable.length > 0 ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
                        <span className="text-[11px] text-[var(--tma-hint)]">Не могут:</span>
                        {unavailable.map((row) => (
                          <span
                            key={row.telegramId}
                            className="rounded-md bg-[var(--tma-surface-2)] px-2 py-0.5 text-[11px] text-[var(--tma-hint)]"
                          >
                            {row.name}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {/* Unanswered block */}
          {unansweredRows.length > 0 ? (
            <div className="rounded-xl border border-white/10 bg-[var(--tma-surface)] px-3 py-2.5 text-xs">
              <span className="font-semibold text-[var(--tma-amber)]">
                Ещё не отметились ({unansweredRows.length}):{" "}
              </span>
              <span className="text-[var(--tma-hint)]">
                {unansweredRows.map((row) => row.name).join(", ")}
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-[#3ecf6a]/30 bg-[#3ecf6a]/10 px-3 py-2 text-xs font-medium text-[#3ecf6a]">
              Все сотрудники отметились на эту неделю ✓
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
