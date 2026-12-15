import type { ShopOfferKind } from '@pixpedia/shared';
import type { PixLook } from './pix/useMyPix';
import type {
  CardDesign,
  CardView,
  EditionView,
  Preferences,
  Finish,
  CopyEdition,
  Rarity,
  SeasonSeal,
  SetType,
  SlotOdds,
} from '@pixpedia/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** Corps complet de l'erreur (contrôles manquants, contraste du thème…). */
    readonly body: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

/** Messages affichés pour les codes d'erreur de l'API. */
const MESSAGES: Record<string, string> = {
  invalid_credentials: 'Email ou mot de passe incorrect.',
  username_taken: 'Ce pseudo est déjà pris.',
  account_exists: 'Un compte existe déjà avec cet email.',
  invalid_input: 'Certains champs ne sont pas valides.',
  no_packs_available: 'Plus de pack disponible pour le moment.',
  not_enough_duplicates: 'Pas assez de doublons à recycler.',
  pack_type_not_found: 'Ce pack n’est plus disponible.',
  not_enough_shards: 'Pas assez d’éclats.',
  // Octets (chantier B).
  payments_unavailable: 'Les paiements sont indisponibles pour le moment.',
  payments_closed: 'Les achats d’Octets ne sont pas encore ouverts.',
  subscription_closed: 'Pixpedia+ n’est pas encore ouvert.',
  already_subscribed: 'Tu es déjà abonné à Pixpedia+.',
  no_subscription: 'Aucun abonnement Pixpedia+ en cours.',
  not_subscriber: 'Le pack abonné est réservé aux abonnés Pixpedia+.',
  subscriber_pack_used: 'Tu as ouvert tes packs abonnés du jour. Les prochains arrivent à minuit.',
  subscriber_pack_wait: 'Ton prochain pack abonné arrive 3 h après le précédent.',
  showcase_too_big: 'Ta vitrine a trop de cartes : 6 au plus, 12 avec Pixpedia+.',
  country: 'Les achats sont ouverts en France seulement.',
  birth_month_required: 'Indique d’abord ton mois de naissance.',
  too_young: 'Il faut avoir au moins 15 ans.',
  invalid_birth_month: 'Mois de naissance invalide.',
  birth_month_already_set: 'Ton mois de naissance est déjà enregistré.',
  parental_consent_required: 'Tu as moins de 18 ans : coche l’accord de tes parents.',
  withdrawal_waiver_required: 'Coche la case de livraison immédiate pour continuer.',
  blocked: 'Tes achats sont bloqués (remboursement ou contestation en cours). Écris-nous.',
  cap_minor: 'Plafond de dépense du mois atteint pour les moins de 18 ans.',
  cap_monthly: 'Plafond de dépense du mois atteint.',
  unknown_bundle: 'Ce lot n’existe plus.',
  payment_provider_error: 'Le paiement n’a pas pu démarrer. Réessaie dans un instant.',
  not_enough_octets: 'Pas assez d’Octets.',
  offer_already_owned: 'Tu l’as déjà.',
  rewarded_daily_limit:
    'Tu as déjà regardé toutes tes pubs de ce type aujourd’hui (comptes liés compris).',
  rewarded_unavailable: 'Rien à gagner avec cette pub pour l’instant.',
  rewarded_too_early: 'La pub n’est pas encore finie.',
  rewarded_expired: 'Trop tard : relance une pub.',
  rewarded_invalid_token: 'Cette pub a déjà été comptée.',
  rewarded_too_many: 'Trop de pubs lancées sans aller au bout : réessaie dans quelques minutes.',
  offer_not_found: 'Cette offre n’est plus disponible.',
  shop_pack_unavailable: 'Ce pack n’est plus en boutique : la sélection a changé.',
  unauthenticated: 'Connecte-toi pour continuer.',
  rate_limited: 'Trop de tentatives, réessaie dans un moment.',
  network: 'Le serveur ne répond pas. Vérifie ta connexion.',
  internal_error: 'Le serveur a rencontré un problème. Réessaie dans un instant.',
  invalid_invite: 'Code d’invitation invalide, déjà utilisé ou expiré.',
  beta_full: 'La bêta est complète pour l’instant. Inscris-toi sur la liste d’attente.',
  wrong_password: 'Mot de passe incorrect.',
  forbidden: 'Accès réservé.',
  already_verified: 'Ton adresse email est déjà confirmée.',
  mail_unavailable: 'L’envoi d’emails est indisponible pour le moment, réessaie plus tard.',
  invalid_token: 'Ce lien n’est plus valable.',
  password_mismatch: 'Les deux mots de passe ne sont pas identiques.',
  recycle_cap_reached:
    'Plafond de la semaine atteint : tes doublons t’attendent, tu pourras les transformer lundi.',
  shop_weekly_limit: 'Tu as acheté tes 10 packs de la semaine. Nouveaux achats lundi.',
  forge_season_limit: 'Limite de la saison atteinte pour cette rareté.',
  forge_not_enough_shards: 'Pas assez d’éclats pour la fabriquer.',
  forge_not_eligible: 'Cette carte ne peut pas être fabriquée.',
  edition_locked: 'Tire d’abord cette édition dans un pack pour pouvoir l’afficher.',
  wishlist_full: 'Ta liste de souhaits est pleine (5 cartes).',
  reroll_used: 'Tu as déjà remplacé une mission aujourd’hui.',
  mission_completed: 'Cette mission est déjà réussie.',
  forge_hof_random: 'Les Hall of Fame se forgent au hasard, depuis la page Forge.',
  forge_hof_unavailable: 'Aucun Hall of Fame à forger pour l’instant.',
  forge_not_discovered: 'Seules les cartes que tu as déjà tirées se fabriquent.',
  first_week_over: 'Le choix de la franchise favorite se fait pendant ta première semaine.',
  favorite_season_limit: 'Tu as déjà changé de franchise favorite cette saison.',
  no_season: 'Pas de saison en cours.',
  no_season_packs: 'Plus de pack de saison pour le moment : le prochain arrive bientôt.',
  not_enough_tokens: 'Pas assez de jetons de saison.',
  already_owned: 'Tu as déjà cette carte dans ton set de saison.',
  card_not_in_season: 'Cette carte n’est pas dans le set de la saison.',
  not_enough_pixels: 'Pas assez de Pixels.',
  pixel_weekly_limit: 'Tu as pris tes packs Pixels de la semaine. Nouveaux achats lundi.',
  player_not_found: 'Joueur introuvable.',
  avatar_locked: 'Cet avatar n’est pas encore débloqué.',
  title_locked: 'Ce titre n’est pas encore débloqué.',
  friend_self: 'C’est toi !',
  already_friends: 'Vous êtes déjà amis.',
  friends_full: 'Tu as atteint 200 amis.',
  friends_full_other: 'Ce joueur a atteint 200 amis.',
  request_not_found: 'Cette demande n’existe plus.',
  clan_not_found: 'Ce clan n’existe pas.',
  clan_account_too_new: 'Il faut un compte de plus de 7 jours pour créer un clan.',
  already_in_clan: 'Tu es déjà dans un clan.',
  username_reserved: 'Ce pseudo est réservé par une pré-inscription.',
  prereg_not_found: 'Ce lien n’est plus valable.',
  faction_switch_used: 'Tu as déjà changé de camp cette saison.',
  quest_not_done: 'Cette quête n’est pas encore finie.',
  quest_claimed: 'Récompense déjà reçue.',
  quest_locked: 'Cette quête se débloque plus tard dans la saison.',
  quest_not_found: 'Quête introuvable.',
  quest_primary_only: 'Les quêtes Discord se font sur ton compte principal.',
  season_not_playing: 'La saison n’est pas en cours.',
  faction_switch_closed: 'Plus de changement de camp pendant les derniers jours de la saison.',
  faction_not_chosen: 'Choisis d’abord un camp.',
  faction_same: 'Tu es déjà dans ce camp.',
  clan_cooldown: 'Tu viens de quitter un clan : tu pourras en rejoindre un autre {until}.',
  clan_taken: 'Ce nom ou ce tag est déjà pris.',
  clan_full: 'Ce clan est complet.',
  clan_invite_only: 'Ce clan recrute uniquement sur invitation.',
  clan_forbidden: 'Ton rôle dans le clan ne le permet pas.',
  clan_officers_full: 'Le clan a déjà le maximum d’officiers.',
  player_in_clan: 'Ce joueur est déjà dans un clan.',
  no_clan: 'Tu n’es dans aucun clan.',
  no_clan_packs: 'Plus de pack de clan.',
  chest_opened: 'Tu as déjà ouvert le coffre de cette semaine.',
  chest_no_objective: 'Aucun objectif rempli la semaine dernière : pas de coffre.',
  chest_too_new: 'Arrivé trop récemment : le coffre sera pour la semaine prochaine.',
  chest_inactive: 'Tu n’as pas participé la semaine dernière : pas de coffre cette fois.',
  oauth_unavailable: 'Ce service n’est pas encore branché.',
  oauth_not_linked:
    'Aucun compte Pixpedia n’est lié à ce compte. Connecte-toi avec ton email, puis lie-le dans tes réglages.',
  oauth_state: 'La demande a expiré : recommence.',
  oauth_failed: 'Le service n’a pas répondu correctement : réessaie dans un instant.',
  oauth_cancelled: 'Connexion annulée.',
  oauth_linked_elsewhere: 'Ce compte est déjà lié à un autre joueur Pixpedia.',
  avatar_invalid: 'Ce fichier n’est pas une image lisible (PNG, JPEG, WebP ou GIF).',
  avatar_too_big: 'Image trop lourde (5 Mo au plus).',
  avatar_daily_limit: 'Tu as importé 5 images aujourd’hui : réessaie demain.',
  avatar_card_not_owned: 'Cette carte n’est plus dans ta collection.',
  avatar_card_missing: 'Choisis une carte.',
  avatar_upload_missing: 'Importe d’abord une image.',
  trade_account_too_new: 'Les échanges s’ouvrent aux comptes de plus de {days} (les deux joueurs).',
  trade_pending_full: 'Tu as déjà 10 propositions en attente.',
  trade_copy_unavailable: 'Une des cartes n’est plus disponible : l’échange n’a pas eu lieu.',
  trade_invalid: 'Cet échange ne respecte pas les règles.',
  trade_not_found: 'Cet échange n’existe plus.',
  trade_accepted: 'Cet échange a déjà été accepté.',
  trade_declined: 'Cet échange a été refusé.',
  trade_cancelled: 'Cet échange a été annulé.',
  trade_expired: 'Cet échange a expiré.',
  trade_failed: 'Cet échange a échoué.',
  trade_daily_limit: 'Tu as fait tous tes échanges du jour. Reviens demain !',
  trade_daily_limit_other: 'Ce joueur a fait tous ses échanges du jour.',
  trade_confirm_required: 'Confirme l’échange en retapant le pseudo de l’autre joueur.',
  trade_confirm_too_soon: 'Prends une seconde pour vérifier l’échange, puis confirme.',
  trade_confirm_username: 'Ce n’est pas le bon pseudo : l’échange n’a pas eu lieu.',
  gift_linked: 'Pas de don entre tes comptes liés.',
  gift_too_many: 'Trop de cartes pour un seul don.',
  gift_copy_unavailable: 'Une des cartes n’est plus disponible : le don n’a pas eu lieu.',
  gift_daily_limit: 'Tu as fait tous tes dons du jour. Reviens demain !',
  gift_daily_limit_other: 'Ce joueur a reçu ou fait tous ses dons du jour.',
  gift_confirm_required: 'Confirme le don en retapant le pseudo du joueur.',
  gift_confirm_too_soon: 'Prends une seconde pour vérifier le don, puis confirme.',
  gift_confirm_username: 'Ce n’est pas le bon pseudo : le don n’a pas eu lieu.',
  csrf_origin: 'Action refusée : elle ne vient pas de Pixpedia.',
  csrf_token: 'Action refusée pour ta sécurité. Recharge la page et réessaie.',
  market_account_too_new: 'La vente s’ouvre aux comptes de plus de {days}.',
  market_country: 'La vente n’est pas disponible dans ton pays.',
  market_active_full: 'Tu as déjà le maximum d’annonces en cours.',
  market_daily_limit: 'Tu as mis en vente le maximum de cartes aujourd’hui.',
  market_copy_unavailable:
    'Cette carte ne peut pas être vendue (dernier exemplaire, liée ou déjà en vente).',
  market_price: 'Ce prix n’est pas accepté.',
  market_own_listing: 'C’est ta propre annonce.',
  listing_not_found: 'Cette annonce n’est plus disponible.',
  not_enough_coins: 'Pas assez de coins.',
  event_not_found: 'Cet événement n’existe pas.',
  event_closed: 'Les pronostics de cet événement sont fermés.',
  event_account_too_new: 'Les pronostics s’ouvrent aux comptes de plus de 30 jours.',
  match_locked: 'Ce match a commencé : pronostics fermés.',
  match_not_found: 'Ce match n’existe plus.',
  event_pack_daily: 'Tu as ouvert ton pack de l’événement aujourd’hui. Reviens demain !',
  event_pool_empty: 'Aucun jeu ne correspond au thème de cet événement.',
  referral_invalid: 'Ce code de parrainage n’existe pas.',
  referral_self: 'Tu ne peux pas être ton propre parrain.',
  referral_too_late: 'Le parrain se choisit dans les 7 jours qui suivent l’inscription.',
  referral_already: 'Tu as déjà un parrain.',
  referral_transfer:
    'Pas d’échange ni de vente entre parrain et filleul pendant les 30 premiers jours.',
  no_referral_packs: 'Plus de pack de ce type.',
  react_self: 'Tu ne peux pas réagir à ta propre activité.',
  activity_not_found: 'Cette activité n’existe plus.',
  showcase_not_owned: 'Une carte de la vitrine n’est plus dans ta collection.',
  account_banned: 'Ce compte est suspendu par la modération.',
  beta_testers_only: 'La bêta est réservée aux testeurs. Le jeu est sur play.pixpedia.fr.',
  link_group_full: 'Ce Discord a déjà 5 comptes Pixpedia liés : c’est le maximum.',
  link_cooldown:
    'Ce compte a été délié il y a moins de 30 jours : il ne peut pas encore être lié ailleurs.',
  link_other_group: 'Ce compte est déjà lié à un autre Discord. Délie-le d’abord.',
  twitch_other_group: 'Ce Twitch est déjà lié à des comptes d’un autre groupe Discord.',
  link_not_found: 'Ce compte ne fait pas partie de tes comptes liés.',
  primary_once_per_season: 'Tu as déjà changé de compte principal cette saison.',
  linked_trade: 'Les échanges entre tes comptes liés ne sont possibles qu’avec des doublons.',
  linked_market: 'Pas de vente ni d’achat entre tes comptes liés.',
  linked_referral: 'Pas de parrainage entre tes comptes liés.',
  linked_prediction:
    'Un seul pronostic par match pour tous tes comptes liés : un autre compte a déjà choisi.',
  linked_faction: 'Tes comptes liés sont déjà dans une autre faction : c’est la même pour tous.',
  linked_clan: 'Un autre de tes comptes liés compte déjà pour ce clan : le coffre est pour lui.',
  switch_not_linked: 'Ce compte n’est pas lié au même Discord.',
};

