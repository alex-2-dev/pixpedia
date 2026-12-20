import { z } from 'zod';
import { RARITY_KEYS, type Rarity } from './constants';
import { DEFAULT_MISSION_POOL, MISSIONS_BY_CODE } from './missions';
import { SPECIAL_ACHIEVEMENTS } from './achievement-catalog';
import { ACCOUNT_QUESTS, PRESS_START_QUESTS, seasonQuestsSchema } from './quests';
import { DUEL_COST_MAX, DUEL_RULES_DEFAULTS } from './duel/engine';
import { STREAK_DEFAULTS, streakRulesSchema } from './streak';
import { DEFAULT_BOUND_SHOP_OFFERS, boundShopOffersSchema } from './bound-shop';

/**
 * Réglages d'équilibrage (spec §26.12) : jamais en dur dans le code. Table `economy_config`,
 * une ligne par clé, globale (`season_id` vide) ou propre à une saison. Ordre de priorité :
 * saison > global > valeurs par défaut ci-dessous (valeurs de départ de la spec §26).
 *
 * Chaque clé a son schéma : une valeur invalide en base est refusée à l'écriture et ignorée à
 * la lecture (repli sur la valeur de niveau inférieur), jamais appliquée.
 */

const count = z.number().int().nonnegative();
/** Cosmétiques de saison (jamais achetés) : profil, cartes, réactions. */
const cosmeticKind = z.enum([
  'avatar',
  'frame',
  'background',
  'clanEmblem',
  'reaction',
  'cardBack',
  'title',
  'badge',
  'border',
]);
const percent = z.number().min(0).max(100);
const perRarity = <T extends z.ZodType>(value: T) =>
  z.object(Object.fromEntries(RARITY_KEYS.map((r) => [r, value])) as Record<Rarity, T>).strict();
/** Taux par rareté en pourcentage, total de 100 (à 0,001 près). */
const rarityOdds = perRarity(percent)
  .refine(
    (o) => Math.abs(Object.values(o).reduce((a, b) => a + b, 0) - 100) < 0.001,
    'Le total des taux doit faire 100 %',
  )
  // Audit A3 : le tirage est au dix-millième, un taux non nul plus petit ne sortirait jamais.
  .refine(
    (o) => Object.values(o).every((v) => !v || v >= 0.01 - 1e-12),
    'Un taux non nul doit valoir au moins 0,01 %',
  );

