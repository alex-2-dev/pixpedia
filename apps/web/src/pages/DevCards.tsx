import { useState } from 'react';
import { RARITY_KEYS, type Finish, type Rarity } from '@pixpedia/shared';
import { Card } from '../card/Card';
import type { CardData } from '../card/types';
import { DEMO_BY_RARITY } from '../dev/fixtures';
import { SeasonEventCard, SeasonPackArt } from '../card/season';

/** Éditions et finitions de la grille de contrôle (maquette pixpedia-rarete-editions.html). */
const EDITIONS = ['normale', 'holo', 'fullart', 'arena', 'vip', 'saison', 'cw', 'combat'] as const;
type EditionKey = (typeof EDITIONS)[number];

const LABEL: Record<EditionKey, string> = {
  normale: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
  arena: 'Arène',
  vip: 'VIP',
  saison: 'Saison',
  cw: 'Console Wars',
  combat: 'Combat',
};

function withEdition(base: CardData, e: EditionKey): CardData {
  const card: CardData = { ...base, isNew: false, discovered: true };
  if (e === 'holo' || e === 'fullart' || e === 'arena') card.finish = e as Finish;
  if (e === 'arena') {
    card.isBound = true;
    card.eventName = 'Worlds 2026';
    card.obtainedAt = '2026-10-12T12:00:00Z';
  }
  if (e === 'vip') {
    card.variant = 'vip';
    card.isBound = true;
  }
  if (e === 'saison') {
    card.isBound = true;
    card.season = { code: 'S1', number: 1, cards: 328 };
  }
  if (e === 'cw') {
    card.isBound = true;
    card.season = { code: 'S1', number: 1, cards: 328, theme: 'console-wars' };
  }
  if (e === 'combat') {
    card.isBound = true;
    card.combat = true;
  }
  return card;
}

/**
 * Grille de contrôle (dev) : chaque rareté × chaque édition, recto et dos. « Tout retourner »
 * retourne toutes les cartes d'un coup pour vérifier qu'elles tournent dans le même sens.
 */
export function DevCards() {
  const [flipped, setFlipped] = useState(false);
  const [rarities, setRarities] = useState<'boss+' | 'all'>('boss+');
  const shown: Rarity[] = rarities === 'all' ? [...RARITY_KEYS] : ['boss', 'final', 'hof'];
  return (
    <section className="dev-cards">
      <h1>Cartes : rareté × édition</h1>
      <div className="dev-cards__bar">
        <button
          type="button"
          className="btn"
          data-testid="flip-all"
          onClick={() => setFlipped((f) => !f)}
        >
          {flipped ? 'Remettre côté recto' : '↺ Tout retourner'}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setRarities((r) => (r === 'all' ? 'boss+' : 'all'))}
        >
          {rarities === 'all' ? 'Boss et plus seulement' : 'Toutes les raretés'}
        </button>
      </div>
      {shown.map((r) => (
        <div key={r} className="dev-cards__row" data-testid={`row-${r}`}>
          {EDITIONS.map((e) => (
            <figure key={e} className="dev-cards__cell" data-testid={`cell-${r}-${e}`}>
              <Card
                data={withEdition(DEMO_BY_RARITY[r], e)}
                width={200}
                flipped={flipped}
                specialBack
              />
              <figcaption className="px-label muted">
                {DEMO_BY_RARITY[r].rarity.toUpperCase()} · {LABEL[e]}
              </figcaption>
            </figure>
          ))}
        </div>
      ))}
      <h2>Saisons : pack et carte de participation</h2>
      <div className="dev-cards__row" data-testid="row-season-visuals">
        {(
          [
            ['press-start', 0, 'PRESS START'],
            ['console-wars', 1, 'CONSOLE WARS'],
          ] as const
        ).map(([theme, n, name]) => (
          <figure key={theme} className="dev-cards__cell">
            <SeasonPackArt
              season={{ code: `S${n}`, number: n, cards: 328, name, theme }}
              width={180}
            />
            <figcaption className="px-label muted">PACK · {name}</figcaption>
          </figure>
        ))}
        {(
          [
            ['press-start', 0],
            ['console-wars', 1],
          ] as const
        ).map(([theme, n]) => (
          <figure key={`ev-${theme}`} className="dev-cards__cell">
            <SeasonEventCard
              season={{ code: `S${n}`, number: n, theme }}
              participant={42}
              width={200}
            />
            <figcaption className="px-label muted">PARTICIPATION · {theme}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
