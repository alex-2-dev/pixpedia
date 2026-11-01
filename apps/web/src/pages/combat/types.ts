import type {
  CardView,
  DuelEvent,
  DuelRules,
  DuelUnit,
  Position,
  TutorialStep,
} from '@pixpedia/shared';

/** Écran Combat (`GET /duel`). */
export interface DuelHub {
  combatPackTypeId: number | null;
  rating: number;
  rank: { key: string; label: string };
  games: number;
  wins: number;
  placementLeft: number;
  combatPacks: number;
  tutorial: { done: boolean; step: number };
  tips: boolean;
  decks: { id: number; name: string; updatedAt: string }[];
  active: { id: number; mode: string } | null;
  rules: DuelRules;
}

export interface DuelLeaderboard {
  entries: {
    rank: number;
    username: string;
    rating: number;
    tier: { key: string; label: string };
    games: number;
    wins: number;
    me: boolean;
  }[];
}

export type DuelCardView = CardView & { discovered: boolean };

/** Une partie vue par le joueur (`GET /duels/:id`). */
export interface DuelGame {
  id: number;
  mode: 'bot' | 'ranked' | 'tutorial' | 'friendly';
  side: 0 | 1;
  status: 'active' | 'over';
  opponent: string | null;
  bot: string | null;
  deadline: string | null;
  myChoiceLocked: boolean;
  opponentLocked: boolean;
  view: {
    turn: number;
    over: { winner: 0 | 1 | null; reason: string } | null;
    /** Combat v2 : KO à infliger, multiplicateur de mort subite du tour. */
    koToWin: number;
    suddenDeath: number;
    me: {
      hand: DuelUnit[];
      field: { unit: DuelUnit; position: Position } | null;
      energy: number;
      deck: number;
      left: number;
      playable: number[];
      retreatable: number[];
      history: Position[];
      ko: number;
    };
    opponent: {
      field: { unit: DuelUnit; position: Position } | null;
      energy: number;
      hand: number;
      deck: number;
      left: number;
      history: Position[];
      ko: number;
    };
  };
  last: { turn: number; events: DuelEvent[] } | null;
  winner: 0 | 1 | null;
  reason: string | null;
  ratingDelta: number | null;
  rewarded: boolean;
  cards: Record<string, DuelCardView>;
  tutorialSteps: TutorialStep[] | null;
}

export interface DuelCollectionCard {
  cardId: number;
  rarity: CardView['rarity'];
  family: CardView['family'];
  atk: number;
  def: number;
  hp: number;
  spd: number;
  cost: number;
  quantity: number;
  view: DuelCardView;
}

/** Joueur trouvé par la recherche de défi. */
export interface DuelPlayer {
  username: string;
  rank: { key: string; label: string };
  inDuel: boolean;
}

export interface DuelChallenge {
  id: number;
  from: string;
  to: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired';
  duelId: number | null;
  expiresAt: string;
}

export interface DuelChallenges {
  incoming: DuelChallenge[];
  outgoing: DuelChallenge[];
}

/** Réponse de la file du classé : un duel trouvé, ou l'état de la recherche. */
export interface QueueState {
  duelId: number | null;
  searching?: number;
  waitedSeconds?: number;
}
