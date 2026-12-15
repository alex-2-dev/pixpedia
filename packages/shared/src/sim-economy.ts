import { RARITY_KEYS, rarityRank, type Rarity } from './constants';
import { seasonTokensToShards, type EconomyConfig } from './economy';

/**
 * Simulation de l'économie (spec §26.13, `pnpm sim:economy`) : des joueurs fictifs jouent
 * jour après jour avec les vrais réglages et les vraies tailles du catalogue. Fonction pure à
 * graine fixe : mêmes entrées, mêmes résultats. Sert à valider un réglage avant de le coder ou
 * de le changer (lot 2, puis avant chaque saison).
 */

export interface SimProfile {
  name: string;
  /** Probabilité de jouer un jour donné. */
  activeRate: number;
  /** Packs de base ouverts un jour joué. */
  classicPacks: number;
  /** Missions du jour réussies un jour joué (sur 3). */
  dailyMissions: number;
  /** Missions de la semaine réussies (sur 3). */
  weeklyMissions: number;
  /** Packs de boutique voulus par semaine (dans la limite du réglage). */
  shopPerWeek: number;
  /** Ce que le joueur fabrique à la forge. */
  forge: 'hof' | 'boss' | 'none';
}

/** Profils de la spec §26.1 et §26.3 (l'occasionnel joue un jour sur deux, le régulier 5 sur 7). */
export const SIM_PROFILES: SimProfile[] = [
  {
    name: 'occasionnel',
    activeRate: 0.5,
    classicPacks: 8,
    dailyMissions: 2,
    weeklyMissions: 1,
    shopPerWeek: 2,
    forge: 'boss',
  },
  {
    name: 'régulier',
    // 16/10 : 5 jours sur 7, comme dans le bac à sable (avant : 95 % des jours).
    activeRate: 5 / 7,
    classicPacks: 20,
    dailyMissions: 3,
    weeklyMissions: 2,
    shopPerWeek: 6,
    forge: 'hof',
  },
  {
    name: 'assidu',
    activeRate: 1,
    classicPacks: 40,
    dailyMissions: 3,
    weeklyMissions: 3,
    shopPerWeek: 8,
    forge: 'hof',
  },
];

export interface SimWorld {
  /** Cartes du pack de base par rareté (jeux connus). */
  classicPool: Record<Rarity, number>;
  /** Prix moyen d'un pack de boutique. */
  shopPrice: number;
  /** Durée d'une saison et jours de jeu (le reste est la transition, sans packs de saison). */
  seasonDays: number;
  seasonPlayDays: number;
  /** Saisons simulées (false : économie classique seule). */
  seasons: boolean;
}

/**
 * Avantages d'un abonné (chantier C2, proposition simulée, rien n'est codé côté jeu) :
 * pack classique lié chaque jour joué, bonus d'XP du passe, choix parmi N packs de boutique.
 */
export interface SimSubscription {
  /** Packs classiques liés offerts par jour joué (doublons → éclats liés, jamais un pack). */
  dailyBoundPack: number;
  /** Bonus d'XP du passe (0,1 = +10 %). */
  passXpBonus: number;
  /** Pack de boutique choisi parmi N tirages (1 = pas de choix) : le plus utile au joueur. */
  featuredChoice: number;
  /** Les packs liés de l'abonné donnent de l'XP de passe comme une ouverture normale. */
  boundPackXp?: boolean;
}

export const NO_SUBSCRIPTION: SimSubscription = {
  dailyBoundPack: 0,
  passXpBonus: 0,
  featuredChoice: 1,
  boundPackXp: false,
};

export interface SimOptions {
  /** Joueur abonné (absent : pas d'abonnement). */
  subscription?: SimSubscription;
  days: number;
  players: number;
  seed: number;
  /** Jours où relever le stock d'éclats. */
  checkpoints: number[];
}

export interface SeasonOutcome {
  /** Jour de la saison (1 = premier jour) où le set est fini, `null` sinon. */
  finishedDay: number | null;
  completion: number;
  passTier: number;
  /** Jour de la saison où le dernier palier du passe est atteint, `null` sinon. */
  passFinishedDay: number | null;
  seasonPacksOpened: number;
  /** Packs de saison disparus à minuit sans être ouverts. */
  seasonPacksLost: number;
}

