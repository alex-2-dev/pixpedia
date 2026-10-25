import type { PixGrid } from './palette';

/**
 * Expressions de Pix : seulement les yeux et la bouche (une seule bouche, faite comme les yeux :
 * rune et parchemin collés, retour du 25/10), posés sur le corps et les tenues.
 * Grilles provisoires (un pixel artist les finalisera) : remplacer une grille ne touche rien
 * d'autre. `thinking` ajoute « … » au-dessus de la tête (dessiné par le composant).
 */
export const PIX_MOODS = [
  'neutral',
  'happy',
  'surprised',
  'sad',
  'wink',
  'thinking',
  'proud',
] as const;
export type PixMood = (typeof PIX_MOODS)[number];

export const PIX_MOOD_LABELS: Record<PixMood, string> = {
  neutral: 'Normal',
  happy: 'Content',
  surprised: 'Surpris',
  sad: 'Triste',
  wink: 'Clin d’œil',
  thinking: 'Pensif',
  proud: 'Fier',
};

const g = (...rows: string[]): PixGrid => [
  ...rows,
  ...Array.from({ length: 16 - rows.length }, () => '............'),
];

export const PIX_MOOD_GRIDS: Record<PixMood, PixGrid> = {
  // Base : yeux rune sur parchemin, une seule bouche faite pareil (rune, parchemin dessous).
  neutral: g(
    '............',
    '............',
    '............',
    '...*...*....',
    '...#...#....',
    '............',
    '............',
    '............',
    '....****....',
    '.....##.....',
  ),
  // Yeux en arc ^ ^, large sourire (rune, parchemin dessous).
  happy: g(
    '............',
    '............',
    '............',
    '...#...#....',
    '..#.#.#.#...',
    '............',
    '............',
    '............',
    '...******...',
    '....####....',
  ),
  // Yeux ronds 2×2, petit « o » (rune autour, parchemin au centre).
  surprised: g(
    '............',
    '............',
    '............',
    '..##..##....',
    '..##..##....',
    '............',
    '............',
    '............',
    '.....**.....',
    '....*##*....',
    '.....**.....',
  ),
  // Yeux tombants, bouche à l'envers (rune, coins en parchemin vers le bas).
  sad: g(
    '............',
    '............',
    '..#.....#...',
    '...*...*....',
    '...#...#....',
    '............',
    '............',
    '............',
    '....****....',
    '...#....#...',
  ),
  // Un œil fermé, sourire en coin (rune, parchemin dessous).
  wink: g(
    '............',
    '............',
    '............',
    '.......*....',
    '..###..#....',
    '............',
    '............',
    '............',
    '...*****....',
    '....###.....',
  ),
  // Yeux vers le haut, bouche plate (rune, parchemin dessous).
  thinking: g(
    '............',
    '............',
    '...*...*....',
    '...#...#....',
    '............',
    '............',
    '............',
    '............',
    '....****....',
    '....####....',
  ),
  // Yeux mi-clos, sourire satisfait (débloqué en finissant le set de saison).
  proud: g(
    '............',
    '............',
    '............',
    '..###.###...',
    '...#...#....',
    '............',
    '............',
    '............',
    '...******...',
    '....####....',
  ),
};

/** Pixels réservés au visage : aucune tenue ne doit les toucher. */
export function faceMask(): boolean[][] {
  const mask = Array.from({ length: 16 }, () => Array<boolean>(12).fill(false));
  for (const grid of Object.values(PIX_MOOD_GRIDS)) {
    grid.forEach((row, y) => [...row].forEach((c, x) => c !== '.' && (mask[y]![x] = true)));
  }
  return mask;
}
