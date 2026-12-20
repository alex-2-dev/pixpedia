# Plan — Bêta séparée du jeu (13/12/2026)

> **État (13/12)** : étapes 1 à 5 et 7 faites ; étape 6 (NGINX) prête dans `deploy/nginx/*.apres-s1.*`, à appliquer
> après le lancement de la S1 (20/12 19 h), avec l'accord d'Alexis.

> À valider par Alexis avant tout code. Rien n'est construit tant que ce plan n'est pas accepté.

## 1. Ce qu'on veut

- **Un seul jeu pour les joueurs**, sur `play.pixpedia.fr`, avec la version **stable**.
- **Une bêta** sur `beta.pixpedia.fr`, réservée aux **testeurs choisis**, qui tourne avec la version **en avance**
  du code (nouvelles saisons, nouvelles fonctionnalités).
- Les testeurs y retrouvent **leur vrai compte** (cartes, éclats, saison en cours), copié depuis le jeu.
- Ce qui est **propre à la bêta** (par exemple la S2 en test) est **gardé à part**, n'apparaît jamais sur le jeu, et ne
  donne **aucune avance** quand la fonctionnalité sort sur le jeu.
- **Synchro dans un seul sens** : jeu → bêta, chaque nuit. Jamais bêta → jeu.

## 2. Vue d'ensemble

```
                 chaque nuit (5 h 30), sens unique
   ┌──────────────────────┐   copie des comptes   ┌──────────────────────────┐
   │  JEU (prod)          │ ───────────────────▶ │  BÊTA                    │
   │  play.pixpedia.fr    │                       │  beta.pixpedia.fr        │
   │  code stable         │                       │  code en avance          │
   │  base pixpedia       │                       │  base pixpedia_beta      │
   │  Stripe test → réel  │                       │  Stripe test à vie       │
   │  bot, emails : oui   │                       │  bot, emails : jamais    │
   └──────────────────────┘                       └──────────────────────────┘
            ▲                                         données « bêta » gardées
            │ dashboard unique (admin.pixpedia.fr)    à chaque synchro
            └── choix des testeurs, saisons à ouvrir en bêta
```

## 3. Les briques

### 3.1 Pile Docker de la bêta

- Nouveau fichier `docker-compose.beta.yml`, projet `pixpedia-beta` : `db` (Postgres à part), `migrate`, `api`,
  `worker`, `web`. **Pas** de bot Discord ni de renderer.
- Secrets dans `.env.beta` : clés Stripe **de test** (jamais `sk_live`/`rk_live`, refus au démarrage), `SMTP_*`
  absents (aucun email), webhooks du bot coupés, OAuth Discord/Twitch coupé.
- Mémoire estimée : ~400 Mo (la prod en prend ~600 Mo ; 7 Go disponibles sur le serveur).
- Nouvelle variable `PIXPEDIA_ENV=beta`, lue par l'API, le worker et le front (bandeau « BÊTA », couleur à part).

### 3.2 Cookie de session (piège à éviter)

Aujourd'hui le cookie `pixpedia_session` est posé sur tout `pixpedia.fr`. Si la bêta l'utilisait aussi, se
connecter sur la bêta **déconnecterait le joueur du jeu**. La bêta aura donc :

- son propre cookie `pixpedia_beta_session`,
- limité à `beta.pixpedia.fr` (pas de `COOKIE_DOMAIN`).

### 3.3 Accès réservé aux testeurs

- Nouvelle colonne `users.beta_tester` (dans la base du **jeu**, copiée chaque nuit).
- Case « Bêta-testeur » sur la fiche joueur du dashboard.
- **Décision du 20/12** (remplace celle du 13/12, « tout le monde est testeur ») : seuls les joueurs cochés au
  dashboard et les admins entrent. La synchro copie la case telle quelle : un changement compte dès la nuit suivante.
- Sur la bêta : connexion refusée aux non-testeurs (sauf admins), avec un message qui renvoie vers `play.pixpedia.fr`.
  Inscription fermée sur la bêta.

### 3.4 Synchro de nuit (le cœur du système)

Un script `deploy/beta-sync.sh` (minuterie systemd, 5 h 30, après la sauvegarde de 5 h) :

1. Arrête l'API et le worker de la bêta (coupure d'environ 1 à 2 minutes, la nuit).
2. Copie la base du jeu dans une base neuve `pixpedia_beta_next` (à partir d'un `pg_dump`, **lecture seule** sur le
   jeu).
3. Applique les migrations du **code de la bêta** (la bêta peut avoir des tables en plus).
4. Recopie depuis l'ancienne base bêta **les données propres à la bêta** (liste fermée `BETA_OWNED`, voir 3.5).
5. Remplace l'ancienne base bêta par la nouvelle, puis redémarre la bêta.
6. En cas d'erreur à n'importe quelle étape : l'ancienne base bêta est gardée telle quelle, alerte aux admins.

La base du jeu n'est **jamais modifiée** par ce script.

### 3.5 Données propres à la bêta (`BETA_OWNED`)

- Les **saisons ouvertes en bêta** et tout ce qui en dépend : cartes de saison obtenues, passe, XP, jetons, missions,
  albums, classement de la saison bêta.
- Les **fonctionnalités en test** qui ont leurs propres tables.
- Le **choix de saison** de chaque testeur.

Garde-fou : un test vérifie que **chacune des 149 tables** est classée « copiée du jeu » ou « propre à la bêta »
(comme `BETA_RESET_TABLES` pour la remise à zéro). Une nouvelle table non classée fait échouer les tests.

