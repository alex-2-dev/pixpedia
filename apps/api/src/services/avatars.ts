import { and, desc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { avatarUploads, moderationLog, userProfiles, type Db } from '@pixpedia/db';
import { ApiError } from '../errors';
import { notify } from './community';

/**
 * Photo de profil importée (lot 5) : l'image du joueur est **ré-encodée par le serveur**
 * (WebP 256 × 256, recadrée au centre, sans métadonnées ni animation : rien du fichier
 * d'origine n'est gardé), puis **validée par un admin avant d'être vue par les autres**. En
 * attendant, les autres voient l'ancienne photo et le joueur voit la nouvelle sur son profil.
 */
export const AVATAR_SIZE = 256;
/** Fichier d'origine : 5 Mo au plus. */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
/** Images importées par jour et par joueur. */
export const AVATAR_DAILY_UPLOADS = 5;

/** Adresse de l'image (relative à l'API ; le front la préfixe). */
export const avatarPath = (id: number) => `/avatars/${id}`;

/** Image importée en attente de validation (son adresse), pour le joueur seulement. */
export async function pendingUpload(db: Db, userId: number) {
  const [row] = await db
    .select({ id: avatarUploads.id })
    .from(avatarUploads)
    .where(and(eq(avatarUploads.userId, userId), eq(avatarUploads.status, 'pending')))
    .orderBy(desc(avatarUploads.id))
    .limit(1);
  return row ? avatarPath(row.id) : null;
}

const DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;

/** Ré-encode une image reçue en data URL ; refuse ce qui n'est pas une image lisible. */
export async function normalizeAvatar(dataUrl: string): Promise<Buffer> {
  const m = DATA_URL.exec(dataUrl);
  if (!m) throw new ApiError(400, 'avatar_invalid');
  const input = Buffer.from(m[2]!, 'base64');
  if (input.length > AVATAR_MAX_BYTES) throw new ApiError(413, 'avatar_too_big');
  try {
    return await sharp(input, { limitInputPixels: 40_000_000, animated: false })
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover', position: 'attention' })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw new ApiError(400, 'avatar_invalid');
  }
}

export async function uploadAvatar(db: Db, userId: number, dataUrl: string, now: Date) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from avatar_uploads
    where user_id = ${userId} and created_at > ${new Date(now.getTime() - 86_400_000)}
  `);
  if (rows[0]!.n >= AVATAR_DAILY_UPLOADS) throw new ApiError(429, 'avatar_daily_limit');
  const image = await normalizeAvatar(dataUrl);
  return db.transaction(async (tx) => {
    // Une seule image en attente par joueur : la précédente part (jamais validée).
    await tx
      .delete(avatarUploads)
      .where(and(eq(avatarUploads.userId, userId), eq(avatarUploads.status, 'pending')));
    const [up] = await tx
      .insert(avatarUploads)
      .values({ userId, image, createdAt: now })
      .returning({ id: avatarUploads.id });
    // Choisie tout de suite comme photo ; les autres gardent l'ancienne image jusqu'à validation.
    await tx
      .insert(userProfiles)
      .values({ userId, avatarSource: 'upload', avatarUploadId: up!.id, updatedAt: now })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { avatarSource: 'upload', avatarUploadId: up!.id, updatedAt: now },
      });
    return { id: up!.id, status: 'pending' as const, url: avatarPath(up!.id) };
  });
}

/** L'image : validée pour tout le monde ; en attente ou refusée, pour son auteur et les admins. */
export async function avatarFile(db: Db, viewer: { id: number; role: string } | null, id: number) {
  const [row] = await db.select().from(avatarUploads).where(eq(avatarUploads.id, id));
  if (!row) throw new ApiError(404, 'not_found');
  const allowed =
    row.status === 'approved' || viewer?.id === row.userId || viewer?.role === 'admin';
  if (!allowed) throw new ApiError(404, 'not_found');
  return { image: row.image, public: row.status === 'approved' };
}

export async function listAvatars(db: Db, status: 'pending' | 'approved' | 'rejected') {
  const { rows } = await db.execute<{ id: number; username: string; created_at: Date }>(sql`
    select a.id, u.username, a.created_at from avatar_uploads a join users u on u.id = a.user_id
    where a.status = ${status} order by a.created_at ${status === 'pending' ? sql`asc` : sql`desc`}
    limit 100
  `);
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    createdAt: r.created_at,
    url: avatarPath(r.id),
  }));
}

/**
 * Validation ou refus (back-office, inscrit au journal). Refuser une image déjà validée la
 * retire aussi. Le joueur est prévenu d'un refus et revient à son avatar pixel.
 */
export async function reviewAvatar(
  db: Db,
  adminId: number,
  id: number,
  approve: boolean,
  now: Date,
) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(avatarUploads)
      .set({ status: approve ? 'approved' : 'rejected', reviewedAt: now, reviewedBy: adminId })
      .where(eq(avatarUploads.id, id))
      .returning({ userId: avatarUploads.userId });
    if (!row) throw new ApiError(404, 'not_found');
    const current = and(
      eq(userProfiles.userId, row.userId),
      eq(userProfiles.avatarSource, 'upload'),
      eq(userProfiles.avatarUploadId, id),
    );
    if (approve) {
      await tx
        .update(userProfiles)
        .set({ avatarImage: avatarPath(id) })
        .where(current);
    } else {
      await tx
        .update(userProfiles)
        .set({ avatarSource: 'icon', avatarImage: null, avatarUploadId: null })
        .where(current);
      await notify(tx, row.userId, 'avatar_rejected', {}, now);
    }
    await tx.insert(moderationLog).values({
      adminId,
      action: approve ? 'avatar_approve' : 'avatar_reject',
      details: { uploadId: id, userId: row.userId },
    });
  });
}
