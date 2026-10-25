import { DUEL_RULES_DEFAULTS, type DuelCard, type DuelChoice, type DuelRules } from './engine';

/**
 * Tutoriel du duel (spec §23.0 bis) : deck imposé, scénario toujours le même (decks non mélangés,
 * pas de minuteur). Cartes du tutoriel : ids négatifs, jamais dans une collection.
 *
 * Tours : 1 la plus rapide gagne · 2 attaque contre défense · 3 défense contre défense ·
 * 4 la carte survit, abîmée · 5 elle repasse en attaque · 6 +20 % de famille · 7 énergie gardée,
 * grosse carte · 8 et 9 elle enchaîne · 10 le bot n'a plus de cartes (fatigue depuis le tour 6).
 */

/**
 * Règles du tutoriel, figées : le scénario ne bouge pas si on retouche `duel.rules` pendant la
 * bêta (fatigue au tour 6, comme en duel au 16/10).
 */
export const TUTORIAL_RULES: DuelRules = {
  ...DUEL_RULES_DEFAULTS,
  fatigueFromTurn: 6,
  maxTurns: 24,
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
  { play: 8, position: 'attack' },
  { play: 9, position: 'defense' },
  { position: 'defense' },
  { position: 'attack' },
  { position: 'defense' },
  { play: 10, position: 'attack' },
  { position: 'attack' },
  { play: 11, position: 'defense' },
  { play: 12, position: 'attack' },
  { play: 13, position: 'attack' },
];

/** Choix attendu du joueur à chaque tour (seul permis pendant le tutoriel). */
export const TUTORIAL_PLAYER_CHOICES: DuelChoice[] = [
  { play: 1, position: 'attack' },
  { position: 'attack' },
  { position: 'defense' },
  { position: 'defense' },
  { position: 'attack' },
  { position: 'attack' },
  { play: 4, position: 'attack' },
  { position: 'attack' },
  { position: 'attack' },
  { position: 'attack' },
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

/** Les 10 étapes du §23.0 bis, une bulle courte chacune. */
export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    turn: 1,
    title: 'Les stats',
    highlight: 'stats',
    mood: 'neutral',
    key: 'pix.tuto.1',
    text: 'Chaque carte est un vrai jeu. PV : sa vie. ATK : ses dégâts. DEF : réduit les dégâts reçus. VIT : qui frappe en premier. Le chiffre en haut : son coût en énergie.',
  },
  {
    turn: 1,
    title: 'Ton deck, c’est ta vie',
    highlight: 'deck',
    mood: 'thinking',
    key: 'pix.tuto.2',
    text: 'Pas de points de vie de joueur : celui qui n’a plus aucune carte perd.',
  },
  {
    turn: 1,
    title: 'Pose et énergie',
    highlight: 'energy',
    mood: 'neutral',
    key: 'pix.tuto.3',
    text: 'Tu gagnes 2 d’énergie par tour. Pose Rock Band 3 (coût 2) en attaque.',
  },
  {
    turn: 2,
    title: 'Attaque contre attaque',
    highlight: 'speed',
    mood: 'happy',
    key: 'pix.tuto.4',
    text: 'Rock Band 3 était plus rapide : il a frappé le premier et détruit Sticky Business avant sa riposte. Attaque Metal Slug Advance.',
  },
  {
    turn: 3,
    title: 'Attaque contre défense',
    highlight: 'position',
    mood: 'wink',
    key: 'pix.tuto.5',
    text: 'Metal Slug Advance se défendait : dégâts réduits (ATK − DEF), et pas de riposte. Cette fois, mets-toi en défense.',
  },
  {
    turn: 4,
    title: 'Défense contre défense',
    highlight: 'position',
    mood: 'thinking',
    key: 'pix.tuto.6',
    text: 'Deux défenses : rien ne se passe. C’est tout l’intérêt du bluff. Reste en défense.',
  },
  {
    turn: 5,
    title: 'Ta carte survit',
    highlight: 'field',
    mood: 'happy',
    key: 'pix.tuto.7',
    text: 'Rock Band 3 a encaissé, il reste en jeu avec ses PV abîmés. Repasse-le en attaque.',
  },
  {
    turn: 6,
    title: 'Les familles',
    highlight: 'family',
    mood: 'surprised',
    key: 'pix.tuto.8',
    text: 'Action fait +20 % de dégâts à Stratégie. L.A. Noire arrive : attaque quand même, tu verras le bonus.',
  },
  {
    turn: 7,
    title: 'Garder de l’énergie',
    highlight: 'budget',
    mood: 'wink',
    key: 'pix.tuto.9',
    text: 'Tu as gardé ton énergie (jusqu’à 10) : pose Super Mario World, ta carte Hall of Fame.',
  },
  {
    turn: 10,
    title: 'Fatigue et fin',
    highlight: 'deck',
    mood: 'happy',
    key: 'pix.tuto.10',
    text: 'Depuis le tour 6, chacun défausse une carte de son deck par tour : un duel ne s’éternise jamais. Le bot pose sa dernière carte : achève-la !',
  },
];