export interface PlayerOutcome {
  shardsAt: Record<number, number>;
  shopPacks: number;
  pixelPacks: number;
  forged: Record<'hof' | 'final' | 'boss', number>;
  /** Part du pack de base possédée à la fin. */
  classicCompletion: number;
  /** Éclats liés gagnés par les doublons des packs liés de l'abonné (plafond de recyclage commun). */
  boundShards: number;
  /** Éclats non touchés à cause du plafond (doublons gardés en attente) à la fin. */
  backlogAtEnd: number;
  seasons: SeasonOutcome[];
}

/** Générateur déterministe (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rollRarity(odds: Record<Rarity, number>, r: number): Rarity {
  let acc = 0;
  const roll = r * 100;
  for (const k of RARITY_KEYS) {
    acc += odds[k];
    if (roll < acc) return k;
  }
  return 'starter';
}

/** Collection d'un joueur dans un pool : exemplaires par carte, par rareté. */
class Collection {
  readonly owned: Record<Rarity, Uint16Array>;
  readonly distinct: Record<Rarity, number>;
  constructor(readonly sizes: Record<Rarity, number>) {
    this.owned = Object.fromEntries(
      RARITY_KEYS.map((r) => [r, new Uint16Array(sizes[r])]),
    ) as Record<Rarity, Uint16Array>;
    this.distinct = Object.fromEntries(RARITY_KEYS.map((r) => [r, 0])) as Record<Rarity, number>;
  }
  /** Ajoute la carte `i` ; `true` si c'est un doublon. */
  add(rarity: Rarity, i: number): boolean {
    const arr = this.owned[rarity];
    if (arr[i]! > 0) {
      if (arr[i]! < 65535) arr[i]!++;
      return true;
    }
    arr[i] = 1;
    this.distinct[rarity]++;
    return false;
  }
  missing(rarity: Rarity): number {
    return this.sizes[rarity] - this.distinct[rarity];
  }
  /** Index d'une carte manquante tirée au hasard, `-1` s'il ne manque rien. */
  randomMissing(rarity: Rarity, rnd: () => number): number {
    const left = this.missing(rarity);
    if (left <= 0) return -1;
    let k = Math.floor(rnd() * left);
    const arr = this.owned[rarity];
    for (let i = 0; i < arr.length; i++) if (arr[i] === 0 && k-- === 0) return i;
    return -1;
  }
  get total(): number {
    return RARITY_KEYS.reduce((a, r) => a + this.sizes[r], 0);
  }
  get totalDistinct(): number {
    return RARITY_KEYS.reduce((a, r) => a + this.distinct[r], 0);
  }
}

