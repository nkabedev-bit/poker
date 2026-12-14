import { z } from "zod";
import { gamesEnabled, isGameId } from "@/lib/games/scope";
import { moscowLocalToUtcISO } from "@/lib/client-bot/schedule-time";
import { LATE_ENTRY_STAGE_PATTERN } from "@/lib/events/late-entry";
import type { TournamentEvent } from "@/lib/events/types";

// Datetime-local values arrive as Moscow wall time ("2026-09-01T19:00") from both the
// web admin and the mini-app; everything below the API boundary is UTC.
export const eventInputSchema = z.object({
  badge: z.string().trim().max(40).optional().default(""),
  buyIn: z.coerce.number().int().min(0).optional().default(0),
  // The price of a "1+1" is what the pair pays together, and the club splits it in half
  // on the night — an odd sum would leave the till a rouble short of the two receipts.
  duoBuyIn: z.coerce
    .number()
    .int()
    .min(0)
    .refine((price) => price % 2 === 0, "Цена билета 1+1 делится пополам — укажите чётную сумму")
    .nullable()
    .optional()
    .default(null),
  featuresText: z.string().trim().max(4000).optional().default(""),
  freeEntryForWomen: z.boolean().optional().default(false),
  // A side event at a set price: no free pass is taken for it.
  freePassExcluded: z.boolean().optional().default(false),
  inviteOnly: z.boolean().optional().default(false),
  isPublished: z.boolean().optional().default(false),
  lateEntryStage: z.string().refine(
    (stage) => stage === "" || stage === "legacy" || LATE_ENTRY_STAGE_PATTERN.test(stage),
    "Выберите уровень или перерыв",
  ).optional().default(""),
  lateEntryUntil: z.string().trim().optional().default(""),
  // Zero means the club sells no pair tonight, so it has to survive the form.
  maxDuoTickets: z.coerce.number().int().min(0).nullable().optional().default(null),
  maxPlayers: z.coerce.number().int().positive().nullable().optional().default(null),
  posterUrl: z.string().trim().url().or(z.literal("")).optional().default(""),
  // When a draft goes up by itself; empty leaves it waiting for the admin.
  publishAt: z.string().trim().optional().default(""),
  rulesText: z.string().trim().max(2000).optional().default(""),
  // Empty lets everybody in; a number closes the poster to the season's top N.
  seasonTopExcluded: z.coerce
    .number()
    .int()
    .min(1, "Топ рейтинга — от 1 места")
    .max(100, "Топ рейтинга — не больше 100 мест")
    .nullable()
    .optional()
    .default(null),
  // When sign-ups open; empty opens them with the poster.
  signupOpensAt: z.string().trim().optional().default(""),
  startingStack: z.coerce.number().int().positive().nullable().optional().default(null),
  startsAt: z.string().trim().min(1, "Укажите дату и время начала"),
  title: z.string().trim().min(1, "Укажите название").max(80),
  venueAddress: z.string().trim().max(200).optional().default(""),
});

export type EventInput = z.infer<typeof eventInputSchema>;

export class EventInputError extends Error {}

export function readPosterGameTemplate(value: unknown) {
  if (value == null || value === "") return {};
  if (!gamesEnabled() || typeof value !== "string" || !isGameId(value)) {
    throw new EventInputError("Шаблон игры недоступен. Обновите список и выберите шаблон заново.");
  }
  return { gameTemplateId: value };
}

function eventDate(value: string) {
  try {
    return moscowLocalToUtcISO(value);
  } catch {
    throw new EventInputError("Проверьте время начала турнира и закрытия регистрации.");
  }
}

export function toEventDraft(input: EventInput): Omit<TournamentEvent, "id"> {
  const startsAt = eventDate(input.startsAt);
  const lateEntryStage = input.lateEntryStage && input.lateEntryStage !== "legacy" ? input.lateEntryStage : null;
  const lateEntryUntil = !lateEntryStage && input.lateEntryUntil ? eventDate(input.lateEntryUntil) : null;

  if (lateEntryUntil && new Date(lateEntryUntil) < new Date(startsAt)) {
    throw new EventInputError("Поздняя регистрация не может закрываться раньше начала турнира");
  }

  const signupOpensAt = readSignupOpensAt(input.signupOpensAt);
  // A time already gone is kept: the poster is saved again after its sign-ups opened.
  if (signupOpensAt && new Date(signupOpensAt) >= new Date(startsAt)) {
    throw new EventInputError("Запись должна открываться раньше начала турнира");
  }

  return {
    badge: input.badge || null,
    buyIn: input.buyIn,
    duoBuyIn: input.duoBuyIn ?? null,
    featuresText: input.featuresText,
    freeEntryForWomen: input.freeEntryForWomen,
    freePassExcluded: input.freePassExcluded,
    inviteOnly: input.inviteOnly,
    isPublished: input.isPublished,
    lateEntryStage,
    lateEntryUntil,
    maxDuoTickets: input.maxDuoTickets ?? null,
    maxPlayers: input.maxPlayers ?? null,
    posterUrl: input.posterUrl || null,
    rulesText: input.rulesText,
    seasonTopExcluded: input.seasonTopExcluded ?? null,
    signupOpensAt,
    startingStack: input.startingStack ?? null,
    startsAt,
    title: input.title,
    venueAddress: input.venueAddress,
  };
}

function readSignupOpensAt(local: string): string | null {
  if (!local) return null;

  try {
    return moscowLocalToUtcISO(local);
  } catch {
    throw new EventInputError("Не удалось разобрать время открытия записи");
  }
}

/**
 * When a draft is to go up by itself, in UTC — or null when it waits for the admin.
 *
 * Only a draft can be scheduled: a poster already in front of the players has nothing
 * left to wait for. A time already gone is refused rather than taken as "now", which
 * would put the poster up without the admin having asked for that.
 */
export function readPublishAt(input: EventInput, now: Date = new Date()): string | null {
  if (input.isPublished || !input.publishAt) return null;

  let publishAt: string;
  try {
    publishAt = moscowLocalToUtcISO(input.publishAt);
  } catch {
    throw new EventInputError("Не удалось разобрать время публикации");
  }

  if (new Date(publishAt).getTime() <= now.getTime()) {
    throw new EventInputError(
      "Время публикации уже прошло — укажите будущее или опубликуйте афишу сразу",
    );
  }

  return publishAt;
}
