import { z } from 'zod';
import type { PixMood } from './moods';
import { PIX_OUTFITS, type PixSlot } from './outfits';

/**
 * Tenues et expressions à obtenir (« Mon Pix », 25/10) : liées au compte, jamais tirées d'un
 * pack ni échangées ; gratuites, sauf la source `shop` (tenues hors saison achetées en Octets,
 * chantier B : jamais celles du passe). Sources :
 * - `pass:<thème>:<palier>` : palier du passe d'une saison de ce thème ;
 * - `hof:<n>` : n cartes Hall of Fame différentes ; `first_hof` : un premier HoF ;
 * - `tutorial` : tutoriel du duel fini ; `beta:S0` : joueur de la bêta (ou pré-inscrit) ;
 * - `clan` : membre d'un clan ; `event:<CODE>` : participant d'un événement ;
 * - `quest:<code>` : quête de saison réclamée ; `secret` : un succès secret ;
 * - `season_set` : set de saison complet ; `admin` : jamais donné automatiquement ;
 * - `shop` : boutique d'Octets, seulement à l'achat (`shop_offers`).
 */
export const PIX_SOURCE_RE =
  /^(pass:[a-z0-9-]{1,40}:\d{1,3}|hof:\d{1,4}|first_hof|tutorial|beta:S\d{1,3}|clan|event:[A-Z0-9-]{2,24}|quest:[a-z0-9_]{1,40}|secret|season_set|admin|shop)$/;

/** Expressions toujours disponibles ; les autres se débloquent (`mood_<nom>`). */
export const PIX_FREE_MOODS: readonly PixMood[] = ['neutral', 'happy', 'sad', 'thinking'];

export interface PixCatalogItem {
  code: string;
  slot: PixSlot | 'mood';
  name: string;
  source: string;
}

const SOURCES: Record<string, string> = {
  ps_cap: 'pass:press-start:10',
  ps_pad: 'pass:press-start:25',
  ps_cartridge: 'pass:press-start:40',
  hof_laurels: 'hof:10',
  ninja_band: 'tutorial',
  tester_s0: 'beta:S0',
  clan_scarf: 'clan',
  holo_shine: 'admin',
  shop_crown: 'shop',
  shop_red_scarf: 'shop',
  shop_blue_band: 'shop',
  shop_wizard_hat: 'shop',
  shop_headphones: 'shop',
  shop_bow_tie: 'shop',
  shop_sword: 'shop',
  shop_flame_aura: 'shop',
  shop_neon_aura: 'shop',
};

/** Tenues et expressions livrées avec le jeu (amorcées en base au démarrage). */
export const PIX_CATALOG: PixCatalogItem[] = [
  ...PIX_OUTFITS.map((o) => ({
    code: o.code,
    slot: o.slot,
    name: o.name,
    source: SOURCES[o.code] ?? 'admin',
  })),
  { code: 'mood_surprised', slot: 'mood', name: 'Expression « Surpris »', source: 'first_hof' },
  { code: 'mood_wink', slot: 'mood', name: 'Expression « Clin d’œil »', source: 'secret' },
  { code: 'mood_proud', slot: 'mood', name: 'Expression « Fier »', source: 'season_set' },
];

/** Choix de « Mon Pix » : un code de tenue par emplacement (`null` = aucune), l'expression. */
export const pixChoiceSchema = z
  .object({
    head: z.string().max(40).nullable(),
    face: z.string().max(40).nullable(),
    body: z.string().max(40).nullable(),
    hand: z.string().max(40).nullable(),
    aura: z.string().max(40).nullable(),
    profileMood: z.enum(['neutral', 'happy', 'surprised', 'sad', 'wink', 'thinking', 'proud']),
  })
  .strict();
export type PixChoice = z.infer<typeof pixChoiceSchema>;

/** Grille de tenue : 16 lignes de 12 caractères de la palette. */
export const pixGridSchema = z.array(z.string().regex(/^[.#o*kwrygGbpfhc]{12}$/)).length(16);
