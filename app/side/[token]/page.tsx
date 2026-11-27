import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SideEventScreen } from "@/components/event-screen/side/side-screen";
import { loadPublicState } from "@/lib/public-state";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Side Event" };

/**
 * The side event's one-off screen. It reads the main tournament by the same token as
 * the hall's `/screen/<token>`, which stays as it is — the fallback if this one fails.
 */
export default async function SideEventScreenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const state = await loadPublicState(token);
  if (!state) notFound();

  return <SideEventScreen initialState={state} serverNowIso={new Date().toISOString()} token={token} />;
}
