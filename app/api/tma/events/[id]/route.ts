import { NextResponse } from "next/server";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { deleteEvent, getEvent, saveEvent } from "@/lib/events/store";
import {
  eventInputSchema,
  EventInputError,
  readPosterGameTemplate,
  readPublishAt,
  toEventDraft,
} from "@/lib/events/input";
import { PosterUploadError, uploadEventPosterDataUrl } from "@/lib/events/poster-upload";
import { notifyReservedOnPublish } from "@/lib/events/reservations";
import { savePublishAt } from "@/lib/events/scheduled-publication";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const id = (await params).id;
  const existing = await getEvent(auth.supabase, id);
  if (!existing) return NextResponse.json({ error: "Афиша не найдена" }, { status: 404 });

  const body = await request.json().catch(() => ({}));

  // A publish toggle sends nothing but the flag, so the stored event fills in the rest.
  if (body && Object.keys(body).length === 1 && typeof body.isPublished === "boolean") {
    let event;
    try {
      event = await saveEvent(auth.supabase, { ...existing, isPublished: body.isPublished });
    } catch (error) {
      if ((error as { code?: string })?.code === "PT409") {
        return NextResponse.json({ error: "Сначала завершите игру и проверьте список игроков" }, { status: 409 });
      }
      throw error;
    }

    // The poster going up is when a held ticket is announced. A time it was waiting for
    // no longer applies once the admin has put it up by hand.
    if (body.isPublished) {
      await savePublishAt(auth.supabase, event.id, null);
      await notifyReservedOnPublish(auth.supabase, event.id);
    }
    return NextResponse.json({ event });
  }

  const parsed = eventInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Проверьте поля афиши" },
      { status: 400 },
    );
  }

  try {
    // Read before anything is written: a publication time already gone must not leave
    // the rest of the poster saved behind the admin's back.
    const gameTemplate = readPosterGameTemplate(body.gameTemplateId);
    const publishAt = readPublishAt(parsed.data);
    const posterUrl = body.posterDataUrl
      ? await uploadEventPosterDataUrl(auth.supabase, String(body.posterDataUrl))
      : parsed.data.posterUrl;

    const event = await saveEvent(auth.supabase, {
      ...toEventDraft({ ...parsed.data, posterUrl }),
      ...gameTemplate,
      freeEntryForWomen: body.freeEntryForWomen === undefined
        ? existing.freeEntryForWomen
        : parsed.data.freeEntryForWomen,
      id,
    });

    // A draft waits for its time; a poster that is up has nothing left to wait for.
    await savePublishAt(auth.supabase, event.id, publishAt);

    // Saving a poster that was a draft is the same moment as publishing one.
    if (event.isPublished && !existing.isPublished) {
      await notifyReservedOnPublish(auth.supabase, event.id);
    }

    return NextResponse.json({ event: { ...event, publishAt } });
  } catch (error) {
    if (body.gameTemplateId && (error as {code?: string})?.code === "P0002") {
      return NextResponse.json({ error: "Шаблон игры был удалён. Обновите список и выберите другой." }, { status: 409 });
    }
    if (error instanceof EventInputError || error instanceof PosterUploadError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (existing.gameTemplateId || body.gameTemplateId) {
      return NextResponse.json({ error: "Проверьте этап регистрации и убедитесь, что посадка ещё не началась." }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  try {
    await deleteEvent(auth.supabase, (await params).id);
  } catch (error) {
    if ((error as {code?: string})?.code === "23503") {
      return NextResponse.json({ error: "У афиши есть игра. После завершения снимите её с публикации." }, { status: 409 });
    }
    throw error;
  }

  return new NextResponse(null, { status: 204 });
}
