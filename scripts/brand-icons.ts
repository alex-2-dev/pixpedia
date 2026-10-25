/**
 * Icônes et images de partage générées depuis les SVG de `apps/web/public/brand/` (logo du
 * 25/10) : favicon (SVG, PNG 32, ICO), apple-touch-icon 180, PWA 192 et 512, maskable (marge de
 * 20 %), image Open Graph 1200×630. Pixels nets (`kernel: nearest`). À relancer si le logo change :
 *   pnpm --filter @pixpedia/api exec tsx ../../scripts/brand-icons.ts
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- sharp n'est installé que dans apps/api
const sharp = require('sharp') as typeof import('sharp');

const brand = new URL('../apps/web/public/brand/', import.meta.url);
const pub = new URL('../apps/web/public/', import.meta.url);
const adminPub = new URL('../apps/admin/public/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, brand));
const INK = '#120E1A';

/** Livre 16×13 agrandi d'un facteur entier, centré sur un carré. */
async function book(side: number, k: number, background: string | null) {
  const svg = read('pixpedia-icone-seule.svg');
  const art = await sharp(svg, { density: 72 })
    .resize(16 * k, 13 * k, { kernel: 'nearest' })
    .png()
    .toBuffer();
  return sharp({
    create: {
      width: side,
      height: side,
      channels: 4,
      background: background ?? { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: art, gravity: 'center' }])
    .png();
}

/** Fichier ICO (une image PNG de 32 px dedans, format accepté partout depuis Vista). */
function ico(png: Buffer) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(1, 4);
  head.writeUInt8(32, 6);
  head.writeUInt8(32, 7);
  head.writeUInt16LE(1, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

async function icon(size: number) {
  return sharp(read('pixpedia-icone.svg'), { density: (72 * size) / 512 })
    .resize(size, size)
    .png()
    .toBuffer();
}

const fav32 = await (await book(32, 2, null)).toBuffer();
for (const dir of [pub, adminPub]) {
  copyFileSync(new URL('pixpedia-icone-seule.svg', brand), new URL('favicon.svg', dir));
  writeFileSync(new URL('favicon-32.png', dir), fav32);
  writeFileSync(new URL('favicon.ico', dir), ico(fav32));
}
writeFileSync(new URL('apple-touch-icon.png', pub), await icon(180));
writeFileSync(new URL('icon-192.png', pub), await icon(192));
writeFileSync(new URL('icon-512.png', pub), await icon(512));
// Maskable : le livre dans les 60 % du centre (zone sûre), fond plein.
writeFileSync(new URL('icon-maskable-512.png', pub), await (await book(512, 19, INK)).toBuffer());

// Open Graph 1200×630 : logo complet centré, accroche dessous.
const logo = await sharp(read('pixpedia-logo-transparent.png'))
  .resize(896, 342, { kernel: 'nearest' })
  .png()
  .toBuffer();
const tagline = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="80"><text x="600" y="52" text-anchor="middle" font-family="Alegreya Sans, DejaVu Sans, sans-serif" font-size="40" fill="#A79DB3">L’encyclopédie du jeu vidéo en cartes</text></svg>`,
);
await sharp({ create: { width: 1200, height: 630, channels: 4, background: INK } })
  .composite([
    { input: logo, top: 110, left: 152 },
    { input: tagline, top: 470, left: 0 },
    {
      input: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect x="12" y="12" width="1176" height="606" fill="none" stroke="#4FE3D1" stroke-width="8"/></svg>`,
      ),
      top: 0,
      left: 0,
    },
  ])
  .png()
  .toFile(new URL('og-image.png', pub).pathname);
console.log('Icônes et image Open Graph générées.');
