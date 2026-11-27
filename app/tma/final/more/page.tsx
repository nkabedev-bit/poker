"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, FileSpreadsheet, Monitor, RotateCcw, Save } from "lucide-react";
import {
  FINAL_SCREEN_SEATS,
  toSetupAction,
  toSetupForm,
  type FinalSetupForm,
} from "@/lib/final-board/setup-form";
import { timeoutSignal } from "@/lib/timeout-signal";
import { useTMA } from "../../layout";
import { deskConfirm, useFinalDesk } from "../../final-desk";
import { ScreenHeader, SectionLabel } from "../../ui";

function Field({ children, hint, title }: { children: React.ReactNode; hint?: string; title: string }) {
  return (
    <label className="tma-field">
      <span className="tma-field__label">{title}</span>
      {children}
      {hint ? <span className="tma-hint text-xs">{hint}</span> : null}
    </label>
  );
}

/**
 * The final's settings and everything around the game: its screens, its two tabs in
 * the club's spreadsheets, a fresh start, and the way back to the evening's own desk.
 */
export default function FinalMorePage() {
  const { initData } = useTMA();
  const { busy, record, send } = useFinalDesk();
  // What was typed and not saved yet; until then the form shows the board as it is.
  const [draft, setDraft] = useState<FinalSetupForm | null>(null);
  const [sheetsNote, setSheetsNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);

  if (!record) return <div className="tma-empty">Загрузка…</div>;

  const form = draft ?? toSetupForm(record.state);
  const edit = (patch: Partial<FinalSetupForm>) => setDraft({ ...form, ...patch });
  const typedPlayers = form.playersText.split("\n").filter((line) => line.trim()).length;

  const save = async () => {
    if (await send(toSetupAction(form))) setDraft(null);
  };

  const writeSheets = async () => {
    setWriting(true);
    setSheetsNote("Записываю…");

    try {
      const response = await fetch("/api/final-board/sheets", {
        headers: { "X-Telegram-Init-Data": initData },
        method: "POST",
        signal: timeoutSignal(30_000),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        errors?: string[];
        sheetName?: string;
        written?: string[];
      };

      if (!response.ok) setSheetsNote(body.error ?? "Не удалось записать таблицы");
      else if (body.errors?.length) setSheetsNote(body.errors.join("\n"));
      else if (!body.written?.length) setSheetsNote("Google-таблицы не подключены на сервере");
      else setSheetsNote(`Записано в «Покер вылеты» и «Покер финансы», лист «${body.sheetName}»`);
    } catch {
      setSheetsNote("Нет связи с сервером. Нажмите ещё раз.");
    } finally {
      setWriting(false);
    }
  };

  return (
    <div className="tma-screen">
      <ScreenHeader title="Ещё" />

      <Link className="tma-btn" href="/tma/players">
        <ArrowLeft size={18} /> К пульту стола (сайд ивент)
      </Link>

      <SectionLabel title="Экран" />
      <a className="tma-btn" href={`/final/${record.publicToken}`} rel="noreferrer" target="_blank">
        <Monitor size={18} /> Открыть экран финала
      </a>

      <SectionLabel title="Таблицы" />
      <div className="tma-card">
        <p className="tma-hint">
          Лист финала в «Покер вылеты» и «Покер финансы» создаётся при старте и обновляется после
          каждого вылета, аддона и оплаты.
        </p>
        <button className="tma-btn tma-btn--inset" disabled={writing} type="button" onClick={() => void writeSheets()}>
          <FileSpreadsheet size={18} /> Записать в таблицы
        </button>
        {sheetsNote ? <p className="tma-hint whitespace-pre-line">{sheetsNote}</p> : null}
      </div>

      <SectionLabel title="Настройки финала" />
      <div className="tma-card">
        <Field title="Подзаголовок на экране">
          <input value={form.title} onChange={(event) => edit({ title: event.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field title="Стартовый стек">
            <input
              inputMode="numeric"
              placeholder="30000"
              value={form.startingStack}
              onChange={(event) => edit({ startingStack: event.target.value })}
            />
          </Field>
          <Field title="Фишек за аддон">
            <input
              inputMode="numeric"
              placeholder="20000"
              value={form.addonStack}
              onChange={(event) => edit({ addonStack: event.target.value })}
            />
          </Field>
        </div>
        <Field hint="Вход бесплатный — это единственная оплата" title="Цена аддона, ₽">
          <input
            inputMode="numeric"
            placeholder="1000"
            value={form.addonPrice}
            onChange={(event) => edit({ addonPrice: event.target.value })}
          />
        </Field>
        <Field
          hint={
            typedPlayers > FINAL_SCREEN_SEATS
              ? `На экране помещается ${FINAL_SCREEN_SEATS} игроков`
              : "По одному в строке, в порядке мест за столом"
          }
          title="Игроки"
        >
          <textarea
            rows={10}
            value={form.playersText}
            onChange={(event) => edit({ playersText: event.target.value })}
          />
        </Field>
        <Field hint="Уровень в строке: «100/200 20» — блайнды и минуты, или «перерыв 10»" title="Структура блайндов">
          <textarea
            className="font-mono"
            placeholder={"100/200 20\n200/400 20\nперерыв 10\n300/600 20"}
            rows={12}
            value={form.levelsText}
            onChange={(event) => edit({ levelsText: event.target.value })}
          />
        </Field>
        <button className="tma-btn tma-btn--primary tma-btn--big" disabled={busy || !draft} type="button" onClick={() => void save()}>
          <Save size={18} /> {draft ? "Сохранить" : "Сохранено"}
        </button>
        {draft ? (
          <button className="tma-btn tma-btn--ghost" type="button" onClick={() => setDraft(null)}>
            Вернуть как было
          </button>
        ) : null}
      </div>

      <button
        className="tma-btn tma-btn--danger-soft mt-2"
        disabled={busy}
        type="button"
        onClick={async () => {
          if (await deskConfirm("Сбросить таймер, все вылеты, аддоны и оплаты? Игроки и структура останутся.")) {
            await send({ type: "reset" });
          }
        }}
      >
        <RotateCcw size={18} /> Сбросить к началу
      </button>
    </div>
  );
}
