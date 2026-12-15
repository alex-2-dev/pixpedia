import {
  formatChance,
  perCardChance,
  PITY_THRESHOLD,
  RARITIES,
  RARITY_KEYS,
  type Rarity,
} from '@pixpedia/shared';
import type { StandardPack } from './data';
import { PixFixe } from './PixFixe';

/** « 1 carte sur 1 000 » (espace insécable de milliers, comme le reste de la page). */
const surN = (n: number | null) => (n ? `1 carte sur ${n.toLocaleString('fr-FR')}` : '·');

/**
 * Ouvrir un pack : les taux du pack standard, par carte, tels qu'en base (`GET /packs`).
 * Composition miroir du hero : le tableau à gauche, le texte à droite.
 */
export function Taux({ pack }: { pack: StandardPack | null }) {
  const lignes = pack
    ? RARITY_KEYS.map((r) => ({ rarity: r, ...formatChance(perCardChance(r, pack.odds)) }))
    : null;
  const hof = lignes?.find((l) => l.rarity === 'hof');
  const finish = pack?.finishOdds;

  return (
    <section className="taux grille" id="packs" aria-labelledby="taux-titre">
      <div className="taux__texte">
        <h2 id="taux-titre" className="titre-section">
          Cinq cartes par pack, révélées une par une
        </h2>
        <p>Ton stock de packs gratuits se recharge tout seul au fil de la journée.</p>
        <p>
          Si tu ouvres {PITY_THRESHOLD} packs sans Boss ni mieux, la 5ᵉ carte du suivant est au
          moins Boss.
        </p>
        {finish && (
          <p>
            Chaque carte peut aussi sortir en holo ({surN(Math.round(1 / finish.holo))}) ou en full
            art ({surN(Math.round(1 / finish.fullart))}).
          </p>
        )}
      </div>

      <div className="taux__donnees">
        <table className="taux__table">
          <caption>Chances par carte dans le pack standard</caption>
          <thead>
            <tr>
              <th scope="col">Rareté</th>
              <th scope="col">Chance</th>
              <th scope="col">Soit environ</th>
            </tr>
          </thead>
          <tbody>
            {(lignes ?? RARITY_KEYS.map((r) => ({ rarity: r, pct: '…', oneIn: null }))).map((l) => (
              <tr key={l.rarity}>
                <th scope="row">
                  <Pastille rarity={l.rarity} />
                  {RARITIES[l.rarity].label}
                </th>
                <td className="taux__pct">{l.pct}</td>
                <td>{surN(l.oneIn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {hof?.oneIn && (
          <PixFixe
            mood="wink"
            message="pix.landing.odds"
            vars={{ chance: surN(hof.oneIn) }}
            size={5}
          />
        )}
      </div>
    </section>
  );
}

/** Carré de la couleur de la rareté : la couleur ne sert qu'à dire la rareté. */
export function Pastille({ rarity }: { rarity: Rarity }) {
  return <span className={`pastille pastille--${rarity}`} aria-hidden="true" />;
}
