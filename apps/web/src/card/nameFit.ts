import type { CSSProperties } from 'react';

/**
 * Taille du nom selon sa longueur (retour #11) : un nom long rapetisse au lieu d'être coupé
 * en plein milieu ; 2 lignes au plus.
 */
export function nameFit(name: string, base = 17): CSSProperties {
  const k = name.length > 36 ? 0.72 : name.length > 24 ? 0.85 : 1;
  return { fontSize: Math.round(base * k * 10) / 10 };
}
