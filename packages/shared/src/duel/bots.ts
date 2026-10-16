import { FAMILY_BEATS, type Family } from '../constants';
import {
  damage,
  playable,
  type DuelCard,
  type DuelChoice,
  type DuelRules,
  type DuelState,
  type Position,
  type Side,
} from './engine';

/**
 * Bots du duel (§23.0 : 5 premiers matchs, adversaire absent, simulation d'équilibrage). Ils ne
 * voient que ce qu'un joueur voit : leur main, la carte en jeu adverse et sa position du tour
 * précédent ; jamais la main ni le choix secret de l'adversaire.
 */
export type DuelBot = (
  state: DuelState,
  side: Side,
  rules: DuelRules,
  rng: () => number,
) => DuelChoice;

const other = (s: Side): Side => (s === 0 ? 1 : 0);

/** Choix au hasard parmi les coups permis. */
export const randomBot: DuelBot = (state, side, _rules, rng) => {
  const options = playable(state, side);
  const position: Position = rng() < 0.5 ? 'attack' : 'defense';
  if (state.sides[side].field || !options.length) return { position };
  return { play: options[Math.floor(rng() * options.length)]!.uid, position };
};

/** Tours qu'il faut à `a` pour détruire `b` (PV du moment). */
const turnsToKill = (a: DuelCard, b: { card: DuelCard; hp: number }, pos: Position, r: DuelRules) =>
  Math.ceil(b.hp / damage(a, b.card, pos, r).damage);

/**
 * Bot « joueur moyen » : pose la carte qui a l'avantage de famille ou la plus forte qu'il peut
 * payer, en gardant de l'énergie pour une grosse carte au tour suivant ; attaque quand il gagne
 * l'échange, se défend quand il le perd, avec une part de bluff (`bluff`, 0 à 1).
 */
export function smartBot(bluff = 0.15): DuelBot {
  return (state, side, rules, rng) => {
    const me = state.sides[side];
    const them = state.sides[other(side)].field;
    let unit = me.field?.unit ?? null;
    let play: number | null = null;
    if (!me.field) {
      const options = playable(state, side);
      if (options.length) {
        const score = (c: DuelCard) =>
          c.atk +
          c.hp +
          c.def / 2 +
          c.spd / 3 +
          (them && FAMILY_BEATS[c.family as Family] === them.unit.card.family ? 40 : 0) -
          (them && FAMILY_BEATS[them.unit.card.family] === c.family ? 25 : 0);
        // Économie : poser la moins chère si une carte bien plus forte devient payable ensuite.
        const best = [...options].sort((a, b) => score(b.card) - score(a.card))[0]!;
        const cheapest = [...options].sort((a, b) => a.card.cost - b.card.cost)[0]!;
        const after = Math.min(
          rules.energyMax,
          me.energy - cheapest.card.cost + rules.energyPerTurn,
        );
        const saving =
          cheapest !== best &&
          me.hand.some(
            (u) =>
              u.card.cost > me.energy &&
              u.card.cost <= after &&
              score(u.card) > score(best.card) + 40,
          );
        const pick = saving ? cheapest : best;
        play = pick.uid;
        unit = pick;
      }
    }
    if (!unit) return { play: null, position: 'defense' };
    // Position : sans carte adverse, on attaque (défausse de son deck).
    if (!them) return { play, position: 'attack' };
    const mine = { card: unit.card, hp: unit.hp };
    const theirs = them.unit;
    const iKill = turnsToKill(unit.card, theirs, 'attack', rules);
    const theyKill = turnsToKill(theirs.card, mine, 'attack', rules);
    const faster = unit.card.spd > theirs.card.spd;
    const winsTrade = iKill < theyKill || (iKill === theyKill && faster);
    let position: Position = winsTrade ? 'attack' : 'defense';
    // Contre une carte qui se défend, attaquer est presque toujours bon (pas de riposte).
    if (them.position === 'defense' && rng() < 0.7) position = 'attack';
    if (rng() < bluff) position = position === 'attack' ? 'defense' : 'attack';
    return { play, position };
  };
}
