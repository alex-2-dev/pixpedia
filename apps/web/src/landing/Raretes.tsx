import { useEffect, useState } from 'react';
import { RARITIES, RARITY_KEYS, type CardView, type Rarity } from '@pixpedia/shared';
import { Card } from '../card/Card';
import { toCardData } from '../card/adapt';
import { randomCards, useNear, useWidth } from './data';

/**
 * Les six raretés, chacune avec une vraie carte, rangée comme un collectionneur la range :
 * en vrac pour une Starter, sous pochette, en toploader, jusqu'à la coque gradée du Hall of Fame.
 * Chargées seulement quand la section approche de l'écran.
 */
export function Raretes() {
  const [zone, proche] = useNear<HTMLElement>();
  const [cards, setCards] = useState<Partial<Record<Rarity, CardView>>>({});

  useEffect(() => {
    if (!proche) return;
    for (const r of RARITY_KEYS) {
      randomCards(r, 1).then(
        ([c]) => c && setCards((prev) => ({ ...prev, [r]: c })),
        () => undefined,
      );
    }
  }, [proche]);

  return (
    <section className="raretes" id="raretes" aria-labelledby="raretes-titre" ref={zone}>
      <div className="cadre">
        <h2 id="raretes-titre" className="titre-section">
          <span className="dymo">Six raretés, de Starter à Hall of Fame</span>
        </h2>
        <p className="raretes__texte">
          La rareté d’une carte dépend de la note du jeu et de sa notoriété, comparées aux autres
          jeux de la même année. Les grands classiques finissent tout en haut.
        </p>
        <ol className="raretes__liste">
          {RARITY_KEYS.map((r) => (
            <Rangement key={r} rarity={r} card={cards[r]} />
          ))}
        </ol>
      </div>
    </section>
  );
}

function Rangement({ rarity, card }: { rarity: Rarity; card?: CardView }) {
  const [mesure, largeur] = useWidth<HTMLDivElement>();
  return (
    <li className={`rangement rangement--${rarity}`}>
      <div className="rangement__etui">
        {rarity === 'hof' && card && (
          <p className="rangement__etiquette" aria-hidden="true">
            <span>{card.name}</span>
            <span>{card.year ?? ''}</span>
          </p>
        )}
        <div className="rangement__carte" ref={mesure}>
          {card && largeur > 0 && (
            <Card
              data={toCardData({ ...card, discovered: true })}
              width={largeur}
              tilt={false}
              specialBack
            />
          )}
        </div>
      </div>
      <p className="rangement__nom">
        <span className={`dymo dymo--${rarity}`}>{RARITIES[rarity].label}</span>
      </p>
    </li>
  );
}
