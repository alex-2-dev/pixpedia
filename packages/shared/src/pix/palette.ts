/**
 * Palette de Pix (mascotte, décision du 25/10) : une lettre = une couleur, `.` = transparent.
 * Les grilles (corps, expressions, tenues) n'utilisent que ces lettres ; `c` prend la couleur
 * du clan du joueur. Thème clair : bord et corps inversés (`PIX_PALETTE_LIGHT`).
 */
export const PIX_PALETTE = {
  '#': '#EADFC8',
  o: '#2E2639',
  '*': '#4FE3D1',
  k: '#120E1A',
  w: '#F4F1EA',
  r: '#E04848',
  y: '#F2C14E',
  g: '#39FF6A',
  G: '#2F8F4E',
  b: '#3D8BFF',
  p: '#A05CFF',
  f: '#FF8A3D',
  h: '#FF4FB0',
  c: 'var(--pix-clan, #4FE3D1)',
} as const;
export type PixColor = keyof typeof PIX_PALETTE;
export const PIX_COLORS = Object.keys(PIX_PALETTE) as PixColor[];

export const PIX_PALETTE_LIGHT: Partial<Record<PixColor, string>> = {
  '#': '#120E1A',
  o: '#D8CDB5',
};

/** Taille de la grille de Pix. */
export const PIX_W = 12;
export const PIX_H = 16;

/** Une grille : 16 lignes de 12 caractères de la palette. */
export type PixGrid = readonly string[];
