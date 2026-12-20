# Site public de pixpedia.fr (20/12/2026)

## Pourquoi

AdSense a refusé pixpedia.fr le 20/12/2026 : « Contenu à faible valeur informative ». Le domaine
n'avait qu'une page, dont le HTML était vide sans JavaScript, et tout le reste partait vers
l'application `play.`, derrière un compte.

## Ce qui est publié

Pages statiques, sans JavaScript, au style de la page d'accueil : guide (10 articles), FAQ, à propos,
contact, partenaires et pages légales. La page d'accueil est pré-rendue, puis hydratée.

- Contenu : `apps/web/src/site/pages/*.tsx`, liste `src/site/pages.ts`.
- Rendu : `src/site/entry-server.tsx`, écrit par `scripts/prerender.mjs` à la fin de `pnpm build`
  (`dist/site/…`, `dist/landing.html`, `dist/sitemap.xml`).
- Les chiffres viennent de `packages/shared` : un réglage du code met les pages à jour au build. **Un
  réglage changé en base (`economy_config`) ne les change pas** : relire le guide dans ce cas.
- `src/site/data/hall-of-fame.json` et `RELEVE` (`guide-bases.tsx`) sont un relevé daté du
  20/12/2026 de l'API publique ; mettre à jour les deux ensemble, avec la date.
- Pages légales : mêmes composants que le jeu (`src/pages/Legal.tsx`).

## Règles

- Nouvelle page : une entrée dans `PAGES`. Si son premier segment est nouveau, l'ajouter à la liste
  des trois fichiers NGINX (`deploy/nginx.web.conf`, `deploy/nginx/pixpedia.fr*.conf`) : testé.
- Texte écrit et relu, vrai et vérifiable. **Jamais de pages générées en masse** (une par jeu du
  catalogue) : c'est ce que Google classe en contenu automatique sans valeur ajoutée.
- Aucune annonce sur une page sans contenu éditorial (connexion, erreur, chargement, contact).
- **Nouveautés** (`src/site/pages/nouveautes.tsx`) : une entrée datée à chaque mise en ligne visible des
  joueurs, jamais une fonction dont le drapeau est fermé. C'est la preuve de suivi qu'attend AdSense.
- Quand une règle du jeu change, relire aussi `docs/aide/*.md` et les répliques de Pix.
