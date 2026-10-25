import { PIX_BODY } from './base';
import { PIX_MOOD_GRIDS, type PixMood } from './moods';
import type { PixGrid } from './palette';

/**
 * Image de Pix : corps, puis tenues (dans l'ordre aura, corps, main, tête, visage), puis yeux
 * et bouche, toujours au-dessus. Rend une grille 12×16 (`.` = transparent).
 */
export function composePix(mood: PixMood, outfits: readonly PixGrid[] = []): string[] {
  const out = PIX_BODY.map((r) => [...r]);
  for (const grid of [...outfits, PIX_MOOD_GRIDS[mood]]) {
    grid.forEach((row, y) =>
      [...row].forEach((c, x) => {
        if (c !== '.') out[y]![x] = c;
      }),
    );
  }
  return out.map((r) => r.join(''));
}

/** Ordre d'empilement des emplacements (l'aura dessous, le visage dessus). */
export const PIX_SLOT_ORDER = ['aura', 'body', 'hand', 'head', 'face'] as const;
