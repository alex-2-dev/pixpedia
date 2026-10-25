import { z } from 'zod';

/**
 * Réglages de Pix, dans `users.preferences.pix` (hors connexion : cookie `pix_intro`).
 * - `introSeen` : présentation de première arrivée vue ; `replay` : à rejouer (Paramètres) ;
 * - `guide` : premiers pas après l'inscription (0 à 3, absent = pas de guide) ;
 * - `dayShown` : jour (clé de Paris) de la dernière bulle des 7 premiers jours ;
 * - `discreet` : « Pix discret », ne garde que le bouton d'aide ; `helpButton` : bouton
 *   d'aide affiché (vrai par défaut) ; `drops` : Pix surpris aux grosses cartes (vrai par
 *   défaut) ; `classic` : Pix sans tenue dans l'aide et le tutoriel.
 */
export const PIX_GUIDE_STEPS = ['pack', 'codex', 'season'] as const;
export type PixGuideStep = (typeof PIX_GUIDE_STEPS)[number];

export const pixPrefsSchema = z
  .object({
    introSeen: z.boolean().optional(),
    replay: z.boolean().optional(),
    guide: z.number().int().min(0).max(PIX_GUIDE_STEPS.length).optional(),
    dayShown: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    discreet: z.boolean().optional(),
    helpButton: z.boolean().optional(),
    drops: z.boolean().optional(),
    classic: z.boolean().optional(),
  })
  .strict();
export type PixPrefs = z.infer<typeof pixPrefsSchema>;

/** Le guide des premiers pas reste à faire. */
export const guidePending = (p: PixPrefs | undefined) =>
  p?.guide !== undefined && p.guide < PIX_GUIDE_STEPS.length;
