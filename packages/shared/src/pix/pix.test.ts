import { describe, expect, it } from 'vitest';
import {
  PIX_BODY,
  PIX_COLORS,
  PIX_MOODS,
  PIX_MOOD_GRIDS,
  PIX_OUTFITS,
  PIX_SLOTS,
  composePix,
  faceMask,
} from '.';

const valid = (grid: readonly string[]) => {
  expect(grid).toHaveLength(16);
  for (const row of grid) {
    expect(row).toHaveLength(12);
    for (const c of row) expect(c === '.' || PIX_COLORS.includes(c as never)).toBe(true);
  }
};

describe('Pix (mascotte)', () => {
  it('corps et expressions : 12×16, couleurs de la palette', () => {
    valid(PIX_BODY);
    for (const m of PIX_MOODS) valid(PIX_MOOD_GRIDS[m]);
  });
  it('tenues : 12×16, palette, emplacement connu, codes uniques', () => {
    for (const o of PIX_OUTFITS) {
      valid(o.grid);
      expect(PIX_SLOTS).toContain(o.slot);
    }
    expect(new Set(PIX_OUTFITS.map((o) => o.code)).size).toBe(PIX_OUTFITS.length);
  });
  it('les tenues ne cachent jamais les yeux ni la bouche', () => {
    const mask = faceMask();
    for (const o of PIX_OUTFITS) {
      o.grid.forEach((row, y) =>
        [...row].forEach((c, x) => {
          if (c !== '.' && mask[y]![x]) throw new Error(`${o.code} touche le visage en ${x},${y}`);
        }),
      );
    }
  });
  it('le visage reste au-dessus des tenues', () => {
    const all = PIX_OUTFITS.map((o) => o.grid);
    for (const m of PIX_MOODS) {
      const img = composePix(m, all);
      PIX_MOOD_GRIDS[m].forEach((row, y) =>
        [...row].forEach((c, x) => c !== '.' && expect(img[y]![x]).toBe(c)),
      );
    }
  });
});
