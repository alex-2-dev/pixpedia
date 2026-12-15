import { useEffect, useState } from 'react';
import { RARITIES, RARITY_KEYS, type CardView, type Rarity } from '@pixpedia/shared';
import { CarteLazy } from './CarteLazy';
import { sampleCards, useNear, useWidth } from './data';
import { Pastille } from './Taux';

/**
 * Les six raretés en escalier : une vraie carte du pack standard par marche, de plus en plus
 * grande. Une seule requête (`/catalogue/sample`), lancée quand la section approche de l'écran.
 */
export function Raretes() {
  const [zone, proche] = useNear<HTMLElement>();
  const [cards, setCards] = useState<Partial<Record<Rarity, CardView>> | null>(null);

  useEffect(() => {
    if (!proche) return;
    sampleCards(RARITY_KEYS).then(
      (list) => setCards(Object.fromEntries(list.map((c) => [c.rarity, c]))),
      () => setCards({}),
    );
  }, [proche]);

  return (
    <section className="raretes grille" id="raretes" aria-labelledby="raretes-titre" ref={zone}>
      <div className="raretes__texte">
        <h2 id="raretes-titre" className="titre-section">
          Six raretés, de Starter à Hall of Fame
        </h2>
        <p>
          La rareté d’une carte vient de la note du jeu et de sa notoriété, comparées aux jeux
          sortis la même année. Le Hall of Fame, c’est le 1 % du haut de chaque année.
        </p>
      </div>
      <ol
        className="escalier"
        tabIndex={0}
        aria-label="Une carte par rareté"
        aria-busy={proche && cards === null}
      >
        {RARITY_KEYS.map((r) => (
          <Marche key={r} rarity={r} card={cards?.[r]} />
        ))}
      </ol>
      {cards && Object.keys(cards).length === 0 && (
        <p className="raretes__erreur">
          Les cartes n’ont pas pu être chargées. Recharge la page pour réessayer.
        </p>
      )}
    </section>
  );
}

function Marche({ rarity, card }: { rarity: Rarity; card?: CardView }) {
  const [mesure, largeur] = useWidth<HTMLDivElement>();
  return (
    <li className={`marche marche--${rarity}`}>
      <div className="marche__carte" ref={mesure}>
        {card && largeur > 0 && <CarteLazy card={card} width={largeur} tilt={false} />}
      </div>
      <p className="marche__nom">
        <Pastille rarity={rarity} />
        {RARITIES[rarity].label}
      </p>
    </li>
  );
}