/**
 * Message d'erreur en français. `{days}` et `{until}` sont remplis avec le détail envoyé par
 * l'API (réglage en vigueur), jamais écrits en dur.
 */
export function errorMessage(err: unknown): string {
  const code = err instanceof ApiError ? err.code : 'network';
  const body =
    err instanceof ApiError ? (err.body as Record<string, unknown> | undefined) : undefined;
  const text = MESSAGES[code] ?? 'Une erreur est survenue.';
  return text
    .replace('{days}', () => {
      const d = Number(body?.days);
      return Number.isFinite(d) ? `${d} jour${d > 1 ? 's' : ''}` : 'quelques jours';
    })
    .replace('{until}', () => {
      const u = typeof body?.until === 'string' ? new Date(body.until) : null;
      return u && !Number.isNaN(u.getTime())
        ? `le ${u.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' })}`
        : 'bientôt';
    });
}

/**
 * Jeton anti-CSRF (04/12) : renvoyé par l'API dans l'en-tête `x-csrf-token` de chaque réponse
 * (dérivé de la session), gardé en mémoire seulement et renvoyé sur toute requête qui modifie.
 */
let csrf: string | null = null;

async function send(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal },
): Promise<Response> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
      signal: init.signal,
      method,
      credentials: 'same-origin',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (err) {
    // Requête annulée (nouvelle recherche) : on la laisse remonter telle quelle.
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'network');
  }
  csrf = res.headers.get('x-csrf-token') ?? csrf;
  return res;
}