export const ECONOMY_SCHEMAS = {
  /** §26.6 : éclats à l'inscription, une fois. */
  'shards.signup': count,
  /** §26.6 : connexion quotidienne, et pendant les 7 premiers jours (§26.10). */
  'shards.daily': z.object({ normal: count, firstWeek: count, firstWeekDays: count }).strict(),
  /** §26.6 : barème de recyclage d'un doublon. */
  'recycle.shardsPerDuplicate': perRarity(count),
  /** §26.6 : plafond hebdomadaire du recyclage (lundi 0 h, heure de Paris). */
  'recycle.weeklyCap': count,
  /** §26.6 : packs de boutique par semaine. */
  'shop.weeklyLimit': count,
  /** Prix d'un pack de boutique selon la taille du set (décision du 14/10/2026). */
  'shop.prices': z
    .object({ large: count, medium: count, small: count, largeAbove: count, smallBelow: count })
    .strict(),
  /** §26.5 et §5.4 (v1.10) : taux par carte du pack classique. */
  'classicPack.odds': rarityOdds,
  /** §26.7 : coût de fabrication par rareté et limites par saison. */
  'forge.costs': perRarity(count),
  'forge.seasonLimits': z.object({ hof: count, final: count }).strict(),
  'forge.wishlistSize': count,
  /**
   * Franchise favorite (retours du 31/10) : dans le pack classique, à rareté égale, une carte de
   * la franchise pèse autant que ceci de cartes (1 = aucun effet). Les taux de rareté ne bougent pas.
   */
  'favorite.drawWeight': z.number().int().min(1).max(5),
  /** Rétention (01/11) : série de connexion, poids des souhaits, bonus de stock de l'Or. */
  streak: streakRulesSchema,
  'wishlist.drawWeight': z.number().min(1).max(5),
  'stock.seasonBonus': z.object({ gold: count, goldFast: count }).strict(),
  /** Boutique en rotation (01/11) : packs de la semaine et packs du jour remisés. */
  'shop.rotation': z
    .object({
      weekly: z.number().int().min(1).max(60),
      daily: z.number().int().min(0).max(20),
      minDiscount: z.number().int().min(0).max(90),
      maxDiscount: z.number().int().min(0).max(90),
    })
    .strict()
    .refine((r) => r.minDiscount <= r.maxDiscount, 'Remise minimale au-dessus de la maximale'),
  /** Retour #17 (bêta) : une carte jamais tirée se forge aussi, au coût multiplié par ceci (par rareté). */
  'forge.undiscoveredMultiplier': perRarity(z.number().min(1).max(10)),
  /** §26.3 : packs de saison (heures d'arrivée, heure de Paris), taux et jetons. */
  'seasonPack.hours': z.array(z.number().int().min(0).max(23)).min(1),
  'seasonPack.odds': rarityOdds,
  'seasonPack.hofGuaranteeEvery': count,
  'seasonPack.antiDuplicate': z
    .array(z.object({ fromPercent: percent, missingCards: count }).strict())
    .max(5),
  'seasonTokens.perDuplicate': perRarity(count),
  'seasonTokens.craftCost': perRarity(count),
  /**
   * Fin de saison : les jetons restants deviennent des éclats libres, `shards` éclats par
   * tranche de `tokens` jetons (reste perdu), `max` = plafond d'éclats (`null` = sans limite).
   */
  /** Boutique d'éclats liés (15/12, `FEATURE_BOUND_SHOP`) : objets de profil fixes. */
  'boundShop.offers': boundShopOffersSchema,
  /** Alertes de packs hors du jeu (téléphone, Discord) : maximum par jour, écart, silence. */
  packNotices: z
    .object({
      perDay: z.number().int().min(0).max(10),
      minGapHours: z.number().min(0).max(24),
      quietFrom: z.number().int().min(0).max(23),
      quietTo: z.number().int().min(0).max(23),
    })
    .strict(),
  'seasonTokens.endConversion': z
    .object({ tokens: count.min(1), shards: count, max: count.nullable() })
    .strict(),
  /** §26.3 : répartition du set de saison par rareté. */
  'seasonSet.distribution': perRarity(count),
  /** §26.8 : passe de saison. */
  'pass.tiers': count,
  'pass.xpPerTier': count,
  'pass.xp': z
    .object({
      classicPack: count,
      seasonPack: count,
      dailyMission: count,
      weeklyMission: count,
      setCompleted: count,
      goodPrediction: count,
      duelWin: count,
      duelWinDailyMax: count,
    })
    .strict(),
  /** §26.8 : récompense de chacun des 40 paliers du passe (packs de saison, jetons, Pixels…). */
  'pass.rewards': z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('seasonPacks'), amount: count }).strict(),
        z.object({ type: z.literal('tokens'), amount: count }).strict(),
        z.object({ type: z.literal('pixels'), amount: count }).strict(),
        z.object({ type: z.literal('shards'), amount: count }).strict(),
        z
          .object({
            type: z.literal('cosmetic'),
            kind: z.enum([
              'avatar',
              'frame',
              'background',
              'clanEmblem',
              'reaction',
              'cardBack',
              'title',
            ]),
          })
          .strict(),
      ]),
    )
    .max(100),
  /** §26.8 : après le dernier palier, 1 pack de saison bonus tous les N XP, au plus M. */
  'pass.overflow': z.object({ xpPerPack: count, maxPacks: count }).strict(),
  'pixels.classicPackCost': count,
  'pixels.weeklyLimit': count,
  /** §26.9 : missions. */
  'missions.daily': z.object({ count, rerolls: count, shards: count }).strict(),
  'missions.weekly': z.object({ count, shards: count }).strict(),
  /** §26.10 : mission « découverte » des 7 premiers jours (récompense non chiffrée par la spec). */
  'missions.discovery': z.object({ shards: count }).strict(),
  /** §26.3 bis : seuil de participation (carte de saison et thème). */
  'season.participation': z.object({ seasonPacks: count, passTier: count }).strict(),
  /**
   * §26.3 bis : paliers de complétion du set (Bronze 50 %, Argent 80 %, Or 100 %, Or rapide
   * avant la fin de la semaine N) : packs collection et cosmétiques, tout lié au compte.
   */
  'seasonSet.tiers': z
    .array(
      z
        .object({
          key: z.string().min(1).max(20),
          label: z.string().min(1).max(40),
          percent,
          beforeWeek: count.nullable(),
          collectionPacks: count,
          cosmetics: z.array(cosmeticKind).max(5),
          title: z.string().max(60).nullable(),
        })
        .strict(),
    )
    .max(8),
  /** §26.3 bis : pack collection (5 cartes hors du set, au moins une rareté minimale). */
  collectionPack: z.object({ size: count, guaranteedRarity: z.enum(RARITY_KEYS) }).strict(),
  /** §26.3 bis : récompenses du top du classement (titre « {season} » remplacé par le code). */
  'season.topRewards': z
    .array(
      z
        .object({
          fromRank: count,
          toRank: count,
          title: z.string().max(60),
          cosmetics: z.array(cosmeticKind).max(5),
          collectionPacks: count,
          holoCard: z.boolean(),
        })
        .strict(),
    )
    .max(10),
  /**
   * §26.3 bis : règles d'entrée au classement du set. `requireAccountBeforeStart` : seuls les
   * comptes créés avant le début de la saison sont classés (anti-multicomptes). Coupé pour la
   * S0 de la bêta, où les joueurs sont arrivés après son lancement.
   */
  'season.leaderboard': z.object({ requireAccountBeforeStart: z.boolean() }).strict(),
  /** §26.3 bis : rangs par pourcentage, sur les participants, hors du top. */
  'season.percentRanks': z
    .array(
      z
        .object({
          topPercent: percent,
          title: z.string().max(60).nullable(),
          cosmetics: z.array(cosmeticKind).max(5),
        })
        .strict(),
    )
    .max(10),
  /** §26.3 quater : points de faction (packs de saison, cartes de son camp, set fini, front ×N). */
  'factions.points': z
    .object({ seasonPack: count, factionCard: count, setComplete: count, frontMultiplier: count })
    .strict(),
  /**
   * Pré-inscription (retours D1) : ouverture du jeu (date ISO, `null` = pas encore ouvert),
   * pseudo réservé N jours après l'ouverture, données effacées N mois après sans compte, paliers
   * communautaires (badge, pack bonus, dos de carte), donnés à la création du compte.
   */
  preregistration: z
    .object({
      openedAt: z.string().datetime({ offset: true }).nullable(),
      reserveDays: count,
      purgeMonths: count,
      tiers: z
        .array(
          z
            .object({
              count: z.number().int().min(1),
              reward: z.enum(['badge', 'pack', 'cardBack']),
              label: z.string().min(1).max(60),
            })
            .strict(),
        )
        .max(10),
    })
    .strict(),
  /** Éclats des succès du catalogue (retours D2), par code ; absent = pas d'éclats. */
  'achievements.specialShards': z.record(z.string().max(40), count),
  /** XP de compte (retours D3) : par mission réussie, et courbe des niveaux. */
  'account.xp': z
    .object({
      dailyMission: count,
      weeklyMission: count,
      discoveryMission: count,
      levelBase: z.number().int().min(1),
      levelStep: count,
      maxLevel: z.number().int().min(1).max(1000),
    })
    .strict(),
  /** XP de compte des quêtes de compte (retours D3), par code ; absent = valeur du catalogue. */
  'quests.accountXp': z.record(z.string().max(40), count),
  /** Quêtes de saison (retours D4) : chaîne par semaine, XP de passe et jetons. */
  'quests.season': seasonQuestsSchema,
  /** Changement de camp (retours C1) : combien par saison, et bloqué les N derniers jours. */
  'factions.switch': z.object({ perSeason: count, lockDays: count }).strict(),
  /**
   * §26.3 quinquies : missions proposées (jour et semaine) et leur poids, par saison. Une
   * mission absente ou de poids 0 n'est jamais tirée.
   */
  'missions.pool': z
    .array(
      z.object({ code: z.string().min(1).max(40), weight: z.number().min(0).max(100) }).strict(),
    )
    .max(60)
    .refine(
      (list) =>
        list.every(
          (m) =>
            MISSIONS_BY_CODE.get(m.code)?.period !== 'discovery' && MISSIONS_BY_CODE.has(m.code),
        ),
      {
        message: 'mission inconnue (ou mission découverte)',
      },
    )
    .refine((list) => new Set(list.map((m) => m.code)).size === list.length, {
      message: 'mission en double',
    }),
  /**
   * §26.3 quater : récompenses du camp vainqueur, pour ses membres actifs (au moins un point).
   * `{name}` = nom de la saison. Seulement des cosmétiques.
   */
  'factions.winnerRewards': z
    .object({ title: z.string().min(1).max(60), cosmetics: z.array(cosmeticKind).max(5) })
    .strict(),
  /** §23.0 : règles du duel (deck, énergie, coûts, famille, fatigue, durée des phases). */
  'duel.rules': z
    .object({
      deckSize: z.number().int().min(5).max(40),
      deckBudget: z.number().int().min(5).max(200),
      maxCopies: z.number().int().min(1).max(4),
      handSize: z.number().int().min(1).max(10),
      energyPerTurn: z.number().int().min(1).max(10),
      energyMax: z.number().int().min(1).max(30),
      costs: perRarity(z.number().int().min(1).max(DUEL_COST_MAX)),
      familyBonus: z.number().min(0).max(1),
      minDamage: z.number().int().min(0).max(50),
      /** 0 = pas de fatigue (combat v2). */
      fatigueFromTurn: z.number().int().min(0).max(100),
      maxTurns: z.number().int().min(1).max(100),
      poseSeconds: z.number().int().min(3).max(60),
      resultSeconds: z.number().min(0).max(10),
      disconnectSeconds: z.number().int().min(5).max(300),
      // Combat v2 (retour #14, 31/10) : valeurs par défaut pour les réglages déjà enregistrés.
      koToWin: z.number().int().min(1).max(15).default(DUEL_RULES_DEFAULTS.koToWin),
      chargeCost: z.number().int().min(0).max(5).default(DUEL_RULES_DEFAULTS.chargeCost),
      chargeMultiplier: z.number().min(1).max(3).default(DUEL_RULES_DEFAULTS.chargeMultiplier),
      parryBlock: z.number().min(0).max(1).default(DUEL_RULES_DEFAULTS.parryBlock),
      riposte: z.number().min(0).max(2).default(DUEL_RULES_DEFAULTS.riposte),
      interruptBonus: z.number().min(0).max(2).default(DUEL_RULES_DEFAULTS.interruptBonus),
      parryEnergy: z.number().int().min(0).max(5).default(DUEL_RULES_DEFAULTS.parryEnergy),
      momentum: z
        .tuple([z.number().min(0).max(0.9), z.number().min(0).max(0.9)])
        .default(DUEL_RULES_DEFAULTS.momentum),
      suddenDeathFrom: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(DUEL_RULES_DEFAULTS.suddenDeathFrom),
      suddenDeathStep: z.number().min(0).max(2).default(DUEL_RULES_DEFAULTS.suddenDeathStep),
      retreatCost: z.number().int().min(0).max(5).default(DUEL_RULES_DEFAULTS.retreatCost),
    })
    .strict(),
  /**
   * §23.0 ter et §23.4 : pack de combat (taux augmentés, une carte Combo ou mieux garantie),
   * gains plafonnés (3 victoires récompensées par jour, 2 contre le même adversaire), cartes
   * libres seulement pour un compte de plus de `freeAfterDays` jours.
   */
  combatPack: z
    .object({
      odds: rarityOdds,
      size: z.number().int().min(1).max(10),
      guaranteedRarity: z.enum(RARITY_KEYS),
      dailyRewards: count,
      sameOpponentDaily: count,
      freeAfterDays: count,
    })
    .strict(),
  /**
   * §23.3 : classement de duel (Elo caché, rangs visibles), placement contre des bots, astuces
   * des premiers duels.
   */
  'duel.ranking': z
    .object({
      start: z.number().int().min(0),
      k: z.number().int().min(1).max(100),
      placementBotGames: count,
      tipsGames: count,
      ranks: z
        .array(
          z
            .object({
              key: z.string().min(1).max(20),
              label: z.string().min(1).max(30),
              min: count,
            })
            .strict(),
        )
        .min(1)
        .max(10),
      /** Retour partiel en début de saison : départ + (cote passée − départ) × `softReset`. */
      softReset: z.number().min(0).max(1),
      /** Cosmétiques de fin de saison, selon le meilleur rang atteint (`{season}` = code). */
      seasonRewards: z
        .array(
          z
            .object({
              rank: z.string().min(1).max(20),
              cosmetics: z.array(cosmeticKind).max(5),
              title: z.string().max(60).nullable(),
            })
            .strict(),
        )
        .max(10),
    })
    .strict(),
  /**
   * §23.1 : on équilibre par le coût, jamais par les stats. Coût d'une carte précise (id de
   * carte → coût), corrigé à la saison suivante si elle domine.
   */
  'duel.costOverrides': z.record(
    z.string().regex(/^\d+$/),
    z.number().int().min(1).max(DUEL_COST_MAX),
  ),
  /**
   * Audit A3 : alerte du dashboard (Économie → Taux de drop) quand l'écart global d'une
   * rareté dépasse `gapPoints` points ET que l'écart est réel (χ² p < `maxP`, au moins
   * `minCards` cartes) : un seuil seul sonnerait sans cesse sur de petits volumes.
   */
  /**
   * Chantier B (Octets, monnaie payante) : lots vendus (prix TTC en centimes), plafonds
   * mensuels (tous, moins de 18 ans, rappel), TVA (franchise ou taux, mention de facture).
   */
  'payments.bundles': z
    .array(
      z
        .object({
          code: z.string().regex(/^[a-z0-9-]{2,30}$/),
          octets: z.number().int().min(1).max(100_000),
          cents: z.number().int().min(50).max(100_000),
        })
        .strict(),
    )
    .min(1)
    .max(8),
  'payments.caps': z
    .object({
      monthlyCents: z.number().int().min(0),
      minorMonthlyCents: z.number().int().min(0),
      reminderCents: z.number().int().min(0),
    })
    .strict(),
  'payments.vat': z
    .object({
      mode: z.enum(['franchise', 'rate']),
      ratePercent: z.number().min(0).max(30),
      mention: z.string().max(200),
    })
    .strict(),
  /**
   * Abonnement Pixpedia+ (12/12, `FEATURE_SUBSCRIPTION`) : prix mensuel TTC, Octets versés à
   * chaque mois payé, taille de la vitrine, cartes du pack abonné quotidien (toujours liées,
   * taux du pack classique, `FEATURE_SUBSCRIBER_PACK`).
   */
  subscription: z
    .object({
      priceCents: z.number().int().min(100).max(5000),
      monthlyOctets: z.number().int().min(0).max(10_000),
      showcaseSize: z.number().int().min(6).max(12),
      dailyPackCards: z.number().int().min(1).max(10),
      /** Packs abonnés par jour (heure de Paris) et écart minimal entre deux (15/12 : 4, 3 h). */
      dailyPacks: z.number().int().min(1).max(8).default(4),
      packIntervalHours: z.number().int().min(0).max(24).default(3),
    })
    .strict(),
  /** Chantier C1 : pub récompensée (packs par jour et par groupe de comptes liés, délai minimal). */
  'ads.rewarded': z
    .object({
      /** Pubs « +1 pack classique » par jour (groupe de comptes liés). */
      perDay: z.number().int().min(0).max(10),
      minSeconds: z.number().int().min(5).max(120),
      /** Pubs « remplacer une mission du jour » par jour. */
      missionReroll: z.number().int().min(0).max(2).default(1),
      /** Pubs « doubler les éclats de connexion » par jour. */
      loginDouble: z.number().int().min(0).max(1).default(1),
    })
    .strict(),
  'drops.alert': z
    .object({
      gapPoints: z.number().min(0.01).max(20),
      maxP: z.number().min(1e-12).max(0.05),
      minCards: z.number().int().min(100),
    })
    .strict(),
  /** §26.3 quinquies : cible de la simulation (jour médian de fin du set / jours de jeu). */
  'planner.simulationTarget': z
    .object({
      profile: z.string().min(1),
      minShare: z.number().min(0).max(1),
      maxShare: z.number().min(0).max(1),
    })
    .strict(),
  /**
   * §25.6 : clans. Taille, création, rôles, délai entre deux clans, chef inactif, objectifs
   * de la semaine (cible par membre), coffre selon le nombre d'objectifs remplis, pack de clan
   * (cartes liées), classement mensuel (cosmétiques seulement).
   */
  /**
   * §5.8 : échanges carte contre carte. Ancienneté des deux comptes, échanges acceptés par jour
   * (jour de Paris), propositions en attente, cartes par côté, durée de validité, écart de
   * rareté maximal entre les deux côtés (contre les comptes qui en nourrissent un autre).
   */
  /**
   * §5.8 : succès, paliers permanents par mesure (cartes, Hall of Fame, sets…), éclats à
   * chaque palier atteint (éclats gagnés en jouant, jamais achetés).
   */
  achievements: z.record(
    z.enum([
      'cards',
      'hof',
      'final',
      'setsDone',
      'packsOpened',
      'duelWins',
      'trades',
      'friends',
      'forged',
      'milestones',
    ]),
    z
      .array(z.object({ target: z.number().int().min(1), shards: count }).strict())
      .min(1)
      .max(10),
  ),
  /**
   * §17.4-17.5 : marché en coins (jamais en éclats). Taxe retirée du jeu, ancienneté pour vendre, annonces par
   * jour et en même temps, durée d'une annonce, prix plancher par rareté (contre les ventes à
   * 1 coin entre comptes liés) et plafond.
   */
  /**
   * §17 : offres de coins. Prix en euros affiché pour l'aperçu ; **aucun paiement codé** :
   * pour l'instant, seuls les admins « achètent », gratuitement (mode test).
   */
  /**
   * §22 : parrainage. Validation après `activeDays` jours de pack ouvert sur `windowDays`,
   * plafond d'un pack par semaine pour le parrain, paliers de filleuls validés, cartes du pack
   * de bienvenue liées `welcomeBoundDays` jours, revue manuelle au-delà de `sameIpReview`
   * filleuls sur la même adresse.
   */
  referral: z
    .object({
      chooseWithinDays: count,
      windowDays: z.number().int().min(1),
      activeDays: z.number().int().min(1),
      welcomeBoundDays: count,
      noTransferDays: count,
      weeklyReferrerPacks: z.number().int().min(0),
      sameIpReview: count,
      tiers: z
        .array(
          z
            .object({
              count: z.number().int().min(1),
              cosmetic: cosmeticKind,
              title: z.string().min(1).max(60).nullable(),
            })
            .strict(),
        )
        .max(6),
    })
    .strict(),
  /**
   * §25.3.1 : comptes liés à un même Discord (5 au plus), délai avant de relier un compte
   * ailleurs après l'avoir délié, changements du compte principal par saison.
   */
  linkedAccounts: z
    .object({
      maxAccounts: z.number().int().min(1).max(10),
      cooldownDays: count,
      primaryChangesPerSeason: z.number().int().min(0),
    })
    .strict(),
  coinShop: z
    .object({
      offers: z
        .array(
          z
            .object({
              id: z.string().regex(/^[a-z0-9-]{1,20}$/),
              coins: z.number().int().min(1),
              priceEur: z.number().min(0),
            })
            .strict(),
        )
        .min(1)
        .max(8),
    })
    .strict(),
  market: z
    .object({
      feePercent: z.number().min(0).max(50),
      accountAgeDays: count,
      dailyListings: z.number().int().min(1),
      maxActive: z.number().int().min(1),
      listingDays: z.number().int().min(1),
      minPrice: perRarity(z.number().int().min(1)),
      maxPrice: z.number().int().min(1),
    })
    .strict(),
  trades: z
    .object({
      accountAgeDays: count,
      dailyLimit: z.number().int().min(1),
      maxPending: z.number().int().min(1),
      maxCardsPerSide: z.number().int().min(1).max(10),
      expiryHours: z.number().int().min(1),
      maxRarityGap: z.number().int().min(0).max(5),
      /**
       * Confirmation renforcée (anti-fraude, 04/12) : céder une carte de cette rareté ou plus
       * demande de retaper le pseudo de l'autre joueur. `null` = jamais. Valeur par défaut pour
       * les réglages déjà enregistrés sans cette clé.
       */
      confirmFromRarity: z.enum(RARITY_KEYS).nullable().default('boss'),
    })
    .strict(),
  clans: z
    .object({
      maxMembers: z.number().int().min(2).max(100),
      rankedMinMembers: count,
      accountAgeDays: count,
      officersMax: count,
      switchCooldownHours: count,
      leaderInactiveDays: z.number().int().min(1),
      chestMinMemberDays: count,
      objectivesPerWeek: z.number().int().min(1).max(5),
      /** Cible = `perMember` × membres à la création des objectifs (au moins `minMembers`). */
      objectiveMinMembers: z.number().int().min(1),
      objectives: z
        .array(
          z
            .object({
              type: z.enum(['packs_opened', 'new_cards', 'boss_plus', 'recycled', 'duel_wins']),
              perMember: z.number().min(0.1),
              weight: count,
            })
            .strict(),
        )
        .min(1),
      /** Contenu du coffre selon le nombre d'objectifs remplis (1, 2, 3…). */
      chest: z
        .array(
          z
            .object({
              objectives: z.number().int().min(1),
              shards: count,
              clanPacks: count,
              cosmeticPercent: percent,
            })
            .strict(),
        )
        .min(1),
      clanPack: z
        .object({
          odds: rarityOdds,
          size: z.number().int().min(1).max(10),
          guaranteedRarity: z.enum(RARITY_KEYS),
        })
        .strict(),
      /** Points du classement mensuel : objectif rempli, carte du codex de clan. */
      ranking: z.object({ objective: count, codexCard: z.number().min(0) }).strict(),
      monthlyRewards: z
        .array(
          z
            .object({
              rank: z.number().int().min(1),
              cosmetics: z.array(cosmeticKind).max(5),
              title: z.string().min(1).max(60).nullable(),
            })
            .strict(),
        )
        .max(10),
    })
    .strict(),
} as const;

