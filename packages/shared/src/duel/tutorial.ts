import { DUEL_RULES_DEFAULTS, type DuelCard, type DuelChoice, type DuelRules } from './engine';

/**
 * Tutoriel du duel (spec §23.0 bis, combat v2 du 31/10) : deck imposé, scénario toujours le même
 * (decks non mélangés, pas de minuteur). Cartes du tutoriel : ids négatifs, jamais dans une
 * collection.
 *
 * Tours : 1 attaque contre charge (interrompue, +30 % de famille), KO · 2 attaque contre parade
 * (la parade riposte) · 3 charge contre parade (garde brisée), KO · 4 parade contre attaque
 * (riposte), KO · 5 relève de la carte abîmée, parade et riposte (élan), 4ᵉ KO : victoire.
 */

/**
 * Règles du tutoriel, figées : le scénario ne bouge pas si on retouche `duel.rules` pendant la
 * bêta (4 KO pour gagner au lieu de 5, pour un tutoriel court).
 */
export const TUTORIAL_RULES: DuelRules = {
  ...DUEL_RULES_DEFAULTS,
  koToWin: 4,
  maxTurns: 12,
};
export interface TutorialCard extends DuelCard {
  /** Jeu IGDB (nom et jaquette du catalogue). */
  gameId: number;
  name: string;
}

const c = (o: TutorialCard): TutorialCard => o;

/**
 * Vrais jeux du catalogue (16/10), choisis parce que leurs stats tiennent le scénario (vérifié
 * par le moteur, `tutorial.test.ts`). Les stats sont figées ici : le scénario ne bouge pas si
 * une série recalcule les cartes.
 */
export const TUTORIAL_CARDS: TutorialCard[] = [
  // Joueur : main de départ (4), puis le deck.
  c({
    cardId: -1,
    gameId: 2691,
    name: 'Rock Band 3',
    rarity: 'bonus',
    family: 'action',
    atk: 93,
    def: 87,
    hp: 50,
    spd: 50,
    cost: 2,
  }),
  c({
    cardId: -2,
    gameId: 1644,
    name: 'James Bond 007: Everything or Nothing',
    rarity: 'bonus',
    family: 'tir',
    atk: 75,
    def: 89,
    hp: 50,
    spd: 50,
    cost: 2,
  }),
  c({
    cardId: -3,
    gameId: 361826,
    name: 'Denshattack!',
    rarity: 'starter',
    family: 'course',
    atk: 89,
    def: 69,
    hp: 68,
    spd: 41,
    cost: 1,
  }),
  c({
    cardId: -4,
    gameId: 1070,
    name: 'Super Mario World',
    rarity: 'hof',
    family: 'action',
    atk: 99,
    def: 99,
    hp: 42,
    spd: 67,
    cost: 6,
  }),
  c({
    cardId: -5,
    gameId: 347119,
    name: 'Romeo is a Dead Man',
    rarity: 'starter',
    family: 'tir',
    atk: 90,
    def: 67,
    hp: 73,
    spd: 36,
    cost: 1,
  }),
  c({
    cardId: -6,
    gameId: 341,
    name: "Harry Potter and the Sorcerer's Stone",
    rarity: 'combo',
    family: 'reflexion',
    atk: 49,
    def: 98,
    hp: 47,
    spd: 62,
    cost: 3,
  }),
  c({
    cardId: -7,
    gameId: 504,
    name: 'Fable III',
    rarity: 'combo',
    family: 'strategie',
    atk: 65,
    def: 97,
    hp: 77,
    spd: 32,
    cost: 3,
  }),
  // Bot.
  c({
    cardId: -11,
    gameId: 240514,
    name: 'Sticky Business',
    rarity: 'bonus',
    family: 'reflexion',
    atk: 65,
    def: 65,
    hp: 60,
    spd: 49,
    cost: 2,
  }),
  c({
    cardId: -12,
    gameId: 1406,
    name: 'Metal Slug Advance',
    rarity: 'bonus',
    family: 'tir',
    atk: 91,
    def: 84,
    hp: 12,
    spd: 97,
    cost: 2,
  }),
  c({
    cardId: -13,
    gameId: 109,
    name: 'L.A. Noire',
    rarity: 'final',
    family: 'strategie',
    atk: 93,
    def: 99,
    hp: 85,
    spd: 24,
    cost: 5,
  }),
  c({
    cardId: -14,
    gameId: 361027,
    name: 'Gamble With Your Friends',
    rarity: 'starter',
    family: 'strategie',
    atk: 42,
    def: 57,
    hp: 50,
    spd: 50,
    cost: 1,
  }),
  c({
    cardId: -15,
    gameId: 341592,
    name: 'Dead as Disco',
    rarity: 'starter',
    family: 'action',
    atk: 82,
    def: 57,
    hp: 50,
    spd: 50,
    cost: 1,
  }),
  c({
    cardId: -16,
    gameId: 347132,
    name: 'Marvel Tokon: Fighting Souls',
    rarity: 'starter',
    family: 'action',
    atk: 91,
    def: 67,
    hp: 50,
    spd: 50,
    cost: 1,
  }),
];