/** Appelle l'API sur `<base>/api` (même origine : le cookie de session suit). */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let res = await send(path, init);
  // Jeton absent ou périmé (première action après un rechargement) : le refus porte le bon.
  if (res.status === 403) {
    const err = await res
      .clone()
      .json()
      .catch(() => ({}));
    if (err.error === 'csrf_token') res = await send(path, init);
  }
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      res.status === 429 ? 'rate_limited' : (json.error ?? 'unknown'),
      json,
    );
  }
  return json as T;
}

export interface Me {
  /** Heure du serveur au moment de la réponse (le décompte des packs s'y cale). */
  serverTime: string;
  id: number;
  username: string;
  /** `admin` : accès au back-office de modération. */
  role: 'player' | 'admin';
  countryCode: string;
  emailVerified: boolean;
  packsAvailable: number;
  packsMax: number;
  nextPackAt: string | null;
  pityCounter: number;
  shards: number;
  /** Éclats liés (recyclage de cartes liées) : cosmétique seulement, jamais de packs. */
  boundShards: number;
  autoRecycleStarter: boolean;
  coins: number;
  reducedMotion: boolean;
  preferences: Preferences;
  /** Création du compte (ISO) : 7 premiers jours avec Pix. */
  createdAt?: string;
  /** false tant que le joueur n'a jamais vu d'animation Hall of Fame. */
  hofSeen: boolean;
  /** Éclats de connexion versés à cet appel (économie ouverte), `null` sinon. */
  dailyReward?: number | null;
  /** Cadeau de série versé à l'instant (01/11). */
  streakReward?: { days: number; shards: number; seasonPacks: number } | null;
  /** Série de connexion (01/11, `FEATURE_LOGIN_STREAK`), `null` si le lot est fermé. */
  streak?: {
    days: number;
    today: { day: number; shards: number; seasonPacks: number } | null;
    next: { day: number; shards: number; seasonPacks: number } | null;
    inDays: number | null;
  } | null;
  /** Dos de carte décoratif acheté en Octets (12/12), `null` sinon. */
  cardBackRef?: string | null;
  /** Jauges de la semaine (économie ouverte), `null` sinon. */
  economy?: {
    shop: { packs: number; limit: number } | null;
    recycle: { earned: number; cap: number | null };
  } | null;
}