export type EconomyKey = keyof typeof ECONOMY_SCHEMAS;
export type EconomyConfig = { [K in EconomyKey]: z.infer<(typeof ECONOMY_SCHEMAS)[K]> };

const rarities = (v: [number, number, number, number, number, number]) =>
  Object.fromEntries(RARITY_KEYS.map((r, i) => [r, v[i]])) as Record<Rarity, number>;

/** Valeurs de départ de la spec (§26), quand ni la saison ni le réglage global n'en donnent. */
export const ECONOMY_DEFAULTS: EconomyConfig = {
  'shards.signup': 300,
  'shards.daily': { normal: 15, firstWeek: 30, firstWeekDays: 7 },
  'recycle.shardsPerDuplicate': rarities([1, 1, 3, 10, 30, 100]),
  'recycle.weeklyCap': 1200,
  'shop.weeklyLimit': 10,
  'shop.prices': { large: 75, medium: 100, small: 150, largeAbove: 1000, smallBelow: 200 },
  'classicPack.odds': rarities([55, 28, 12, 4, 0.9, 0.1]),
  'forge.costs': rarities([20, 50, 150, 600, 2000, 6000]),
  'forge.seasonLimits': { hof: 1, final: 3 },
  'forge.wishlistSize': 5,
  'shop.rotation': { weekly: 12, daily: 3, minDiscount: 5, maxDiscount: 50 },
  streak: STREAK_DEFAULTS,
  'wishlist.drawWeight': 1.5,
  // Bonus du plus haut palier obtenu (Or rapide : +2, pas +3).
  'stock.seasonBonus': { gold: 1, goldFast: 2 },
  // Hall of Fame au prix normal (6 000) pour l'instant (décision du 01/11).
  'forge.undiscoveredMultiplier': rarities([2, 2, 2, 2, 2, 1]),
  'favorite.drawWeight': 2,
  'seasonPack.hours': [0, 6, 12, 18],
  'seasonPack.odds': rarities([45, 30, 15, 7, 2.4, 0.6]),
  'seasonPack.hofGuaranteeEvery': 120,
  'seasonPack.antiDuplicate': [
    { fromPercent: 80, missingCards: 1 },
    { fromPercent: 95, missingCards: 2 },
  ],
  'seasonTokens.perDuplicate': rarities([1, 1, 3, 8, 20, 50]),
  'seasonTokens.craftCost': rarities([20, 40, 80, 200, 500, 1200]),
  // Décision du 15/12 : 10 jetons = 10 éclats, sans limite (la spec prévoyait un plafond de 500).
  'seasonTokens.endConversion': { tokens: 10, shards: 10, max: null },
  'boundShop.offers': DEFAULT_BOUND_SHOP_OFFERS,
  packNotices: { perDay: 3, minGapHours: 3, quietFrom: 22, quietTo: 9 },
  'seasonSet.distribution': rarities([100, 90, 70, 40, 20, 8]),
  'pass.tiers': 40,
  // 140 et non 100 (spec) : validé le 15/10 après simulation (passe fini en semaine 10 par un régulier).
  'pass.xpPerTier': 140,
  'pass.xp': {
    classicPack: 1,
    seasonPack: 5,
    dailyMission: 10,
    weeklyMission: 40,
    setCompleted: 25,
    goodPrediction: 15,
    duelWin: 5,
    duelWinDailyMax: 15,
  },
  // 8 paliers de packs de saison, 10 de jetons, 8 de Pixels (~1 000 en tout), 4 d'éclats, 8
  // cosmétiques, le dos de carte au palier 20 et le titre au palier 40 (spec §26.8).
  'pass.rewards': [
    { type: 'tokens', amount: 50 },
    { type: 'pixels', amount: 100 },
    { type: 'seasonPacks', amount: 1 },
    { type: 'cosmetic', kind: 'avatar' },
    { type: 'tokens', amount: 60 },
    { type: 'shards', amount: 100 },
    { type: 'pixels', amount: 120 },
    { type: 'seasonPacks', amount: 1 },
    { type: 'tokens', amount: 80 },
    { type: 'cosmetic', kind: 'frame' },
    { type: 'pixels', amount: 120 },
    { type: 'seasonPacks', amount: 2 },
    { type: 'tokens', amount: 100 },
    { type: 'cosmetic', kind: 'reaction' },
    { type: 'shards', amount: 150 },
    { type: 'seasonPacks', amount: 1 },
    { type: 'pixels', amount: 120 },
    { type: 'tokens', amount: 100 },
    { type: 'cosmetic', kind: 'background' },
    { type: 'cosmetic', kind: 'cardBack' },
    { type: 'seasonPacks', amount: 2 },
    { type: 'tokens', amount: 120 },
    { type: 'pixels', amount: 130 },
    { type: 'cosmetic', kind: 'avatar' },
    { type: 'tokens', amount: 120 },
    { type: 'seasonPacks', amount: 1 },
    { type: 'shards', amount: 150 },
    { type: 'pixels', amount: 130 },
    { type: 'cosmetic', kind: 'clanEmblem' },
    { type: 'tokens', amount: 150 },
    { type: 'seasonPacks', amount: 2 },
    { type: 'pixels', amount: 140 },
    { type: 'cosmetic', kind: 'frame' },
    { type: 'tokens', amount: 150 },
    { type: 'seasonPacks', amount: 2 },
    { type: 'shards', amount: 200 },
    { type: 'pixels', amount: 150 },
    { type: 'cosmetic', kind: 'reaction' },
    { type: 'tokens', amount: 150 },
    { type: 'cosmetic', kind: 'title' },
  ],
  'pass.overflow': { xpPerPack: 300, maxPacks: 10 },
  'pixels.classicPackCost': 100,
  'pixels.weeklyLimit': 3,
  'missions.daily': { count: 3, rerolls: 1, shards: 10 },
  'missions.weekly': { count: 3, shards: 50 },
  'missions.discovery': { shards: 20 },
  // Bêta (retours du 24/10) : 10 packs de saison et palier 3 (au lieu de 20 et 5).
  'season.participation': { seasonPacks: 10, passTier: 3 },
  'seasonSet.tiers': [
    {
      key: 'bronze',
      label: 'Bronze',
      percent: 50,
      beforeWeek: null,
      collectionPacks: 1,
      cosmetics: ['badge'],
      title: null,
    },
    {
      key: 'silver',
      label: 'Argent',
      percent: 80,
      beforeWeek: null,
      collectionPacks: 2,
      cosmetics: ['frame'],
      title: null,
    },
    {
      key: 'gold',
      label: 'Or',
      percent: 100,
      beforeWeek: null,
      collectionPacks: 3,
      cosmetics: ['frame'],
      title: 'Maître de la saison {season}',
    },
    {
      key: 'goldFast',
      label: 'Or rapide',
      percent: 100,
      beforeWeek: 8,
      collectionPacks: 0,
      cosmetics: ['background'],
      title: null,
    },
  ],
  collectionPack: { size: 5, guaranteedRarity: 'combo' },
  'season.topRewards': [
    {
      fromRank: 1,
      toRank: 10,
      title: 'Légende {season}',
      cosmetics: ['frame'],
      collectionPacks: 5,
      holoCard: true,
    },
    {
      fromRank: 11,
      toRank: 100,
      title: 'Top 100 {season}',
      cosmetics: ['frame'],
      collectionPacks: 3,
      holoCard: true,
    },
  ],
  'season.leaderboard': { requireAccountBeforeStart: true },
  'season.percentRanks': [
    { topPercent: 1, title: 'Élite {season}', cosmetics: ['border'] },
    { topPercent: 5, title: 'Vétéran {season}', cosmetics: ['badge'] },
    { topPercent: 10, title: null, cosmetics: ['badge'] },
  ],
  'factions.points': { seasonPack: 1, factionCard: 2, setComplete: 50, frontMultiplier: 2 },
  'factions.switch': { perSeason: 1, lockDays: 7 },
  'achievements.specialShards': Object.fromEntries(
    SPECIAL_ACHIEVEMENTS.flatMap((a) =>
      a.reward.kind === 'shards' ? [[a.code, a.reward.amount]] : [],
    ),
  ),
  'account.xp': {
    dailyMission: 10,
    weeklyMission: 40,
    discoveryMission: 15,
    levelBase: 100,
    levelStep: 50,
    maxLevel: 100,
  },
  'quests.accountXp': Object.fromEntries(ACCOUNT_QUESTS.map((q) => [q.code, q.xp])),
  'quests.season': PRESS_START_QUESTS,
  preregistration: {
    openedAt: null,
    reserveDays: 7,
    purgeMonths: 6,
    tiers: [
      { count: 25, reward: 'badge', label: 'Badge des pionniers' },
      { count: 50, reward: 'pack', label: 'Pack bonus au lancement' },
      { count: 100, reward: 'cardBack', label: 'Dos de carte des pionniers' },
    ],
  },
  'missions.pool': DEFAULT_MISSION_POOL,
  'duel.rules': DUEL_RULES_DEFAULTS,
  'duel.costOverrides': {},
  combatPack: {
    odds: rarities([40, 30, 18, 8.5, 2.8, 0.7]),
    size: 5,
    guaranteedRarity: 'combo',
    dailyRewards: 3,
    sameOpponentDaily: 2,
    // Bêta (24/10) : cartes de combat liées 7 jours au lieu de 30.
    freeAfterDays: 7,
  },
  'duel.ranking': {
    start: 1000,
    k: 32,
    placementBotGames: 5,
    tipsGames: 3,
    ranks: [
      { key: 'bronze', label: 'Bronze', min: 0 },
      { key: 'silver', label: 'Argent', min: 1100 },
      { key: 'gold', label: 'Or', min: 1250 },
      { key: 'platinum', label: 'Platine', min: 1400 },
      { key: 'diamond', label: 'Diamant', min: 1600 },
      { key: 'legend', label: 'Légende', min: 1800 },
    ],
    softReset: 0.5,
    seasonRewards: [
      { rank: 'silver', cosmetics: ['badge'], title: null },
      { rank: 'gold', cosmetics: ['badge', 'frame'], title: null },
      { rank: 'platinum', cosmetics: ['badge', 'frame'], title: null },
      {
        rank: 'diamond',
        cosmetics: ['badge', 'frame', 'cardBack'],
        title: 'Diamant des duels {season}',
      },
      {
        rank: 'legend',
        cosmetics: ['badge', 'frame', 'cardBack'],
        title: 'Légende des duels {season}',
      },
    ],
  },
  'factions.winnerRewards': {
    title: 'Vainqueur des {name}',
    cosmetics: ['background', 'cardBack'],
  },
  'payments.bundles': [
    { code: 'octets-100', octets: 100, cents: 99 },
    { code: 'octets-520', octets: 520, cents: 499 },
    { code: 'octets-1080', octets: 1080, cents: 999 },
    { code: 'octets-2200', octets: 2200, cents: 1999 },
  ],
  'payments.caps': { monthlyCents: 20000, minorMonthlyCents: 3000, reminderCents: 5000 },
  subscription: {
    priceCents: 499,
    monthlyOctets: 150,
    showcaseSize: 12,
    dailyPackCards: 8,
    dailyPacks: 4,
    packIntervalHours: 3,
  },
  'payments.vat': {
    mode: 'franchise',
    ratePercent: 20,
    mention: 'TVA non applicable, art. 293 B du CGI',
  },
  // 27/11 : 3 packs par jour (2 avant), plus une relance de mission et le double de la connexion.
  'ads.rewarded': { perDay: 3, minSeconds: 15, missionReroll: 1, loginDouble: 1 },
  'drops.alert': { gapPoints: 0.5, maxP: 0.001, minCards: 5000 },
  'planner.simulationTarget': { profile: 'régulier', minShare: 0.55, maxShare: 0.75 },
  achievements: {
    // Paliers de collection (01/11, `FEATURE_COLLECTION_MILESTONES`) : toutes les 100 cartes
    // différentes jusqu'à 1 000, en plus des succès « Collection ».
    milestones: Array.from({ length: 10 }, (_, i) => ({ target: (i + 1) * 100, shards: 20 })),
    cards: [
      { target: 10, shards: 10 },
      { target: 100, shards: 30 },
      { target: 500, shards: 60 },
      { target: 1000, shards: 100 },
      { target: 2500, shards: 150 },
      { target: 5000, shards: 250 },
    ],
    hof: [
      { target: 1, shards: 50 },
      { target: 10, shards: 100 },
      { target: 50, shards: 250 },
    ],
    final: [
      { target: 1, shards: 30 },
      { target: 10, shards: 80 },
    ],
    setsDone: [
      { target: 1, shards: 30 },
      { target: 10, shards: 80 },
      { target: 50, shards: 200 },
    ],
    packsOpened: [
      { target: 10, shards: 10 },
      { target: 100, shards: 40 },
      { target: 1000, shards: 150 },
    ],
    duelWins: [
      { target: 1, shards: 10 },
      { target: 10, shards: 40 },
      { target: 100, shards: 150 },
    ],
    trades: [
      { target: 1, shards: 20 },
      { target: 25, shards: 80 },
    ],
    friends: [
      { target: 1, shards: 10 },
      { target: 10, shards: 30 },
    ],
    forged: [
      { target: 1, shards: 20 },
      { target: 10, shards: 60 },
    ],
  },
  referral: {
    chooseWithinDays: 7,
    windowDays: 7,
    activeDays: 5,
    welcomeBoundDays: 30,
    noTransferDays: 30,
    weeklyReferrerPacks: 1,
    sameIpReview: 3,
    tiers: [
      { count: 3, cosmetic: 'badge', title: null },
      { count: 10, cosmetic: 'frame', title: null },
      { count: 25, cosmetic: 'badge', title: 'Ambassadeur' },
    ],
  },
  linkedAccounts: { maxAccounts: 5, cooldownDays: 30, primaryChangesPerSeason: 1 },
  coinShop: {
    offers: [
      { id: 'petit', coins: 500, priceEur: 4.99 },
      { id: 'moyen', coins: 1200, priceEur: 9.99 },
      { id: 'grand', coins: 2600, priceEur: 19.99 },
      { id: 'enorme', coins: 5500, priceEur: 39.99 },
    ],
  },
  market: {
    feePercent: 8,
    // Bêta (24/10) : 3 jours d'ancienneté au lieu de 14.
    accountAgeDays: 3,
    dailyListings: 10,
    maxActive: 20,
    listingDays: 7,
    minPrice: rarities([2, 5, 15, 50, 150, 500]),
    maxPrice: 100000,
  },
  trades: {
    // Bêta (24/10) : 1 jour d'ancienneté au lieu de 7.
    accountAgeDays: 1,
    dailyLimit: 5,
    maxPending: 10,
    maxCardsPerSide: 3,
    expiryHours: 48,
    maxRarityGap: 1,
    confirmFromRarity: 'boss',
  },
  clans: {
    maxMembers: 30,
    rankedMinMembers: 10,
    accountAgeDays: 7,
    officersMax: 3,
    // Bêta (24/10) : 24 h avant de rejoindre un autre clan au lieu de 48.
    switchCooldownHours: 24,
    leaderInactiveDays: 30,
    chestMinMemberDays: 3,
    objectivesPerWeek: 3,
    objectiveMinMembers: 5,
    objectives: [
      { type: 'packs_opened', perMember: 15, weight: 3 },
      { type: 'new_cards', perMember: 12, weight: 3 },
      { type: 'boss_plus', perMember: 1, weight: 2 },
      { type: 'recycled', perMember: 20, weight: 1 },
      { type: 'duel_wins', perMember: 2, weight: 1 },
    ],
    chest: [
      { objectives: 1, shards: 30, clanPacks: 0, cosmeticPercent: 0 },
      { objectives: 2, shards: 60, clanPacks: 1, cosmeticPercent: 0 },
      { objectives: 3, shards: 100, clanPacks: 1, cosmeticPercent: 20 },
    ],
    clanPack: {
      odds: rarities([45, 30, 16, 6.5, 2, 0.5]),
      size: 5,
      guaranteedRarity: 'bonus',
    },
    ranking: { objective: 100, codexCard: 0.1 },
    monthlyRewards: [
      { rank: 1, cosmetics: ['badge', 'frame', 'background'], title: 'Clan champion {month}' },
      { rank: 2, cosmetics: ['badge', 'frame'], title: null },
      { rank: 3, cosmetics: ['badge'], title: null },
    ],
  },
};

