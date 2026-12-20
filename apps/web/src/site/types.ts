import type { ReactNode } from 'react';

/** Une page publique de pixpedia.fr, rendue en HTML statique au build (`scripts/prerender.mjs`). */
export interface SitePage {
  /** Adresse sans barre finale, ex. `/guide/raretes`. Doit être servie par NGINX (voir la doc). */
  path: string;
  /** Titre de l'onglet et des résultats de recherche. */
  title: string;
  description: string;
  /** Titre affiché et résumé ; absents pour les pages légales, qui portent leur propre titre. */
  heading?: string;
  intro?: string;
  /** Date de dernière relecture (AAAA-MM-JJ), affichée et reprise dans le plan du site. */
  updated: string;
  /** Article du guide : signé, listé au sommaire. */
  article?: boolean;
  /** Hors du plan du site et des moteurs (page d'erreur). */
  noindex?: boolean;
  body: () => ReactNode;
}
