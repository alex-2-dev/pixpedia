# Audit Pixpedia — 12/12/2026

Audit du code, de la config Docker/NGINX et du schéma (lecture seule). **La base et les journaux de prod
n'ont pas été lus** (lecture refusée le 12/12) : l'état réel des saisons, des flags et les erreurs en
prod restent à vérifier.

> Correction de cadrage : la stack n'est pas PHP/MariaDB mais un monorepo pnpm TypeScript
> (Fastify, Drizzle, PostgreSQL 16, Vite/React, worker, bot discord.js), en prod sous
> `https://alex2-server.fr/pixpedia/` (`docker-compose.prod.yml`, `pnpm deploy:prod`).
> Beaucoup de points de la mission ont déjà été livrés le 06/12 (commits 6f13986 → 7e7cc54).

Légende : ✅ fait · 🟡 partiel · ❌ pas commencé. Effort en jours de dev (j).

---

## P0 — Fin de la S0 et lancement de la S1 CONSOLE WARS (20/12, 19 h)

Rappel du calendrier en prod (décision du 06/12) : S0 « PRESS START » fin des packs 19/12 19 h, fin
20/12 19 h ; S1 « CONSOLE WARS » 20/12 19 h → 21/03 (packs), en brouillon avec 328 cartes.

**Décision du 12/12 : pas de remise à zéro de la bêta avant la S1.** Or la S1 avait
`requiresBetaReset: true` : le job `season-lifecycle` ne l'aurait jamais lancée et aurait prolongé la
S0 d'une semaine. Corrigé dans `seasons/S1-console-wars.json` ; **en prod, décocher la case
« remise à zéro de la bêta » de la S1 dans le dashboard (onglet Saisons)**.

| Point | Statut | Existant | Manque / effort | Risques |
|---|---|---|---|---|
| Thème de fin de saison / thème S1 | 🟡 | `themes/console-wars.css`, `card/season-console-wars.tsx` (pack, Édition Saison, dos, carte de participation), aperçu `?apercu-theme=S1` | Contrôle visuel complet par toi (aperçu), textes de l'événement de clôture S0. 0,5 j | Il n'existe pas d'« événement de clôture » S0 dédié ; `S1-LANCEMENT` a été supprimé le 06/12 |
| Archivage des classements | ✅ | `computeSeasonAwards` (job `season-lifecycle`, à la fin des packs) → `season_awards` ; versement `pnpm worker:season awards S0 --grant` | — | Versement manuel, voir B2 sur l'ordre |
| Récompenses de fin | ✅ | `grantSeasonAwards` : titres, cosmétiques, Holo numérotée, packs collection | — | B2 |
| Rôles Discord (Top 100, Pionnier S1, Testeur S0) | ✅ (12/12) | shared `discord-roles.ts`, `bot-api.ts` | **B1** et **B3** à corriger. 0,5 j | Rôles retirés à tort après la remise à zéro |
| Passage à la saison suivante | ✅ | `runSeasonLifecycle` : S1 attend la remise à zéro, sinon S0 prolongée d'une semaine (alerte J−3) | — | Dépend de la remise à zéro manuelle |
| Plus de cartes dans la saison | ✅ (12/12) | `content-cli season-cards <code> <fichier.csv> [--replace] [--dry-run]`, format `igdb_id;rarete;faction;nom`, modèle `seasons/modele-cartes.csv` ; ou monter les `quotas` du générateur par faction | **S1 portée à 500 cartes le 12/12** (quotas, répartition, 5 packs par jour, anti-doublon renforcé : simulation dans `docs/decisions.md`). Reste à reporter en prod dans le dashboard | Une saison prête repasse en brouillon à chaque changement : re-valider après import |
| Don de cartes entre joueurs | ✅ (12/12) | `services/gifts.ts`, transfert commun `packages/db/src/card-transfer.ts`, depuis le profil, la fiche d'une carte en double (« Offrir un exemplaire ») ou par pseudo (`/dons/nouveau`), notification en jeu + MP Discord, limite du jour, ancienneté, comptes liés exclus, historique | — | Cartes liées, saison, forgées, Arène, verrouillées et dernier exemplaire refusées |
| Don de cartes par un admin | ✅ (12/12) | `adminGiftCards` : CLI `grant card`, dashboard → Dons de cartes (aperçu, confirmation, historique filtrable joueurs + équipe), motif obligatoire, liées par défaut, relance sans doublon, journal | Déploiement (migration 0076) | — |
| Commande bot staff de don | — | `/pix-staff` | **Écartée le 12/12** : la règle « le bot ne fait jamais d'action de jeu » est maintenue | Jeton interne du bot qui donne des cartes = surface d'attaque |

