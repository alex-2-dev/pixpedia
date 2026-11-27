/**
 * Publicités (chantier C1, Google Ad Manager + CMP certifiée TCF v2.2) : règles pures.
 * Rien ne se charge avant le choix du joueur ; âge inconnu ou moins de 18 ans = mineur (pubs
 * non personnalisées, signal « sous l'âge du consentement ») ; jamais sur les écrans interdits.
 */
import { ADULT_AGE, ageFromBirthMonth } from './payments';

const COLLECTION_BANNER = {
  sizes: [
    [320, 50],
    [728, 90],
  ],
  minHeight: { mobile: 50, desktop: 90 },
  unit: 'collection',
} as const;
const COMMUNITY_BANNER = {
  sizes: [
    [320, 100],
    [728, 90],
  ],
  minHeight: { mobile: 100, desktop: 90 },
  unit: 'community',
} as const;

/**
 * Emplacements autorisés (liste blanche), place réservée (px, jamais de saut de page) et bloc
 * d'annonces Ad Manager (`pixpedia_<unit>`, voir `AD_UNITS`), toujours en bas de page.
 */
export const AD_PLACES = {
  home: {
    unit: 'home',
    label: 'Accueil',
    sizes: [
      [320, 100],
      [728, 90],
    ],
    minHeight: { mobile: 100, desktop: 90 },
  },
  codex: { ...COLLECTION_BANNER, label: 'Classeur (bas)' },
  catalogue: { ...COLLECTION_BANNER, label: 'Catalogue (bas)' },
  sets: { ...COLLECTION_BANNER, label: 'Sets (bas)' },
  albums: { ...COLLECTION_BANNER, label: 'Albums de saison (bas)' },
  duel_end: {
    unit: 'duel_end',
    label: 'Fin de duel',
    sizes: [[300, 250]],
    minHeight: { mobile: 250, desktop: 250 },
  },
  leaderboard: { ...COMMUNITY_BANNER, label: 'Classements' },
  profile: { ...COMMUNITY_BANNER, label: 'Profil d’un joueur (bas)' },
} as const;
export type AdPlace = keyof typeof AD_PLACES;

/** Blocs d'annonces à créer dans Ad Manager (`pixpedia_<nom>`), tailles réunies de leurs emplacements. */
export const AD_UNITS = ['home', 'collection', 'community', 'duel_end', 'rewarded'] as const;
export type AdUnit = (typeof AD_UNITS)[number];
export const isAdPlace = (p: string): p is AdPlace => Object.hasOwn(AD_PLACES, p);

/**
 * Écrans où une pub ne s'affiche JAMAIS (même si un emplacement y était posé par erreur) :
 * ouverture de pack, paiements, page de vente, dashboard. Comparé au chemin sans la base
 * (`/pixpedia`). Le duel en cours et le tutoriel partagent l'adresse de la fin de duel
 * (`/combat/duel/:id`) : l'écran ne pose l'emplacement `duel_end` qu'une fois un duel classé ou
 * amical terminé (`duelEndShowsAd`). Présentation de Pix : la bulle ne s'affiche pas sur ces
 * écrans de toute façon, et aucun emplacement n'est posé dedans.
 */
export const AD_FORBIDDEN_PATHS: readonly RegExp[] = [
  /^\/ouverture(\/|$)/,
  /^\/octets(\/|$)/,
  /^\/achats(\/|$)/,
  /^\/cgv(\/|$)/,
  /^\/admin(\/|$)/,
];
export const adsForbiddenAt = (path: string) => AD_FORBIDDEN_PATHS.some((re) => re.test(path));

/** Fin de duel : pub seulement après un duel classé ou amical (jamais le tutoriel ni un bot). */
export const duelEndShowsAd = (mode: string, finished: boolean) =>
  finished && (mode === 'ranked' || mode === 'friendly');

/** Âge inconnu ou moins de 18 ans : traité comme mineur pour la publicité (choix du 27/11). */
export function isMinorForAds(birthMonth: string | null | undefined, now: Date): boolean {
  if (!birthMonth) return true;
  const m = /^(\d{4})-(\d{2})/.exec(birthMonth);
  if (!m) return true;
  return ageFromBirthMonth({ year: Number(m[1]), month: Number(m[2]) }, now) < ADULT_AGE;
}

