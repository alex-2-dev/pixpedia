import type { Me } from '../../api';

type StreakStatus = NonNullable<Me['streak']>;

export const daysLabel = (n: number) => `${n} jour${n > 1 ? 's' : ''}`;

/** « 2 packs de saison + 30 éclats » : cadeau de série. */
export const giftLabel = (g: { shards: number; seasonPacks: number }) =>
  [
    g.seasonPacks ? `${g.seasonPacks} pack${g.seasonPacks > 1 ? 's' : ''} de saison` : null,
    g.shards ? `${g.shards} éclats` : null,
  ]
    .filter(Boolean)
    .join(' + ');

/** Prochain cadeau et jour pardonné : même texte dans le bloc et dans le menu du badge. */
export function StreakText({ streak }: { streak: StreakStatus }) {
  return (
    <span className="muted small">
      {streak.next && streak.inDays
        ? ` Prochain cadeau dans ${daysLabel(streak.inDays)} : ${giftLabel(streak.next)}.`
        : ''}{' '}
      Un jour manqué est pardonné une fois par semaine.
    </span>
  );
}

/** Série de connexion (01/11), sur desktop ; sur mobile, c'est un badge de `HomeQuickBar`. */
export function StreakBar({ streak }: { streak: StreakStatus }) {
  return (
    <div className="panel streak-bar" data-testid="streak">
      <span className="streak-flame" aria-hidden="true">
        🔥
      </span>
      <span>
        <strong className="px-label">Série · {daysLabel(streak.days)}</strong>
        <StreakText streak={streak} />
      </span>
    </div>
  );
}