export interface MissionView {
  id: number;
  period: 'day' | 'week' | 'discovery';
  code: string;
  label: string;
  progress: number;
  target: number;
  rewardShards: number;
  completed: boolean;
  canReroll: boolean;
}

export interface ForgeStatus {
  cost: number;
  /** Coût d'une carte déjà tirée ; doublé (`cost`) pour une carte jamais tirée. */
  baseCost: number;
  discovered: boolean;
  allowed: boolean;
  reason:
    'not_discovered' | 'hof_random' | 'season_limit' | 'not_enough_shards' | 'not_eligible' | null;
  used: number;
  limit: number | null;
}

export interface Onboarding {
  day: number;
  firstWeek: boolean;
  franchises: { slug: string; label: string; coverUrl: string | null }[];
  favorite: string | null;
  /** Changement possible maintenant (1re semaine, ou pas encore changé cette saison). */
  canChange: boolean;
  pendingRewards: { kind: string; amount: number }[];
}

export interface PackType {
  id: number;
  code: string;
  name: string;
  cost: number;
  odds: SlotOdds[];
  /** Taux des finitions, publiés avec les taux de drop (spec §24.1). */
  finishOdds: { holo: number; fullart: number };
  bindsCards: boolean;
  /** Pack de saison : sceau de la saison en cours (visuel PRESS START). */
  season?: SeasonSeal;
}

export type DrawnCard = CardView & { finish: Finish; isBound: boolean; isNew: boolean };

/** Ouverture : cartes cachées, seules celles déjà révélées sont renvoyées (règle anti-fuite). */
export interface OpenResult {
  openingId: number;
  /** Présents sur les ouvertures relues (`GET /packs/openings/:id`, `/openings/pending`). */
  packTypeId?: number;
  packName?: string;
  total: number;
  revealedCount: number;
  revealed: DrawnCard[];
  replayed: boolean;
  packsAvailable: number;
  nextPackAt: string | null;
  pityCounter: number;
  shards: number;
}

export type OwnedCard = CardView & {
  copyId: number;
  finish: string;
  isBound: boolean;
  eventName: string | null;
  quantity: number;
  isFavorite: boolean;
  firstObtainedAt: string;
  /** Toujours vrai dans le classeur. */
  discovered: boolean;
  /** Édition de la vignette (affichée en compact, la sienne en complet). */
  copyEdition: CopyEdition;
  /** Éditions possédées de la carte, dans l'ordre Normale → … → VIP. */
  editions: OwnedEdition[];
  /** Mode compact : édition choisie par le joueur (sinon, la meilleure). */
  preferred: boolean;
  gameId: number;
  /** Saisons où le joueur a aussi cette carte (son album) : lien vers la version Saison. */
  alsoInSeasons: string[];
};

/** Une édition possédée et ce qu'il faut pour l'afficher sur place (flèches ‹ ›). */
export interface OwnedEdition {
  edition: CopyEdition;
  copyId: number;
  quantity: number;
  finish: string;
  isBound: boolean;
  eventName: string | null;
  rarity: Rarity;
  season: SeasonSeal | null;
  combat?: boolean;
  vip?: boolean;
}

