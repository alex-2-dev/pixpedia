# Landing pixpedia.fr : direction « La table d'ouverture » (15/12)

Remplace « Le Classeur » (`landing-classeur.md`, abandonné le 15/12). Fichiers : `apps/web/landing.html`,
`apps/web/src/landing/`.

## Idée

Les cartes sont le spectacle, l'interface s'efface. Le hero ouvre un vrai pack standard : raretés tirées avec
les taux publiés (`GET /packs`), cartes prises dans le pool du pack (`GET /catalogue/sample`), distribuées face
cachée puis révélées une à une, la plus rare en dernier. C'est le **seul moment animé** de la page.

## Système

- Couleurs : jetons du jeu (`tokens.css` reprend `styles.css`) : fond `--ink` uni, surfaces `--stone`,
  texte `--parch` / `--ash`. **Une seule couleur d'accent, `--rune`, réservée aux actions** (boutons). Les
  couleurs de rareté (`RARITIES`) ne servent qu'à dire une rareté (pastilles, cartes).
- Polices auto-hébergées : **Archivo** seule pour la page (titres étroits 800, texte 400). **Silkscreen**
  réservée au logo, au nom du pack et au compte à rebours (jamais dans un tableau : illisible petite).
- Grille de 12 colonnes commune (`.grille`), texte aligné à gauche, bords francs, pas d'ombre floue, pas de
  coins arrondis. Boutons : tranche pleine en bas (`--rune-bas`), pas d'ombre.
- Pix deux fois, chacun avec un rôle : il traduit le taux du Hall of Fame (section Taux) et pousse au premier
  pack (appel final). Dessiné depuis ses grilles de shared (`PixFixe`), répliques `pix.landing.*`.

## Sections

```
Entête   logo · Raretés · Saison 1 (si date) · Discord        Se connecter [Me pré-inscrire | Jouer]
Hero     titre, précision, bouton, date S1   │  pack ouvert + 5 cartes en éventail
Taux     tableau par carte + Pix              │  texte (garantie PITY_THRESHOLD, finitions)
Raretés  texte, puis escalier de 6 cartes de plus en plus grandes (défile sur mobile)
Usages   titre │ liste en lignes : sets, échanges, duels, clans (lots ouverts seulement)
Saison   bandeau --stone, si preregistration.openedAt : camps, compte à rebours à la minute
Final    titre court + bouton │ Pix
Pied     logo, crédit IGDB │ Discord, mentions légales, CGU, confidentialité
```

## Règles

- Chaque phrase est vraie et vérifiable dans le code ou l'API ; pas de chiffre inventé.
- Jamais de modification de `src/card/*` : passer par `src/landing/Carte.tsx` (jaquette morte → illustration
  de secours du composant).
- Une requête par section au plus pour les cartes (`/catalogue/sample`) : jamais de `GET /catalogue` filtré
  par rareté depuis la landing (comptage de ~150 000 Starter sans index).
- Mode réduit : cartes révélées d'emblée, aucune transition. États : place réservée (`aria-busy`), message
  d'échec, lien « Aller au contenu ».
- NGINX pixpedia.fr : routes publiques en lecture `catalogue`, `catalogue/sample`, `drops/hof`,
  `preregistration/stats`, `packs`.

## Mesures (15/12, build local, Lighthouse 13 mobile)

Performance 97 (avant 91), accessibilité 100, bonnes pratiques 100 (avant 92), LCP 0,8 s, CLS 0,005,
TBT 190 ms (avant 380 ms). Un `label-content-name-mismatch` vient du composant carte (`src/card`), déjà présent
avant.
