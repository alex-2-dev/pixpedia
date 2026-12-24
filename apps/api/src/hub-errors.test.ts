/** F27 : erreurs vers le tableau de bord Alex². Données inventées, aucun réseau (fetch simulé). */
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@pixpedia/db';
import { buildApp } from './app';
import { createHubReporter, maskClientPath, pathOnly, sanitizeError, type HubReport } from './hub-errors';

const fakeDb = () => ({ execute: vi.fn(async () => ({ rows: [] })) }) as unknown as Db;
const SECRET = 'secret-invente-'.padEnd(40, 'x');

describe('envoi signé', () => {
  it('signature HMAC horodatée, chemin sans paramètres, rien sans secret, 30 par minute', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(null, { status: 200 }))) as unknown as typeof fetch;
    const report = createHubReporter({ secret: SECRET, url: 'http://hub.invalid/errors', fetch: f, now: () => 1_800_000_000_000 });
    expect(report({ source: 'serveur', message: 'Boom inventé', page: '/oauth/callback?code=abc' })).toBe(true);
    const { init } = calls[0]!;
    const body = init.body as string;
    expect(JSON.parse(body)).toMatchObject({ source: 'serveur', message: 'Boom inventé', page: '/oauth/callback' });
    const sig = (init.headers as Record<string, string>)['x-alex2-signature'];
    expect(sig).toBe(`t=1800000000,v1=${createHmac('sha256', SECRET).update(`1800000000.${body}`).digest('hex')}`);
    for (let i = 0; i < 40; i++) report({ source: 'navigateur', message: `n${i}` });
    expect(calls).toHaveLength(16);
    // Le navigateur a épuisé SON budget : le serveur a toujours le sien.
    for (let i = 0; i < 40; i++) report({ source: 'serveur', message: `x${i}` });
    expect(calls).toHaveLength(16 + 29);
    expect(createHubReporter({ secret: '', fetch: f })({ source: 'serveur', message: 'x' })).toBe(false);
    expect(pathOnly('/a#b')).toBe('/a');
  });
});

describe('nettoyage', () => {
  it('erreur SQL : libellé + code, jamais la requête ni ses paramètres ; pile sans en-tête', () => {
    const e = Object.assign(new Error('Failed query: select * from players where email = $1\nparams: jean.invente@example.com'), { cause: { code: '23505' } });
    const r = sanitizeError(e);
    expect(r.message).toBe('Erreur de base de données (code 23505)');
    expect(r.stack).not.toContain('jean');
    expect(r.stack).not.toContain('Failed query');
    expect(r.stack).toMatch(/^at /);
    expect(sanitizeError(new Error('échec pour jean.invente@example.com')).message).toBe('échec pour <courriel>');
    expect(sanitizeError('chaîne')).toEqual({ message: 'Rejet sans objet Error', stack: null });
  });
  it('page du navigateur : premier segment seulement', () => {
    expect(maskClientPath('/joueur/jean-invente?x=1')).toBe('/joueur/:…');
    expect(maskClientPath('/collection')).toBe('/collection');
    expect(maskClientPath('/jean.invente@example.com/x')).toBe('/:…/:…');
    expect(maskClientPath('/')).toBe('/');
  });
});

describe('routes', () => {
  it('POST /client-errors : seulement message, pile, chemin ; 400 sans message', async () => {
    const got: HubReport[] = [];
    const app = await buildApp({ db: fakeDb(), hubErrors: (r) => (got.push(r), true), csrf: false });
    const res = await app.inject({ method: 'POST', url: '/client-errors', headers: { 'user-agent': 'Firefox/131.0' }, payload: { message: 'TypeError inventée', stack: 'at x', page: '/carte/12?pseudo=jean', pseudo: 'jean', email: 'jean@example.com' } });
    expect(res.statusCode).toBe(204);
    expect(got).toEqual([{ source: 'navigateur', message: 'TypeError inventée', stack: 'at x', page: '/carte/:…', userAgent: 'Firefox/131.0' }]);
    expect((await app.inject({ method: 'POST', url: '/client-errors', payload: { stack: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/client-errors', payload: { message: 'x'.repeat(9000) } })).statusCode).toBe(413);
  });

  it('erreur 500 : envoyée avec la route déclarée, jamais l’adresse réelle', async () => {
    const got: HubReport[] = [];
    const app = await buildApp({ db: fakeDb(), hubErrors: (r) => (got.push(r), true), csrf: false });
    app.get('/essai-invente/:id', async () => {
      throw new Error('panne inventée');
    });
    expect((await app.inject('/essai-invente/42?token=abc')).statusCode).toBe(500);
    expect(got[0]).toMatchObject({ source: 'serveur', message: 'panne inventée', page: '/essai-invente/:id' });
    expect(got[0]!.stack ?? '').not.toContain('panne inventée');
  });
});
