import { signPayload } from './signature';
/**
 * Client de l'API interne du jeu (`/internal/discord/*`, doc `docs/internal-api.md`). Le bot ne
 * touche jamais la base et ne fait aucune action de jeu : lecture, compte actif du bot, compte
 * principal.
 */
export class GameApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface Accounts {
  discordId: string;
  username: string;
  dmSeasonReminder: boolean;
  primaryChangesLeft: number | null;
  primaryUserId: number | null;
  activeUserId: number | null;
  accounts: { userId: number; username: string; isPrimary: boolean; banned: boolean }[];
}

export interface CardHit {
  cardId: number;
  name: string;
  rarity: string;
  year: number | null;
  platform: string | null;
  owned: { copyId: number; finish: string; quantity: number; season: boolean }[];
}

export interface GameApi {
  accounts(discordId: string): Promise<Accounts>;
  setActive(discordId: string, userId: number): Promise<Accounts>;
  setPrimary(discordId: string, userId: number): Promise<Accounts>;
  /** `by` : membre qui a lancé `/profil` (quête du jeu, retours D3). */
  /** Règles du serveur en vigueur (dashboard) ; `version` 0 = celles de server-layout.json. */
  rules(): Promise<{ version: number; fr: string[]; en: string[] }>;
  profile(
    userId: number,
    by?: string,
  ): Promise<{ username: string; public: boolean; level?: number }>;
  cardSearch(q: string, userId: number | null): Promise<{ cards: CardHit[] }>;
  packs(userId: number): Promise<{
    username: string;
    classic: { available: number; max: number; nextAt: string | null };
    season: {
      code: string;
      available: number;
      nextAt: string | null;
      expiresAt: string | null;
    } | null;
  }>;
  season(userId: number): Promise<{
    code: string;
    name: string;
    set: { owned: number; total: number; completedAt: string | null };
    pass: { tier: number; tiers: number };
    rank: number | null;
    participants: number;
  }>;
  leaderboard(userId: number | null): Promise<{
    season: string | null;
    top: { rank: number; username: string }[];
    me: number | null;
    participants?: number;
  }>;
  openPredictions(): Promise<{
    matches: {
      matchId: number;
      eventName: string;
      phase: string;
      teamA: string;
      teamB: string;
      startsAt: string;
      path: string;
    }[];
  }>;
  roles(discordId: string): Promise<{ userId: number | null; roles: string[] }>;
  /** `mention` : le joueur veut être mentionné dans #drops (absent = ancienne API : non). */
  discordOfUser(
    userId: number,
  ): Promise<{ discordId: string | null; isPrimary: boolean; mention?: boolean }>;
  reminders(): Promise<{
    reminders: {
      discordId: string;
      username: string;
      available: number;
      expiresAt: string | null;
    }[];
  }>;
  /** Rappel de 18 h « stock plein » (01/11). */
  stockReminders(): Promise<{
    reminders: { discordId: string; username: string; available: number; max: number }[];
  }>;
  cardPng(copyId: number): Promise<Buffer>;
  profilePng(userId: number): Promise<Buffer>;
  /** Post du forum #bugs → retour du dashboard (corps signé en HMAC). */
  submitFeedback(input: FeedbackSubmission): Promise<{ id: number; replayed: boolean }>;
  /** Réponse dans la conversation d'un retour (31/10), signée. */
  submitFeedbackMessage(
    input: FeedbackMessageSubmission,
  ): Promise<{ id: number; feedbackId: number }>;
}

export interface FeedbackMessageSubmission {
  rootId: string;
  messageId: string;
  discordId: string;
  username: string;
  body: string;
  attachments: string[];
}

export interface FeedbackSubmission {
  threadId: string;
  title: string;
  body: string;
  tags: string[];
  discordId: string;
  username: string;
  attachments: { name: string; mime: string; data: string }[];
  /** Salon d'origine : `bugs`, `suggestions`, `bêta-retours`, `bêta-bugs` (31/10). */
  channel?: string;
  /** Historique (bouton du dashboard) : hors garde-fou quotidien. */
  backfill?: boolean;
}

export function createGameApi(
  baseUrl: string,
  token: string,
  fetcher: typeof fetch = fetch,
  /** Secret HMAC (`DISCORD_BOT_WEBHOOK_SECRET`) : signe les envois du bot (retours). */
  webhookSecret?: string,
): GameApi {
  const base = `${baseUrl.replace(/\/$/, '')}/internal/discord`;
  async function call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    signed = false,
  ): Promise<T> {
    let res: Response;
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    try {
      res = await fetcher(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(raw === undefined ? {} : { 'content-type': 'application/json' }),
          ...(signed && raw !== undefined && webhookSecret
            ? {
                'x-pixpedia-timestamp': String(ts),
                'x-pixpedia-signature': signPayload(webhookSecret, ts, raw),
              }
            : {}),
        },
        body: raw,
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new GameApiError(503, 'api_offline');
    }
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new GameApiError(res.status, json.error ?? `http_${res.status}`);
    }
    if (res.headers.get('content-type')?.startsWith('image/')) {
      return Buffer.from(await res.arrayBuffer()) as T;
    }
    return (await res.json()) as T;
  }
  return {
    accounts: (id) => call('GET', `/accounts/${id}`),
    setActive: (id, userId) => call('POST', `/active/${id}`, { userId }),
    setPrimary: (id, userId) => call('POST', `/primary/${id}`, { userId }),
    rules: () => call('GET', '/rules'),
    profile: (userId, by) =>
      call('GET', `/profile/${userId}${by ? `?by=${encodeURIComponent(by)}` : ''}`),
    cardSearch: (q, userId) =>
      call('GET', `/card/search?q=${encodeURIComponent(q)}${userId ? `&userId=${userId}` : ''}`),
    packs: (userId) => call('GET', `/packs/${userId}`),
    season: (userId) => call('GET', `/season/${userId}`),
    leaderboard: (userId) => call('GET', `/leaderboard${userId ? `?userId=${userId}` : ''}`),
    openPredictions: () => call('GET', '/predictions/open'),
    roles: (id) => call('GET', `/roles/${id}`),
    discordOfUser: (userId) => call('GET', `/by-user/${userId}`),
    reminders: () => call('GET', '/reminders'),
    stockReminders: () => call('GET', '/reminders/stock'),
    cardPng: (copyId) => call('GET', `/render/card/${copyId}.png`),
    profilePng: (userId) => call('GET', `/render/profile/${userId}.png`),
    submitFeedback: (input) => call('POST', '/feedback', input, true),
    submitFeedbackMessage: (input) => call('POST', '/feedback/message', input, true),
  };
}
