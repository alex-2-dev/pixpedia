import { ApiError, errorMessage as gameMessage } from '@web/api';

export { ApiError };

/** Base du dashboard sans « admin/ » (/ en dev et en prod depuis le 12/12) et préfixe de l'API. */
export const GAME_BASE = import.meta.env.BASE_URL.replace(/admin\/$/, '');
export const API_BASE = `${GAME_BASE}api`;
/** Jeu (liens et aperçus) : sur un autre hôte que le dashboard en prod (`VITE_GAME_URL`, 12/12). */
export const GAME_URL = import.meta.env.DEV
  ? 'http://localhost:5186/'
  : (import.meta.env.VITE_GAME_URL as string | undefined) || GAME_BASE;

const MESSAGES: Record<string, string> = {
  admin_unauthenticated: 'Session expirée : reconnecte-toi.',
  admin_ip_forbidden: 'Adresse non autorisée pour le dashboard.',
  forbidden: 'Ton rôle ne permet pas cette action.',
  reauth_required: 'Action sensible : saisis un nouveau code.',
  totp_invalid: 'Code incorrect ou déjà utilisé.',
  totp_already_enrolled: 'La double authentification est déjà active.',
  translation_running: 'Une traduction est déjà en cours : attends qu’elle finisse.',
  invalid_credentials: 'Email ou mot de passe incorrect, ou compte sans accès au dashboard.',
  rate_limited: 'Trop de tentatives : attends une minute.',
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError && MESSAGES[err.code]) return MESSAGES[err.code]!;
  return gameMessage(err);
}

/**
 * Demande de code pour une action sensible : posé par le composant `ReauthProvider`. Renvoie
 * vrai quand un nouveau code a été accepté (la requête est alors rejouée).
 */
let askReauth: (() => Promise<boolean>) | null = null;
export const setReauthHandler = (fn: (() => Promise<boolean>) | null) => {
  askReauth = fn;
};
let onUnauthenticated: (() => void) | null = null;
export const setUnauthenticatedHandler = (fn: (() => void) | null) => {
  onUnauthenticated = fn;
};

/**
 * Jetons anti-CSRF (04/12), renvoyés par l'API dans `x-csrf-token` : celui du dashboard (cookie
 * admin, routes `/admin`) et celui du jeu, gardés en mémoire et renvoyés sur toute requête qui
 * modifie.
 */
const csrf: { admin: string | null; game: string | null } = { admin: null, game: null };
const scopeOf = (path: string) => (/^\/admin(\/|$|\?)/.test(path) ? 'admin' : 'game');

async function send(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal },
): Promise<Response> {
  const method = init.method ?? 'GET';
  const scope = scopeOf(path);
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const token = csrf[scope];
  if (method !== 'GET' && token) headers['x-csrf-token'] = token;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      signal: init.signal,
      method,
      credentials: 'same-origin',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'network');
  }
  csrf[scope] = res.headers.get('x-csrf-token') ?? csrf[scope];
  return res;
}

/** Envoi, rejoué une fois si le jeton anti-CSRF manquait (le refus porte le bon). */
async function raw(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal },
): Promise<Response> {
  const res = await send(path, init);
  if (res.status !== 403) return res;
  const json = await res
    .clone()
    .json()
    .catch(() => ({}));
  return json.error === 'csrf_token' ? send(path, init) : res;
}

/** Appelle l'API admin. Une action sensible sans code récent redemande le code, puis rejoue. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let res = await raw(path, init);
  if (res.status === 403) {
    const json = await res
      .clone()
      .json()
      .catch(() => ({}));
    if (json.error === 'reauth_required' && askReauth && (await askReauth())) {
      res = await raw(path, init);
    }
  }
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && json.error === 'admin_unauthenticated') onUnauthenticated?.();
    throw new ApiError(
      res.status,
      res.status === 429 ? 'rate_limited' : (json.error ?? 'unknown'),
      json,
    );
  }
  return json as T;
}

/** Téléchargement d'un export CSV (même ré-authentification que les autres actions sensibles). */
export async function download(path: string, filename: string) {
  let res = await raw(path, {});
  if (res.status === 403 && askReauth && (await askReauth())) res = await raw(path, {});
  if (!res.ok) throw new ApiError(res.status, 'export_failed');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
