import { RARITIES, rarityRank, type Rarity } from '@pixpedia/shared';

/** Image de partage du tirage (lot 6, spec §10.2) : 1080 × 1350 (format portrait des réseaux). */
export const SHARE_W = 1080;
export const SHARE_H = 1350;

export interface ShareCard {
  name: string;
  rarity: Rarity;
  cover: string | null;
  isNew: boolean;
  finish?: string;
}

const INK = '#120E1A';
const STONE = '#1E1828';
const SHADOW = '#2E2639';
const PARCH = '#EADFC8';
const ASH = '#A79DB3';
const RUNE = '#4FE3D1';
const HOLO = ['#2EE6FF', '#A05CFF', '#FF4FB0', '#FFD23F'];

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    // IGDB autorise toutes les origines : l'image reste exportable (canvas non « sali »).
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function rarityFill(ctx: CanvasRenderingContext2D, r: Rarity, x: number, y: number, w: number) {
  if (r !== 'hof') return RARITIES[r].color!;
  const g = ctx.createLinearGradient(x, y, x + w, y + w);
  HOLO.forEach((c, i) => g.addColorStop(i / (HOLO.length - 1), c));
  return g;
}

/** Texte coupé avec « … » pour tenir dans `max` pixels. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

/** Une carte simplifiée : cadre de rareté, jaquette, nom, rareté, NEW. */
function drawCard(
  ctx: CanvasRenderingContext2D,
  c: ShareCard,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
) {
  const h = Math.round(w * 1.4);
  const b = Math.max(6, Math.round(w / 28));
  // Ombre dure pixel (direction artistique : pas de halo flou).
  ctx.fillStyle = '#0A0710';
  ctx.fillRect(x + b, y + b, w, h);
  ctx.fillStyle = rarityFill(ctx, c.rarity, x, y, w);
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = STONE;
  ctx.fillRect(x + b, y + b, w - 2 * b, h - 2 * b);
  const artH = Math.round(h * 0.68);
  const ax = x + b * 2;
  const ay = y + b * 2;
  const aw = w - b * 4;
  const ah = artH - b * 2;
  ctx.fillStyle = SHADOW;
  ctx.fillRect(ax, ay, aw, ah);
  if (img) {
    // Recadrage « cover » de la jaquette dans la zone d'illustration.
    const s = Math.max(aw / img.width, ah / img.height);
    const sw = aw / s;
    const sh = ah / s;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, ax, ay, aw, ah);
  }
  const fs = Math.max(14, Math.round(w / 11));
  ctx.fillStyle = PARCH;
  ctx.font = `700 ${fs}px Cinzel, Georgia, serif`;
  ctx.textBaseline = 'top';
  ctx.fillText(fit(ctx, c.name, aw), ax, y + artH + b);
  ctx.font = `${Math.round(fs * 0.75)}px Silkscreen, monospace`;
  ctx.fillStyle = c.rarity === 'hof' ? '#FFD23F' : RARITIES[c.rarity].color!;
  ctx.fillText(RARITIES[c.rarity].label.toUpperCase(), ax, y + artH + b + fs * 1.4);
  if (c.isNew) {
    const tag = 'NEW';
    ctx.font = `${Math.round(fs * 0.8)}px Silkscreen, monospace`;
    const tw = ctx.measureText(tag).width + 16;
    ctx.fillStyle = RUNE;
    ctx.fillRect(x + w - tw - b, y + b, tw, fs * 1.3);
    ctx.fillStyle = INK;
    ctx.fillText(tag, x + w - tw - b + 8, y + b + 4);
  }
}

/**
 * Dessine l'image du tirage : les plus belles cartes (rareté puis nouveauté, 6 au plus), le
 * pseudo, le nombre de packs et de cartes, les compteurs par rareté et l'adresse du jeu.
 */
