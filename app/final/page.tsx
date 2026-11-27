import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FinalControlPanel } from "@/components/event-screen/final/final-control-panel";
import { loadAdminState } from "@/lib/admin-state";
import { isFinalBoardAdmin } from "@/lib/final-board/auth";
import { loadFinalBoard } from "@/lib/final-board/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Пульт финала" };

/**
 * The grand final's control page, for the organiser's phone or laptop. The main
 * tournament stays with the desk; this page only ever touches the final's own board.
 */
export default async function FinalControlPage() {
  if (!(await isFinalBoardAdmin())) redirect("/login?next=/final");

  const record = await loadFinalBoard();

  // The side event's screen link, for convenience: the main tournament's public token.
  const sideToken = await loadAdminState()
    .then((state) => state?.tournament.publicToken ?? null)
    .catch(() => null);

  return (
    <FinalControlPanel initial={record} serverNowIso={new Date().toISOString()} sideToken={sideToken} />
  );
}