/** Une vie de joueur sur `days` jours. */
export function simulatePlayer(
  profile: SimProfile,
  world: SimWorld,
  eco: EconomyConfig,
  opts: Pick<SimOptions, 'days' | 'checkpoints' | 'subscription'>,
  rnd: () => number,
  /** Hasard des seuls avantages de l'abonné : le reste de la vie est tiré comme sans abonnement. */
  subRnd: () => number = rnd,
): PlayerOutcome {
  const sub = opts.subscription ?? NO_SUBSCRIPTION;
  const classic = new Collection(world.classicPool);
  const classicOdds = eco['classicPack.odds'];
  const recycle = eco['recycle.shardsPerDuplicate'];
  const forgeCost = eco['forge.costs'];
  const daily = eco['shards.daily'];
  const xp = eco['pass.xp'];
  const rewards = eco['pass.rewards'];

  let shards = eco['shards.signup'];
  let backlog = 0;
  let boundBacklog = 0;
  let recycledThisWeek = 0;
  let shopThisWeek = 0;
  let pixelPacksThisWeek = 0;
  let packsSinceBoss = 0;
  const out: PlayerOutcome = {
    shardsAt: {},
    shopPacks: 0,
    pixelPacks: 0,
    forged: { hof: 0, final: 0, boss: 0 },
    classicCompletion: 0,
    backlogAtEnd: 0,
    boundShards: 0,
    seasons: [],
  };

  // Saison en cours.
  let season: Collection | null = null;
  let seasonOut: SeasonOutcome | null = null;
  let tokens = 0;
  let pixels = 0;
  let passXp = 0;
  let passTier = 0;
  let bonusSeasonPacks = 0;
  let overflowPacks = 0;
  let packsSinceHof = 0;
  let forgedHofSeason = 0;
  let forgedFinalSeason = 0;
  const seasonSizes = eco['seasonSet.distribution'];

  const recycleNow = () => {
    const room = Math.max(0, eco['recycle.weeklyCap'] - recycledThisWeek);
    const take = Math.min(room, backlog);
    shards += take;
    backlog -= take;
    recycledThisWeek += take;
    // Doublons liés de l'abonné : même plafond (décision du 31/10), après les doublons normaux
    // (le joueur garde ses vrais éclats d'abord).
    const left = Math.max(0, eco['recycle.weeklyCap'] - recycledThisWeek);
    const takeBound = Math.min(left, boundBacklog);
    out.boundShards += takeBound;
    boundBacklog -= takeBound;
    recycledThisWeek += takeBound;
  };

  const addXp = (amount: number) => {
    if (!season) return;
    passXp += amount * (1 + sub.passXpBonus);
    const tiers = eco['pass.tiers'];
    while (passTier < tiers && passXp >= (passTier + 1) * eco['pass.xpPerTier']) {
      const reward = rewards[passTier];
      passTier++;
      if (!reward) continue;
      if (reward.type === 'seasonPacks') bonusSeasonPacks += reward.amount;
      else if (reward.type === 'tokens') tokens += reward.amount;
      else if (reward.type === 'pixels') pixels += reward.amount;
      else if (reward.type === 'shards') shards += reward.amount;
    }
    if (passTier >= tiers) {
      const over = passXp - tiers * eco['pass.xpPerTier'];
      const earned = Math.min(
        eco['pass.overflow'].maxPacks,
        Math.floor(over / eco['pass.overflow'].xpPerPack),
      );
      if (earned > overflowPacks) {
        bonusSeasonPacks += earned - overflowPacks;
        overflowPacks = earned;
      }
    }
  };

  /** Tire les 5 cartes d'un pack de base (garantie Boss comprise), sans les ajouter. */
  const rollClassic = (r: () => number, sinceBoss: number) => {
    const cards: { rarity: Rarity; index: number }[] = [];
    for (let slot = 0; slot < 5; slot++) {
      let rarity = rollRarity(classicOdds, r());
      // Garantie : après 10 packs sans Boss ou mieux, la 5e carte est Boss au minimum.
      if (slot === 4 && sinceBoss >= 10 && rarityRank(rarity) < rarityRank('boss')) rarity = 'boss';
      const size = world.classicPool[rarity];
      cards.push({ rarity, index: size ? Math.floor(r() * size) : -1 });
    }
    return cards;
  };
  /** Cartes nouvelles d'un tirage (pour le choix parmi N de l'abonné). */
  const newCards = (cards: { rarity: Rarity; index: number }[]) =>
    new Set(
      cards
        .filter((c) => c.index >= 0 && !classic.owned[c.rarity][c.index])
        .map((c) => `${c.rarity}:${c.index}`),
    ).size;

  /** Pack lié de l'abonné : son propre hasard et sa propre garantie Boss. */
  let boundSinceBoss = 0;
  const openClassic = (opt: { bound?: boolean; choice?: number } = {}) => {
    let cards = opt.bound ? rollClassic(subRnd, boundSinceBoss) : rollClassic(rnd, packsSinceBoss);
    for (let k = 1; k < (opt.choice ?? 1); k++) {
      const other = rollClassic(subRnd, packsSinceBoss);
      if (newCards(other) > newCards(cards)) cards = other;
    }
    let bossOrBetter = false;
    for (const { rarity, index } of cards) {
      if (rarityRank(rarity) >= rarityRank('boss')) bossOrBetter = true;
      if (index < 0) continue;
      if (classic.add(rarity, index)) {
        if (opt.bound) boundBacklog += recycle[rarity];
        else backlog += recycle[rarity];
      }
    }
    if (opt.bound) boundSinceBoss = bossOrBetter ? 0 : boundSinceBoss + 1;
    else packsSinceBoss = bossOrBetter ? 0 : packsSinceBoss + 1;
    if (!opt.bound || sub.boundPackXp) addXp(xp.classicPack);
  };

  const openSeasonPack = (firstOfDay: boolean) => {
    if (!season || !seasonOut) return;
    const completion = season.totalDistinct / season.total;
    let forcedMissing = 0;
    if (firstOfDay) {
      for (const rule of eco['seasonPack.antiDuplicate']) {
        if (completion * 100 >= rule.fromPercent) forcedMissing = rule.missingCards;
      }
    }
    const guaranteeHof = packsSinceHof + 1 >= eco['seasonPack.hofGuaranteeEvery'];
    let gotHof = false;
    for (let slot = 0; slot < 5; slot++) {
      let rarity = rollRarity(eco['seasonPack.odds'], rnd());
      let index = -1;
      if (slot === 4 && guaranteeHof) {
        // Garantie HoF : un HoF qui manque, sinon un Boss final qui manque.
        rarity = season.missing('hof') > 0 ? 'hof' : 'final';
        index = season.randomMissing(rarity, rnd);
      } else if (slot < forcedMissing) {
        // Protection anti-doublon : rareté normale, puis une carte manquante de cette rareté
        // (sinon une rareté au-dessous, puis au-dessus).
        const order = [rarity, ...RARITY_KEYS.filter((r) => r !== rarity)];
        for (const r of order) {
          index = season.randomMissing(r, rnd);
          if (index >= 0) {
            rarity = r;
            break;
          }
        }
      }
      if (index < 0) index = Math.floor(rnd() * seasonSizes[rarity]);
      if (rarity === 'hof') gotHof = true;
      if (season.add(rarity, index)) tokens += eco['seasonTokens.perDuplicate'][rarity];
    }
    packsSinceHof = gotHof ? 0 : packsSinceHof + 1;
    seasonOut.seasonPacksOpened++;
    addXp(xp.seasonPack);
  };

  /** Fabrique avec les jetons les cartes manquantes les moins chères. */
  const craftSeason = () => {
    if (!season) return;
    for (const r of RARITY_KEYS) {
      const cost = eco['seasonTokens.craftCost'][r];
      while (season.missing(r) > 0 && tokens >= cost) {
        season.add(r, season.randomMissing(r, rnd));
        tokens -= cost;
      }
    }
  };

  const closeSeason = () => {
    if (!season || !seasonOut) return;
    seasonOut.completion = season.totalDistinct / season.total;
    seasonOut.passTier = passTier;
    out.seasons.push(seasonOut);
    shards += seasonTokensToShards(tokens, eco['seasonTokens.endConversion']);
    season = null;
    seasonOut = null;
  };

  for (let day = 0; day < opts.days; day++) {
    const dayInWeek = day % 7;
    if (dayInWeek === 0) {
      recycledThisWeek = 0;
      shopThisWeek = 0;
      pixelPacksThisWeek = 0;
    }
    // Saisons.
    if (world.seasons) {
      const dayInSeason = day % world.seasonDays;
      if (dayInSeason === 0) {
        closeSeason();
        season = new Collection(seasonSizes);
        seasonOut = {
          finishedDay: null,
          completion: 0,
          passTier: 0,
          passFinishedDay: null,
          seasonPacksOpened: 0,
          seasonPacksLost: 0,
        };
        tokens = 0;
        pixels = 0;
        passXp = 0;
        passTier = 0;
        bonusSeasonPacks = 0;
        overflowPacks = 0;
        packsSinceHof = 0;
        forgedHofSeason = 0;
        forgedFinalSeason = 0;
      }
    }
    const playing =
      world.seasons && season !== null && day % world.seasonDays < world.seasonPlayDays;

    const active = day === 0 || rnd() < profile.activeRate;
    if (active) {
      shards += day < daily.firstWeekDays ? daily.firstWeek : daily.normal;
      for (let p = 0; p < profile.classicPacks; p++) openClassic();
      for (let p = 0; p < sub.dailyBoundPack; p++) openClassic({ bound: true });
      // Pixels : packs de base en plus, dans la limite de la semaine.
      while (
        pixels >= eco['pixels.classicPackCost'] &&
        pixelPacksThisWeek < eco['pixels.weeklyLimit']
      ) {
        pixels -= eco['pixels.classicPackCost'];
        pixelPacksThisWeek++;
        out.pixelPacks++;
        openClassic();
      }
      const missions = Math.min(profile.dailyMissions, eco['missions.daily'].count);
      shards += missions * eco['missions.daily'].shards;
      addXp(missions * xp.dailyMission);
      if (playing) {
        const perDay = eco['seasonPack.hours'].length;
        for (let p = 0; p < perDay; p++) openSeasonPack(p === 0);
        // Packs bonus du passe : ne disparaissent pas, ouverts aussitôt.
        while (bonusSeasonPacks > 0) {
          bonusSeasonPacks--;
          openSeasonPack(false);
        }
        craftSeason();
      }
      // Boutique, à la demande du profil, dans la limite de la semaine.
      while (
        shopThisWeek < Math.min(profile.shopPerWeek, eco['shop.weeklyLimit']) &&
        shards >= world.shopPrice
      ) {
        shards -= world.shopPrice;
        shopThisWeek++;
        out.shopPacks++;
        openClassic({ choice: sub.featuredChoice });
      }
    } else if (playing && seasonOut) {
      seasonOut.seasonPacksLost += eco['seasonPack.hours'].length;
    }
    recycleNow();
    if (
      season &&
      seasonOut &&
      seasonOut.finishedDay === null &&
      season.totalDistinct === season.total
    ) {
      seasonOut.finishedDay = (day % world.seasonDays) + 1;
    }
    if (seasonOut && seasonOut.passFinishedDay === null && passTier >= eco['pass.tiers']) {
      seasonOut.passFinishedDay = (day % world.seasonDays) + 1;
    }
    // Missions de la semaine, le dernier jour.
    if (dayInWeek === 6) {
      const weekly = Math.min(profile.weeklyMissions, eco['missions.weekly'].count);
      shards += weekly * eco['missions.weekly'].shards;
      addXp(weekly * xp.weeklyMission);
    }
    // Forge.
    // Profil « hof » : économise pour un Hall of Fame par saison, puis des Boss finals.
    if (profile.forge === 'hof') {
      if (forgedHofSeason < eco['forge.seasonLimits'].hof) {
        if (shards >= forgeCost.hof) {
          shards -= forgeCost.hof;
          forgedHofSeason++;
          out.forged.hof++;
        }
      } else if (forgedFinalSeason < eco['forge.seasonLimits'].final && shards >= forgeCost.final) {
        shards -= forgeCost.final;
        forgedFinalSeason++;
        out.forged.final++;
      }
    } else if (profile.forge === 'boss' && shards >= forgeCost.boss + world.shopPrice) {
      shards -= forgeCost.boss;
      out.forged.boss++;
    }
    if (opts.checkpoints.includes(day + 1)) out.shardsAt[day + 1] = shards;
  }
  closeSeason();
  out.classicCompletion = classic.totalDistinct / classic.total;
  out.backlogAtEnd = backlog;
  return out;
}

