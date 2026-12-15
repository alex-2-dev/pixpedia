import { and, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  packTypes,
  pixelWeekly,
  seasonFactions,
  seasons,
  userFactions,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  PIXPEDIA_TOKENS,
  factionAccent,
  parisDayKey,
  seasonDailyStock,
  startOfParisWeek,
  type Rarity,
} from '@pixpedia/shared';
import { requireUser } from '../auth/plugin';
import { applyLooks, loadCardViews, withSeasonRarity } from '../cards';
import { ApiError, sendInvalid } from '../errors';
import {
  buyPixelPack,
  craftSeasonCard,
  grantPendingSeasonRewards,
  lockUserSeason,
  seasonContext,
  type SeasonContext,
} from '../services/season';
import { SEASON_PACK_CODE } from '../services/season-pack';
import { COLLECTION_PACK_CODE } from '../services/collection-pack';
import { seasonLeaderboard } from '../services/season-leaderboard';
import {
  currentFront,
  factionBoard,
  factionSwitchState,
  seasonWeek,
  switchFaction,
  userFaction,
} from '../services/factions';
import { requireFlag } from './settings';

const craftBody = z.object({ cardId: z.number().int().positive() }).strict();

/** Page Saison (spec §26.3, §26.8), derrière `FEATURE_SEASONS`. */
export const seasonRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = [requireUser, requireFlag(settings, 'FEATURE_SEASONS')];

  /**
   * Aperçu « jour J » d'une saison du planificateur (`?apercu=S1`, §26.3 quinquies) : admins
   * seulement, en lecture seule (aucune écriture, aucune action), comme à son ouverture.
   * `null` sans aperçu ; `false` si la réponse d'erreur est déjà partie.
   */
  const previewOf = async (
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ ctx: SeasonContext; t: Date } | null | false> => {
    const code = (req.query as { apercu?: string } | undefined)?.apercu;
    if (!code) return null;
    if (req.user?.role !== 'admin') {
      void reply.code(403).send({ error: 'forbidden' });
      return false;
    }
    const [season] = await db.select().from(seasons).where(eq(seasons.code, code));
    if (!season) {
      void reply.code(404).send({ error: 'season_not_found' });
      return false;
    }
    return {
      ctx: { season, playing: true, eco: await settings.economy(season.id), rewards: true },
      // Une minute après l'ouverture : le premier pack du jour est arrivé.
      t: new Date(season.startsAt.getTime() + 60_000),
    };
  };
  const EMPTY_PROGRESS = {
    xp: 0,
    tier: 0,
    tokens: 0,
    pixels: 0,
    bonusPacks: 0,
    overflowPacks: 0,
    packsOpened: 0,
    packsSinceHof: 0,
    completedAt: null,
    collectionPacks: 0,
    participantNumber: null,
  };

  const context = async (): Promise<SeasonContext> => {
    const ctx = await seasonContext(db, settings, now());
    if (!ctx) throw new ApiError(404, 'no_season');
    return ctx;
  };

  /**
   * Saison en cours : dates, stock du jour, passe, jetons, Pixels, avancement du set. Le cadeau
   * de la 1re semaine (packs de saison) est versé ici, dès qu'une saison joue.
   */
  app.get('/season', { preHandler: guard }, async (req, reply) => {
    const pv = await previewOf(req, reply);
    if (pv === false) return reply;
    const t = pv ? pv.t : now();
    const ctx = pv ? pv.ctx : await seasonContext(db, settings, t);
    if (!ctx) return reply.code(404).send({ error: 'no_season' });
    const { season, eco, playing } = ctx;
    const userId = req.user!.id;
    const progress = pv
      ? EMPTY_PROGRESS
      : await db.transaction(async (tx) => {
          await grantPendingSeasonRewards(tx, userId, ctx, t);
          return lockUserSeason(tx, userId, season.id);
        });
    const { rows: daily } = pv
      ? { rows: [] }
      : await db.execute<{ opened: number }>(sql`
          select opened from season_packs_daily
          where user_id = ${userId} and season_id = ${season.id} and day = ${parisDayKey(t)}
        `);
    const stock = seasonDailyStock(eco['seasonPack.hours'], season, daily[0]?.opened ?? 0, t);
    const { rows: counts } = await db.execute<{ total: number; owned: number }>(sql`
      select (select count(*)::int from season_cards where season_id = ${season.id}) as total,
             (select count(*)::int from user_cards where user_id = ${pv ? 0 : userId}
               and season_id = ${season.id}) as owned
    `);
    const [type] = await db
      .select({ id: packTypes.id })
      .from(packTypes)
      .where(eq(packTypes.code, SEASON_PACK_CODE));
    const [pixelUsage] = await db
      .select({ packs: pixelWeekly.packs })
      .from(pixelWeekly)
      .where(
        and(
          eq(pixelWeekly.userId, pv ? 0 : userId),
          eq(pixelWeekly.week, parisDayKey(startOfParisWeek(t))),
        ),
      );
    return {
      preview: !!pv,
      season: {
        code: season.code,
        number: season.number,
        name: season.name,
        themeSlug: season.themeSlug,
        startsAt: season.startsAt,
        playEndsAt: season.playEndsAt,
        endsAt: season.endsAt,
        playing,
        cardDesign: season.cardDesign,
      },
      packTypeId: type?.id ?? null,
      daily: {
        available: playing ? stock.available : 0,
        arrived: stock.arrived,
        perDay: eco['seasonPack.hours'].length,
        nextAt: playing ? stock.nextAt : null,
        expiresAt: stock.expiresAt,
      },
      bonusPacks: progress.bonusPacks,
      set: { total: counts[0]!.total, owned: counts[0]!.owned, completedAt: progress.completedAt },
      pass: {
        xp: progress.xp,
        tier: progress.tier,
        tiers: eco['pass.tiers'],
        xpPerTier: eco['pass.xpPerTier'],
        rewards: eco['pass.rewards'],
        overflow: eco['pass.overflow'],
        overflowPacks: progress.overflowPacks,
      },
      tokens: progress.tokens,
      craftCost: eco['seasonTokens.craftCost'],
      /** Fin de saison : jetons restants → éclats (15/12) ; les Pixels sont perdus. */
      endConversion: eco['seasonTokens.endConversion'],
      pixels: {
        balance: progress.pixels,
        packCost: eco['pixels.classicPackCost'],
        weeklyLimit: eco['pixels.weeklyLimit'],
        boughtThisWeek: pixelUsage?.packs ?? 0,
      },
      packsOpened: progress.packsOpened,
      hofGuarantee: {
        every: eco['seasonPack.hofGuaranteeEvery'],
        sinceLast: progress.packsSinceHof,
      },
      odds: eco['seasonPack.odds'],
      rewards: ctx.rewards
        ? pv
          ? { ...(await rewardsView(0, ctx, progress)), collectionPacks: 0 }
          : await rewardsView(userId, ctx, progress)
        : null,
    };
  });

  /**
   * Récompenses de la saison (lot 3b) : paliers du set et ceux déjà versés, packs collection à
   * ouvrir, avancement vers la participation (carte de saison numérotée), rang au classement.
   */
  const rewardsView = async (
    userId: number,
    ctx: SeasonContext,
    progress: {
      packsOpened: number;
      tier: number;
      collectionPacks: number;
      participantNumber: number | null;
    },
  ) => {
    const { rows: claims } = await db.execute<{ tier: string }>(sql`
      select tier from season_tier_claims where user_id = ${userId} and season_id = ${ctx.season.id}
    `);
    const claimed = new Set(claims.map((c) => c.tier));
    const { rows: packs } = await db.execute<{ n: number }>(sql`
      select coalesce(sum(collection_packs), 0)::int as n from user_seasons where user_id = ${userId}
    `);
    const [collection] = await db
      .select({ id: packTypes.id })
      .from(packTypes)
      .where(eq(packTypes.code, COLLECTION_PACK_CODE));
    const board = await seasonLeaderboard(db, ctx.season.id, ctx.eco['season.leaderboard']);
    const mine = board.entries.find((e) => e.userId === userId);
    return {
      tiers: ctx.eco['seasonSet.tiers'].map((t) => ({
        key: t.key,
        label: t.label,
        percent: t.percent,
        beforeWeek: t.beforeWeek,
        collectionPacks: t.collectionPacks,
        // Tout ce que rapporte le palier (01/11) : l'Or et l'Or rapide se voient en entier.
        cosmetics: t.cosmetics,
        title: t.title ? t.title.replace('{season}', ctx.season.code) : null,
        claimed: claimed.has(t.key),
      })),
      collectionPacks: packs[0]?.n ?? 0,
      collectionPackTypeId: collection?.id ?? null,
      participation: {
        packsOpened: progress.packsOpened,
        passTier: progress.tier,
        rule: ctx.eco['season.participation'],
        number: progress.participantNumber,
      },
      leaderboard: {
        finishers: board.entries.length,
        participants: board.participants,
        myRank: mine?.rank ?? null,
      },
    };
  };

  /**
   * Thèmes d'interface (§26.3 ter) : celui de la saison en cours (activé pour tous, lot 3b
   * ouvert), ceux que le joueur a gardés après ses saisons, et son choix (`auto` par défaut).
   * Public : un visiteur voit aussi le thème de la saison.
   */
  app.get('/themes', async (req, reply) => {
    const pv = await previewOf(req, reply);
    if (pv === false) return reply;
    const ctx = pv ? pv.ctx : await seasonContext(db, settings, now());
    const userId = req.user?.id ?? 0;
    const { rows } = await db.execute<{
      slug: string;
      name: string;
      code: string | null;
      season_id: number | null;
      unlocked: boolean;
      vars: Record<string, string>;
      faction_color: string | null;
    }>(sql`
      select t.slug, t.name, s.code, t.season_id, t.vars,
             exists (select 1 from user_ui_themes u where u.user_id = ${userId} and u.theme_slug = t.slug) as unlocked,
             -- Camp du joueur dans la dernière saison de ce thème : thème décliné par faction.
             (select f.color from user_factions uf
                join season_factions f on f.season_id = uf.season_id and f.slug = uf.faction_slug
                join seasons s2 on s2.id = uf.season_id
               where uf.user_id = ${userId} and s2.theme_slug = t.slug
               order by s2.number desc limit 1) as faction_color
      from ui_themes t left join seasons s on s.id = t.season_id
      order by s.number nulls last
    `);
    // Thème de la saison en cours (`seasons.theme_slug` : PRESS START sert en S0 et en S1).
    const current =
      ctx?.rewards && ctx.playing
        ? (rows.find((r) => r.slug === ctx.season.themeSlug)?.slug ?? null)
        : null;
    const { rows: pref } = userId
      ? await db.execute<{ theme: string | null }>(
          sql`select preferences->>'theme' as theme from users where id = ${userId}`,
        )
      : { rows: [] };
    const preference = pref[0]?.theme ?? null;
    return {
      current,
      // Aperçu : le thème de la saison, quel que soit le choix de l'admin.
      preference: pv ? 'auto' : (preference ?? 'auto'),
      themes: rows.map((r) => ({
        slug: r.slug,
        name: r.name,
        seasonCode: r.code,
        unlocked: r.unlocked,
        current: r.slug === current,
        vars: r.faction_color
          ? {
              ...r.vars,
              rune: factionAccent(r.faction_color, r.vars.ink ?? PIXPEDIA_TOKENS.ink),
            }
          : r.vars,
      })),
    };
  });

  /** Classement en direct : le top 100 et le rang du joueur s'il a fini le set. */
  app.get('/season/leaderboard', { preHandler: guard }, async (req, reply) => {
    const pv = await previewOf(req, reply);
    if (pv === false) return reply;
    const ctx = pv ? pv.ctx : await seasonContext(db, settings, now());
    if (!ctx || !ctx.rewards) return reply.code(404).send({ error: 'no_season' });
    const board = await seasonLeaderboard(db, ctx.season.id, ctx.eco['season.leaderboard']);
    const mine = board.entries.find((e) => e.userId === req.user!.id);
    return {
      code: ctx.season.code,
      finishers: board.entries.length,
      participants: board.participants,
      top: board.entries.slice(0, 100).map((e) => ({
        rank: e.rank,
        username: e.username,
        completedAt: e.completedAt,
        passTier: e.passTier,
      })),
      me: mine ? { rank: mine.rank, completedAt: mine.completedAt } : null,
    };
  });

  /** Cartes du set de saison, dans l'ordre du set, avec celles déjà obtenues. */
  app.get('/season/cards', { preHandler: guard }, async (req, reply) => {
    const pv = await previewOf(req, reply);
    if (pv === false) return reply;
    const ctx = pv ? pv.ctx : await seasonContext(db, settings, now());
    if (!ctx) return reply.code(404).send({ error: 'no_season' });
    const { rows } = await db.execute<{
      card_id: number;
      number: number;
      rarity: Rarity;
      owned: boolean;
    }>(
      sql`
        select sc.card_id, sc.number, sc.rarity,
               exists (select 1 from user_cards uc where uc.user_id = ${pv ? 0 : req.user!.id}
                        and uc.card_id = sc.card_id and uc.season_id = sc.season_id) as owned
        from season_cards sc where sc.season_id = ${ctx.season.id}
        order by sc.number
      `,
    );
    const views = await applyLooks(
      db,
      req.user!.id,
      await loadCardViews(
        db,
        rows.map((r) => r.card_id),
      ),
    );
    const seal = {
      code: ctx.season.code,
      number: ctx.season.number,
      cards: rows.length,
      theme: ctx.season.themeSlug,
    };
    return {
      code: ctx.season.code,
      cards: rows.map((r) => ({
        number: r.number,
        owned: r.owned,
        craftCost: ctx.eco['seasonTokens.craftCost'][r.rarity],
        // Rareté du set de saison (peut différer de la rareté de la série), Édition Saison.
        card: {
          ...withSeasonRarity(views.get(r.card_id)!, r.rarity),
          season: r.owned ? seal : null,
          discovered: r.owned,
        },
      })),
    };
  });

  /**
   * Albums de saison : un par saison commencée (la collection classique, elle, est le classeur).
   * Progression du joueur dans chaque set, saison en cours en premier.
   */
  app.get('/albums', { preHandler: guard }, async (req) => {
    const { rows } = await db.execute<{
      code: string;
      number: number;
      name: string;
      status: string;
      starts_at: Date;
      ends_at: Date | null;
      total: number;
      owned: number;
      completed_at: Date | null;
    }>(sql`
      select s.code, s.number, s.name, s.status, s.starts_at, s.ends_at,
             (select count(*)::int from season_cards sc where sc.season_id = s.id) as total,
             (select count(*)::int from user_cards uc
               where uc.user_id = ${req.user!.id} and uc.season_id = s.id) as owned,
             us.completed_at
      from seasons s
      left join user_seasons us on us.season_id = s.id and us.user_id = ${req.user!.id}
      where (s.status in ('active', 'transition', 'ended')
             or (s.status = 'scheduled' and s.starts_at <= ${now()}))
      order by s.status = 'ended', s.number desc
    `);
    return {
      albums: rows.map((r) => ({
        code: r.code,
        number: r.number,
        name: r.name,
        current: r.status !== 'ended',
        startsAt: r.starts_at,
        endsAt: r.ends_at,
        total: r.total,
        owned: r.owned,
        completedAt: r.completed_at,
      })),
    };
  });

  /** Un album : les cartes du set dans l'ordre, celles du joueur avec leur rareté de saison. */
  app.get('/albums/:code', { preHandler: guard }, async (req, reply) => {
    const code = z
      .string()
      .regex(/^S\d{1,3}$/)
      .safeParse((req.params as { code: string }).code);
    if (!code.success) return reply.code(404).send({ error: 'season_not_found' });
    const { rows: found } = await db.execute<{
      id: number;
      code: string;
      number: number;
      name: string;
      status: string;
      theme_slug: string | null;
      completed_at: Date | null;
    }>(sql`
      select s.id, s.code, s.number, s.name, s.status, s.theme_slug, us.completed_at from seasons s
      left join user_seasons us on us.season_id = s.id and us.user_id = ${req.user!.id}
      where s.code = ${code.data}
        and (s.status in ('active', 'transition', 'ended')
             or (s.status = 'scheduled' and s.starts_at <= ${now()}))
    `);
    const season = found[0];
    if (!season) return reply.code(404).send({ error: 'season_not_found' });
    const { rows } = await db.execute<{
      card_id: number;
      number: number;
      rarity: Rarity;
      owned: boolean;
    }>(sql`
      select sc.card_id, sc.number, sc.rarity,
             exists (select 1 from user_cards uc where uc.user_id = ${req.user!.id}
                      and uc.card_id = sc.card_id and uc.season_id = sc.season_id) as owned
      from season_cards sc where sc.season_id = ${season.id}
      order by sc.number
    `);
    const views = await applyLooks(
      db,
      req.user!.id,
      await loadCardViews(
        db,
        rows.map((r) => r.card_id),
      ),
    );
    const seal = {
      code: season.code,
      number: season.number,
      cards: rows.length,
      theme: season.theme_slug,
    };
    return {
      album: {
        code: season.code,
        number: season.number,
        name: season.name,
        current: season.status !== 'ended',
        total: rows.length,
        owned: rows.filter((r) => r.owned).length,
        completedAt: season.completed_at,
      },
      cards: rows.map((r) => ({
        number: r.number,
        owned: r.owned,
        card: {
          ...withSeasonRarity(views.get(r.card_id)!, r.rarity),
          season: r.owned ? seal : null,
          discovered: r.owned,
        },
      })),
    };
  });

  /** Fabrique une carte qui manque avec des jetons de saison. */
  app.post('/season/craft', { preHandler: guard }, async (req, reply) => {
    const body = craftBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      return await craftSeasonCard(db, req.user!.id, await context(), body.data.cardId, now());
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  /** Un pack de saison contre des Pixels (3 par semaine au plus ; retour #10). */
  app.post('/season/pixel-pack', { preHandler: guard }, async (req, reply) => {
    try {
      return await buyPixelPack(db, req.user!.id, await context(), now());
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  /**
   * Factions de la saison (CONSOLE WARS) : liste, camp du joueur, front de la semaine et
   * classement en moyenne par joueur actif. Vide pour une saison sans faction.
   */
  app.get('/season/factions', { preHandler: guard }, async (req, reply) => {
    const pv = await previewOf(req, reply);
    if (pv === false) return reply;
    const t = pv ? pv.t : now();
    const ctx = pv ? pv.ctx : await seasonContext(db, settings, t);
    if (!ctx) return reply.code(404).send({ error: 'no_season' });
    const board = await factionBoard(db, ctx.season.id);
    return {
      factions: board,
      mine: pv ? null : await userFaction(db, req.user!.id, ctx.season.id),
      front: board.length ? await currentFront(db, ctx.season, t) : null,
      week: seasonWeek(ctx.season, t),
      // Aperçu : les camps se voient, mais rien ne se choisit.
      canChoose: !pv && ctx.playing,
      // Changement de camp (une fois par saison) : possible, ou pourquoi pas.
      switch: pv
        ? null
        : await (async () => {
            const eco = await settings.economy(ctx.season.id);
            const st = await factionSwitchState(db, req.user!.id, ctx.season, null, eco, t);
            const refusal = st.refusal === 'faction_same' ? null : st.refusal;
            return { allowed: !refusal, refusal, lockDays: eco['factions.switch'].lockDays };
          })(),
    };
  });

  /** Changement de camp : une fois par saison, pour tout le groupe, avec confirmation côté jeu. */
  app.post('/season/faction/switch', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({ slug: z.string().min(1).max(30) })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const ctx = await seasonContext(db, settings, now());
    if (!ctx || !ctx.playing) return reply.code(409).send({ error: 'no_season' });
    const [faction] = await db
      .select()
      .from(seasonFactions)
      .where(
        and(eq(seasonFactions.seasonId, ctx.season.id), eq(seasonFactions.slug, body.data.slug)),
      );
    if (!faction) return reply.code(404).send({ error: 'unknown_faction' });
    try {
      return await switchFaction(
        db,
        req.user!.id,
        ctx.season,
        faction.slug,
        await settings.economy(ctx.season.id),
        now(),
      );
    } catch (err) {
      if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code });
      throw err;
    }
  });

  /** Choix du camp, une fois, verrouillé jusqu'à la fin de la saison. */
  app.post('/season/faction', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({ slug: z.string().min(1).max(30) })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const ctx = await seasonContext(db, settings, now());
    if (!ctx || !ctx.playing) return reply.code(409).send({ error: 'no_season' });
    const [faction] = await db
      .select()
      .from(seasonFactions)
      .where(
        and(eq(seasonFactions.seasonId, ctx.season.id), eq(seasonFactions.slug, body.data.slug)),
      );
    if (!faction) return reply.code(404).send({ error: 'unknown_faction' });
    // Comptes liés : la faction déjà choisie par un autre compte du groupe s'impose.
    const groupFaction = await userFaction(db, req.user!.id, ctx.season.id);
    if (groupFaction && groupFaction !== faction.slug) {
      const [own] = await db
        .select({ slug: userFactions.factionSlug })
        .from(userFactions)
        .where(
          and(eq(userFactions.userId, req.user!.id), eq(userFactions.seasonId, ctx.season.id)),
        );
      if (own) return reply.code(409).send({ error: 'faction_locked' });
      return reply.code(409).send({ error: 'linked_faction', faction: groupFaction });
    }
    const inserted = await db
      .insert(userFactions)
      .values({
        userId: req.user!.id,
        seasonId: ctx.season.id,
        factionSlug: faction.slug,
        chosenAt: now(),
      })
      .onConflictDoNothing()
      .returning();
    if (!inserted.length) return reply.code(409).send({ error: 'faction_locked' });
    return { mine: faction.slug };
  });
};
