import { eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  betaReset,
  BetaResetError,
  seasonAnnouncements,
  seasonApprovals,
  seasonFactions,
  seasonFronts,
  seasons,
  uiThemes,
  users,
  type Db,
  type Settings,
} from '@pixpedia/db';
import {
  ANNOUNCEMENT_KINDS,
  RARITY_KEYS,
  addParisDays,
  THEME_MAX_BYTES,
  cardDesignSchema,
  isSeasonLocked,
  seasonExportSchema,
  themeContrastIssues,
  themeVarsSchema,
  type AnnouncementKind,
  type SeasonStatus,
  type ThemeVars,
} from '@pixpedia/shared';
import { requireAdmin } from '../auth/plugin';
import { ApiError, sendInvalid } from '../errors';
import {
  approveSeason,
  changeSeasonStatus,
  createDraftSeason,
  defaultAnnouncementDate,
  editSetCard,
  exportSeason,
  findSeason,
  generateSeasonSet,
  importSeason,
  logSeason,
  markChanged,
  seasonChecklist,
  seasonEconomy,
  seasonSetView,
  seasonTimeline,
  setSeasonEconomy,
  simulateSeason,
  type SetGenerator,
} from '../services/season-planner';

const code = z.string().regex(/^S\d{1,3}$/);
const iso = z.string().datetime({ offset: true });

const createBody = z
  .object({
    code,
    number: z.number().int().min(0),
    name: z.string().min(1).max(60),
    startsAt: iso,
    playDays: z.number().int().positive().nullable(),
    transitionDays: z.number().int().min(0).max(60),
    copyFrom: code.optional(),
  })
  .strict();

const patchBody = z
  .object({
    name: z.string().min(1).max(60),
    number: z.number().int().min(0),
    description: z.string().max(2000),
    teaser: z.string().max(500),
    startsAt: iso,
    playDays: z.number().int().positive().nullable(),
    transitionDays: z.number().int().min(0).max(60),
    requiresBetaReset: z.boolean(),
    cardDesign: cardDesignSchema.nullable(),
  })
  .partial()
  .strict();
/** Champs encore corrigeables une fois la saison lancée (textes et visuels). */
const TEXT_FIELDS = new Set(['name', 'description', 'teaser', 'cardDesign']);

export const generatorBody = z.discriminatedUnion('generator', [
  z
    .object({
      generator: z.literal('best-of'),
      eras: z
        .array(
          z
            .object({
              label: z.string().min(1).max(30),
              from: z.number().int().nullable(),
              to: z.number().int().nullable(),
              count: z.number().int().min(0).max(1000),
            })
            .strict(),
        )
        .min(1)
        .max(12),
      franchiseCap: z.number().int().min(1).max(20),
    })
    .strict(),
  z
    .object({
      generator: z.literal('factions'),
      quotas: z.record(z.string().regex(/^[a-z0-9-]{1,30}$/), z.number().int().min(0).max(1000)),
    })
    .strict(),
  z.object({ generator: z.literal('copy'), from: code }).strict(),
]);

const setCardBody = z
  .object({ rarity: z.enum(RARITY_KEYS), faction: z.string().max(30).nullable().optional() })
  .strict();
const themeBody = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]{1,40}$/),
    name: z.string().min(1).max(40),
    vars: themeVarsSchema,
  })
  .strict();