## P1 — Domaines et Stripe

| Point | Statut | Existant | Manque / effort | Risques |
|---|---|---|---|---|
| `pixpedia.fr` | ✅ 12/12 | 301 vers `play.` (`deploy/nginx/pixpedia.fr.conf`) | Bascule après ta validation | — |
| `play.pixpedia.fr` | ✅ 12/12 | Front à la racine, compte à rebours + pré-inscription jusqu'au lancement (`LaunchGate`, date `preregistration.openedAt`), puis le jeu ; session partagée `COOKIE_DOMAIN=pixpedia.fr` | Bascule ; régler `openedAt` dans le dashboard | Joueurs déconnectés une fois (changement de domaine) ; applis installées : service worker de transition qui renvoie vers `beta.` |
| `beta.pixpedia.fr` | ✅ 12/12 | Le jeu actuel (même pile, même base : pas de remise à zéro) ; après le lancement, le front renvoie vers `play.` | Bascule | — |
| `admin.pixpedia.fr` | ✅ 12/12 | Dashboard à la racine, Tailscale seulement (modèle `dash.alex2.fr`), `/admin/` et `/api/admin/` refusés sur les autres hôtes (NGINX de l'hôte et du conteneur) | DNS : A `admin` → 100.78.27.93 (DNS only) | — |
| SSL | ✅ 12/12 | Certificat Let's Encrypt `pixpedia.fr` + `*.pixpedia.fr` (certbot DNS-01, jeton limité à la zone, `/root/.secrets/certbot/cloudflare-pixpedia.ini`), renouvelé par `certbot-renew.timer` + rechargement NGINX ; zone en Complet (strict) | — | — |
| Stripe | 🟡 (test) | `services/payments.ts` (webhook signé, idempotent `stripe_events`, remboursements, contestations, désordre des événements), `services/stripe.ts`, pages `/octets`, `/achats`, `/cgv`, tests `payments.int.test.ts` + e2e. `FEATURE_PAYMENTS` fermé, **aucune clé Stripe dans `.env.prod`** | Checklist de passage en live (ci-dessous) ; validation juridique `docs/legal/monetisation.md` | Live = décision à toi |

### Enregistrements DNS (créés le 12/12 par toi)

| Type | Nom | Valeur | Proxy |
|---|---|---|---|
| A | `pixpedia.fr` | 86.206.213.245 | oui |
| A | `beta` | 86.206.213.245 | oui |
| A | `play` | 86.206.213.245 | oui |
| A | `admin` | **100.78.27.93** (IP Tailscale du serveur) | **non** (DNS only) |

SSL/TLS de la zone en « Full (strict) ». À déclarer aussi : retours OAuth `https://beta.pixpedia.fr/api/auth/oauth/discord/callback` et `…/twitch/callback` (portails Discord et Twitch). Webhook Stripe (test) : l'ancienne adresse `/pixpedia/api/stripe/webhook` reste relayée ; nouvelle adresse `https://beta.pixpedia.fr/api/stripe/webhook`.

### Checklist Stripe avant le live (rien n'est fait ici)

1. Validation de `docs/legal/monetisation.md` (Octets = objets fixes seulement, jamais d'aléatoire).
2. Compte Stripe activé (SIRET du GIE, IBAN), paiements limités à la France.
3. Clés live `STRIPE_SECRET_KEY` (clé restreinte) et `STRIPE_WEBHOOK_SECRET` dans `.env.prod` uniquement.
4. Endpoint webhook live sur l'URL définitive (`play.pixpedia.fr`) : `checkout.session.completed`, `charge.refunded`, `charge.dispute.*`.
5. Rejouer le test e2e `stripe-checkout.spec.ts` en mode test sur la prod (compte de test supprimé ensuite).
6. CGV publiées, remboursement testé de bout en bout, puis ouverture de `FEATURE_PAYMENTS`.

## P2 — Équilibrage et contenu

| Point | Statut | Existant | Manque | Risques |
|---|---|---|---|---|
| Plafond d'éclats du recyclage | ✅ | Clé `recycle.weeklyCap` (`economy_config`, défaut 1 200, relevé de 700 le 06/12, commit e37de35) | Rien, sauf si tu veux monter encore (voir plan) | Lancer `pnpm sim:economy` avant tout changement |
| Un événement tous les 15 jours | ✅ | Lot 7 : `events`, planificateur, job `event-lifecycle`, annonces par le bot ; calendrier `events/*.json` un vendredi sur deux jusqu'au 04/07/2027, importé en brouillon le 06/12 | Les 13 événements sont **en brouillon** : à valider et programmer dans le dashboard (toi, TOTP) | `FEATURE_EVENTS` fermé au 18/10 : à vérifier en prod |

## P3 — Plateforme d'échange

| Point | Statut | Existant | Manque |
|---|---|---|---|
| Souhaits / à échanger / croisement | ✅ | `/bourse`, `services/trade-board.ts`, `wishlist`, `user_cards.for_trade` | — |
| Propositions avec statut | ✅ | `trades` (lot 6) : en attente, accepté, refusé, annulé, expiré | — |
| Échange atomique | ✅ | `for update` sur les exemplaires, tout ou rien, `copies.ts` | — |
| Anti-abus | ✅ | Limites `trades`, pas avec soi-même, comptes liés, blocage, confirmation Boss+, journal | — |
| API REST + UI sobre | ✅ | `routes/trades.ts`, pages `Trades.tsx`, bourse | — |

---

## Bugs et points fragiles (par gravité)

### Élevé

- ~~**B1 — Le rôle Discord « Testeur S0 » disparaît après la remise à zéro.**~~ Sans objet depuis la
  décision du 12/12 (pas de remise à zéro). À reprendre si une remise à zéro revient un jour. `discordRoles` lit les
  saisons depuis `user_seasons.participant_number`, et `betaReset` vide toute la table `user_seasons`
  (S0 comprise), alors que la carte de testeur S0 est gardée (`user_cosmetics` `S0:seasonCard`).
  Correctif prévu alors : lire aussi les cosmétiques `<code>:seasonCard`.
- ~~**B2 — Les packs collection de la S0 sont perdus.**~~ Sans objet (pas de remise à zéro). Reste :
  vérifier le top 100 puis `pnpm worker:season awards S0 --grant` après le 19/12 19 h. `grantSeasonAwards` les ajoute dans
  `user_seasons` de la S0, que la remise à zéro supprime. Quel que soit l'ordre, ils disparaissent.
  À trancher : les verser en packs classiques, ou les retirer des récompenses S0. Ordre impératif du
  20/12 : `awards S0` vérifié → `--grant` → sauvegarde → `beta-reset`.

### Moyen

- ✅ **B3 — Rôle « Top 100 » calculé sur la saison en cours seulement.** Corrigé le 12/12 : le classement
  archivé (`season_awards`) de la dernière saison classée compte aussi (test `internal-discord.int.test.ts`). Le commentaire dit « dernière
  saison terminée ou en cours ». Juste après le lancement de la S1 (peu de joueurs), tout joueur
  classé est Top 100, et le Top 100 de la S0 perd son rôle. Correctif : `season_awards` de la dernière
  saison terminée (rang ≤ 100), plus le classement en cours seulement au-delà d'un minimum de joueurs.
- **B4 — `docs/spec.md` non commité est une version plus ancienne (v1.9) que celle de git (v1.10).**
  Les ajouts du 15/10 seraient perdus au prochain commit large. Ne pas l'ajouter : `git checkout -- docs/spec.md`
  après vérification par toi.

### Faible

- **B5 — Fichiers compose modifiés non commités** (healthcheck db 30 s, LibreTranslate 1 processus) :
  c'est la version en prod, à commiter pour qu'un déploiement depuis un worktree ne recrée pas la base.
- **B6 — `deploy.sh` construit depuis le dossier tel quel** (piège connu du 03/12) : tout le non commité
  part en prod.

### Vérifié sans problème

- Aucun secret dans git (`.env*` ignorés, seule une valeur factice `whsec_test_pixpedia` dans un test).
- Pas d'injection SQL repérée : requêtes en `sql` paramétré Drizzle ; le seul `sql.raw` (remise à zéro)
  utilise une liste de tables constante.
- Inventaire et monnaie : verrous `for update` dans dons, échanges, marché, recyclage.

### Non audité (à faire avec ton accord)

- Journaux d'erreurs de la prod (`docker logs` API/worker/bot) et état des tables : lecture refusée.
- Requêtes N+1 : pas de passe systématique faite.

---

## Avancement du 12/12 (commits)

| Commit | Contenu |
|---|---|
| 2dfd67d | S1 sans remise à zéro (fichier de saison) ; rôle Top 100 gardé après la fin d'une saison |
| b8d54cb | Dons de l'équipe : service commun, CLI, routes du dashboard, MP Discord, migration 0076 |
| c00082d | Dashboard : page Dons de cartes |
| 11d7c5c | Bouton « Offrir » sur la fiche, don par pseudo |
| fd0bf86, 1e2243e | Import CSV des cartes d'un set |

Rien n'est déployé : le déploiement attend ton accord (migration 0076, sauvegarde avant).
