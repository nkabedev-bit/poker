import { MusicPrize } from "../_components/music-prize";
import { PageTitle } from "../_components/ui";

export default function ClientMusicPage() {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <PageTitle>Музыка</PageTitle>
      <MusicPrize className="rounded-[20px] border border-club-line bg-club-surface p-4" showAccessNotice />
    </div>
  );
}
