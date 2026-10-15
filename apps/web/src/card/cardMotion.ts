/**
 * Sens de rotation unique des cartes (spec §23.0 ter, « Sens de rotation unique »). Toutes les
 * raretés, éditions et finitions tournent pareil :
 * - retournement : de droite à gauche, rotateY 0 → −180° (puis −360° pour revenir au recto),
 *   jamais en marche arrière. Une seule face est rendue (pas de backface-visibility, bug de
 *   Safari iOS) : la face visible sort de 0 à −90°, l'autre entre de +90° à 0 ;
 * - reflets : de gauche à droite, en diagonale à 105° ; holo : hue-rotate toujours positif ;
 * - respiration et inclinaison : mêmes valeurs pour toutes les cartes.
 * Les valeurs CSS correspondantes sont les variables `--card-*` de `card.css` : jamais de
 * rotation en dur dans un composant ou une animation.
 */
export const CARD_MOTION = {
  /** −1 : la carte tourne de droite à gauche. */
  flipDir: -1,
  /** Demi-retournement (la face change à mi-course). */
  halfTurnMs: 250,
  sheenAngleDeg: 105,
  /** Inclinaison maximale au survol ou au doigt. */
  tiltMaxXDeg: 9,
  tiltMaxYDeg: 11,
} as const;

/**
 * Inclinaison vers le doigt ou la souris, pour toutes les cartes (et le pack de l'accueil) :
 * `x` et `y` de 0 à 1 dans la carte. Renvoie les angles rotateX et rotateY en degrés.
 */
export function tiltToward(x: number, y: number): { rx: number; ry: number } {
  return {
    rx: (0.5 - y) * 2 * CARD_MOTION.tiltMaxXDeg,
    ry: (x - 0.5) * 2 * CARD_MOTION.tiltMaxYDeg,
  };
}
