/**
 * Feature flags : chaque lot avant la bêta est derrière un drapeau, activé ou coupé depuis le
 * back-office sans redéployer (table `feature_flags`). Un drapeau absent de la base vaut `false`.
 */
export const FEATURE_FLAGS = {
  FEATURE_CATALOGUE: 'Catalogue : éditions des remakes, jeux connus dans le pack classique (lot 1)',
  FEATURE_ECONOMY: 'Économie : barème, plafond, forge, missions, 7 premiers jours (lot 2)',
  FEATURE_SEASONS: 'Saisons : packs et set de saison, passe, classement (lot 3)',
  FEATURE_SEASON_REWARDS:
    'Saisons : paliers du set, pack collection, classement, carte et thème de saison (lot 3b)',
  FEATURE_SEASON_PLANNER: 'Saisons : planificateur du back-office (lot 3c)',
  FEATURE_DUEL: 'Duel : combats, tutoriel, pack de combat (lot 4)',
  FEATURE_COMMUNITY: 'Communauté : profils, amis, fil, clans, Discord (lot 5)',
  FEATURE_TRADES: 'Échanges, succès et partage du tirage (lot 6)',
  FEATURE_MARKET: 'Marché : vente de doublons libres entre joueurs en coins, avec taxe (§17.5)',
  FEATURE_EVENTS: 'Événements esport, thématiques et communautaires (lot 7)',
  FEATURE_REFERRAL: 'Parrainage (lot 8)',
  FEATURE_TRANSLATION: 'Descriptions traduites en français (lot 9)',
  FEATURE_LINKED_ACCOUNTS:
    'Comptes liés : jusqu’à 5 comptes par Discord, changement de compte direct',
  FEATURE_EMAIL_VERIFICATION: 'Vérification de l’adresse email à l’inscription',
  // Retours bêta du 31/10 : chacun s'ouvre aux joueurs quand on veut (les admins les voient déjà).
  FEATURE_FORGE_ANY:
    'Forge : cartes jamais tirées (au double) et liste de souhaits ouverte (31/10)',
  FEATURE_FAVORITE_BOOST:
    'Franchise favorite : cartes ×2, badge « Fan de », un changement par saison (31/10)',
  FEATURE_PIXEL_SEASON_PACKS:
    'Boutique Pixels : packs de saison au lieu de packs classiques (31/10)',
  FEATURE_SHOP_MULTI: 'Boutique : acheter 5 ou 10 packs d’un coup (31/10)',
  FEATURE_SHOP_ROTATION:
    'Boutique : 12 packs de la semaine au prix de base et 3 packs du jour en promo (01/11)',
  FEATURE_FORGE_PAGE: 'Forge : page dédiée, Hall of Fame forgé au hasard (6 000 éclats) (01/11)',
  FEATURE_PACK_NOTICES: 'Notification des packs de saison gagnés (passe et Pixels) (31/10)',
} as const;

export type FeatureFlag = keyof typeof FEATURE_FLAGS;
export type FeatureFlags = Record<FeatureFlag, boolean>;

export const FEATURE_FLAG_KEYS = Object.keys(FEATURE_FLAGS) as FeatureFlag[];

export function isFeatureFlag(key: string): key is FeatureFlag {
  return Object.hasOwn(FEATURE_FLAGS, key);
}

/** Tous les drapeaux, à `false` sauf ceux activés en base (les clés inconnues sont ignorées). */
export function resolveFlags(rows: readonly { key: string; enabled: boolean }[]): FeatureFlags {
  const flags = Object.fromEntries(FEATURE_FLAG_KEYS.map((k) => [k, false])) as FeatureFlags;
  for (const row of rows) if (isFeatureFlag(row.key)) flags[row.key] = row.enabled;
  return flags;
}
