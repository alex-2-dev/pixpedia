/**
 * Après `vite build` : écrit les pages publiques de pixpedia.fr en HTML statique (`dist/site/…`),
 * le contenu de la page d'accueil dans `dist/landing.html`, et le plan du site.
 * Un robot (recherche, AdSense) lit ainsi tout le texte sans exécuter de JavaScript.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const { renderLanding, renderPages, renderSitemap } = await import(
  pathToFileURL(join(root, 'node_modules/.cache/pixpedia-site/entry-server.js')).href
);

/** Remplace un repère présent une seule fois ; échoue plutôt que de publier une page vide. */
function fill(html, mark, value) {
  if (html.split(mark).length !== 2) throw new Error(`Repère introuvable ou en double : ${mark}`);
  return html.replace(mark, () => value);
}

const template = await readFile(join(dist, 'site.html'), 'utf8');
const pages = renderPages();
for (const page of pages) {
  const file = join(dist, 'site', page.path, 'index.html');
  await mkdir(dirname(file), { recursive: true });
  const html = fill(template, '<!--site-head-->', page.head);
  await writeFile(file, fill(html, '<!--site-body-->', page.body));
}
await rm(join(dist, 'site.html'));

const landing = join(dist, 'landing.html');
const html = await readFile(landing, 'utf8');
await writeFile(
  landing,
  fill(html, '<div id="landing"></div>', `<div id="landing">${renderLanding()}</div>`),
);
await writeFile(join(dist, 'sitemap.xml'), renderSitemap('2026-12-20'));
console.log(`Site public : ${pages.length} pages et la page d'accueil pré-rendues.`);
