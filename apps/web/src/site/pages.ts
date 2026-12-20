import { ARTICLES, aPropos, contact, faq, guide, introuvable } from './pages/general';
import { LEGAL_PAGES } from './pages/legal';
import { nouveautes } from './pages/nouveautes';
import type { SitePage } from './types';

export const PAGES: SitePage[] = [
  guide,
  ...ARTICLES,
  nouveautes,
  faq,
  aPropos,
  contact,
  ...LEGAL_PAGES,
  introuvable,
];

/** Les deux articles suivants du guide (en boucle). */
export function nextArticles(page: SitePage): SitePage[] {
  const i = ARTICLES.indexOf(page);
  if (i < 0) return [];
  return [1, 2].map((k) => ARTICLES[(i + k) % ARTICLES.length]!);
}
