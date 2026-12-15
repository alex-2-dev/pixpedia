import { useEffect, useState } from 'react';
import { countdownParts } from '@pixpedia/shared';

/** Les cinq camps de la saison 1 (`seasons/S1-console-wars.json`). */
const CAMPS = ['Nintendo', 'PlayStation', 'Xbox', 'Sega', 'PC'];

/** « dimanche 20 décembre à 19 h », heure de Paris. */
export function launchLabel(iso: string) {
  const d = new Date(iso);
  const jour = d.toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const heure = d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: 'numeric' });
  return `${jour} à ${heure}`;
}

/**
 * Saison 1, en bandeau pleine largeur. Affichée seulement si une date de lancement est connue
 * (`preregistration.openedAt`) : compte à rebours avant, date de début après.
 * [À COMPLÉTER] aucune route publique ne donne la fin de saison : après le lancement, la section
 * reste affichée tant que `openedAt` est posé.
 */
export function Saison({ openedAt, launched }: { openedAt: string; launched: boolean }) {
  return (
    <section className="saison" id="saison" aria-labelledby="saison-titre">
      <div className="grille saison__grille">
        <div className="saison__texte">
          <h2 id="saison-titre" className="titre-section">
            Saison 1 : Console Wars
          </h2>
          <p>
            Choisis ton camp parmi cinq : {CAMPS.slice(0, -1).join(', ')} et {CAMPS.at(-1)}. Chaque
            carte que tu révèles rapporte des points à ton camp. Un album de 500 cartes t’attend,
            pendant 91 jours.
          </p>
        </div>
        <div className="saison__date">
          {launched ? (
            <p className="saison__ouverte">Commencée le {launchLabel(openedAt)}.</p>
          ) : (
            <>
              <p className="saison__debut">Début le {launchLabel(openedAt)}, heure de Paris.</p>
              <Compte openedAt={openedAt} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** Compte à rebours à la minute (pas de secondes qui défilent : la page reste calme). */
function Compte({ openedAt }: { openedAt: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const p = countdownParts(openedAt, now);
  if (p.done) return null;
  const unites: [number, string, string][] = [
    [p.days, 'jour', 'jours'],
    [p.hours, 'heure', 'heures'],
    [p.minutes, 'minute', 'minutes'],
  ];
  return (
    <p className="compte" role="timer" aria-live="off">
      {unites.map(([v, un, plusieurs]) => (
        <span key={plusieurs} className="compte__unite">
          <strong className="chiffre">{v}</strong> {v > 1 ? plusieurs : un}
        </span>
      ))}
    </p>
  );
}
