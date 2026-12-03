import { getRegistrationAnnouncementPoints } from "@/lib/timer/registration-announcement";
import type { TournamentExtras } from "@/lib/timer/types";

const numberFormat = new Intl.NumberFormat("ru-RU");

export function RegistrationPointsOverlay({ extras }: { extras: TournamentExtras }) {
  const { fund, paidPlaces } = getRegistrationAnnouncementPoints(extras);

  return (
    <section className="public-break-overlay public-points-overlay" role="status">
      <h2 className="public-break-overlay__notice">Поздняя регистрация закрыта</h2>
      <dl className="public-points-overlay__stats">
        <div>
          <dt>Призовые места</dt>
          <dd>{numberFormat.format(paidPlaces)}</dd>
        </div>
        <div>
          <dt>Всего очков в розыгрыше</dt>
          <dd>{numberFormat.format(fund)}</dd>
        </div>
      </dl>
    </section>
  );
}