export interface CollectionPage {
  page: number;
  pageSize: number;
  view: 'compact' | 'full';
  /** Jeux (le compteur de collection). */
  total: number;
  /** Vignettes (pagination). */
  tiles: number;
  cards: OwnedCard[];
}

export type CardDetail = CardView & {
  summary: string | null;
  /** Langue de la description (lot 9) : `fr` traduite, `en` d'origine. */
  summaryLang?: 'fr' | 'en';
  developer: string | null;
  platforms: string[];
  igdbUrl: string;
  /** Possédée ou déjà possédée : sinon, dos standard (le dos spécial n'est pas dévoilé). */
  discovered: boolean;
  owned: {
    copyId: number;
    finish: string;
    isBound: boolean;
    quantity: number;
    /** Doublons marqués disponibles à l'échange. */
    forTrade: number;
    /** Exemplaires engagés dans une annonce ou un échange (à venir). */
    locked: number;
    firstObtainedAt: string;
    eventName: string | null;
    /** Édition Combat (pack de combat). */
    combat: boolean;
    /** Variante VIP (pack abonné). */
    vip?: boolean;
    /** Exemplaires d'une édition (remake, remaster, portage) ; le reste est l'original. */
    editions: (EditionView & { quantity: number })[];
  }[];
  /** Version affichée (`classic` ou code de saison) et versions de la carte. */
  version: string;
  versions: { key: string; label: string; rarity: Rarity; setName?: string }[];
  /** Taux par carte du pack de cette version, `null` pour le pack standard. */
  odds: SlotOdds[] | null;
  /** « Afficher comme » (joueur connecté) : carte d'origine et éditions déjà tirées. */
  looks: { current: number | null; choices: LookChoice[] } | null;
};

export interface LookChoice {
  gameId: number;
  name: string;
  kind: 'original' | EditionView['kind'];
  year: number | null;
  coverUrl: string | null;
}

export interface PacksResponse {
  packs: PackType[];
  extraStandardPackShards: number;
}

export interface SetEntry {
  type: SetType;
  key: string;
  name: string;
  total: number;
  owned: number;
}

export interface SetsPage {
  page: number;
  pageSize: number;
  total: number;
  sets: SetEntry[];
}

export interface SetsSummary {
  types: { type: SetType; sets: number; started: number; completed: number }[];
}

export interface SetDetail {
  type: SetType;
  key: string;
  name: string;
  total: number;
  owned: number;
  page: number;
  pageSize: number;
  matching: number;
  /** Cartes possédées : leurs éditions (modes compact et complet). */
  cards: (CardView & {
    owned: boolean;
    discovered: boolean;
    gameId?: number;
    copyId?: number;
    editions?: OwnedEdition[];
    preferred?: boolean;
  })[];
}

export interface RecycleResult {
  copies: number;
  shardsGained: number;
  boundShardsGained: number;
  shards: number;
  boundShards: number;
  replayed: boolean;
  /** Plafond de la semaine atteint : une partie des doublons reste dans le classeur. */
  capped?: boolean;
  weekly?: { earned: number; cap: number | null };
}

export interface DuplicateItem {
  cardId: number;
  name: string;
  finish: Finish;
  isBound: boolean;
  combat: boolean;
  vip?: boolean;
  /** Doublons transformables (un exemplaire toujours gardé, réservés exclus). */
  quantity: number;
  rarity: Rarity;
  value: number;
  currency: 'shards' | 'bound_shards';
}

export interface DuplicatesResponse {
  items: DuplicateItem[];
  copies: number;
  shards: number;
  boundShards: number;
  /** Recyclage de la semaine ; `cap` à `null` quand il n'y a pas de plafond. */
  weekly?: { earned: number; cap: number | null };
}

/** Récompense d'un palier du passe (`pass.rewards`). */
export type PassReward =
  | { type: 'seasonPacks' | 'tokens' | 'pixels' | 'shards'; amount: number }
  | {
      type: 'cosmetic';
      kind: 'avatar' | 'frame' | 'background' | 'clanEmblem' | 'reaction' | 'cardBack' | 'title';
    };

/** Page Saison (`GET /season`). */
export interface SeasonView {
  /** Aperçu « jour J » d'un admin (`?apercu=S1`) : lecture seule. */
  preview: boolean;
  season: {
    code: string;
    number: number;
    name: string;
    themeSlug: string;
    startsAt: string;
    /** `null` : saison sans date de fin. */
    playEndsAt: string | null;
    endsAt: string | null;
    playing: boolean;
    /** Carte de saison dessinée dans le planificateur. */
    cardDesign: CardDesign | null;
  };
  packTypeId: number | null;
  daily: {
    available: number;
    arrived: number;
    perDay: number;
    nextAt: string | null;
    expiresAt: string;
  };
  bonusPacks: number;
  set: { total: number; owned: number; completedAt: string | null };
  pass: {
    xp: number;
    tier: number;
    tiers: number;
    xpPerTier: number;
    rewards: PassReward[];
    overflow: { xpPerPack: number; maxPacks: number };
    overflowPacks: number;
  };
  tokens: number;
  craftCost: Record<Rarity, number>;
  endConversion: { tokens: number; shards: number; max: number | null };
  pixels: { balance: number; packCost: number; weeklyLimit: number; boughtThisWeek: number };
  packsOpened: number;
  hofGuarantee: { every: number; sinceLast: number };
  /** Lot 3b (`FEATURE_SEASON_REWARDS`), `null` sinon. */
  rewards: SeasonRewards | null;
}

/** Album de saison (une collection par saison, séparée du classeur). */
export interface AlbumSummary {
  code: string;
  number: number;
  name: string;
  current: boolean;
  startsAt: string;
  endsAt: string | null;
  total: number;
  owned: number;
  completedAt: string | null;
}
export interface AlbumCard {
  number: number;
  owned: boolean;
  card: CardView & { discovered: boolean };
}

