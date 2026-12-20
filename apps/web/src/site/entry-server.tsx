import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { Landing } from '../landing/Landing';
import { Layout } from './Layout';
import { nextArticles, PAGES } from './pages';
import type { SitePage } from './types';

/** Rendu au build des pages publiques de pixpedia.fr (`scripts/prerender.mjs`). */
export const ORIGIN = 'https://pixpedia.fr';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function head(page: SitePage): string {
  const url = ORIGIN + page.path;
  const tags = [
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}" />`,
  ];
  if (page.noindex) return [...tags, '<meta name="robots" content="noindex" />'].join('\n    ');
  tags.push(
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="${page.article ? 'article' : 'website'}" />`,
    '<meta property="og:site_name" content="Pixpedia" />',
    `<meta property="og:title" content="${esc(page.title)}" />`,
    `<meta property="og:description" content="${esc(page.description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${ORIGIN}/og-image.png" />`,
    '<meta property="og:locale" content="fr_FR" />',
    '<meta name="twitter:card" content="summary_large_image" />',
  );
  if (page.article) {
    const data = {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: page.heading,
      description: page.description,
      inLanguage: 'fr',
      dateModified: page.updated,
      mainEntityOfPage: url,
      author: { '@type': 'Organization', name: 'Studio Alex²', url: `${ORIGIN}/a-propos` },
    };
    const json = JSON.stringify(data).replace(/</g, '\\u003c');
    tags.push(`<script type="application/ld+json">${json}</script>`);
  }
  return tags.join('\n    ');
}

export function renderPages(): { path: string; head: string; body: string }[] {
  return PAGES.map((page) => ({
    path: page.path,
    head: head(page),
    body: renderToStaticMarkup(
      <StaticRouter location={page.path}>
        <Layout page={page} next={nextArticles(page)}>
          {page.body()}
        </Layout>
      </StaticRouter>,
    ),
  }));
}

/** Premier état de la page d'accueil, repris tel quel par `hydrateRoot`. */
export const renderLanding = () => renderToString(<Landing />);

export function renderSitemap(landingUpdated: string): string {
  const urls = [
    { loc: `${ORIGIN}/`, lastmod: landingUpdated },
    ...PAGES.filter((p) => !p.noindex).map((p) => ({ loc: ORIGIN + p.path, lastmod: p.updated })),
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${u.lastmod}</lastmod></url>`),
    '</urlset>',
    '',
  ].join('\n');
}
