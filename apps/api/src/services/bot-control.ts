import { ApiError } from '../errors';

/**
 * Client de l'API de contrôle du bot Discord (`/control/*`, servie par le bot en partie C).
 * Le dashboard ne parle jamais au bot directement : il passe par l'API admin, qui ajoute le jeton
 * (`BOT_CONTROL_TOKEN`). Bot absent ou injoignable : erreur lisible `bot_offline`.
 */
export interface BotControlConfig {
  url: string | undefined;
  token: string | undefined;
  fetch?: typeof fetch;
}

export const botControlFromEnv = (env: NodeJS.ProcessEnv): BotControlConfig => ({
  url: env.BOT_CONTROL_URL || undefined,
  token: env.BOT_CONTROL_TOKEN || env.DISCORD_BOT_TOKEN_INTERNAL || undefined,
});

/** Un changement prévu ou fait par `/setup-serveur` (aperçu ou application). */
export interface SetupChange {
  kind: 'role' | 'category' | 'channel' | 'permission' | 'message' | 'automod';
  name: string;
  action: 'create' | 'update' | 'delete' | 'keep';
  detail?: string;
}

export interface BotHealth {
  online: boolean;
  latencyMs: number | null;
  guild: string | null;
  uptimeSec: number | null;
  lastErrors: { at: string; message: string }[];
  recentCommands: { at: string; command: string; user: string }[];
}

export async function botControl<T>(
  cfg: BotControlConfig,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  timeoutMs = 10_000,
): Promise<T> {
  if (!cfg.url || !cfg.token) throw new ApiError(503, 'bot_not_configured');
  let res: Response;
  try {
    res = await (cfg.fetch ?? fetch)(`${cfg.url.replace(/\/$/, '')}/control${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cfg.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError(503, 'bot_offline');
  }
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok)
    throw new ApiError(502, 'bot_error', { botError: json.error ?? `HTTP ${res.status}` });
  return json;
}

/** État du bot (jamais d'erreur : hors ligne si injoignable). */
export async function botHealth(
  cfg: BotControlConfig,
): Promise<BotHealth & { configured: boolean }> {
  if (!cfg.url) {
    return {
      configured: false,
      online: false,
      latencyMs: null,
      guild: null,
      uptimeSec: null,
      lastErrors: [],
      recentCommands: [],
    };
  }
  try {
    return {
      configured: true,
      ...(await botControl<BotHealth>(cfg, 'GET', '/health', undefined, 5000)),
    };
  } catch {
    return {
      configured: true,
      online: false,
      latencyMs: null,
      guild: null,
      uptimeSec: null,
      lastErrors: [],
      recentCommands: [],
    };
  }
}