/** Ce que la CMP (TCF v2.2) renvoie, réduit à ce qui sert ici. */
export interface TcData {
  gdprApplies?: boolean;
  eventStatus?: string;
  purpose?: { consents?: Record<string, boolean> };
  vendor?: { consents?: Record<string, boolean> };
}

/** Identifiant de Google dans la liste des partenaires TCF. */
export const GOOGLE_TCF_VENDOR = 755;

/** `preview` : aperçu des admins en prod avant la configuration Google (pubs limitées, sans CMP). */
export type AdMode = 'wait' | 'none' | 'npa' | 'personalized' | 'preview';

/** Modes où GPT est chargé et où les emplacements demandent une pub. */
export const servesAds = (mode: AdMode) =>
  mode === 'npa' || mode === 'personalized' || mode === 'preview';

/**
 * Décision à partir du TCF : `wait` tant que le joueur n'a pas choisi (rien ne se charge),
 * `none` sans le consentement au stockage (finalité 1) ou à Google, `npa` (non personnalisé)
 * sans les finalités de personnalisation (3 et 4) ou pour un mineur, `personalized` sinon.
 */
export function adMode(tc: TcData | null, minor: boolean): AdMode {
  if (!tc) return 'wait';
  if (tc.eventStatus !== 'tcloaded' && tc.eventStatus !== 'useractioncomplete') return 'wait';
  if (tc.gdprApplies === false) return minor ? 'npa' : 'personalized';
  const p = tc.purpose?.consents ?? {};
  const v = tc.vendor?.consents ?? {};
  if (!p['1'] || !v[String(GOOGLE_TCF_VENDOR)]) return 'none';
  if (minor || !p['3'] || !p['4']) return 'npa';
  return 'personalized';
}

/** Réglages de confidentialité GPT correspondants (`googletag.pubads().setPrivacySettings`). */
export function gptPrivacy(mode: AdMode, minor: boolean) {
  return {
    nonPersonalizedAds: mode !== 'personalized',
    underAgeOfConsent: minor,
    // Pubs limitées : ni cookie ni identifiant, donc aucun consentement à demander.
    limitedAds: mode === 'preview',
  };
}

/**
 * Récompenses d'une pub récompensée (27/11) : +1 pack classique, une relance de mission du jour
 * de plus, ou les éclats de la connexion du jour une 2e fois. Jamais d'XP, de pack de saison ni
 * de jeton : rien qui fasse avancer au classement.
 */
export const AD_REWARD_KINDS = ['pack', 'mission_reroll', 'login_double'] as const;
export type AdRewardKind = (typeof AD_REWARD_KINDS)[number];

/** Plafond du jour d'une récompense (réglage `ads.rewarded`). */
export function rewardedCap(
  rule: { perDay: number; missionReroll: number; loginDouble: number },
  kind: AdRewardKind,
): number {
  if (kind === 'pack') return rule.perDay;
  if (kind === 'mission_reroll') return rule.missionReroll;
  return rule.loginDouble;
}

/** Pub récompensée : peut-on en lancer une de plus aujourd'hui (groupe de comptes liés) ? */
export const canStartRewarded = (claimedToday: number, perDay: number) => claimedToday < perDay;

/** Jeton de pub récompensée : refusé s'il est présenté trop tôt ou trop tard. */
export function rewardClaimCheck(
  createdAt: Date,
  now: Date,
  minSeconds: number,
  ttlSeconds = 600,
): 'ok' | 'too_early' | 'expired' {
  const s = (now.getTime() - createdAt.getTime()) / 1000;
  if (s < minSeconds) return 'too_early';
  if (s > ttlSeconds) return 'expired';
  return 'ok';
}

/** Blocs de test publics de Google (dev, sans compte) : aucune impression facturée. */
export const GOOGLE_TEST_AD_UNITS = {
  banner: '/6355419/Travel/Europe',
  rewarded: '/22639388115/rewarded_web_example',
} as const;
