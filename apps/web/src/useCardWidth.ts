import { useEffect, useState } from 'react';

/** Largeur de carte qui tient `perRow` cartes sur un écran étroit, plafonnée à `max`. */
export function useCardWidth(max: number, perRow = 2, gutter = 16, gap = 12): number {
  const compute = () =>
    Math.floor(Math.min(max, (window.innerWidth - gutter * 2 - gap * (perRow - 1)) / perRow));
  const [width, setWidth] = useState(compute);
  useEffect(() => {
    const onResize = () => setWidth(compute());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [max, perRow, gutter, gap]);
  return width;
}

/** Cartes par ligne sur mobile (retours B6) : 2 sous 400 px, 3 de 400 à 640 px ; `null` au-delà. */
export function gridColumns(viewport: number): number | null {
  if (viewport < 400) return 2;
  if (viewport < 640) return 3;
  return null;
}

/**
 * Largeur des cartes d'une grille (`CardGrid`) : sur mobile, de quoi en mettre 2 ou 3 par ligne
 * (marges de page et de cellule déduites), plafonnée à `max` ; au-delà, `max`.
 */
export function useGridCardWidth(max: number): number {
  const compute = () => {
    const cols = gridColumns(window.innerWidth);
    if (!cols) return max;
    // Gouttière de page 16 px de chaque côté, 6 px entre cellules, 8 px de marge par cellule.
    const free = window.innerWidth - 32 - 6 * (cols - 1) - 16 * cols;
    return Math.floor(Math.min(max, free / cols));
  };
  const [width, setWidth] = useState(compute);
  useEffect(() => {
    const onResize = () => setWidth(compute());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [max]);
  return width;
}
