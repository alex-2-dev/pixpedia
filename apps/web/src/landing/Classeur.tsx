import { useEffect, useState } from 'react';
import type { CardView } from '@pixpedia/shared';
import { Card } from '../card/Card';
import { toCardData } from '../card/adapt';
import { randomCards, useWidth } from './data';

const POCHETTES = 8; // + la pochette vide « ta place » = une page de 9

interface Props {
  totalLabel: string;
  primary: string;
  primaryLabel: string;
  beta: string | null;
}

/**
 * Hero : le classeur ouvert. Page de garde (titre en rubans Dymo) à gauche, page de 9 pochettes à
 * droite : 8 vrais Hall of Fame et une pochette vide qui mène à la pré-inscription.
 * Signature : survoler, toucher ou valider une carte la fait sortir de sa pochette.
 */
export function Classeur({ totalLabel, primary, primaryLabel, beta }: Props) {
  const [cards, setCards] = useState<CardView[] | null>(null);
  const [sortie, setSortie] = useState<number | null>(null);
  const [mesure, largeur] = useWidth<HTMLDivElement>();

  useEffect(() => {
    randomCards('hof', POCHETTES).then(setCards, () => setCards([]));
  }, []);

  return (
    <section className="classeur" aria-labelledby="titre">
      <div className="classeur__garde">
        <h1 id="titre" className="titre">
          <span className="dymo">Chaque carte</span> <span className="dymo">est un vrai</span>{' '}
          <span className="dymo">jeu vidéo.</span>
        </h1>
        <p className="garde__texte">
          Ouvre des packs gratuits, découvre {totalLabel} jeux de l’arcade aux sorties de l’année,
          et complète ta collection. Plus un jeu est connu et bien noté, plus sa carte est rare.
        </p>
        {beta && (
          <p className="garde__note">
            Déjà dans la bêta ? Ta collection t’attend sur <a href={beta}>beta.pixpedia.fr</a>.
          </p>
        )}
      </div>

      <div className="classeur__anneaux" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <div className="classeur__page">
        <ul
          className={`pochettes${cards?.length ? ' pochettes--pleines' : ''}`}
          aria-label="Cartes Hall of Fame tirées au hasard dans le catalogue"
        >
          {Array.from({ length: POCHETTES }, (_, i) => {
            const c = cards?.[i];
            return (
              <li
                // Clé stable : la pochette ne doit pas être recréée quand la carte arrive (mesure).
                key={i}
                className={`pochette${sortie === i ? ' pochette--sortie' : ''}`}
                style={{ ['--i' as string]: i }}
              >
                <div className="pochette__carte" ref={i === 0 ? mesure : undefined}>
                  {c && largeur > 0 && (
                    <Card
                      data={toCardData({ ...c, discovered: true })}
                      width={largeur}
                      tilt={sortie === i}
                      onActivate={() => setSortie((s) => (s === i ? null : i))}
                    />
                  )}
                </div>
              </li>
            );
          })}
          <li className="pochette pochette--vide">
            <a className="pochette__place" href={primary}>
              <span className="main" aria-hidden="true">
                Ta place
              </span>
              <span className="dymo dymo--action">{primaryLabel}</span>
            </a>
          </li>
        </ul>
      </div>
    </section>
  );
}
