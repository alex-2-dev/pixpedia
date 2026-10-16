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
  name: string;
}

const c = (o: TutorialCard): TutorialCard => o;

export const TUTORIAL_CARDS: TutorialCard[] = [
  // Joueur : main de départ (4), puis le deck.
  c({
    cardId: -1,
    name: 'Éclair',
    rarity: 'bonus',
    family: 'action',
    atk: 60,
    def: 20,
    hp: 40,
    spd: 90,
    cost: 2,
  }),
  c({
    cardId: -2,
    name: 'Rempart',
    rarity: 'bonus',
    family: 'tir',
    atk: 30,
    def: 70,
    hp: 70,
    spd: 20,
    cost: 2,
  }),
  c({
    cardId: -3,
    name: 'Recrue',
    rarity: 'starter',
    family: 'course',
    atk: 30,
    def: 20,
    hp: 30,
    spd: 50,
    cost: 1,
  }),
  c({
    cardId: -4,
    name: 'Géant',
    rarity: 'hof',
    family: 'action',
    atk: 85,
    def: 50,
    hp: 95,
    spd: 60,
    cost: 6,
  }),
  c({
    cardId: -5,
    name: 'Éclaireur',
    rarity: 'starter',
    family: 'rpg',
    atk: 35,
    def: 15,
    hp: 30,
    spd: 70,
    cost: 1,
  }),
  c({
    cardId: -6,
    name: 'Sentinelle',
    rarity: 'combo',
    family: 'reflexion',
    atk: 45,
    def: 45,
    hp: 55,
    spd: 40,
    cost: 3,
  }),
  c({
    cardId: -7,
    name: 'Vétéran',
    rarity: 'combo',
    family: 'strategie',
    atk: 55,
    def: 35,
    hp: 60,
    spd: 45,
    cost: 3,
  }),
  // Bot.
  c({
    cardId: -11,
    name: 'Tortue',
    rarity: 'bonus',
    family: 'course',
    atk: 40,
    def: 10,
    hp: 35,
    spd: 20,
    cost: 2,
  }),
  c({
    cardId: -12,
    name: 'Muraille',
    rarity: 'bonus',
    family: 'tir',
    atk: 30,
    def: 30,
    hp: 60,
    spd: 30,
    cost: 2,
  }),
  c({
    cardId: -13,
    name: 'Colosse',
    rarity: 'final',
    family: 'strategie',
    atk: 80,
    def: 40,
    hp: 90,
    spd: 40,
    cost: 5,
  }),
  c({
    cardId: -14,
    name: 'Gobelin',
    rarity: 'starter',
    family: 'rpg',
    atk: 20,
    def: 10,
    hp: 30,
    spd: 30,
    cost: 1,
  }),
  c({
    cardId: -15,
    name: 'Lutin',
    rarity: 'starter',
    family: 'reflexion',
    atk: 25,
    def: 10,
    hp: 30,
    spd: 35,
    cost: 1,
  }),
  c({
    cardId: -16,
    name: 'Rôdeur',
    rarity: 'starter',
    family: 'course',
    atk: 25,
    def: 10,
    hp: 30,
    spd: 25,
    cost: 1,
  }),
];

const strip = ({ name: _n, ...card }: TutorialCard): DuelCard => card;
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
  'stats' | 'deck' | 'energy' | 'hand' | 'position' | 'field' | 'result';

export interface TutorialStep {
  /** Tour où la bulle s'affiche (avant le choix). */
  turn: number;
  title: string;
  text: string;
  highlight: TutorialHighlight;
}

/** Les 10 étapes du §23.0 bis, une bulle courte chacune. */
export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    turn: 1,
    title: 'Les stats',
    highlight: 'stats',
    text: 'PV : la vie de la carte. ATK : ses dégâts. DEF : réduit les dégâts reçus. VIT : qui frappe en premier. Coût : l’énergie pour la poser.',
  },
  {
    turn: 1,
    title: 'Ton deck, c’est ta vie',
    highlight: 'deck',
    text: 'Pas de points de vie de joueur : celui qui n’a plus aucune carte perd.',
  },
  {
    turn: 1,
    title: 'Pose et énergie',
    highlight: 'energy',
    text: 'Tu gagnes 2 d’énergie par tour. Pose Éclair (coût 2) en attaque.',
  },
  {
    turn: 2,
    title: 'Attaque contre attaque',
    highlight: 'result',
    text: 'Éclair est plus rapide : il a frappé le premier et détruit la Tortue avant qu’elle riposte. Attaque la Muraille.',
  },
  {
    turn: 3,
    title: 'Attaque contre défense',
    highlight: 'result',
    text: 'La Muraille se défendait : dégâts réduits (ATK − DEF), et pas de riposte. Cette fois, mets-toi en défense.',
  },
  {
    turn: 4,
    title: 'Défense contre défense',
    highlight: 'result',
    text: 'Deux défenses : rien ne se passe. C’est tout l’intérêt du bluff. Reste en défense.',
  },
  {
    turn: 5,
    title: 'Ta carte survit',
    highlight: 'field',
    text: 'Éclair a encaissé, il reste en jeu avec ses PV abîmés. Repasse-le en attaque.',
  },
  {
    turn: 6,
    title: 'Les familles',
    highlight: 'stats',
    text: 'Action fait +20 % de dégâts à Stratégie. Le Colosse arrive : attaque quand même, tu verras le bonus.',
  },
  {
    turn: 7,
    title: 'Garder de l’énergie',
    highlight: 'energy',
    text: 'Tu as gardé ton énergie (jusqu’à 10) : pose le Géant, ta plus grosse carte.',
  },
  {
    turn: 10,
    title: 'Fatigue et fin',
    highlight: 'deck',
    text: 'Depuis le tour 6, chacun défausse une carte de son deck par tour : un duel ne s’éternise jamais. Le bot pose sa dernière carte : achève-la !',
  },
];