Tout le reste (cartes classiques, éclats, coins, Octets, amis, clans…) est **remplacé chaque nuit** par la version du
jeu. Un testeur qui dépense ses éclats en bêta les retrouve donc le lendemain : la bêta ne peut rien lui faire perdre.

### 3.6 Saisons en bêta

- Une saison se prépare dans le planificateur du dashboard, comme aujourd'hui.
- Nouveau bouton **« Ouvrir en bêta »** : la saison devient jouable sur la bêta tout de suite, même si sa date de
  sortie sur le jeu est plus tard.
- Sur la bêta, la progression est rangée sous une **copie de test** de la saison (« S2 bêta ») : même contenu, mais
  progression à part. Quand la S2 sort sur le jeu, la vraie S2 démarre à zéro pour tout le monde ; l'album
  « S2 bêta » reste visible sur la bêta seulement.
- **Sélecteur de saison** sur la bêta : le testeur choisit la saison qu'il joue (saison en cours du jeu, ou saison en
  test). C'est le plus gros changement de code : aujourd'hui le jeu ne connaît qu'**une** saison courante, il faudra
  la choisir par joueur sur la bêta (et seulement sur la bêta).

### 3.7 Déploiements : bêta d'abord, jeu ensuite

- `pnpm deploy:beta` : déploie la version actuelle du code sur la bêta.
- `pnpm deploy:prod` : ne déploie qu'une version **déjà passée par la bêta** (le script le vérifie), construite depuis
  une copie propre du dépôt, pour que la bêta puisse avoir de l'avance sans gêner le jeu.
- Les migrations restent **additives** : la bêta en avance ne casse jamais la copie du jeu.

### 3.8 NGINX

- Séparer le bloc actuel `beta.pixpedia.fr` + `play.pixpedia.fr` : `beta.` pointe vers la pile bêta, `play.` reste
  sur le jeu.
- Retirer la redirection automatique `beta.` → `play.` prévue au lancement de la S1 (`LaunchGate`).
- **Aucun changement DNS** (les deux noms existent déjà chez Cloudflare).

### 3.9 Ce que la bêta ne fera jamais

- Pas de vrai paiement (Stripe test à vie, refus des clés réelles).
- Pas d'email, pas de message Discord, pas de notification aux non-testeurs.
- Pas d'écriture dans la base du jeu.
- Jobs du worker coupés sur la bêta : `igdb-sync`, `discord-drops`, `bot-webhooks`, `translate`,
  `preregistration-purge`, `admin-requests` (les cartes et traductions arrivent par la synchro).

## 4. Étapes (une à la fois, avec ta validation)

| #   | Étape           | Contenu                                                                                                   | Touche la prod ?     |
| --- | --------------- | --------------------------------------------------------------------------------------------------------- | -------------------- |
| 1   | Pile bêta       | `docker-compose.beta.yml`, `.env.beta`, cookie à part, bandeau BÊTA, jobs coupés                          | Non                  |
| 2   | Testeurs        | `users.beta_tester`, case au dashboard, refus des non-testeurs sur la bêta                                | Migration additive   |
| 3   | Synchro         | `beta-sync.sh`, classement des 149 tables, test, minuterie                                                | Lecture seule du jeu |
| 4   | Saisons en bêta | « Ouvrir en bêta », copie de test, sélecteur de saison                                                    | Migration additive   |
| 5   | Déploiements    | `deploy:beta`, `deploy:prod` qui exige le passage en bêta                                                 | Non                  |
| 6   | Mise en service | NGINX (avec ton accord), première synchro, tests e2e, captures mobile et desktop                          | **Oui** (NGINX)      |
| 7   | Docs            | `CLAUDE.md`, `docs/decisions.md`, `docs/roadmap.md`, politique de confidentialité (copie de test interne) | Non                  |

## 5. Risques et parades

| Risque                                        | Parade                                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Connexion bêta qui déconnecte du jeu          | Cookie à part, limité à `beta.` (3.2)                                                                     |
| Une donnée de la bêta qui remonte dans le jeu | Synchro en sens unique, la bêta n'a aucun accès à la base du jeu                                          |
| Une table oubliée dans le classement          | Test qui échoue si une table n'est pas classée (3.5)                                                      |
| Synchro qui plante la nuit                    | Ancienne base gardée, alerte aux admins                                                                   |
| Mémoire du serveur                            | ~400 Mo, mesurés après l'étape 1 ; bêta arrêtable à tout moment                                           |
| Données personnelles copiées                  | Même serveur, accès testeurs seulement, aucun email envoyé ; mention dans la politique de confidentialité |

## 6. Questions encore ouvertes

1. **Finir une saison précédente en bêta** : si un testeur joue la S1 (vraie saison) sur la bêta, sa progression
   S1 est remplacée chaque nuit par celle du jeu. Est-ce que « finir les saisons précédentes » veut dire :
   - (a) sur la bêta seulement, pour tester, sans que ça compte ;
   - (b) **sur le jeu aussi** : une vraie fonctionnalité pour tous les joueurs (rejouer une saison passée) ?
2. **Prix des packs de saison en bêta** : prix normal (les éclats reviennent à la synchro suivante) ou gratuits avec
   une limite par jour ?
3. **Heure de la synchro** : 5 h 30 te va ?
4. **Badge « Bêta-testeur »** décoratif sur le jeu : oui ou non ?