export interface SeasonCard {
  number: number;
  owned: boolean;
  craftCost: number;
  card: CardView & { discovered: boolean };
}

/** Récompenses de saison (lot 3b) affichées sur la page Saison. */
export interface SeasonRewards {
  tiers: {
    key: string;
    label: string;
    percent: number;
    beforeWeek: number | null;
    collectionPacks: number;
    cosmetics?: string[];
    title?: string | null;
    claimed: boolean;
  }[];
  collectionPacks: number;
  collectionPackTypeId: number | null;
  participation: {
    packsOpened: number;
    passTier: number;
    rule: { seasonPacks: number; passTier: number };
    number: number | null;
  };
  leaderboard: { finishers: number; participants: number; myRank: number | null };
}

export interface SeasonLeaderboard {
  code: string;
  finishers: number;
  participants: number;
  top: { rank: number; username: string; completedAt: string; passTier: number }[];
  me: { rank: number; completedAt: string } | null;
}

/** Profil public (lot 5, `FEATURE_COMMUNITY`). */
export type ProfileCard = CardView & {
  slot: number;
  copyId: number;
  finish: Finish;
  combat: boolean;
  vip?: boolean;
};
export interface ProfileOption {
  ref: string;
  label: string;
}
export interface ProfileStats {
  cards: number;
  hof: number;
  copies: number;
  setsDone: number;
  duelWins: number;
}
export interface PublicProfile {
  username: string;
  /** Niveau de compte (retours D3). */
  level?: number;
  /** Franchise favorite (badge « Fan de … »). */
  fan?: { slug: string; label: string } | null;
  /** Pix du joueur (« Mon Pix », 25/10). */
  pix?: PixLook | null;
  avatar: string;
  avatarColor: string;
  avatarImage?: string | null;
  /** Son profil : image importée en attente de validation. */
  avatarPending?: string | null;
  title: string;
  relation: 'self' | 'friend' | 'none';
  friend: FriendStatus | null;
  clan: { name: string; tag: string; emblem: string; emblemColor: string } | null;
  /** Abonné Pixpedia+ (badge). */
  subscriber?: boolean;
  /** Cadre d'avatar et fond de profil achetés en Octets (12/12). */
  frameRef?: string | null;
  backgroundRef?: string | null;
  visibility: 'full' | 'card';
  privacy?: 'public' | 'friends' | 'private';
  memberSince?: string;
  stats?: ProfileStats;
  duel?: { rank: { key: string; label: string }; rating: number } | null;
  badges?: ProfileOption[];
  showcase?: ProfileCard[];
  comparison?: { theyHaveYouMiss: number; youHaveTheyMiss: number } | null;
}
export interface MyProfile {
  avatar: string;
  avatarColor: string;
  avatarSource: 'icon' | 'card' | 'upload';
  avatarCopyId: number | null;
  avatarImage: string | null;
  upload: { id: number; status: 'pending' | 'approved' | 'rejected'; url: string } | null;
  titleRef: string | null;
  /** Objets achetés en Octets (12/12). */
  frameRef?: string | null;
  backgroundRef?: string | null;
  cardBackRef?: string | null;
  privacy: 'public' | 'friends' | 'private';
  hideActivity: boolean;
  /** Mention Discord sur les grosses cartes : `null` = suivre la confidentialité. */
  discordMention: boolean | null;
  options: {
    stats: ProfileStats;
    titles: ProfileOption[];
    avatars: ProfileOption[];
    badges: ProfileOption[];
    frames?: ProfileOption[];
    backgrounds?: ProfileOption[];
    cardBacks?: ProfileOption[];
  };
  /** Emplacements de la vitrine : 6, 12 pour un abonné Pixpedia+. */
  showcaseSize?: number;
  showcase: ProfileCard[];
}
export interface FriendEntry {
  username: string;
  avatar: string;
  avatarColor: string;
  avatarImage?: string | null;
  since?: string;
}
export interface FriendsView {
  max: number;
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
  blocked: string[];
  /** Retour #6 : amis des autres comptes du même Discord, à ajouter sur ce compte. */
  fromLinked?: (FriendEntry & { via: string })[];
}
export type FriendStatus = 'none' | 'outgoing' | 'incoming' | 'friend';
export interface NotificationItem {
  id: number;
  kind:
    | 'friend_request'
    | 'friend_accepted'
    | 'duel_challenge'
    | 'clan_invite'
    | 'clan_join'
    | 'clan_request'
    | 'avatar_rejected'
    | 'trade_offer'
    | 'trade_accepted'
    | 'trade_declined'
    | 'gift_received'
    | 'achievement'
    | 'market_sold'
    | 'event_result'
    | 'event_rewards'
    | 'referral'
    | 'reaction'
    | 'beta_reset_soon'
    | 'season_packs'
    | 'season_tokens';
  payload: {
    /** `null` pour un don de l'équipe (`team`). */
    from?: string | null;
    team?: boolean;
    reason?: string;
    amount?: number;
    source?: string;
    tier?: number;
    challengeId?: number;
    clan?: string;
    reaction?: string;
    card?: string | null;
    label?: string;
    shards?: number;
    tokens?: number;
    coins?: number;
    event?: string;
    date?: string;
    code?: string;
    match?: string;
    cards?: string[];
    cancelled?: boolean;
    count?: number;
    step?: string;
  };
  read: boolean;
  createdAt: string;
}
export interface FeedItem {
  id: number;
  kind: 'drop_hof' | 'drop_final' | 'set_complete' | 'duel_rank' | 'clan_join' | 'clan_chest';
  username: string;
  avatar: string;
  avatarColor: string;
  avatarImage?: string | null;
  payload: {
    finish?: string;
    name?: string;
    label?: string;
    clan?: string;
    tag?: string;
    seasonId?: number;
  };
  card: CardView | null;
  createdAt: string;
  reactions: Record<string, number>;
  mine: string | null;
}
/** Clans (lot 5, §25.6). */
export interface ClanSummary {
  name: string;
  tag: string;
  emblem: string;
  emblemColor: string;
  motto?: string;
  mottoText: string;
  recruit: 'open' | 'request' | 'invite';
  members: number;
  createdAt?: string;
}
export interface ClanObjective {
  type: string;
  label: string;
  target: number;
  progress: number;
  done: boolean;
}
export interface ClanMember {
  username: string;
  role: 'leader' | 'officer' | 'member';
  joinedAt?: string;
  points?: number;
  avatar: string;
  avatarColor: string;
  avatarImage?: string | null;
  /** Pix du membre (« Mon Pix », 25/10). */
  pix?: PixLook | null;
}
export interface ClanChest {
  week: string;
  objectivesDone: number;
  tier: { objectives: number; shards: number; clanPacks: number; cosmeticPercent: number } | null;
  opened: { shards: number; clanPacks: number; cosmetic: string | null } | null;
  canOpen: boolean;
  reason: 'no_objective' | 'opened' | 'too_new' | 'inactive' | null;
}
export type MyClanView =
  | {
      clan: null;
      invites: {
        tag: string;
        name: string;
        emblem: string;
        emblemColor: string;
        by: string | null;
      }[];
      requested: string[];
      cooldownUntil: string | null;
      canCreateAt: string | null;
    }
  | {
      clan: ClanSummary;
      role: 'leader' | 'officer' | 'member';
      maxMembers: number;
      officersMax: number;
      members: ClanMember[];
      objectives: ClanObjective[];
      chest: ClanChest;
      requests: string[];
      invited: string[];
    };
