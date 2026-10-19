import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError } from '../errors';

/**
 * Images des cartes et des profils pour le bot Discord : le vrai composant carte du jeu
 * (`resolveCardLayers`, cadres, ornements), affiché par une page de rendu du front et
 * photographiée par le service `renderer` (Chromium sans écran). Cache disque : la clé est
 * l'empreinte des données affichées, une image ne se refait que si la carte change.
 */
export interface RenderConfig {
  /** Service de rendu (`RENDERER_URL`, ex. http://renderer:3100) ; absent = 503. */
  url: string | undefined;
  /** Jeton partagé avec le service de rendu (le même que celui du bot). */
  token: string | undefined;
  webUrl: string;
  apiUrl: string;
  cacheDir: string;
}

/** À changer quand le rendu des cartes change : toutes les images sont refaites. */
export const RENDER_VERSION = 1;
const MAX_PARALLEL = 2;

let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export const renderPath = (kind: 'card' | 'profile', id: number) =>
  kind === 'card' ? `/rendu/carte/${id}` : `/rendu/profil/${id}`;

/**
 * PNG d'un exemplaire ou d'un profil. `data` : ce que la page de rendu affichera (sert de clé
 * de cache). Les rendus simultanés sont limités pour protéger le serveur.
 */
export async function renderPng(
  cfg: RenderConfig,
  target: { kind: 'card' | 'profile'; id: number },
  data: unknown,
  fetcher: typeof fetch = fetch,
): Promise<Buffer> {
  const key = createHash('sha256')
    .update(JSON.stringify({ v: RENDER_VERSION, target, data }))
    .digest('hex')
    .slice(0, 32);
  const file = join(cfg.cacheDir, `${target.kind}-${target.id}-${key}.png`);
  const cached = await readFile(file).catch(() => null);
  if (cached) return cached;
  if (!cfg.url || !cfg.token) throw new ApiError(503, 'renderer_unavailable');
  return slot(async () => {
    const res = await fetcher(`${cfg.url!.replace(/\/$/, '')}/shot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
      body: JSON.stringify({ path: renderPath(target.kind, target.id) }),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (!res?.ok) throw new ApiError(503, 'renderer_unavailable');
    const png = Buffer.from(await res.arrayBuffer());
    await mkdir(cfg.cacheDir, { recursive: true });
    // Écriture atomique : un rendu à moitié écrit n'est jamais servi.
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, png);
    await rename(tmp, file);
    return png;
  });
}
