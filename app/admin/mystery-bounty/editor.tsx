"use client";

import { Eye, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MysteryCard, MYSTERY_CARD_SECONDS } from "@/components/public/mystery-card";
import { mysteryScreenSchema, prizeChances, type ScreenDeck, type ScreenPrize } from "@/lib/mystery/screen";
import styles from "./editor.module.css";

const formats = {
  bigBlinds: "ББ", points: "Очки рейтинга", pass: "Проходки", other: "Физический приз",
};

function nominal({ amount, kind }: ScreenPrize) {
  if (kind === "pass") return amount === 1 ? "Проходка" : `Проходки ×${amount}`;
  if (kind === "other" || !amount) return "";
  return `${amount} ${kind === "points" ? "PTS" : "ББ"}`;
}

function displayChance(value: number) {
  if (value > 0 && value < 0.01) return "<0,01%";
  return value.toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + "%";
}

type EditorProps = {
  initial: ScreenDeck;
  counts: Record<string, number>;
  active: boolean;
  inPlay: boolean;
  blind: number;
  settingsUrl: string;
  save: (input: ScreenDeck) => Promise<void>;
};

export function DeckEditor({ initial, counts, active, inPlay, blind, settingsUrl, save }: EditorProps) {
  const router = useRouter();
  const [draft, setDraft] = useState<ScreenDeck | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<ScreenPrize | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const { enabled, prizes } = draft ?? initial;
  const chances = prizeChances(prizes, counts);
  const exhausted = !chances.some(Boolean);

  useEffect(() => {
    if (!inPlay || !active) return;
    const refresh = window.setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 15000);
    return () => window.clearInterval(refresh);
  }, [router, inPlay, active]);

  useEffect(() => {
    if (!preview) return;
    dialog.current?.showModal();
    const timer = window.setTimeout(() => dialog.current?.close(), MYSTERY_CARD_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [preview]);

  function change(rows: ScreenPrize[], on = enabled) {
    setDraft({ enabled: on, prizes: rows });
    setMessage("");
  }

  return (
    <form className={`poker-panel ${styles.editor}`} onSubmit={async event => {
      event.preventDefault();
      const parsed = mysteryScreenSchema.safeParse({ enabled, prizes });
      if (!parsed.success && enabled) {
        setMessage("Заполните названия и оставьте хотя бы один приз с положительным весом и ненулевым лимитом.");
        return;
      }
      setBusy(true);
      try {
        // An unfinished row must never prevent a return to the physical deck.
        await save(parsed.success ? parsed.data : { ...initial, enabled: false });
        setDraft(null);
        setMessage(parsed.success ? "Настройки сохранены" : "Выбрана физическая колода. Сохранён прежний список призов.");
      } catch {
        setMessage("Не удалось сохранить. Проверьте подключение и выбранный турнир.");
      } finally {
        setBusy(false);
      }
    }}>
      <div className={styles.heading}>
        <h2>Mystery Bounty</h2>
        <span role="status">{message || (draft && "Есть несохранённые изменения")}</span>
        <button className="gold-button" type="submit" disabled={busy || !draft}>{busy ? "Сохраняем…" : "Сохранить"}</button>
      </div>
      <label className={styles.toggle}>
        <input type="checkbox" role="switch" checked={enabled} disabled={busy}
          aria-label="Разыгрывать призы на экране" onChange={event => change(prizes, event.target.checked)} />
        <span>
          <strong>Разыгрывать призы на экране</strong>
          <span>{enabled
            ? "После подтверждения вылета на экране откроется карта для каждого, кто выбил игрока."
            : "Игрок тянет карту из физической колоды. Дилер отмечает приз вручную."}</span>
        </span>
      </label>
      {!active && <p>Сейчас выбран другой режим. Для розыгрыша выберите Mystery Bounty в <a href={settingsUrl}>настройках турнира</a>.</p>}

      <div className={styles.subheading}>
        <h3>Призы</h3>
        <button type="button" className="gold-outline-button" disabled={!enabled || busy || prizes.length >= 32}
          onClick={() => change([...prizes, {
            id: crypto.randomUUID(), kind: "other", label: "", amount: 1, weight: 1, limit: null,
          }])}><Plus size={16}/>Добавить приз</button>
      </div>
      <p>Шанс зависит от веса среди доступных призов. Лимит действует один турнир. Пустое поле снимает ограничение, ноль исключает приз из розыгрыша.</p>
      <fieldset disabled={busy || !enabled} className={styles.rows}>
        <div className={styles.columns} aria-hidden>
          <span>Название на карте</span><span>Формат выдачи</span><span>Номинал</span>
          <span>Вес</span><span>Лимит</span><span>Выпало</span><span>Шанс</span>
        </div>
        {prizes.map((row, i) => {
          function patch(fields: Partial<ScreenPrize>) {
            const next = { ...row, ...fields };
            if (("amount" in fields || "kind" in fields) && (!row.label || row.label === nominal(row))) {
              next.label = nominal(next);
            }
            change(prizes.map(p => p === row ? next : p));
          }
          return <div key={row.id} className={styles.row}>
            <label><span>Название на карте</span>
              <input required autoFocus={!row.label} maxLength={40} placeholder="Например, худи" value={row.label} onChange={e => patch({ label: e.target.value })} />
            </label>
            <label><span>Формат выдачи</span>
              <select value={row.kind} onChange={e => patch({ kind: e.target.value as ScreenPrize["kind"], amount: 1 })}>
                {Object.entries(formats).map(([k, title]) => <option value={k} key={k}>{title}</option>)}
              </select>
            </label>
            <label><span>Номинал</span>
              <input type="number" disabled={row.kind === "other"} required min={1} max={10000}
                placeholder={row.kind === "other" ? "—" : ""} value={row.kind === "other" ? "" : row.amount || ""}
                onChange={e => patch({ amount: Number(e.target.value) })} />
            </label>
            <label><span>Вес</span>
              <input type="number" min={0} max={10000} required value={row.weight} onChange={e => patch({ weight: Number(e.target.value) })} />
            </label>
            <label><span>Лимит</span>
              <input type="number" min={0} max={10000} placeholder="∞" value={row.limit ?? ""}
                onChange={e => patch({ limit: e.target.value === "" ? null : Number(e.target.value) })} />
            </label>
            <span className={styles.count}><span>Выпало</span>{counts[row.id] ?? 0}</span>
            <strong className={styles.chance}><span>Шанс</span>{displayChance(chances[i])}</strong>
            <div className={styles.actions}>
              <button type="button" title="Предпросмотр без выдачи приза" aria-label={`Предпросмотр ${row.label}`}
                disabled={!row.label.trim() || !row.amount} onClick={() => setPreview(row)}><Eye size={18}/></button>
              <button type="button" title="Удалить" aria-label={`Удалить ${row.label}`}
                onClick={() => change(prizes.filter(p => p !== row))}><Trash2 size={17}/></button>
            </div>
          </div>;
        })}
      </fieldset>
      {enabled && exhausted && <p className={styles.warning} role="alert">Призов не осталось. Добавьте приз, увеличьте лимит или включите физическую колоду.</p>}
      <p className={styles.note}><Eye size={16}/> Предпросмотр карты не начисляет приз и не расходует лимит.</p>
      <dialog ref={dialog} onClose={() => setPreview(null)} className={styles.dialog} aria-label="Предпросмотр карты">
        {preview && <MysteryCard prize={{ ...preview, name: "Игрок", chips: blind * preview.amount }} />}
        <button type="button" className="ghost-button" onClick={() => dialog.current?.close()} aria-label="Закрыть"><X /></button>
      </dialog>
    </form>
  );
}
