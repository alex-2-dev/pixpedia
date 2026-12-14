import { useEffect, useState } from 'react';
import { countdownParts, showPreregCount } from '@pixpedia/shared';

/** Les cinq camps de la saison 1, avec leur couleur d'intercalaire. */
export const FACTIONS = [
  { name: 'Nintendo', color: '#e60012' },
  { name: 'PlayStation', color: '#0070d1' },
  { name: 'Xbox', color: '#107c10' },
  { name: 'Sega', color: '#1b3f8b' },
  { name: 'PC', color: '#9b5de5' },
];

interface Props {
  openedAt: string | null;
  count: number | null;
  primary: string;
  primaryLabel: string;
}

/**
 * Saison 1 : une page de classeur et ses cinq intercalaires, un par camp. Le compte à rebours est
 * tapé sur des rubans Dymo. Le nombre de pré-inscrits n'apparaît qu'à partir du seuil (shared).
 */
export function Saison({ openedAt, count, primary, primaryLabel }: Props) {
  const launchDay = openedAt
    ? new Date(openedAt).toLocaleString('fr-FR', {
        timeZone: 'Europe/Paris',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: 'numeric',
      })
    : null;

  return (
    <section className="saison" id="saison" aria-labelledby="saison-titre">
      <div className="cadre saison__classeur">
        <div className="saison__page">
          <h2 id="saison-titre" className="titre-section">
            <span className="dymo">Saison 1 : Console Wars</span>
          </h2>
          <p className="saison__texte">
            Choisis ton camp parmi cinq : {FACTIONS.map((f) => f.name).join(', ')}. Chaque carte que
            tu révèles rapporte des points à ton camp, et un album de 500 cartes t’attend pour les
            trois mois de la saison.
          </p>
          {launchDay && <p className="saison__date">Début {launchDay}, heure de Paris.</p>}
          {openedAt && <Countdown openedAt={openedAt} />}
          <p className="saison__action">
            <a className="dymo dymo--action" href={primary}>
              {primaryLabel}
            </a>
          </p>
          {count !== null && showPreregCount(count) && (
            <p className="saison__compte main">
              {count.toLocaleString('fr-FR')} pré-inscrit{count > 1 ? 's' : ''}
            </p>
          )}
        </div>
        <ul className="intercalaires" aria-label="Les cinq camps">
          {FACTIONS.map((f) => (
            <li key={f.name} className="intercalaire" style={{ ['--camp' as string]: f.color }}>
              <span>{f.name}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Compte à rebours de la S1 (heure de l'appareil, suffisante pour une vitrine). */
function Countdown({ openedAt }: { openedAt: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const p = countdownParts(openedAt, now);
  if (p.done) return <p className="saison__ouverte">La saison 1 a commencé.</p>;
  const units: [string, number][] = [
    ['jours', p.days],
    ['heures', p.hours],
    ['minutes', p.minutes],
    ['secondes', p.seconds],
  ];
  return (
    <div role="timer" aria-label="Temps avant la saison 1">
      <ol className="compteur">
        {units.map(([label, v]) => (
          <li key={label}>
            <strong className="dymo dymo--noir">{String(v).padStart(2, '0')}</strong>
            <span className="main">{label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
