import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createDb } from '../packages/db/src/index';
import { ADMIN_URL, staffSession } from './staff';

/**
 * Pré-inscription (retours D1) : page publique (compteur, paliers, formulaire), lien de
 * confirmation (Discord en option), désinscription en un clic, onglet du dashboard. Mobile et
 * desktop. Données de test effacées à la fin.
 */
process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
const { pool } = createDb(process.env.DATABASE_URL);
const emails: string[] = [];
const users: number[] = [];
test.afterAll(async () => {
  await pool.query(`delete from preregistrations where email = any($1)`, [emails]);
  if (users.length) await pool.query(`delete from users where id = any($1::int[])`, [users]);
  await pool.end();
});
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

for (const vp of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`pré-inscription (${vp.name}) : formulaire, confirmation, désinscription`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    await page.setExtraHTTPHeaders({
      'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.75.${Math.floor(Math.random() * 250)}`,
    });
    const id = randomUUID().slice(0, 6);
    const email = `pre_${id}@example.fr`;
    emails.push(email);
    await page.goto('/preinscription?src=discord');
    await expect(page.getByTestId('prereg-counter')).toContainText('pré-inscrit');
    await page.getByTestId('prereg').getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel(/Pseudo souhaité/).fill(`Pre_${id}`);
    await page.getByTestId('prereg').getByRole('checkbox').check();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `captures/prereg-${vp.name}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Me pré-inscrire' }).click();
    await expect(page.getByTestId('prereg-done')).toBeVisible();

    // Lien de l'email (jeton connu, posé pour le test).
    const confirm = `confirmer-${id}-${randomUUID()}`;
    const stop = `stop-${id}-${randomUUID()}`;
    await pool.query(
      `update preregistrations set confirm_token_hash = $2, unsubscribe_token_hash = $3 where email = $1`,
      [email, sha(confirm), sha(stop)],
    );
    await page.goto(`/preinscription/confirmer?jeton=${confirm}`);
    await expect(page.getByTestId('prereg-confirmed')).toContainText(`Pre_${id}`);
    await expect(page.getByRole('link', { name: 'Lier mon Discord' })).toHaveAttribute(
      'href',
      /mode=prereg/,
    );
    await page.screenshot({ path: `captures/prereg-confirmed-${vp.name}.png`, fullPage: true });
    const { rows } = await pool.query(
      `select source, confirmed_at is not null as confirmed from preregistrations where email = $1`,
      [email],
    );
    expect(rows).toEqual([{ source: 'discord', confirmed: true }]);
    await page.goto(`/preinscription/desinscription?jeton=${stop}`);
    await expect(page.getByTestId('prereg-unsubscribed')).toContainText('effacés');
    expect(
      (await pool.query(`select 1 from preregistrations where email = $1`, [email])).rows,
    ).toHaveLength(0);
  });
}

test('dashboard : onglet Pré-inscriptions', async ({ page }) => {
  const id = randomUUID().slice(0, 6);
  const email = `dash_${id}@example.fr`;
  emails.push(email);
  await pool.query(
    `insert into preregistrations (email, username, source, consent_at, confirmed_at, unsubscribe_token_hash)
     values ($1, $2, 'twitch', now(), now(), 'x')`,
    [email, `Dash_${id}`],
  );
  const res = await page.request.post('/api/auth/register', {
    headers: { 'cf-connecting-ip': `10.9.76.${Math.floor(Math.random() * 250)}` },
    data: {
      username: `adm_${id}`,
      email: `adm_${id}@example.fr`,
      password: 'motdepasse-solide-42',
      countryCode: 'FR',
      ageConfirmed: true,
      termsAccepted: true,
    },
  });
  const userId = (await res.json()).user.id as number;
  users.push(userId);
  await pool.query(`update users set role = 'admin' where id = $1`, [userId]);
  await staffSession(pool, page.context(), userId);
  await page.goto(`${ADMIN_URL}beta`);
  await page.getByRole('button', { name: 'Pré-inscriptions' }).click();
  await expect(page.getByTestId('preregistrations')).toContainText('Twitch');
  await expect(page.getByTestId('prereg-list')).toContainText(`Dash_${id}`);
  await page.screenshot({ path: 'captures/admin-preregistrations.png', fullPage: true });
});
