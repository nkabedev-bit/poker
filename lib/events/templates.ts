import { moscowLocalToUtcISO, utcISOToMoscowLocal } from "@/lib/client-bot/schedule-time";
import type { TournamentEvent } from "@/lib/events/types";

const MAX_EVENT_TEMPLATES = 20;
const MAX_NAME_LENGTH = 48;

/**
 * A poster with the date taken out.
 *
 * The club runs the same seven tournaments over and over: the same title, prices,
 * rules and artwork, and only the evening changes. A template holds everything but the
 * evening, so making next week's poster is picking one and typing a date.
 */
export type EventTemplate = {
  badge: string | null;
  buyIn: number;
  duoBuyIn: number | null;
  featuresText: string;
  id: string;
  /** How long after the start late registration stays open, in minutes. */
  lateEntryMinutes: number | null;
  lateEntryStage?: string | null;
  maxDuoTickets: number | null;
  maxPlayers: number | null;
  name: string;
  posterUrl: string | null;
  rulesText: string;
  startingStack: number | null;
  title: string;
  venueAddress: string;
};

export type EventDraft = Omit<TournamentEvent, "id">;

function normalizeTemplateName(name: string) {
  return name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
}

/** Late registration is remembered as a distance from the start, not as a moment. */
function toLateEntryMinutes(event: Pick<EventDraft, "lateEntryUntil" | "startsAt">) {
  if (!event.lateEntryUntil) return null;

  const minutes = Math.round(
    (new Date(event.lateEntryUntil).getTime() - new Date(event.startsAt).getTime()) / 60000,
  );

  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

export function makeEventTemplate(
  name: string,
  event: EventDraft,
  id = crypto.randomUUID(),
): EventTemplate {
  return {
    badge: event.badge,
    buyIn: event.buyIn,
    duoBuyIn: event.duoBuyIn,
    featuresText: event.featuresText,
    id,
    lateEntryMinutes: toLateEntryMinutes(event),
    lateEntryStage: event.lateEntryStage ?? null,
    maxDuoTickets: event.maxDuoTickets,
    maxPlayers: event.maxPlayers,
    name: normalizeTemplateName(name),
    posterUrl: event.posterUrl,
    rulesText: event.rulesText,
    startingStack: event.startingStack,
    title: event.title,
    venueAddress: event.venueAddress,
  };
}

/** Saving under a name that already exists replaces it, so a template can be corrected. */
export function upsertEventTemplate(templates: EventTemplate[], template: EventTemplate) {
  const name = template.name.toLocaleLowerCase("ru-RU");
  const rest = templates.filter((item) => item.name.toLocaleLowerCase("ru-RU") !== name);

  return [template, ...rest].slice(0, MAX_EVENT_TEMPLATES);
}

export function removeEventTemplate(templates: EventTemplate[], id: string) {
  return templates.filter((item) => item.id !== id);
}

/**
 * The poster a template makes for one evening. Everything comes from the template; the
 * date is the admin's, and late registration is measured from it.
 */
export function applyEventTemplate(
  template: EventTemplate,
  { startsAt }: { startsAt: string },
): EventDraft {
  const lateEntryUntil = !template.lateEntryStage && template.lateEntryMinutes
    ? new Date(new Date(startsAt).getTime() + template.lateEntryMinutes * 60000).toISOString()
    : null;

  return {
    badge: template.badge,
    buyIn: template.buyIn,
    // Templates saved before the "1+1" existed carry neither field.
    duoBuyIn: template.duoBuyIn ?? null,
    featuresText: template.featuresText,
    freeEntryForWomen: false,
    // A template is the club's ordinary evening, where a pass is welcome.
    freePassExcluded: false,
    inviteOnly: false,
    isPublished: false,
    lateEntryStage: template.lateEntryStage ?? null,
    lateEntryUntil,
    maxDuoTickets: template.maxDuoTickets ?? null,
    maxPlayers: template.maxPlayers,
    posterUrl: template.posterUrl,
    rulesText: template.rulesText,
    // Both are about one particular evening, so a template carries neither.
    seasonTopExcluded: null,
    signupOpensAt: null,
    startingStack: template.startingStack,
    startsAt,
    title: template.title,
    venueAddress: template.venueAddress,
  };
}

export function isEventTemplate(value: unknown): value is EventTemplate {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;

  return typeof item.id === "string" && typeof item.name === "string";
}

/**
 * Moves a Moscow wall-time value forward, which is how a template's late registration
 * follows the start the admin typed into the form.
 */
export function addMinutesToMoscowLocal(local: string, minutes: number) {
  const startsAt = new Date(moscowLocalToUtcISO(local));
  if (Number.isNaN(startsAt.getTime())) return local;

  return utcISOToMoscowLocal(new Date(startsAt.getTime() + minutes * 60000).toISOString());
}
