import { moscowLocalToUtcISO } from "@/lib/client-bot/schedule-time";
import { describeLateEntry, lateEntryStageLabel, type LateEntryStageOption } from "@/lib/events/late-entry";
import { formatEventTimeLabel } from "@/lib/events/types";

export function LateEntryField({
  onChange,
  options,
  stage,
  startsAt,
  legacyUntil,
}: {
  onChange: (stage: string) => void;
  options: LateEntryStageOption[];
  stage: string;
  startsAt: string;
  legacyUntil: string;
}) {
  const selected = options.find((option) => option.value === stage);
  const start = startsAt ? new Date(moscowLocalToUtcISO(startsAt)).getTime() : NaN;
  const estimatedAt = selected && Number.isFinite(start)
    ? new Date(start + selected.seconds * 1000).toISOString()
    : null;

  return (
    <>
      <select name="lateEntryStage" value={stage} onChange={(event) => onChange(event.target.value)}>
        <option value="">До начала турнира</option>
        {legacyUntil ? (
          <option value="legacy">По времени (до {formatEventTimeLabel(moscowLocalToUtcISO(legacyUntil))})</option>
        ) : null}
        {stage && stage !== "legacy" && !selected ? (
          <option value={stage}>{lateEntryStageLabel(stage)} (нет в текущей структуре)</option>
        ) : null}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <input name="lateEntryUntil" type="hidden" value={stage === "legacy" ? legacyUntil : ""} />
      {stage && stage !== "legacy" ? (
        <span className="field-help">{describeLateEntry(stage, { estimatedAt, open: true })}</span>
      ) : null}
    </>
  );
}
