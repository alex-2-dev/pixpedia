/**
 * Images de Pix du dossier brand, générées depuis les grilles du jeu (corps + expression
 * neutre) : SVG 12×16 fond sombre et fond clair, avatar 512 (dégradé), PNG 512. À relancer si
 * une grille change : pnpm --filter @pixpedia/api exec tsx ../../scripts/pix-brand.ts
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  PIX_PALETTE,
  PIX_PALETTE_LIGHT,
  composePix,
  type PixColor,
} from '../packages/shared/src/pix/index';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- sharp n'est installé que dans apps/api
const sharp = require('sharp') as typeof import('sharp');
const brand = new URL('../apps/web/public/brand/', import.meta.url);
const grid = composePix('neutral');

function paths(px: number, ox: number, oy: number, light: boolean) {
  const by = new Map<string, string>();
  grid.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c === '.') return;
      const fill = (light && PIX_PALETTE_LIGHT[c as PixColor]) || PIX_PALETTE[c as PixColor];
      by.set(fill, (by.get(fill) ?? '') + `M${ox + x * px} ${oy + y * px}h${px}v${px}h-${px}z`);
    }),
  );
  return [...by].map(([f, d]) => `<path fill="${f}" d="${d}"/>`).join('');
}

const small = (light: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="16" viewBox="0 0 12 16" shape-rendering="crispEdges">${paths(1, 0, 0, light)}</svg>`;
const avatar = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" shape-rendering="crispEdges"><defs><linearGradient id="g" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="#2E2639"/><stop offset="1" stop-color="#120E1A"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/>${paths(22, 124, 80, false)}</svg>`;

writeFileSync(new URL('pix-mascotte.svg', brand), small(false));
writeFileSync(new URL('pix-mascotte-fond-clair.svg', brand), small(true));
writeFileSync(new URL('pix-mascotte-avatar.svg', brand), avatar);
await sharp(Buffer.from(small(false)), { density: 72 * 32 })
  .resize(384, 512, { kernel: 'nearest' })
  .png()
  .toFile(new URL('pix-mascotte-512.png', brand).pathname);
await sharp(Buffer.from(avatar)).png().toFile(new URL('pix-mascotte-avatar-512.png', brand).pathname);
console.log('Pix régénéré dans brand/.');