export interface ClanCodex {
  cards: number;
  byRarity: Record<string, number>;
  setsDone: number;
  closestSets: { name: string; type: string; key: string; owned: number; total: number }[];
}
export interface PublicClanView {
  clan: ClanSummary;
  maxMembers: number;
  members: ClanMember[];
  codex: ClanCodex;
  mine: boolean;
  request: 'request' | 'invite' | null;
}
export interface ClanRankingRow {
  name: string;
  tag: string;
  emblem: string;
  emblemColor: string;
  members: number;
  objectives: number;
  codex: number;
  score: number;
  ranked: boolean;
  rank: number | null;
}

/** Discord et Twitch (lot 5). */
export type OAuthProvider = 'discord' | 'twitch';
export interface OAuthProviders {
  providers: OAuthProvider[];
  discordInvite: string | null;
}
export interface AccountLink {
  provider: OAuthProvider;
  available: boolean;
  username: string | null;
  linkedAt: string | null;
}
/** Échanges (lot 6, §5.8). */
export type TradeCard = CardView & {
  copyId?: number;
  finish: Finish;
  combat: boolean;
  available?: number;
  marked?: boolean;
  /** Exemplaires classiques de cette carte que le joueur possède. */
  owned?: number;
};
export interface TradeView {
  id: number;
  from: string;
  to: string;
  outgoing: boolean;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired' | 'failed';
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  give: TradeCard[];
  take: TradeCard[];
}
export interface TradesView {
  rules: {
    accountAgeDays: number;
    dailyLimit: number;
    maxPending: number;
    maxCardsPerSide: number;
    expiryHours: number;
    maxRarityGap: number;
    /** Rareté cédée à partir de laquelle l'acceptation demande le pseudo (`null` = jamais). */
    confirmFromRarity: Rarity | null;
  };
  acceptedToday: number;
  pending: TradeView[];
  history: TradeView[];
}
/** Dons de cartes (`FEATURE_GIFTS`, 06/12). */
export interface GiftsView {
  dailyLimit: number;
  maxCards: number;
  today: number;
  gifts: {
    id: number;
    /** `null` pour un don de l'équipe. */
    from: string | null;
    /** Don de l'équipe Pixpedia (12/12), avec son motif. */
    team: boolean;
    reason: string | null;
    /** Cartes reçues liées (non échangeables). */
    bound: boolean;
    to: string;
    outgoing: boolean;
    createdAt: string;
    cards: TradeCard[];
  }[];
}
/** Bourse d'échange (`FEATURE_TRADE_BOARD`, 06/12). */
export interface TradeBoardView {
  wished: number;
  marked: number;
  matches: { username: string; theyHave: TradeCard[]; theyWant: TradeCard[]; mutual: boolean }[];
  offers: { card: TradeCard; players: { username: string; copyId: number }[]; count: number }[];
  wants: {
    card: CardView & { owned: number };
    players: string[];
    count: number;
    mine: { copyId: number; available: number } | null;
  }[];
}
/** Succès (lot 6, §5.8). */
export interface AchievementTier {
  tier: number;
  target: number;
  shards: number;
  label: string;
  done: boolean;
  achievedAt: string | null;
}
export interface AchievementsView {
  done: number;
  total: number;
  metrics: {
    metric: string;
    title: string;
    value: number;
    tiers: AchievementTier[];
    next: AchievementTier | null;
  }[];
  /** Catalogue (retours D2) : catégories, icônes, secrets cachés, succès de saison. */
  specials: {
    code: string;
    category: 'collection' | 'rarity' | 'edition' | 'duel' | 'season' | 'social' | 'secret';
    icon: string;
    title: string;
    description: string;
    reward:
      | { kind: 'shards'; amount: number }
      | { kind: 'title'; label: string }
      | { kind: 'badge' }
      | null;
    seasonal: boolean;
    secret: boolean;
    progress: { value: number; target: number } | null;
    done: boolean;
    achievedAt: string | null;
  }[];
}
/** Marché en coins (§17.5). */
export interface MarketRules {
  feePercent: number;
  accountAgeDays: number;
  dailyListings: number;
  maxActive: number;
  listingDays: number;
  minPrice: Record<Rarity, number>;
  maxPrice: number;
}
export type MarketListing = CardView & {
  listingId: number;
  finish: Finish;
  combat: boolean;
  price: number;
  seller: string | null;
  status: 'active' | 'sold' | 'cancelled' | 'expired';
  createdAt: string;
  expiresAt: string;
  soldAt: string | null;
  fee: number | null;
  mine: boolean;
};
export interface MarketPage {
  rules: MarketRules;
  coins: number;
  total: number;
  page: number;
  pageSize: number;
  listings: MarketListing[];
}
export interface MyMarket {
  rules: MarketRules;
  coins: number;
  listedToday: number;
  active: MarketListing[];
  history: MarketListing[];
  bought: MarketListing[];
}
export interface CardMarket {
  lowest: number | null;
  listed: number;
  circulation: number;
  sales: { price: number; soldAt: string }[];
}
/** Événements (lot 7, §18). */
export interface EventSummary {
  code: string;
  name: string;
  type: 'esport' | 'thematic' | 'community';
  status: 'scheduled' | 'active' | 'results' | 'ended';
  description: string;
  startsAt: string;
  endsAt: string;
}
export interface EventMatchView {
  id: number;
  phase: string;
  startsAt: string;
  teamA: string;
  teamB: string;
  outsider: 'a' | 'b' | null;
  status: 'scheduled' | 'played' | 'cancelled';
  winner: 'a' | 'b' | null;
  open: boolean;
  pick: 'a' | 'b' | null;
  split: { a: number; b: number } | null;
}
export interface EventPageView {
  event: EventSummary & { rewardsAt: string | null };
  rules: {
    packSize: number;
    outsiderCoins: number;
    outsiderCap: number;
    accountAgeDays: number;
    rewards: {
      participation: string | null;
      tiers: { count: number; cosmetic: string; title: string | null }[];
    };
    pool: {
      genres: string[];
      themes: string[];
      franchises: string[];
      platforms: string[];
      dailyPacks: number;
    } | null;
  };
  goal: { metric: string; target: number; label: string; total: number; mine: number } | null;
  me: { joined: boolean; correct: number; played: number; outsiderCoins: number };
  matches: EventMatchView[];
  collections: {
    id: number;
    name: string;
    complete: boolean;
    cards: { id: number; name: string; artworkRef: string | null; owned: number }[];
  }[];
}

