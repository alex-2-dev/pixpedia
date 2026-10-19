import { createHash, randomBytes } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import type { Pool } from 'pg';

/** Dashboard admin en dev (app à part, partie B). */
export const ADMIN_URL = process.env.E2E_ADMIN_URL ?? 'http://localhost:5187/admin/';

/**
 * Session du dashboard déjà passée par la double authentification (le parcours complet est
 * testé dans admin.spec.ts) : cookie `pixpedia_admin` posé pour localhost (jeu et dashboard).
 */
export async function staffSession(pool: Pool, ctx: BrowserContext, userId: number) {
  const token = randomBytes(24).toString('base64url');
  await pool.query(
    `insert into admin_sessions (token_hash, user_id, expires_at, verified_at, reauth_at)
     values ($1, $2, now() + interval '8 hours', now(), now() + interval '8 hours')`,
    [createHash('sha256').update(token).digest('hex'), userId],
  );
  await ctx.addCookies([
    { name: 'pixpedia_admin', value: token, domain: 'localhost', path: '/', sameSite: 'Strict' },
  ]);
}

/**
 * Pages du dashboard testées avec une API simulée : session admin vérifiée et cloche vide.
 */
export async function mockStaff(page: Page, username = 'Modo') {
  await page.route('**/api/admin/auth/me', (route) =>
    route.fulfill({
      json: {
        id: 1,
        username,
        role: 'admin',
        verified: true,
        needsEnroll: false,
        expiresAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
        reauthUntil: null,
      },
    }),
  );
  await page.route('**/api/admin/alerts', (route) => route.fulfill({ json: { alerts: [] } }));
}