export const ECONOMY_KEYS = Object.keys(ECONOMY_SCHEMAS) as EconomyKey[];

export function isEconomyKey(key: string): key is EconomyKey {
  return Object.hasOwn(ECONOMY_SCHEMAS, key);
}

/** Valide une valeur avant écriture (back-office, import d'une saison). */
export function parseEconomyValue<K extends EconomyKey>(
  key: K,
  value: unknown,
): { ok: true; value: EconomyConfig[K] } | { ok: false; error: string } {
  const res = ECONOMY_SCHEMAS[key].safeParse(value);
  return res.success
    ? { ok: true, value: res.data as EconomyConfig[K] }
    : { ok: false, error: res.error.issues.map((i) => i.message).join(' ; ') };
}

export interface EconomyRow {
  key: string;
  value: unknown;
  /** `null` = réglage global. */
  seasonId: number | null;
}

export type EconomySource = 'season' | 'global' | 'default';

/**
 * Réglages effectifs pour une saison (ou hors saison avec `seasonId = null`), avec la source
 * de chaque valeur pour le back-office. Les lignes invalides ou inconnues sont ignorées.
 */
export function resolveEconomy(
  rows: readonly EconomyRow[],
  seasonId: number | null,
): { config: EconomyConfig; sources: Record<EconomyKey, EconomySource> } {
  const config = structuredClone(ECONOMY_DEFAULTS) as Record<EconomyKey, unknown>;
  const sources = Object.fromEntries(ECONOMY_KEYS.map((k) => [k, 'default'])) as Record<
    EconomyKey,
    EconomySource
  >;
  const apply = (level: 'global' | 'season') => {
    for (const row of rows) {
      const matches = level === 'global' ? row.seasonId === null : row.seasonId === seasonId;
      if (!matches || !isEconomyKey(row.key)) continue;
      const parsed = parseEconomyValue(row.key, row.value);
      if (!parsed.ok) continue;
      config[row.key] = parsed.value;
      sources[row.key] = level;
    }
  };
  apply('global');
  if (seasonId !== null) apply('season');
  return { config: config as EconomyConfig, sources };
}

/** Prix d'un pack de boutique selon la taille de son set (§26.6, réglage `shop.prices`). */
export function shopPackPrice(cards: number, prices: EconomyConfig['shop.prices']): number {
  if (cards > prices.largeAbove) return prices.large;
  if (cards < prices.smallBelow) return prices.small;
  return prices.medium;
}

/** Éclats reçus en fin de saison pour un solde de jetons (`seasonTokens.endConversion`). */
export function seasonTokensToShards(
  tokens: number,
  rule: EconomyConfig['seasonTokens.endConversion'],
): number {
  if (tokens <= 0) return 0;
  const shards = Math.floor(tokens / rule.tokens) * rule.shards;
  return rule.max === null ? shards : Math.min(shards, rule.max);
}