/** Quêtes et niveau de compte (retours D3, D4), `GET /quests`. */
export interface QuestsView {
  level: { level: number; into: number; need: number | null; xp: number };
  account: {
    code: string;
    category: 'game' | 'discord';
    categoryLabel: string;
    label: string;
    to: string | null;
    target: number;
    progress: number;
    xp: number;
    done: boolean;
    claimedAt: string | null;
    secondary: boolean;
  }[];
  season: {
    code: string;
    name: string;
    week: number;
    playing: boolean;
    totalWeeks: number;
    quests: {
      code: string;
      week: number;
      label: string;
      unlocked: boolean;
      target: number;
      progress: number;
      passXp: number;
      tokens: number;
      done: boolean;
      claimedAt: string | null;
    }[];
  } | null;
}

/** Octets (chantier B) : état des paiements du joueur. */
export interface PaymentsView {
  available: boolean;
  octets: number;
  birthMonthSet: boolean;
  minor: boolean | null;
  groupMinor: boolean;
  parentalConsent: boolean;
  blocked: boolean;
  blockedReason: string | null;
  country: string;
  spentCents: number;
  capCents: number;
  remainingCents: number;
  reminder: boolean;
  bundles: { code: string; octets: number; cents: number }[];
  vat: { mode: 'franchise' | 'rate'; ratePercent: number; mention: string };
  texts: { waiver: string; parentalConsent: string };
}
/** Page Pixpedia+ (`GET /subscription`). */
export interface SubscriptionView {
  name: string;
  available: boolean;
  priceCents: number;
  monthlyOctets: number;
  showcaseSize: number;
  dailyPackCards: number;
  dailyPacks: number;
  packIntervalHours: number;
  dailyPack: boolean;
  active: boolean;
  subscription: {
    status: string;
    paidUntil: string | null;
    cancelAtPeriodEnd: boolean;
    live: boolean;
    canManage: boolean;
  } | null;
  texts: { waiver: string; parentalConsent: string };
  payments: PaymentsView;
}
export interface OctetsOffer {
  code: string;
  kind: ShopOfferKind;
  name: string;
  price: number;
  owned: boolean;
  /** Fin de la vente (ISO), `null` = sans limite. */
  until?: string | null;
  pix?: { code: string; slot: string | null; grid: string[] | null };
  title?: string;
  /** Objet de profil (`shop:<type>:<code>`) : cadre, fond, avatar animé, dos de carte. */
  ref?: string;
}
export interface PaymentRow {
  id: number;
  bundle: string;
  cents: number;
  octets: number;
  status: string;
  refundedCents: number;
  receiptUrl: string | null;
  invoiceNumber: string | null;
  invoiceUrl: string | null;
  invoicePdf: string | null;
  createdAt: string;
  paidAt: string | null;
}
