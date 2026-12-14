# Landing pixpedia.fr : direction « Le Classeur » (14/12)

Spec et plan de la refonte de la direction artistique de la page d'accueil (`apps/web/landing.html`,
`apps/web/src/landing/`). Direction choisie le 14/12 parmi trois (Classeur, Rayon, Notice).

## Objectif

La page ne doit plus ressembler à un gabarit généré : elle reprend les objets du collectionneur (classeur à
pochettes, intercalaires, étiquettes Dymo, feuille Seyès, inventaire au Bic). Les vraies cartes du catalogue
restent la vedette. Textes gardés (tutoiement), faits intouchables : date de la S1, près de 200 000 jeux, IGDB,
gratuit.

## Système

Palette « noir mat » (14/12, choix de l'utilisateur après la première mise en ligne en vert cuir) : couverture
noire, pages anthracite, feuilles de papier blanches, couleurs des camps de la S1 en accents.

| Jeton           | Valeur  | Rôle                                                           |
| --------------- | ------- | -------------------------------------------------------------- |
| `--cuir`        | #17181B | couverture du classeur (fond de page)                          |
| `--carton`      | #26292F | pages du classeur                                              |
| `--encre`       | #EEF0F3 | texte imprimé sur les pages (12,8:1)                           |
| `--main-claire` | #A9C1FF | écriture à la main sur les pages (8,2:1)                       |
| `--graphite`    | #23272E | texte imprimé sur papier blanc                                 |
| `--bic`         | #1C3F94 | écriture à la main sur papier (Seyès, fiches, inventaire)      |
| `--dymo`        | #C41E2A | ruban Dymo des titres et des actions (blanc dessus : 5,9:1)    |
| `--camp-*`      | 5 tons  | camps de la S1 : rubans du titre, onglets, intercalaires       |
| `--pastille`    | #FFD84D | gommette (focus, « ta place »)                                 |

- Polices (OFL, woff2 latin, `src/landing/fonts/`) : **Archivo** variable (largeur 62–100, graisse 400–800 :
  rubans Dymo condensés et texte courant), **Shantell Sans** (écriture à la main : notes, inventaire, « ta place »).
  Les cartes gardent leurs polices (Cinzel, Alegreya Sans, Silkscreen), déclarées aussi en local ; le
  navigateur ne les charge que si une carte s'affiche. Plus aucun appel à fonts.googleapis.com.
- Capitales uniquement sur les rubans Dymo (l'objet réel n'en a pas d'autres) ; ailleurs, casse normale.
- Un seul moment animé au chargement (les cartes glissent dans leurs pochettes) ; une interaction signature
  (sortir une carte de sa pochette). `prefers-reduced-motion` : rien ne bouge.

## Sections

```
cuir ──────────────────────────────────────────────────────────────
 [logo]            onglets : Saison 1 | Questions | Discord   [Se connecter]
 ┌ page de garde ─────────┐ ○ ┌ page à 9 pochettes ──────┐
 │ [CHAQUE CARTE]  (Dymo) │ ○ │ [c][c][c]                │   hero : classeur ouvert,
 │ [EST UN VRAI ]         │ ○ │ [c][c][c]                │   anneaux au milieu
 │ [JEU VIDÉO.  ]         │ ○ │ [c][c][ ta place ]       │   (une colonne en mobile)
 │ texte, note bêta       │   └──────────────────────────┘
 └────────────────────────┘
 Raretés : de la carte en vrac (Starter) à la coque gradée (Hall of Fame), une vraie carte chacune
 Comment on joue : feuille Seyès, notes au Bic (pas de grille 3 colonnes)
 Saison 1 : page + 5 onglets d'intercalaire aux couleurs des camps, compte à rebours en Dymo
 Derniers Hall of Fame : feuille d'inventaire lignée
 Questions : fiches dans la pochette du dos (<details>)
 Pied : mentions légales, confidentialité, CGU, Discord
```

- Pré-inscrits : affichés seulement à partir de `PREREG_DISPLAY_MIN` (50, shared `landing.ts`, testé).
- Pochettes : place réservée (ratio 240/336) avant l'arrivée des cartes, donc pas de décalage (CLS).
- Raretés chargées quand la section approche de l'écran ; images des cartes déjà en `loading="lazy"` (composant).

## Limites

- **Jamais** : modifier `src/card/*` (partagé avec le jeu), secrets en dur, Google Fonts, nouvelle dépendance.
- **Demander** : suppression de fichiers existants, push, déploiement, NGINX.
- **Toujours** : `pnpm typecheck`, `pnpm lint`, `pnpm test` avant commit ; commits en français.

## Critères de réussite

- `pnpm --filter web build` OK, aucune erreur console sur la landing.
- Lighthouse mobile : perf ≥ avant (85), a11y ≥ 96, SEO ≥ 92, CLS < 0,1.
- Rendu vérifié à 360, 768 et 1440 px ; focus visible ; ordre de tabulation = ordre de lecture.
- Balises SEO et Open Graph inchangées ; liens légaux présents dans le pied.

## Plan

1. Shared : `PREREG_DISPLAY_MIN` + `showPreregCount` avec test.
2. Polices locales (`fonts.css`), jetons (`tokens.css`), `landing.html` (preload, plus de Google Fonts).
3. Données (`data.ts` : appels API, largeur mesurée, visibilité) et hero (classeur, pochettes, signature).
4. Raretés, Comment on joue, Saison 1 + compte à rebours, inventaire, questions, pied.
5. Vérifications : build, lint, captures 360/768/1440, Lighthouse avant/après, revue du diff.
