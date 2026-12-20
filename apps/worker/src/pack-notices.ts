/**
 * Alertes de packs (20/12) : le calcul des packs et l'envoi sont dans l'API (mêmes règles que
 * l'ouverture), le planificateur l'appelle sur le réseau interne avec le jeton de service.
 */
export async function runPackNotices(env: NodeJS.ProcessEnv, fetcher: typeof fetch = fetch) {
  const token = env.DISCORD_BOT_TOKEN_INTERNAL;
  if (!token) return 'skipped' as const;
  const base = env.PIXPEDIA_API_URL || 'http://api:3014';
  const res = await fetcher(`${base}/internal/pack-notices/run`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`alertes de packs : HTTP ${res.status}`);
  return (await res.json()) as { players: number; devices: number; discord: number };
}
