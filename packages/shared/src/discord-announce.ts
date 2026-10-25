import { z } from 'zod';

/**
 * Annonces Discord et règles du serveur (25/10) : schémas partagés par le dashboard et l'API.
 * Une annonce doit être testée (#staff-annonces-test) dans sa version exacte avant d'être
 * publiée ou programmée : l'empreinte `announcementHash` identifie cette version.
 */
export const announcementSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    body: z.string().trim().min(3).max(1800),
    /** Image (adresse https), le logo par défaut. */
    imageUrl: z.string().url().max(400).nullable().default(null),
    /** Bouton lien : texte et chemin du site (`/moi/comptes-lies`) ou adresse complète. */
    button: z
      .object({ label: z.string().trim().min(1).max(60), url: z.string().max(400) })
      .strict()
      .nullable()
      .default(null),
    /** Mentionner le rôle des annonces (simulée dans un test, jamais de ping). */
    mention: z.boolean().default(false),
    /** Mentionner @everyone (simulée dans un test, jamais de ping). */
    everyone: z.boolean().default(false),
  })
  .strict();
export type Announcement = z.infer<typeof announcementSchema>;

/** Empreinte stable d'une version d'annonce (FNV-1a sur le JSON trié). */
export function announcementHash(a: Announcement): string {
  const parts: unknown[] = [a.title, a.body, a.imageUrl, a.button?.label, a.button?.url, a.mention];
  // Champ ajouté ensuite : absent de l'empreinte quand il est faux (versions déjà testées gardées).
  if (a.everyone) parts.push('everyone');
  const text = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0') + text.length.toString(16);
}

/** Bandeau de l'annonce de test. */
export const ANNOUNCEMENT_TEST_BANNER = '🧪 TEST — non publié';

export const serverRulesSchema = z
  .object({
    fr: z.array(z.string().trim().min(3).max(300)).min(1).max(16),
    en: z.array(z.string().trim().min(3).max(300)).min(1).max(16),
  })
  .strict()
  .refine((r) => r.fr.length === r.en.length, { message: 'autant de règles en FR et en EN' });
export type ServerRulesInput = z.infer<typeof serverRulesSchema>;
