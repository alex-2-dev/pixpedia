import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Garde du chantier B : seuls le paiement (webhook) et la boutique d'Octets modifient le solde
 * d'Octets ou écrivent des Octets au journal. Toute autre écriture (pack, échange, marché,
 * conversion…) fait échouer ce test : il doit échouer si c'est possible.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DIRS = ['apps/api/src', 'apps/worker/src', 'apps/discord-bot/src', 'packages/db/src'];
const ALLOWED = new Set([
  'apps/api/src/services/payments.ts',
  'apps/api/src/services/octets-shop.ts',
]);
const WRITES = [
  /octets\s*:\s*sql`/, // .set({ octets: sql`…` })
  /set\s+octets\s*=/i, // update users set octets = …
  /currency\s*:\s*'octets'/, // currency_ledger.values({ currency: 'octets' })
  /'octets'\s*,\s*-?\$?\{?/, // insert … values (…, 'octets', …)
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    return p.endsWith('.ts') && !/\.test\.ts$/.test(p) ? [p] : [];
  });
}

describe('Octets : aucune autre écriture que le paiement et la boutique', () => {
  it('seuls services/payments.ts et services/octets-shop.ts écrivent des Octets', () => {
    const offenders: string[] = [];
    for (const dir of DIRS) {
      for (const f of files(join(ROOT, dir))) {
        const rel = relative(ROOT, f);
        if (ALLOWED.has(rel)) continue;
        const text = readFileSync(f, 'utf8');
        if (WRITES.some((re) => re.test(text))) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('le garde voit bien une écriture interdite', () => {
    expect(WRITES.some((re) => re.test('.set({ octets: sql`${users.octets} + 1` })'))).toBe(true);
    expect(WRITES.some((re) => re.test("{ currency: 'octets', delta: 5 }"))).toBe(true);
  });
});