const strip = ({ name: _n, gameId: _g, ...card }: TutorialCard): DuelCard => card;
export const TUTORIAL_DECKS = {
  player: TUTORIAL_CARDS.slice(0, 7).map(strip),
  bot: TUTORIAL_CARDS.slice(7).map(strip),
};

/** Les `uid` suivent l'ordre des decks : joueur 1 à 7, bot 8 à 13. */
export const TUTORIAL_BOT_CHOICES: DuelChoice[] = [
  { play: 11, position: 'charge' },
  { play: 8, position: 'parry' },
  { position: 'parry' },
  { play: 9, position: 'attack' },
  { play: 12, position: 'attack' },
];

/** Choix attendu du joueur à chaque tour (seul permis pendant le tutoriel). */
export const TUTORIAL_PLAYER_CHOICES: DuelChoice[] = [
  { play: 1, position: 'attack' },
  { position: 'attack' },
  { position: 'charge' },
  { position: 'parry' },
  { play: 2, retreat: true, position: 'parry' },
];

export type TutorialHighlight =
  | 'stats'
  | 'deck'
  | 'energy'
  | 'hand'
  | 'position'
  | 'field'
  | 'result'
  | 'speed'
  | 'family'
  | 'budget';

/** Expression de Pix pendant l'étape (le tutoriel est raconté par Pix, décision du 25/10). */
export type TutorialMood = 'neutral' | 'happy' | 'surprised' | 'wink' | 'thinking';

export interface TutorialStep {
  /** Tour où la bulle s'affiche (avant le choix). */
  turn: number;
  title: string;
  /** Texte de repli ; la réplique de Pix est `pix.tuto.<n>` (i18n du front). */
  text: string;
  highlight: TutorialHighlight;
  mood: TutorialMood;
  key: string;
}

/** Les 8 étapes du tutoriel v2, une bulle courte chacune. */
export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    turn: 1,
    title: 'Les stats',
    highlight: 'stats',
    mood: 'neutral',
    key: 'pix.tuto.1',
    text: 'Chaque carte est un vrai jeu. PV : sa vie. ATK : ses dégâts. DEF : sa parade. VIT : qui frappe en premier. Le chiffre en haut : son coût en énergie.',
  },
  {
    turn: 1,
    title: 'Le but : des KO',
    highlight: 'deck',
    mood: 'thinking',
    key: 'pix.tuto.2',
    text: 'Mets 4 cartes adverses KO pour gagner (5 en vrai duel). Tu gagnes 2 d’énergie par tour.',
  },
  {
    turn: 1,
    title: 'Trois postures',
    highlight: 'position',
    mood: 'neutral',
    key: 'pix.tuto.3',
    text: 'Attaque bat Charge, Parade bat Attaque, Charge bat Parade. Les choix sont secrets. Pose Rock Band 3 en Attaque.',
  },
  {
    turn: 2,
    title: 'Attaque contre charge',
    highlight: 'family',
    mood: 'happy',
    key: 'pix.tuto.4',
    text: 'Ton attaque a coupé sa charge, avec +30 % de famille (Action bat Stratégie) : KO ! Attaque encore.',
  },
  {
    turn: 3,
    title: 'Parade contre attaque',
    highlight: 'result',
    mood: 'surprised',
    key: 'pix.tuto.5',
    text: 'Aïe : il a paré. Ton attaque est passée à peine et sa parade a riposté. Charge pour briser sa garde (1 énergie).',
  },
  {
    turn: 4,
    title: 'Charge contre parade',
    highlight: 'position',
    mood: 'wink',
    key: 'pix.tuto.6',
    text: 'Garde brisée, KO ! Il a paré deux fois de suite : rejouer la même posture l’affaiblit (élan). Metal Slug, très rapide, arrive : pare !',
  },
  {
    turn: 5,
    title: 'La relève',
    highlight: 'field',
    mood: 'thinking',
    key: 'pix.tuto.7',
    text: 'Rock Band 3 est presque KO. Fais la relève : il revient en main avec ses PV, James Bond le remplace (1 énergie + son coût).',
  },
  {
    turn: 5,
    title: 'Mort subite',
    highlight: 'budget',
    mood: 'happy',
    key: 'pix.tuto.8',
    text: 'Pare encore pour le 4ᵉ KO ! En vrai duel, dès le tour 12, les dégâts montent à chaque tour : ça ne s’éternise jamais.',
  },
];