export interface ProfileSummary {
  profile: string;
  players: number;
  shardsAt: Record<number, number>;
  shopPacksPerYear: number;
  pixelPacksPerYear: number;
  forgedPerYear: Record<'hof' | 'final' | 'boss', number>;
  classicCompletion: number;
  boundShardsPerYear: number;
  /** Par saison : jour de fin du set (meilleurs 10 % / médiane / derniers 10 % de ceux qui finissent), part qui finit, complétion et palier médians, packs perdus. */
  seasons: {
    finishedDay: { p10: number | null; median: number | null; p90: number | null };
    finishedShare: number;
    completion: number;
    passTier: number;
    /** Jour médian de fin du passe (parmi ceux qui le finissent) et part qui le finit. */
    passFinishedDay: number | null;
    passFinishedShare: number;
    lostShare: number;
  }[];
}

export function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

/** Simule `players` joueurs du profil et résume (médianes, quantiles). */
export function simulateProfile(
  profile: SimProfile,
  world: SimWorld,
  eco: EconomyConfig,
  opts: SimOptions,
): ProfileSummary {
  return summarizeRuns(profile, simulateRuns(profile, world, eco, opts), opts);
}

/** Résumé (médianes, quantiles) de vies déjà jouées. */
export function summarizeRuns(
  profile: SimProfile,
  runs: PlayerOutcome[],
  opts: SimOptions,
): ProfileSummary {
  const years = opts.days / 364;
  const median = (f: (r: PlayerOutcome) => number) => quantile(runs.map(f), 0.5) ?? 0;
  const seasonCount = Math.max(0, ...runs.map((r) => r.seasons.length));
  return {
    profile: profile.name,
    players: opts.players,
    shardsAt: Object.fromEntries(
      opts.checkpoints.map((d) => [d, median((r) => r.shardsAt[d] ?? 0)]),
    ),
    shopPacksPerYear: median((r) => r.shopPacks) / years,
    pixelPacksPerYear: median((r) => r.pixelPacks) / years,
    forgedPerYear: {
      hof: median((r) => r.forged.hof) / years,
      final: median((r) => r.forged.final) / years,
      boss: median((r) => r.forged.boss) / years,
    },
    classicCompletion: median((r) => r.classicCompletion),
    boundShardsPerYear: median((r) => r.boundShards) / years,
    seasons: Array.from({ length: seasonCount }, (_, s) => {
      const outcomes = runs.map((r) => r.seasons[s]).filter((x): x is SeasonOutcome => !!x);
      const days = outcomes.flatMap((o) => (o.finishedDay ? [o.finishedDay] : []));
      const opened = outcomes.reduce((a, o) => a + o.seasonPacksOpened, 0);
      const lost = outcomes.reduce((a, o) => a + o.seasonPacksLost, 0);
      return {
        finishedDay: {
          p10: quantile(days, 0.1),
          median: quantile(days, 0.5),
          p90: quantile(days, 0.9),
        },
        finishedShare: days.length / Math.max(1, outcomes.length),
        completion:
          quantile(
            outcomes.map((o) => o.completion),
            0.5,
          ) ?? 0,
        passTier:
          quantile(
            outcomes.map((o) => o.passTier),
            0.5,
          ) ?? 0,
        passFinishedDay: quantile(
          outcomes.flatMap((o) => (o.passFinishedDay ? [o.passFinishedDay] : [])),
          0.5,
        ),
        passFinishedShare:
          outcomes.filter((o) => o.passFinishedDay !== null).length / Math.max(1, outcomes.length),
        lostShare: lost / Math.max(1, opened + lost),
      };
    }),
  };
}

