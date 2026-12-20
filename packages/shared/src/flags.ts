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
  FEATURE_TRADE_BOARD:
    'Bourse d’échange : cartes cherchées et doublons à échanger mis en face, échange prérempli (06/12)',
  FEATURE_GIFTS:
    'Dons de cartes : offrir des doublons libres à un joueur, garde-fous des échanges, jamais entre comptes liés (06/12)',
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
  FEATURE_BOUND_SHOP:
    'Boutique : objets de profil (titres, cadres, fonds, dos) achetés en éclats liés (15/12)',
  FEATURE_FORGE_PAGE: 'Forge : page dédiée, Hall of Fame forgé au hasard (6 000 éclats) (01/11)',
  // Rétention (01/11).
  FEATURE_LOGIN_STREAK: 'Série de connexion : cadeaux aux jours 3, 7, 10, 14, 21 et 30 (01/11)',
  FEATURE_WISHLIST_BOOST:
    'Liste de souhaits : ses cartes tombent ×1,5 dans le pack classique (01/11)',
  FEATURE_STOCK_REMINDER: 'Rappel Discord « stock de packs plein » à 18 h (01/11)',
  FEATURE_GOLD_STOCK:
    'Set de saison en Or : +1 pack de stock la saison suivante, +2 en Or rapide (01/11)',
  FEATURE_COLLECTION_MILESTONES:
    'Paliers de collection : toutes les 100 cartes, éclats et titres (01/11)',
  FEATURE_PACK_NOTICES: 'Notification des packs de saison gagnés (passe et Pixels) (31/10)',
  FEATURE_PACK_ALERTS:
    'Alertes de packs : pop-up en jeu, notification du téléphone et message Discord (stock plein, saison, VIP, événement) (20/12)',
  FEATURE_ADS:
    'Publicités Google (Ad Manager, consentement TCF), jamais sur les écrans interdits (chantier C1)',
  FEATURE_REWARDED_ADS:
    'Pub récompensée : 1 pack classique gratuit, 2 par jour par groupe de comptes liés (chantier C1)',
  FEATURE_PAYMENTS:
    'Octets : achat par carte (Stripe), boutique d’Octets et Mes achats (chantier B, mode test)',
  FEATURE_SUBSCRIPTION:
    'Abonnement Pixpedia+ : 4,99 € par mois, Octets du mois, sans pub, badge, vitrine de 12 cartes',
  FEATURE_SUBSCRIBER_PACK:
    'Pack abonné quotidien (8 cartes liées) : fermé tant que l’ANJ n’a pas répondu (spec §17.2)',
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
