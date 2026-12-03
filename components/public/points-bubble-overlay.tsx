import type { CSSProperties } from "react";

const numberFormat = new Intl.NumberFormat("ru-RU");
const bubbleParticles = [0.76, 1, 0.6, 0.94, 0.8, 1.12, 0.72, 0.91, 0.65, 1.05, 0.83, 0.68, 0.98, 0.72, 1.07, 0.86];

export function PointsBubbleOverlay({ places }: { places: number }) {
  return (
    <section className="public-knockout-overlay public-points-bubble" role="status">
      <div aria-hidden="true" className="public-points-bubble__effect">
        <div className="public-points-bubble__orb" />
        <div className="public-points-bubble__ring" />
        {bubbleParticles.map((distance, index) => (
          <i
            className="public-points-bubble__particle"
            key={index}
            style={{
              "--angle": `${index * 360 / bubbleParticles.length}deg`,
              "--distance": distance,
            } as CSSProperties}
          />
        ))}
      </div>
      <div className="public-points-bubble__message">
        <span className="public-points-bubble__label">Баббл лопнул</span>
        <h2>Все оставшиеся игроки{" "}<br />попадают в очки</h2>
        <p>Призовые места <strong>{numberFormat.format(places)}</strong></p>
      </div>
    </section>
  );
}
