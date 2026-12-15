import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { RARITIES, rarityRank, type CardView, type SlotOdds } from '@pixpedia/shared';
import { BookMark } from '../card/pixel';
import { CarteLazy, chargerCarte } from './CarteLazy';
import { drawDemoPack, standardOdds, useWidth } from './data';

/** Rapport hauteur / largeur d'une carte (240 × 336). */
const RATIO = 1.4;
/** Avance du pack sur la première carte, en largeurs de carte. */
const LEAD = 0.25;
/** Hauteur réservée autour des cartes (arc, carte levée), en hauteurs de carte. Voir landing.css. */
const AIR = 1.18;
const DEAL_MS = 520;
const DEAL_STAGGER = 80;
const REVEAL_EVERY = 420;

type Phase = 'pret' | 'pile' | 'donne' | 'fini';

const reduit = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Part visible de chaque carte sous la suivante : plus serrée sur mobile. Même seuil que landing.css. */
const pas = () => (window.matchMedia('(min-width: 48rem)').matches ? 0.62 : 0.42);

/**
 * Hero : un pack standard ouvert sur la table. Cinq vraies cartes du catalogue, tirées avec les
 * vrais taux (`GET /packs`), sont distribuées face cachée puis révélées une à une, la plus rare
 * en dernier. C'est le seul moment animé de la page ; « Ouvrir un autre pack » le rejoue.
 * Face cachée : dos standard seulement, rien de la rareté dans le DOM (règle anti-fuite).
 */
export function Table() {
  const [odds, setOdds] = useState<SlotOdds[] | null>(null);
  const [cards, setCards] = useState<CardView[] | null>(null);
  const [tirage, setTirage] = useState(0);
  const [phase, setPhase] = useState<Phase>('pret');
  const [revealed, setRevealed] = useState(0);
  const [levee, setLevee] = useState<number | null>(null);
  const [mesure, W] = useWidth<HTMLDivElement>();
  const timers = useRef<number[]>([]);

  const ouvrir = useCallback(async (o: SlotOdds[]) => {
    setCards(null);
    setPhase('pret');
    setRevealed(0);
    setLevee(null);
    try {
      const [drawn] = await Promise.all([drawDemoPack(o), chargerCarte()]);
      // Mode réduit : tout est déjà révélé, rien ne bouge. Sinon, les cartes partent du pack.
      const calme = reduit();
      setRevealed(calme ? drawn.length : 0);
      setPhase(calme ? 'fini' : 'pile');
      setLevee(calme ? drawn.length - 1 : null);
      setTirage((t) => t + 1);
      setCards(drawn);
    } catch {
      setCards([]);
    }
  }, []);

  useEffect(() => {
    let vivant = true;
    void standardOdds().then((o) => {
      if (!vivant) return;
      setOdds(o);
      void ouvrir(o);
    });
    return () => {
      vivant = false;
    };
  }, [ouvrir]);

  // Enchaînement : pile sur le pack, distribution, puis révélations (la plus rare en dernier).
  useEffect(() => {
    if (!cards?.length) return;
    const n = cards.length;
    if (reduit()) return;
    const at = (ms: number, f: () => void) => timers.current.push(window.setTimeout(f, ms));
    at(250, () => setPhase('donne'));
    let t = 250 + DEAL_MS + DEAL_STAGGER * (n - 1) + 150;
    cards.forEach((c, i) => {
      // Petite attente avant une dernière carte Boss ou mieux.
      if (i === n - 1 && rarityRank(c.rarity) >= rarityRank('boss')) t += 350;
      at(t, () => setRevealed(i + 1));
      t += REVEAL_EVERY;
    });
    at(t + 200, () => {
      setPhase('fini');
      setLevee(n - 1);
    });
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      timers.current = [];
    };
  }, [cards, tirage]);

  const s = W > 0 ? pas() : 0.42;
  const w = W > 0 ? Math.floor(W / (LEAD + 1 + 4 * s)) : 0;
  const h = w * RATIO;
  const haut = h * (AIR - 1) * 0.6; // marge au-dessus pour la carte levée

  const place = (i: number): CSSProperties => {
    if (phase === 'pile' || phase === 'pret') {
      return {
        transform: `translate(${w * 0.06}px, ${haut + h * 0.05}px) rotate(-6deg)`,
        zIndex: i + 1,
      };
    }
    const lift = levee === i ? -h * 0.08 : 0;
    const x = (LEAD + i * s) * w;
    const y = haut + Math.abs(i - 2) * h * 0.03 + lift;
    return {
      transform: `translate(${x}px, ${y}px) rotate(${(i - 2) * 2}deg)`,
      transitionDelay: phase === 'donne' ? `${i * DEAL_STAGGER}ms` : '0ms',
      zIndex: levee === i ? 20 : i + 1,
    };
  };

  const fini = phase === 'fini' && !!cards?.length;

  return (
    <div className="table">
      <div className="table__tapis" ref={mesure}>
        {w > 0 && (
          <div
            className={`paquet${phase === 'pret' ? '' : ' paquet--ouvert'}`}
            style={{ width: w * 0.9, height: h * 0.96, top: haut + h * 0.03 }}
            aria-hidden="true"
          >
            <BookMark size={Math.max(26, Math.round(w / 4 / 13) * 13)} />
            <span className="paquet__nom">Pack standard</span>
          </div>
        )}
        {w > 0 && cards && cards.length > 0 && (
          <ul className="table__cartes" aria-label="Cartes du pack">
            {cards.map((c, i) => (
              <li key={`${tirage}-${i}`} className="table__carte" style={place(i)}>
                <CarteLazy
                  card={c}
                  width={w}
                  flipped={i >= revealed}
                  tilt={fini && levee === i}
                  onActivate={() => setLevee(i)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="table__legende">
        <p>
          {cards && cards.length === 0
            ? 'Les cartes n’ont pas pu être chargées.'
            : 'Cinq cartes du catalogue, avec des raretés tirées à l’instant aux taux du pack standard. Touche une carte pour la mettre devant.'}
        </p>
        {odds && (
          <button
            type="button"
            className="lien-action"
            disabled={!fini && cards?.length !== 0}
            onClick={() => void ouvrir(odds)}
          >
            Ouvrir un autre pack
          </button>
        )}
      </div>

      <p className="visuellement-cache" aria-live="polite">
        {fini && cards
          ? `Dans ce pack : ${cards.map((c) => `${c.name}, ${RARITIES[c.rarity].label}`).join(' ; ')}.`
          : ''}
      </p>
    </div>
  );
}
