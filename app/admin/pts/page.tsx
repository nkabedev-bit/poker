import { PtsManager } from "@/components/admin/pts-manager";
import { loadAdminExtras } from "@/lib/admin-state";

export default async function PtsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const extras = await loadAdminExtras();
  const { error } = await searchParams;
  return (
    <>
      {error === "bounty_special" && (
        <p role="alert" className="poker-panel">Изменения не сохранены. Обычная награда должна быть от 0 до {extras.settings.bountySpecial?.points} PTS, не включая верхнюю границу.</p>
      )}
      <PtsManager extras={extras} />
    </>
  );
}