export async function drawShareImage(opts: {
  cards: readonly ShareCard[];
  username: string | null;
  packCount: number;
  url: string;
}): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);
  // Trame de fond discrète.
  ctx.fillStyle = '#16111F';
  for (let yy = 0; yy < SHARE_H; yy += 8) ctx.fillRect(0, yy, SHARE_W, 2);

  const pad = 64;
  ctx.textBaseline = 'top';
  ctx.font = '40px Silkscreen, monospace';
  ctx.fillStyle = RUNE;
  ctx.fillText('PIX', pad, pad);
  const pix = ctx.measureText('PIX').width;
  ctx.fillStyle = PARCH;
  ctx.fillText('PEDIA', pad + pix, pad);
  ctx.font = '700 56px Cinzel, Georgia, serif';
  ctx.fillStyle = PARCH;
  const who = opts.username ? fit(ctx, opts.username, SHARE_W - 2 * pad) : 'Mon tirage';
  ctx.fillText(who, pad, pad + 70);
  const all = opts.cards.length;
  ctx.font = '26px Silkscreen, monospace';
  ctx.fillStyle = ASH;
  ctx.fillText(
    `${opts.packCount} PACK${opts.packCount > 1 ? 'S' : ''} · ${all} CARTE${all > 1 ? 'S' : ''}`,
    pad,
    pad + 146,
  );

  const best = [...opts.cards]
    .sort(
      (a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || Number(b.isNew) - Number(a.isNew),
    )
    .slice(0, 6);
  const images = await Promise.all(best.map((c) => (c.cover ? loadImage(c.cover) : null)));
  // Grille : 1 carte en grand, 2 ou 3 côte à côte, 4 en carré, 5 ou 6 sur 3 colonnes.
  const top = pad + 210;
  const bottom = SHARE_H - 170;
  const cols = best.length <= 3 ? Math.max(1, best.length) : best.length === 4 ? 2 : 3;
  const rows = Math.ceil(best.length / cols);
  const gap = 24;
  const byWidth = (SHARE_W - 2 * pad - gap * (cols - 1)) / cols;
  const byHeight = (bottom - top - gap * (rows - 1)) / rows / 1.4;
  const w = Math.floor(Math.min(byWidth, byHeight, 520));
  const gridW = cols * w + (cols - 1) * gap;
  const gridH = rows * Math.round(w * 1.4) + (rows - 1) * gap;
  const gx = (SHARE_W - gridW) / 2;
  const gy = top + (bottom - top - gridH) / 2;
  best.forEach((c, i) => {
    const r = Math.floor(i / cols);
    const inRow = Math.min(cols, best.length - r * cols);
    const rowX = gx + ((cols - inRow) * (w + gap)) / 2;
    drawCard(
      ctx,
      c,
      images[i]!,
      rowX + (i % cols) * (w + gap),
      gy + r * (Math.round(w * 1.4) + gap),
      w,
    );
  });

  // Compteurs par rareté (du plus rare au plus commun), puis l'adresse du jeu.
  const counts = new Map<Rarity, number>();
  for (const c of opts.cards) counts.set(c.rarity, (counts.get(c.rarity) ?? 0) + 1);
  let cx = pad;
  ctx.font = '24px Silkscreen, monospace';
  for (const r of ['hof', 'final', 'boss', 'combo', 'bonus', 'starter'] as Rarity[]) {
    const n = counts.get(r);
    if (!n) continue;
    const label = `${RARITIES[r].label.toUpperCase()} ×${n}`;
    ctx.fillStyle = rarityFill(ctx, r, cx, SHARE_H - 140, 20);
    ctx.fillRect(cx, SHARE_H - 136, 18, 18);
    ctx.fillStyle = PARCH;
    ctx.fillText(label, cx + 28, SHARE_H - 140);
    cx += ctx.measureText(label).width + 60;
    if (cx > SHARE_W - 300) break;
  }
  ctx.fillStyle = SHADOW;
  ctx.fillRect(pad, SHARE_H - 92, SHARE_W - 2 * pad, 4);
  ctx.font = '26px Silkscreen, monospace';
  ctx.fillStyle = RUNE;
  ctx.fillText(opts.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), pad, SHARE_H - 70);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png'),
  );
}
