"use client";

import { useEffect, useRef, useState } from "react";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { bountySpecialSchema, splitNicknames, uniqueNicknames, type BountySpecial } from "@/lib/timer/bounty-special";

export function BountySpecialFields({ initial, basePoints, locked, players }: {
  initial: BountySpecial | null;
  basePoints: number;
  locked: boolean;
  players: { name: string }[];
}) {
  const [enabled, setEnabled] = useState(!!initial);
  const [value, setValue] = useState(initial?.nicknames.join(", ") ?? "");
  const [points, setPoints] = useState(initial ? String(initial.points) : "");
  const [search, setSearch] = useState(false);
  const [matches, setMatches] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const last = Math.max(value.lastIndexOf(","), value.lastIndexOf(";")) + 1;
  const key = search && enabled ? buildNicknameKey(value.slice(last)) : "";
  const selected = splitNicknames(value.slice(0, last));
  const taken = new Set(selected.map(buildNicknameKey));
  const suggestions = key ? uniqueNicknames([...players.map(p => p.name), ...matches])
    .filter(name => buildNicknameKey(name).includes(key) && !taken.has(buildNicknameKey(name)))
    .slice(0, 6) : [];

  useEffect(() => {
    if (key.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/admin/settings/nicknames?q=${encodeURIComponent(key)}`, { signal: controller.signal });
        if (res.ok) setMatches(await res.json());
      } catch {
        // The desk can always type a nickname, even without the directory.
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  function updateNames(names: string) {
    setValue(names);
    setSearch(true);
    setMatches([]);
    const valid = bountySpecialSchema.shape.nicknames.safeParse(splitNicknames(names)).success;
    input.current?.setCustomValidity(valid ? "" : "Проверьте ники. В каждом нужна хотя бы одна буква или цифра.");
  }

  return (
    <>
      <label className="checkbox-field self-end">
        <input name="bountySpecial" type="checkbox" value="yes" checked={enabled} disabled={locked}
          onChange={event => setEnabled(event.target.checked)} />
        Bounty special
        {locked && enabled && <input type="hidden" name="bountySpecial" value="yes" />}
        {locked && <span className="field-help">Режим фиксируется после первого выбивания</span>}
      </label>
      {enabled && (
        <div className="form-grid col-span-full items-start">
          <div className="grid gap-2 min-[761px]:col-span-2"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearch(false); }}>
            <label>
              Ники игроков
              <input ref={input} name="bountySpecialNicknames" required autoComplete="off"
                placeholder="Например, Raven, Туз, Ace High" value={value}
                onFocus={() => setSearch(true)} onChange={event => updateNames(event.target.value)} />
            </label>
            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {suggestions.map(name => (
                  <button className="ghost-button" key={name} type="button" onMouseDown={event => event.preventDefault()} onClick={() => {
                    updateNames([...selected, name].join(", ") + ", ");
                    input.current?.focus();
                  }}>{name}</button>
                ))}
              </div>
            )}
            <span className="field-help">Введите один ник или несколько через запятую. Можно до регистрации.</span>
          </div>
          <label>
            Награда за выбивание, PTS
            <input name="bountySpecialPoints" type="number" step="0.01" inputMode="decimal" required
              min={(Math.floor(Math.max(0, basePoints) * 100 + 1e-8) + 1) / 100}
              value={points} onChange={event => setPoints(event.target.value)} />
            <span className="field-help">За каждое выбивание вместо обычных {basePoints} PTS, в том числе после ре-энтри.</span>
          </label>
        </div>
      )}
    </>
  );
}
