import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FinalBoardScreen } from "@/components/event-screen/final/final-screen";
import { loadFinalistFaces } from "@/lib/final-board/faces";
import { loadFinalBoardByToken } from "@/lib/final-board/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Grand Final" };

export default async function FinalBoardScreenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const record = await loadFinalBoardByToken(token);
  if (!record) notFound();

  const faces = await loadFinalistFaces(record.state.players.map((player) => player.name)).catch(
    (error) => {
      console.error("Finalists: faces unavailable", error);
      return {};
    },
  );

  return (
    <FinalBoardScreen
      initialFaces={faces}
      initialState={record.state}
      initialVersion={record.version}
      serverNowIso={new Date().toISOString()}
      token={token}
    />
  );
}
