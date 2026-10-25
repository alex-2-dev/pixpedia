import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import {
  discordAccounts,
  discordLinks,
  oauthStates,
  twitchLinks,
  type Db,
  type Settings,
} from '@pixpedia/db';
import { ApiError } from '../errors';
import {
  linkDiscord,
  linkTwitch,
  unlinkDiscord,
  unlinkTwitch,
  userForDiscord,
  userForTwitch,
} from './linked-accounts';

/**
 * Comptes Discord et Twitch (lot 5, §25.3) : liaison depuis « Mes comptes liés », puis
 * connexion par ce compte. Discord groupe jusqu'à 5 comptes (§25.3.1, `linked-accounts.ts`). Pas d'inscription par Discord ou Twitch : il faut d'abord un compte
 * Pixpedia (âge, CGU, invitation de la bêta). Seuls l'identifiant et le pseudo sont gardés ;
 * le jeton d'accès ne sert qu'à les lire et n'est jamais enregistré.
 */
export const OAUTH_PROVIDERS = ['discord', 'twitch'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

interface ProviderDef {
  authorize: string;
  token: string;
  scope: string;
  /** Lit l'identifiant et le pseudo avec le jeton d'accès. */
  me: (
    fetcher: typeof fetch,
    accessToken: string,
    clientId: string,
  ) => Promise<{ id: string; username: string }>;
}

const PROVIDERS: Record<OAuthProvider, ProviderDef> = {
  discord: {
    authorize: 'https://discord.com/oauth2/authorize',
    token: 'https://discord.com/api/oauth2/token',
    scope: 'identify',
    async me(fetcher, accessToken) {
      const res = await fetcher('https://discord.com/api/users/@me', {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new ApiError(502, 'oauth_failed');
      const u = (await res.json()) as { id: string; username: string; global_name?: string };
      return { id: String(u.id), username: u.global_name || u.username };
    },
  },
  twitch: {
    authorize: 'https://id.twitch.tv/oauth2/authorize',
    token: 'https://id.twitch.tv/oauth2/token',
    scope: '',
    async me(fetcher, accessToken, clientId) {
      const res = await fetcher('https://api.twitch.tv/helix/users', {
        headers: { authorization: `Bearer ${accessToken}`, 'client-id': clientId },
      });
      if (!res.ok) throw new ApiError(502, 'oauth_failed');
      const { data } = (await res.json()) as { data: { id: string; display_name: string }[] };
      if (!data[0]) throw new ApiError(502, 'oauth_failed');
      return { id: String(data[0].id), username: data[0].display_name };
    },
  },
};

export interface OAuthConfig {
  /** Adresse publique du jeu (`https://alex2-server.fr/pixpedia`), pour les retours. */
  publicUrl: string;
  credentials: Partial<Record<OAuthProvider, { clientId: string; clientSecret: string }>>;
  fetch?: typeof fetch;
  /** OAuth simulé (tests de bout en bout) : page d'autorisation factice du jeu. */
  fake?: boolean;
}

/**
 * OAuth simulé (`OAUTH_FAKE=1`, jamais en production) : l'autorisation passe par une page du
 * jeu où l'on saisit l'identifiant et le pseudo, le code porte ces deux valeurs.
 */
export function fakeOAuth(
  env: NodeJS.ProcessEnv,
): Pick<OAuthConfig, 'credentials' | 'fetch' | 'fake'> | null {
  if (env.OAUTH_FAKE !== '1' || env.NODE_ENV === 'production') return null;
  const fakeFetch = (async (
    input: string,
    init?: { body?: string; headers?: Record<string, string> },
  ) => {
    if (input.endsWith('/token')) {
      const code = new URLSearchParams(init?.body ?? '').get('code') ?? '';
      return Response.json({ access_token: code });
    }
    const auth = init?.headers?.authorization ?? '';
    const { id, username } = JSON.parse(
      Buffer.from(auth.replace('Bearer ', ''), 'base64url').toString(),
    ) as { id: string; username: string };
    if (input.includes('discord.com')) return Response.json({ id, username });
    return Response.json({ data: [{ id, display_name: username }] });
  }) as unknown as typeof fetch;
  return {
    fake: true,
    fetch: fakeFetch,
    credentials: {
      discord: { clientId: 'fake', clientSecret: 'fake' },
      twitch: { clientId: 'fake', clientSecret: 'fake' },
    },
  };
}

/**
 * Identifiants lus dans l'environnement : `DISCORD_CLIENT_ID`/`_SECRET`, et
 * `TWITCH_OAUTH_CLIENT_ID`/`_SECRET` (sinon l'application Twitch de l'import IGDB, à condition
 * d'y ajouter l'adresse de retour). Un fournisseur sans identifiants n'est pas proposé.
 */
export function oauthCredentialsFromEnv(env: NodeJS.ProcessEnv): OAuthConfig['credentials'] {
  const out: OAuthConfig['credentials'] = {};
  if (env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET) {
    out.discord = { clientId: env.DISCORD_CLIENT_ID, clientSecret: env.DISCORD_CLIENT_SECRET };
  }
  const twitchId = env.TWITCH_OAUTH_CLIENT_ID || env.TWITCH_CLIENT_ID;
  const twitchSecret = env.TWITCH_OAUTH_CLIENT_SECRET || env.TWITCH_CLIENT_SECRET;
  // L'application Twitch de l'import IGDB ne sert à la connexion que si on l'a demandé
  // (`OAUTH_TWITCH_ENABLED=1`, adresse de retour ajoutée dans la console Twitch).
  if (
    twitchId &&
    twitchSecret &&
    (env.TWITCH_OAUTH_CLIENT_ID || env.OAUTH_TWITCH_ENABLED === '1')
  ) {
    out.twitch = { clientId: twitchId, clientSecret: twitchSecret };
  }
  return out;
}

export const callbackUrl = (cfg: OAuthConfig, provider: OAuthProvider) =>
  `${cfg.publicUrl.replace(/\/$/, '')}/api/auth/oauth/${provider}/callback`;

function credentialsOf(cfg: OAuthConfig, provider: OAuthProvider) {
  const c = cfg.credentials[provider];
  if (!c) throw new ApiError(404, 'oauth_unavailable');
  return c;
}

/** Adresse d'autorisation chez le fournisseur, avec un état à usage unique (10 min). */
export async function startOAuth(
  db: Db,
  cfg: OAuthConfig,
  provider: OAuthProvider,
  mode: 'link' | 'login' | 'prereg',
  userId: number | null,
  now: Date,
  /** Mode `prereg` : la pré-inscription confirmée qui lie son Discord (retours D1). */
  preregId: number | null = null,
) {
  const { clientId } = credentialsOf(cfg, provider);
  if (mode === 'link' && !userId) throw new ApiError(401, 'unauthenticated');
  if (mode === 'prereg' && (provider !== 'discord' || !preregId)) {
    throw new ApiError(404, 'prereg_not_found');
  }
  const state = randomBytes(24).toString('base64url');
  await db.delete(oauthStates).where(sql`${oauthStates.expiresAt} < ${now}`);
  await db.insert(oauthStates).values({
    state,
    provider,
    mode,
    userId: mode === 'link' ? userId : null,
    preregId: mode === 'prereg' ? preregId : null,
    expiresAt: new Date(now.getTime() + 10 * 60_000),
  });
  const def = PROVIDERS[provider];
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl(cfg, provider),
    response_type: 'code',
    scope: def.scope,
    state,
  });
  const authorize = cfg.fake
    ? `${cfg.publicUrl.replace(/\/$/, '')}/api/auth/oauth/fake/authorize`
    : def.authorize;
  return { url: `${authorize}?${q}&provider=${provider}`, state };
}

/**
 * Retour du fournisseur : échange du code, lecture du compte, puis liaison (mode `link`) ou
 * connexion (mode `login`, compte déjà lié). Renvoie le joueur à connecter le cas échéant.
 */
export async function finishOAuth(
  db: Db,
  cfg: OAuthConfig,
  provider: OAuthProvider,
  code: string,
  state: string,
  /** État posé dans le cookie du navigateur qui a lancé la demande, et joueur connecté. */
  browser: { state: string | undefined; userId: number | null },
  now: Date,
  settings: Settings,
): Promise<{ mode: 'link' | 'login' | 'prereg'; userId: number }> {
  const { clientId, clientSecret } = credentialsOf(cfg, provider);
  // État à usage unique : effacé tout de suite, rejoué = refusé.
  const [st] = await db
    .delete(oauthStates)
    .where(and(eq(oauthStates.state, state), eq(oauthStates.provider, provider)))
    .returning();
  if (!st || st.expiresAt < now) throw new ApiError(400, 'oauth_state');
  // Anti-CSRF : le retour doit arriver dans le navigateur qui a lancé la demande, et une
  // liaison au compte qui l'a demandée (sinon on lierait le Discord d'un autre, ou l'inverse).
  if (browser.state !== state) throw new ApiError(400, 'oauth_state');
  if (st.mode === 'link' && browser.userId !== st.userId) throw new ApiError(400, 'oauth_state');
  const fetcher = cfg.fetch ?? fetch;
  const res = await fetcher(PROVIDERS[provider].token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUrl(cfg, provider),
    }).toString(),
  });
  if (!res.ok) throw new ApiError(502, 'oauth_failed');
  const { access_token: accessToken } = (await res.json()) as { access_token?: string };
  if (!accessToken) throw new ApiError(502, 'oauth_failed');
  const account = await PROVIDERS[provider].me(fetcher, accessToken, clientId);

  if (st.mode === 'prereg') {
    // Discord en option de la pré-inscription : récompenses données au compte qui le liera.
    await db.execute(sql`
      update preregistrations set discord_id = ${account.id}, discord_username = ${account.username}
      where id = ${st.preregId}
    `);
    return { mode: 'prereg', userId: 0 };
  }
  if (st.mode === 'login') {
    const userId =
      provider === 'discord'
        ? await userForDiscord(db, account.id)
        : await userForTwitch(db, account.id);
    if (!userId) throw new ApiError(404, 'oauth_not_linked');
    // Pseudo du fournisseur à jour à chaque connexion.
    if (provider === 'discord') {
      await db
        .update(discordAccounts)
        .set({ username: account.username })
        .where(eq(discordAccounts.discordId, account.id));
    } else {
      await db
        .update(twitchLinks)
        .set({ username: account.username })
        .where(eq(twitchLinks.twitchId, account.id));
    }
    return { mode: 'login', userId };
  }
  const userId = st.userId!;
  if (provider === 'discord') await linkDiscord(db, settings, userId, account, now);
  else await linkTwitch(db, settings, userId, account, now);
  return { mode: 'link', userId };
}

export async function linksOf(db: Db, cfg: OAuthConfig, userId: number) {
  const [d] = await db
    .select({ username: discordAccounts.username, linkedAt: discordLinks.linkedAt })
    .from(discordLinks)
    .innerJoin(discordAccounts, eq(discordAccounts.discordId, discordLinks.discordId))
    .where(eq(discordLinks.userId, userId));
  const [t] = await db
    .select({ username: twitchLinks.username, linkedAt: twitchLinks.linkedAt })
    .from(twitchLinks)
    .where(eq(twitchLinks.userId, userId));
  const rows = { discord: d, twitch: t };
  return OAUTH_PROVIDERS.filter((p) => cfg.credentials[p] || rows[p]).map((p) => ({
    provider: p,
    available: !!cfg.credentials[p],
    username: rows[p]?.username ?? null,
    linkedAt: rows[p]?.linkedAt ?? null,
  }));
}

export async function unlink(db: Db, userId: number, provider: OAuthProvider, now: Date) {
  return provider === 'discord' ? unlinkDiscord(db, userId, now) : unlinkTwitch(db, userId, now);
}