/** Clé de classement de saison simulée : set fini le plus tôt, puis le passe le plus haut. */
function seasonKey(o: SeasonOutcome | undefined): [number, number] {
  return [o?.finishedDay ?? Number.POSITIVE_INFINITY, -(o?.passTier ?? 0)];
}

/**
 * Écart de classement de saison (chantier C2) entre abonnés et non-abonnés d'un même profil :
 * P(l'abonné passe devant) − P(il passe derrière), sur toutes les paires, selon la règle de
 * `rankFinishers` (jour de fin du set, puis niveau du passe). 0 = aucun avantage ; seuls ceux
 * qui finissent le set sont classés (les autres comptent comme ex aequo entre eux).
 */
export function seasonRankGap(
  subscribers: readonly PlayerOutcome[],
  others: readonly PlayerOutcome[],
  seasonIndex: number,
): number {
  let ahead = 0;
  let behind = 0;
  for (const a of subscribers) {
    const ka = seasonKey(a.seasons[seasonIndex]);
    for (const b of others) {
      const kb = seasonKey(b.seasons[seasonIndex]);
      if (ka[0] === Number.POSITIVE_INFINITY && kb[0] === Number.POSITIVE_INFINITY) continue;
      const cmp = ka[0] - kb[0] || ka[1] - kb[1];
      if (cmp < 0) ahead++;
      else if (cmp > 0) behind++;
    }
  }
  const pairs = subscribers.length * others.length;
  return pairs ? (ahead - behind) / pairs : 0;
}

/** Joue `players` vies pour un profil (mêmes graines que `simulateProfile`). */
export function simulateRuns(
  profile: SimProfile,
  world: SimWorld,
  eco: EconomyConfig,
  opts: SimOptions,
): PlayerOutcome[] {
  const rnd = seededRandom(opts.seed);
  const subRnd = seededRandom(opts.seed ^ 0x5eed5);
  return Array.from({ length: opts.players }, () =>
    simulatePlayer(profile, world, eco, opts, rnd, subRnd),
  );
}
