import { isEventOpenForSeating } from "@/lib/events/types";
import { gameQuery } from "@/lib/games/scope";
import { gamesEnabled, listGameTemplates, savedGameLevels } from "@/lib/games/store";
import { listLateEntryStageOptions } from "@/lib/events/late-entry-store";
import { EventsManager } from "@/components/admin/events-manager";
import { hasPublicEnv } from "@/lib/env";
import { countActiveSignups, listEventSignups, listEvents } from "@/lib/events/store";
import type { EventSignupWithPlayer } from "@/lib/events/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import { listReservationsForEvents } from "@/lib/events/reservations";
import { loadPublishTimes } from "@/lib/events/scheduled-publication";

export const dynamic = "force-dynamic";

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; event?: string; saved?: string }>;
}) {
  const query = await searchParams;
  // What the last save had to say: the form throws nothing at the admin any more.
  const notice = query.error
    ? { kind: "error" as const, text: query.error }
    : query.saved
      ? { kind: "saved" as const, text: query.saved === "1" ? "Афиша сохранена" : query.saved }
      : null;

  if (!hasPublicEnv()) {
    return (
      <EventsManager
        events={[]}
        notice={notice}
        reservations={{}}
        signupCounts={{}}
        signups={[]}
        selectedEventId={null}
      />
    );
  }

  const supabase = await createSupabaseServerClient();
  const [events, lateEntryOptions, gameTemplates] = await Promise.all([
    listEvents(supabase),
    listLateEntryStageOptions(supabase),
    listGameTemplates(supabase),
  ]);
  const { data: tournament } = await gameQuery(supabase, "id", true).single();
  const extras = await loadTournamentExtras(tournament?.id as string | undefined, supabase);
  const signupCounts = await countActiveSignups(
    supabase,
    events.map((event) => event.id),
  );

  const reservations = await listReservationsForEvents(
    supabase,
    events.map((event) => event.id),
  );
  // When the drafts that are scheduled go up by themselves.
  const publishTimes = await loadPublishTimes(
    supabase,
    events.map((event) => event.id),
  );
  const selectedEventId = query.event ?? null;
  let signups: EventSignupWithPlayer[] = [];
  if (selectedEventId && events.some((event) => event.id === selectedEventId)) {
    signups = await listEventSignups(supabase, selectedEventId);
  }

  return (
    <EventsManager
      events={events}
      configurable={gamesEnabled() ? events.filter(e => isEventOpenForSeating(e, new Date())).map(e => e.id) : []}
      lateEntryOptions={lateEntryOptions}
      notice={notice}
      publishTimes={Object.fromEntries(publishTimes)}
      reservations={reservations}
      selectedEventId={selectedEventId}
      signupCounts={Object.fromEntries(
        [...signupCounts].map(([eventId, taken]) => [eventId, taken.total]),
      )}
      signups={signups}
      savedLevels={await savedGameLevels(supabase, events)}
      gameTemplates={gameTemplates}
      templates={extras.eventTemplates}
    />
  );
}
