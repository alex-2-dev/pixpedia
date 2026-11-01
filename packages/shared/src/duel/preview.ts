import {
  BEATS,
  POSITIONS,
  normalizePosition,
  resolveTurn,
  type DuelRules,
  type DuelSide,
  type DuelState,
  type DuelUnit,
  type Position,
} from './engine';

/** Ce qu'un joueur sait au moment de choisir (sa vue, `playerView`). */
export interface PreviewInput {
  turn: number;
  me: {
    field: { unit: DuelUnit; position: Position } | null;
    energy: number;
    history: Position[];
  };
  opponent: {
    field: { unit: DuelUnit; position: Position } | null;
    energy: number;
    history: Position[];
  };
}

export interface ClashPreview {
  /** Posture adverse supposée. */
  theirs: Position;
  /** Dégâts infligés et reçus (élan, famille et mort subite compris). */
  dealt: number;
  taken: number;
  outcome: 'win' | 'lose' | 'even';
  koThem: boolean;
  koMe: boolean;
  /** Énergie gagnée (deux parades). */
  energy: number;
}

/**
 * Aperçu du combat v2 (retour #14) : pour la posture choisie, ce qui arriverait contre chacune
 * des trois postures adverses, avec la vraie résolution du moteur. `posing` : la carte de la main
 * que le joueur s'apprête à poser (ou à faire entrer en relève). Rien de secret : seulement la vue
 * du joueur (carte adverse en jeu et postures déjà jouées).
 */
export function previewClash(
  input: PreviewInput,
  mine: Position,
  rules: DuelRules,
  posing?: DuelUnit | null,
): ClashPreview[] | null {
  const myUnit = posing ?? input.me.field?.unit ?? null;
  const theirField = input.opponent.field;
  if (!myUnit || !theirField) return null;
  const side = (
    field: { unit: DuelUnit; position: Position },
    energy: number,
    history: Position[],
  ): DuelSide => ({
    deck: [],
    // Une carte en main pour que la partie ne s'arrête pas faute de cartes.
    hand: [{ ...field.unit, uid: -field.unit.uid - 1 }],
    field: { unit: { ...field.unit }, position: normalizePosition(field.position) },
    energy,
    destroyed: 0,
    discarded: 0,
    history: history.map(normalizePosition),
  });
  const energy =
    input.me.energy - (posing && posing.uid !== input.me.field?.unit.uid ? posing.card.cost : 0);
  const state: DuelState = {
    turn: input.turn,
    over: null,
    sides: [
      side({ unit: myUnit, position: 'parry' }, Math.max(0, energy), input.me.history),
      side(theirField, input.opponent.energy, input.opponent.history),
    ],
  };
  return POSITIONS.map((theirs) => {
    const { events } = resolveTurn(state, [{ position: mine }, { position: theirs }], {
      ...rules,
      koToWin: 99,
      maxTurns: 999,
    });
    const sum = (from: 0 | 1) =>
      events.reduce((n, e) => (e.type === 'hit' && e.from === from ? n + e.damage : n), 0);
    const real = events.find((e) => e.type === 'position' && e.side === 0);
    const played = real && real.type === 'position' ? real.position : mine;
    return {
      theirs,
      dealt: sum(0),
      taken: sum(1),
      outcome: BEATS[played] === theirs ? 'win' : BEATS[theirs] === played ? 'lose' : 'even',
      koThem: events.some((e) => e.type === 'destroyed' && e.side === 1),
      koMe: events.some((e) => e.type === 'destroyed' && e.side === 0),
      energy: events.reduce((n, e) => (e.type === 'energy' && e.side === 0 ? n + e.amount : n), 0),
    };
  });
}
