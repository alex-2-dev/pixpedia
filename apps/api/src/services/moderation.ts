import { and, eq, sql } from 'drizzle-orm';
import { blockedGames, gameModeration, games, moderationLog, reports, type Db } from '@pixpedia/db';
import type { ModerationAction } from '@pixpedia/shared';
import { ApiError } from '../errors';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Applique une décision de modération sur un jeu (spec §4.4), en une transaction :
 * statut du jeu (effet immédiat, le tirage ignore les jeux non éligibles), décision gardée
 * aux réimports (`game_moderation`, `blocked_games`), signalements ouverts clos, journal.
 * `adminId` nul : décision automatique (seuil de signalements).
 */
export async function applyDecision(
  db: Db | Tx,
  adminId: number | null,
  gameId: number,
  action: ModerationAction,
  reason?: string,
  opts: { keepReports?: boolean } = {},
): Promise<{ status: string; coverHidden: boolean }> {
  const run = async (tx: Tx) => {
    const [game] = await tx.select().from(games).where(eq(games.id, gameId)).for('update');
    if (!game) throw new ApiError(404, 'game_not_found');
    const upsert = (set: Partial<typeof gameModeration.$inferInsert>) =>
      tx
        .insert(gameModeration)
        .values({ gameId, decidedBy: adminId, reason, ...set })
        .onConflictDoUpdate({
          target: gameModeration.gameId,
          set: { ...set, decidedBy: adminId, reason, decidedAt: sql`now()` },
        });
    let reportStatus: 'accepted' | 'dismissed' | null = null;

    switch (action) {
      case 'approve':
        await upsert({ decision: 'approved' });
        // Seule une quarantaine se lève : un jeu exclu par les règles d'inclusion le reste.
        if (game.status === 'quarantine') {
          await tx
            .update(games)
            .set({ status: 'eligible', statusReason: null, isDrawable: true })
            .where(eq(games.id, gameId));
        }
        reportStatus = 'dismissed';
        break;
      case 'quarantine':
        await upsert({ decision: 'quarantine' });
        if (game.status !== 'excluded') {
          await tx
            .update(games)
            .set({
              status: 'quarantine',
              statusReason: adminId === null ? 'moderation:reports' : 'moderation:manual',
              isDrawable: false,
            })
            .where(eq(games.id, gameId));
        }
        reportStatus = 'accepted';
        break;
      case 'exclude':
        await tx
          .insert(blockedGames)
          .values({ gameId, reason: reason ?? 'moderation', createdBy: adminId })
          .onConflictDoUpdate({
            target: blockedGames.gameId,
            set: { reason: reason ?? 'moderation', createdBy: adminId },
          });
        await tx
          .update(games)
          .set({ status: 'excluded', statusReason: 'content:blocked', isDrawable: false })
          .where(eq(games.id, gameId));
        reportStatus = 'accepted';
        break;
      case 'unblock':
        // Sortie de la liste noire : le jeu repasse en quarantaine (jamais tiré sans validation).
        await tx.delete(blockedGames).where(eq(blockedGames.gameId, gameId));
        await upsert({ decision: 'quarantine' });
        if (game.status === 'excluded') {
          await tx
            .update(games)
            .set({ status: 'quarantine', statusReason: 'moderation:manual', isDrawable: false })
            .where(eq(games.id, gameId));
        }
        break;
      case 'hide_cover':
        await upsert({ coverHidden: true });
        reportStatus = 'accepted';
        break;
      case 'show_cover':
        await upsert({ coverHidden: false });
        break;
      case 'dismiss':
        reportStatus = 'dismissed';
        break;
    }

    if (reportStatus && !opts.keepReports) {
      await tx
        .update(reports)
        .set({ status: reportStatus, resolvedBy: adminId, resolvedAt: sql`now()` })
        .where(and(eq(reports.gameId, gameId), eq(reports.status, 'open')));
    }
    await tx.insert(moderationLog).values({
      adminId,
      action,
      gameId,
      details: { reason: reason ?? null, previousStatus: game.status },
    });
    const [after] = await tx
      .select({ status: games.status, coverHidden: gameModeration.coverHidden })
      .from(games)
      .leftJoin(gameModeration, eq(gameModeration.gameId, games.id))
      .where(eq(games.id, gameId));
    return { status: after!.status, coverHidden: after!.coverHidden ?? false };
  };
  return 'transaction' in db ? db.transaction(run) : run(db as Tx);
}
