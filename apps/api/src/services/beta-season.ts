import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { betaSeasonChoices, seasons, type Db } from '@pixpedia/db';
import { deployEnv } from '@pixpedia/shared';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type SeasonRow = typeof seasons.$inferSelect;

/**
 * Bêta séparée (13/12) : sur la bêta, chaque testeur choisit la saison qu'il joue (saison en cours
 * du jeu, ou une copie de test d'une saison ouverte en bêta). Le joueur de la requête est porté par
 * un contexte asynchrone : `currentSeason` le lit sans changer ses 25 appels. Sur le jeu (et dans
 * le worker), rien ne change.
 */
interface Scope {
  userId: number | null;
  choice?: Promise<SeasonRow | null>;
}
const scope = new AsyncLocalStorage<Scope>();

/** Pose le contexte du joueur pour toute la requête (après `authPlugin`). Bêta seulement. */
export const betaSeasonPlugin = fp(async (app: FastifyInstance) => {
  app.addHook('onRequest', (req, _reply, done) => {
    if (deployEnv(process.env) !== 'beta') return done();
    scope.run({ userId: req.user?.id ?? null }, done);
  });
});

/** Copies de test que l'on peut choisir : saison d'origine toujours ouverte en bêta sur le jeu. */
const PLAYABLE_COPY = sql`${seasons.betaOfId} is not null and exists (
  select 1 from seasons o where o.id = ${seasons.betaOfId} and o.beta_opened_at is not null)`;

/** Saison de test choisie par le joueur de la requête, ou `null` (jeu, worker, pas de choix). */
export async function chosenBetaSeason(db: Db | Tx): Promise<SeasonRow | null> {
  if (deployEnv(process.env) !== 'beta') return null;
  const s = scope.getStore();
  if (!s?.userId) return null;
  s.choice ??= choiceOf(db, s.userId);
  return s.choice;
}

async function choiceOf(db: Db | Tx, userId: number): Promise<SeasonRow | null> {
  const rows = await db
    .select({ season: seasons })
    .from(betaSeasonChoices)
    .innerJoin(seasons, sql`${seasons.id} = ${betaSeasonChoices.seasonId}`)
    .where(sql`${betaSeasonChoices.userId} = ${userId} and ${PLAYABLE_COPY}`);
  return rows[0]?.season ?? null;
}

/** Saisons proposées au testeur : copies de test jouables (la saison du jeu est le choix par défaut). */
export async function betaSeasonOptions(db: Db) {
  return db
    .select({ id: seasons.id, code: seasons.code, name: seasons.name, number: seasons.number })
    .from(seasons)
    .where(PLAYABLE_COPY)
    .orderBy(seasons.number);
}

/** Choix du testeur (`null` = saison en cours du jeu). Refuse une saison qui n'est pas une copie jouable. */
export async function setBetaSeason(db: Db, userId: number, seasonId: number | null) {
  if (seasonId === null) {
    await db.delete(betaSeasonChoices).where(sql`${betaSeasonChoices.userId} = ${userId}`);
    return true;
  }
  const [ok] = await db
    .select({ id: seasons.id })
    .from(seasons)
    .where(sql`${seasons.id} = ${seasonId} and ${PLAYABLE_COPY}`);
  if (!ok) return false;
  await db
    .insert(betaSeasonChoices)
    .values({ userId, seasonId })
    .onConflictDoUpdate({
      target: betaSeasonChoices.userId,
      set: { seasonId, chosenAt: sql`now()` },
    });
  return true;
}
