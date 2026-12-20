import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderLanding, renderPages, renderSitemap } from './entry-server';
import { FAMILY_KEYS } from '@pixpedia/shared';
import hof from './data/hall-of-fame.json';
import { PAGES } from './pages';
import { NOUVEAUTES } from './pages/nouveautes';

/**
 * Pages publiques de pixpedia.fr : AdSense a refusé le site le 20/12/2026 (« contenu à faible
 * valeur informative ») parce qu'il n'avait qu'une page, vide sans JavaScript.
 */
const pages = renderPages();
const words = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
const main = (html: string) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const read = (path: string) =>
  readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

describe('pages publiques pré-rendues', () => {
  it('chaque page a un seul titre, une description et des métadonnées uniques', () => {
    for (const p of pages) expect(p.body.match(/<h1/g), p.path).toHaveLength(1);
    expect(new Set(PAGES.map((p) => p.title)).size).toBe(PAGES.length);
    expect(new Set(PAGES.map((p) => p.description)).size).toBe(PAGES.length);
  });

  it('les articles ont un vrai contenu dans le HTML', () => {
    for (const page of PAGES.filter((p) => p.article)) {
      const html = pages.find((p) => p.path === page.path)!.body;
      expect(words(main(html)), page.path).toBeGreaterThan(
        page.path.endsWith('lexique') ? 200 : 400,
      );
    }
    expect(words(renderLanding())).toBeGreaterThan(300);
  });

  it('aucune valeur manquante affichée', () => {
    for (const p of pages) expect(p.body, p.path).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('le relevé du Hall of Fame est complet et ses familles sont connues', () => {
    expect(hof).toHaveLength(210);
    for (const c of hof) expect(FAMILY_KEYS as readonly string[], c.name).toContain(c.family);
    const page = pages.find((p) => p.path === '/guide/hall-of-fame')!.body;
    expect(page).not.toContain('<td>0</td>');
    // Affirmation du texte : Zelda et Super Mario à égalité.
    const n = (prefix: string) => hof.filter((c) => c.name.startsWith(prefix)).length;
    expect(n('The Legend of Zelda')).toBe(n('Super Mario'));
  });

  it('exemple de duel : l’avantage de famille ne joue que dans un sens', () => {
    const page = pages.find((p) => p.path === '/guide/duel')!.body.replace(/<[^>]+>/g, '');
    expect(page).toContain('inflige 57 points. Rocket League répond avec 44');
  });

  it('les nouveautés vont de la plus récente à la plus ancienne, une par date', () => {
    const dates = NOUVEAUTES.map((n) => n.date);
    expect(dates).toEqual([...new Set(dates)].sort().reverse());
  });

  it('aucun lien interne mort', () => {
    const known = new Set(['/', ...PAGES.map((p) => p.path)]);
    const inGame = ['/reglages', '/achats', '/abonnement']; // redirigés vers play. par NGINX
    for (const html of [renderLanding(), ...pages.map((p) => p.body)]) {
      for (const [, href] of html.matchAll(/href="(\/[^"#]*)"/g)) {
        expect(known.has(href!) || inGame.includes(href!), href).toBe(true);
      }
    }
  });

  it('le plan du site liste toutes les pages, sauf la page d’erreur', () => {
    const xml = renderSitemap('2026-12-20');
    expect(xml.match(/<loc>/g)).toHaveLength(PAGES.length);
    expect(xml).not.toContain('/404');
  });

  it('NGINX sert chaque page, dans le conteneur et sur l’hôte', () => {
    for (const file of [
      'deploy/nginx.web.conf',
      'deploy/nginx/pixpedia.fr.conf',
      'deploy/nginx/pixpedia.fr.apres-s1.conf',
    ]) {
      const list =
        read(file)
          .match(/location ~ \^\/\((guide\|[^)]+)\)/)?.[1]
          ?.split('|') ?? [];
      for (const p of PAGES.filter((x) => !x.noindex)) {
        expect(list, `${file} ${p.path}`).toContain(p.path.split('/')[1]);
      }
    }
  });
});