const factionsBody = z
  .array(
    z
      .object({
        slug: z.string().regex(/^[a-z0-9-]{1,30}$/),
        name: z.string().min(1).max(40),
        color: z.string().regex(/^#[0-9a-f]{6}$/i),
        emblem: z.string().max(40),
      })
      .strict(),
  )
  .max(8);
const frontsBody = z
  .array(z.object({ week: z.number().int().min(1).max(52), faction: z.string() }).strict())
  .max(52);
const announcementBody = z
  .object({
    title: z.string().min(1).max(120),
    body: z.string().min(1).max(2000),
    scheduledAt: iso.optional(),
  })
  .strict();

/**
 * Planificateur de saisons du back-office (§26.3 quinquies), derrière `FEATURE_SEASON_PLANNER`.
 * Les saisons restent pilotables en ligne de commande (`pnpm worker:season`) quand il est coupé.
 */
export const adminSeasonRoutes: FastifyPluginAsync<{
  db: Db;
  settings: Settings;
  now: () => Date;
}> = async (app, { db, settings, now }) => {
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireAdmin(req, reply);
    if (reply.sent) return;
    if (!(await settings.flags()).FEATURE_SEASON_PLANNER) {
      return reply.code(404).send({ error: 'feature_disabled' });
    }
  };
  const fail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ error: err.code, ...(err.details ?? {}) });
    }
    throw err;
  };
  const codeOf = (req: FastifyRequest) => (req.params as { code: string }).code;

  app.get('/admin/seasons', { preHandler: guard }, async () => seasonTimeline(db, settings, now()));

  app.post('/admin/seasons', { preHandler: guard }, async (req, reply) => {
    const body = createBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const s = await createDraftSeason(
        db,
        { ...body.data, startsAt: new Date(body.data.startsAt) },
        req.user!.id,
      );
      return reply.code(201).send({ code: s.code });
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Éditeur : tout ce qu'il faut pour les onglets d'une saison. */
  app.get('/admin/seasons/:code', { preHandler: guard }, async (req, reply) => {
    try {
      const s = await findSeason(db, codeOf(req));
      const [theme] = await db.select().from(uiThemes).where(eq(uiThemes.slug, s.themeSlug));
      const approvals = await db
        .select({
          adminId: seasonApprovals.adminId,
          username: users.username,
          at: seasonApprovals.approvedAt,
        })
        .from(seasonApprovals)
        .innerJoin(users, eq(users.id, seasonApprovals.adminId))
        .where(eq(seasonApprovals.seasonId, s.id));
      const announcements = await db
        .select()
        .from(seasonAnnouncements)
        .where(eq(seasonAnnouncements.seasonId, s.id));
      return {
        season: {
          id: s.id,
          code: s.code,
          number: s.number,
          name: s.name,
          status: s.status,
          description: s.description,
          teaser: s.teaser,
          themeSlug: s.themeSlug,
          rules: s.themeRules,
          startsAt: s.startsAt,
          playEndsAt: s.playEndsAt,
          endsAt: s.endsAt,
          cardDesign: s.cardDesign,
          simulation: s.simulation,
          previewValidatedAt: s.previewValidatedAt,
          betaOpenedAt: s.betaOpenedAt,
          requiresBetaReset: s.requiresBetaReset,
          betaResetAt: s.betaResetAt,
          extendedDays: s.extendedDays,
          locked: isSeasonLocked(s.status as SeasonStatus),
        },
        set: await seasonSetView(db, settings, s),
        economy: await seasonEconomy(db, s.id),
        theme: theme
          ? {
              slug: theme.slug,
              name: theme.name,
              vars: theme.vars,
              builtIn: Object.keys(theme.vars as object).length === 0,
              contrastIssues: themeContrastIssues(theme.vars as ThemeVars),
            }
          : null,
        factions: await db.select().from(seasonFactions).where(eq(seasonFactions.seasonId, s.id)),
        fronts: await db.select().from(seasonFronts).where(eq(seasonFronts.seasonId, s.id)),
        announcements: ANNOUNCEMENT_KINDS.map((kind) => {
          const a = announcements.find((x) => x.kind === kind);
          return {
            kind,
            title: a?.title ?? '',
            body: a?.body ?? '',
            scheduledAt: a?.scheduledAt ?? defaultAnnouncementDate(s, kind),
            sentAt: a?.sentAt ?? null,
            saved: !!a,
          };
        }),
        approvals,
        checklist: await seasonChecklist(db, settings, s.code),
      };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.patch('/admin/seasons/:code', { preHandler: guard }, async (req, reply) => {
    const body = patchBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const s = await findSeason(db, codeOf(req));
      const locked = isSeasonLocked(s.status as SeasonStatus);
      const fields = Object.keys(body.data);
      if (locked && fields.some((f) => !TEXT_FIELDS.has(f)))
        throw new ApiError(409, 'season_locked');
      const d = body.data;
      const days = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000);
      const datesChanged =
        d.startsAt !== undefined || d.playDays !== undefined || d.transitionDays !== undefined;
      const startsAt = d.startsAt ? new Date(d.startsAt) : s.startsAt;
      const playDays =
        d.playDays !== undefined
          ? d.playDays
          : s.playEndsAt
            ? days(s.startsAt, s.playEndsAt)
            : null;
      const transitionDays =
        d.transitionDays ?? (s.playEndsAt && s.endsAt ? days(s.playEndsAt, s.endsAt) : 7);
      const playEndsAt = playDays === null ? null : addParisDays(startsAt, playDays);
      await db.transaction(async (tx) => {
        await tx
          .update(seasons)
          .set({
            ...(d.name !== undefined ? { name: d.name } : {}),
            ...(d.number !== undefined ? { number: d.number } : {}),
            ...(d.description !== undefined ? { description: d.description } : {}),
            ...(d.teaser !== undefined ? { teaser: d.teaser } : {}),
            ...(d.requiresBetaReset !== undefined
              ? { requiresBetaReset: d.requiresBetaReset }
              : {}),
            ...(d.cardDesign !== undefined
              ? { cardDesign: d.cardDesign, previewValidatedAt: null }
              : {}),
            ...(datesChanged
              ? {
                  startsAt,
                  playEndsAt,
                  endsAt: playEndsAt ? addParisDays(playEndsAt, transitionDays) : null,
                }
              : {}),
          })
          .where(eq(seasons.id, s.id));
        if (!locked) await markChanged(tx, s, { economy: datesChanged });
        await logSeason(tx, req.user!.id, s.code, 'edit', { fields });
      });
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete('/admin/seasons/:code', { preHandler: guard }, async (req, reply) => {
    try {
      const s = await findSeason(db, codeOf(req));
      if (s.status !== 'draft') throw new ApiError(409, 'season_not_draft');
      await db.transaction(async (tx) => {
        await tx.execute(sql`delete from economy_config where season_id = ${s.id}`);
        await tx.delete(seasons).where(eq(seasons.id, s.id));
        await logSeason(tx, req.user!.id, s.code, 'delete');
      });
      return reply.code(204).send();
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/admin/seasons/:code/set/generate', { preHandler: guard }, async (req, reply) => {
    const body = generatorBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const n = await generateSeasonSet(
        db,
        settings,
        codeOf(req),
        body.data as SetGenerator,
        req.user!.id,
      );
      return { cards: n };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.put('/admin/seasons/:code/set/:cardId', { preHandler: guard }, async (req, reply) => {
    const body = setCardBody.safeParse(req.body);
    const cardId = Number((req.params as { cardId: string }).cardId);
    if (!body.success) return sendInvalid(reply, body.error);
    if (!Number.isInteger(cardId)) return reply.code(400).send({ error: 'invalid_input' });
    try {
      await editSetCard(db, codeOf(req), cardId, body.data, req.user!.id);
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete('/admin/seasons/:code/set/:cardId', { preHandler: guard }, async (req, reply) => {
    const cardId = Number((req.params as { cardId: string }).cardId);
    if (!Number.isInteger(cardId)) return reply.code(400).send({ error: 'invalid_input' });
    try {
      await editSetCard(db, codeOf(req), cardId, null, req.user!.id);
      return reply.code(204).send();
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Réglage de la saison ; `{ value: null }` revient à la valeur globale. */
  app.put('/admin/seasons/:code/economy/:key', { preHandler: guard }, async (req, reply) => {
    const body = z.object({ value: z.unknown() }).strict().safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      await setSeasonEconomy(
        db,
        settings,
        codeOf(req),
        (req.params as { key: string }).key,
        body.data.value ?? null,
        req.user!.id,
      );
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/admin/seasons/:code/simulate', { preHandler: guard }, async (req, reply) => {
    try {
      return { simulation: await simulateSeason(db, settings, codeOf(req)) };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /**
   * Thème d'interface : jetons de couleur (contrôle AA et poids). Un thème livré avec l'appli
   * (fichier CSS, comme PRESS START) garde ses jetons vides et n'est pas modifiable ici.
   */
  app.put('/admin/seasons/:code/theme', { preHandler: guard }, async (req, reply) => {
    const body = themeBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    const issues = themeContrastIssues(body.data.vars);
    if (issues.length) return reply.code(400).send({ error: 'theme_contrast', issues });
    if (JSON.stringify(body.data).length > THEME_MAX_BYTES) {
      return reply.code(400).send({ error: 'theme_too_heavy' });
    }
    try {
      const s = await findSeason(db, codeOf(req));
      const [existing] = await db.select().from(uiThemes).where(eq(uiThemes.slug, body.data.slug));
      if (
        existing &&
        Object.keys(existing.vars as object).length === 0 &&
        Object.keys(body.data.vars).length
      ) {
        throw new ApiError(409, 'theme_built_in');
      }
      await db.transaction(async (tx) => {
        await tx
          .insert(uiThemes)
          .values({
            slug: body.data.slug,
            name: body.data.name,
            seasonId: s.id,
            vars: body.data.vars,
          })
          .onConflictDoUpdate({
            target: uiThemes.slug,
            set:
              existing && Object.keys(existing.vars as object).length === 0
                ? { name: body.data.name }
                : { name: body.data.name, vars: body.data.vars },
          });
        await tx
          .update(seasons)
          .set({ themeSlug: body.data.slug, previewValidatedAt: null })
          .where(eq(seasons.id, s.id));
        if (!isSeasonLocked(s.status as SeasonStatus)) await markChanged(tx, s);
        await logSeason(tx, req.user!.id, s.code, 'theme', { slug: body.data.slug });
      });
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Carte de saison et thème vus en aperçu par un admin (liste de contrôle). */
  app.post('/admin/seasons/:code/preview-validated', { preHandler: guard }, async (req, reply) => {
    try {
      const s = await findSeason(db, codeOf(req));
      await db
        .update(seasons)
        .set({ previewValidatedAt: now(), previewValidatedBy: req.user!.id })
        .where(eq(seasons.id, s.id));
      await logSeason(db, req.user!.id, s.code, 'preview_validated');
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /**
   * Bêta séparée (13/12) : saison jouable tout de suite sur beta.pixpedia.fr, sous une copie de
   * test créée à la synchro de nuit (progression à part, rien ne revient sur le jeu).
   */
  app.put('/admin/seasons/:code/beta', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({ open: z.boolean(), reason: z.string().max(500).optional() })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const s = await findSeason(db, codeOf(req));
      if (s.betaOfId !== null) throw new ApiError(409, 'season_is_beta_copy');
      await db
        .update(seasons)
        .set({ betaOpenedAt: body.data.open ? (s.betaOpenedAt ?? now()) : null })
        .where(eq(seasons.id, s.id));
      await logSeason(db, req.user!.id, s.code, body.data.open ? 'beta_opened' : 'beta_closed');
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.put('/admin/seasons/:code/factions', { preHandler: guard }, async (req, reply) => {
    const body = factionsBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const s = await findSeason(db, codeOf(req));
      if (isSeasonLocked(s.status as SeasonStatus)) throw new ApiError(409, 'season_locked');
      await db.transaction(async (tx) => {
        await tx.delete(seasonFactions).where(eq(seasonFactions.seasonId, s.id));
        if (body.data.length) {
          await tx.insert(seasonFactions).values(body.data.map((f) => ({ seasonId: s.id, ...f })));
        }
        await markChanged(tx, s);
        await logSeason(tx, req.user!.id, s.code, 'factions', { count: body.data.length });
      });
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Fronts de la semaine : modifiables même en cours de saison (programmation des semaines). */
  app.put('/admin/seasons/:code/fronts', { preHandler: guard }, async (req, reply) => {
    const body = frontsBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const s = await findSeason(db, codeOf(req));
      const slugs = new Set(
        (await db.select().from(seasonFactions).where(eq(seasonFactions.seasonId, s.id))).map(
          (f) => f.slug,
        ),
      );
      const unknown = body.data.find((f) => !slugs.has(f.faction));
      if (unknown) throw new ApiError(400, 'unknown_faction', { faction: unknown.faction });
      await db.transaction(async (tx) => {
        await tx.delete(seasonFronts).where(eq(seasonFronts.seasonId, s.id));
        if (body.data.length) {
          await tx
            .insert(seasonFronts)
            .values(
              body.data.map((f) => ({ seasonId: s.id, week: f.week, factionSlug: f.faction })),
            );
        }
        await logSeason(tx, req.user!.id, s.code, 'fronts', { count: body.data.length });
      });
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.put('/admin/seasons/:code/announcements/:kind', { preHandler: guard }, async (req, reply) => {
    const kind = (req.params as { kind: string }).kind as AnnouncementKind;
    if (!ANNOUNCEMENT_KINDS.includes(kind)) return reply.code(404).send({ error: 'unknown_kind' });
    const body = announcementBody.safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      const s = await findSeason(db, codeOf(req));
      const scheduledAt = body.data.scheduledAt
        ? new Date(body.data.scheduledAt)
        : defaultAnnouncementDate(s, kind);
      await db
        .insert(seasonAnnouncements)
        .values({ seasonId: s.id, kind, title: body.data.title, body: body.data.body, scheduledAt })
        .onConflictDoUpdate({
          target: [seasonAnnouncements.seasonId, seasonAnnouncements.kind],
          set: { title: body.data.title, body: body.data.body, scheduledAt },
        });
      await logSeason(db, req.user!.id, s.code, 'announcement', { kind });
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/admin/seasons/:code/approve', { preHandler: guard }, async (req, reply) => {
    const body = z.object({ approve: z.boolean() }).strict().safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      await approveSeason(db, codeOf(req), req.user!.id, body.data.approve);
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/admin/seasons/:code/status', { preHandler: guard }, async (req, reply) => {
    const body = z
      .object({ to: z.enum(['draft', 'ready', 'scheduled']) })
      .strict()
      .safeParse(req.body);
    if (!body.success) return sendInvalid(reply, body.error);
    try {
      return {
        status: await changeSeasonStatus(
          db,
          settings,
          codeOf(req),
          body.data.to,
          req.user!.id,
          now(),
        ),
      };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /* ---------- Remise à zéro de la bêta (§26.13), une seule fois, avant la saison qui l'exige ---------- */

  const keepS0 = process.env.BETA_RESET_KEEP_S0_COSMETICS !== 'false';
  const resetFail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof BetaResetError)
      return reply.code(409).send({ error: 'beta_reset_unavailable', detail: err.message });
    throw err;
  };

  /** Aperçu : ce qui sera remis à zéro, compte par compte (même lot planificateur coupé). */
  app.get('/admin/seasons/:code/beta-reset', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      const r = await betaReset(db, {
        now: now(),
        dryRun: true,
        keepS0Cosmetics: keepS0,
        adminId: req.user!.id,
      });
      if (r.season !== codeOf(req))
        return reply.code(409).send({ error: 'beta_reset_unavailable' });
      return { ...r, keepS0Cosmetics: keepS0 };
    } catch (err) {
      return resetFail(reply, err);
    }
  });

  /** Remise à zéro réelle : code récent exigé (hook) et phrase de confirmation recopiée. */
  app.post('/admin/seasons/:code/beta-reset', { preHandler: requireAdmin }, async (req, reply) => {
    const body = z
      .object({ confirm: z.literal('REMISE A ZERO') })
      .strict()
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'confirm_required' });
    try {
      const preview = await betaReset(db, {
        now: now(),
        dryRun: true,
        keepS0Cosmetics: keepS0,
        adminId: req.user!.id,
      });
      if (preview.season !== codeOf(req))
        return reply.code(409).send({ error: 'beta_reset_unavailable' });
      const r = await betaReset(db, {
        now: now(),
        dryRun: false,
        keepS0Cosmetics: keepS0,
        adminId: req.user!.id,
      });
      return { season: r.season, totals: r.totals, applied: r.applied };
    } catch (err) {
      return resetFail(reply, err);
    }
  });

  app.get('/admin/seasons/:code/export', { preHandler: guard }, async (req, reply) => {
    try {
      const data = await exportSeason(db, codeOf(req));
      reply.header('content-disposition', `attachment; filename="saison-${data.code}.json"`);
      return data;
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post(
    '/admin/seasons/import',
    { preHandler: guard, bodyLimit: 2_000_000 },
    async (req, reply) => {
      const body = seasonExportSchema.safeParse(req.body);
      if (!body.success) return sendInvalid(reply, body.error);
      try {
        const { season, missing } = await importSeason(db, body.data, req.user!.id);
        settings.invalidate();
        // Set vide : le générateur décrit dans `rules` (copie de S0, best-of, factions) le remplit.
        const rules = generatorBody.safeParse(body.data.rules);
        if (!body.data.set.length && rules.success) {
          await generateSeasonSet(
            db,
            settings,
            season.code,
            rules.data as SetGenerator,
            req.user!.id,
          );
        }
        return reply.code(201).send({ code: season.code, missing });
      } catch (err) {
        return fail(reply, err);
      }
    },
  );
};
