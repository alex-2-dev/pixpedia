# Feuille de route avant la bêta fermée

État d'avancement des lots. Spec de référence : `docs/spec.md` (v1.10). Décisions : `docs/decisions.md`.

**Statut global : prêt pour la bêta fermée (24/10), sous réserve de 3 actions à faire à la main :**

1. importer S1 et S2 dans le planificateur de prod (`seasons/*.json`), valider l'aperçu, deux validations d'admin → « prêtes » ;
2. recalculer les coûts de duel en prod : `sim:duel --apply-costs 0.9` (bornés à 6) ;
3. un parcours sur un vrai iPhone (l'e2e WebKit est vert).

Restent ensuite les retours de test n° 1, lots C (réglages validés) et D (contenu).

Chaque lot suit le même cycle : plan, validation, code, tests, récap. Un lot à la fois.

| Ordre    | Lot                        | Contenu                                                                                                                         | Taille | État         |
| -------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------ |
| 0        | Audit                      | Écarts entre le code et la spec, plan des lots, migrations                                                                      | —      | Fait (15/10) |
| 0 bis    | Socle                      | Feature flags, `economy_config`, horloge de Paris et `SEASON_TIME_SCALE`, job planifié, onglets mobile, email                   | M      | Fait (15/10) |
| 1        | Catalogue                  | Éditions (remakes), jeux connus, popularité IGDB, rareté corrigée, 6 familles, taux par carte                                   | L      | Fait (15/10) |
| 2        | Économie                   | `sim:economy`, barème, plafond, boutique limitée, forge, missions, 7 premiers jours                                             | L      | Fait (15/10) |
| 3a       | Moteur de saison           | Tables, packs de saison, set, jetons, protections, passe, Pixels, page Saison                                                   | XL     | Fait (15/10) |
| 3b       | Récompenses de saison      | Paliers, pack collection, classement, carte de saison numérotée, thème d'interface                                              | L      | Fait (16/10) |
| 3c       | Planificateur de saisons   | Frise, éditeur, liste de contrôle, bac à sable, factions, S0, S1 et S2 prêtes                                                   | XL     | Fait (16/10) |
| 4a       | Moteur de duel             | `packages/shared/duel`, bots, `sim:duel`                                                                                        | M      | Fait (16/10) |
| 4b       | Duel jouable               | WebSocket, decks, tutoriel, pack et Édition Combat, classement                                                                  | XL     | Fait (16/10) |
| 5        | Communauté                 | Discord et Twitch, profils, amis, fil d'activité, clans                                                                         | L      | Fait (17/10) |
| 6        | Échanges, succès, partage  | Échanges, succès, image du tirage, bandeau Hall of Fame en direct, sons                                                         | L      | Fait (17/10) |
| 7        | Événements                 | §18 et planificateur d'événements                                                                                               | XL     | Fait (18/10) |
| 8        | Parrainage                 | §22                                                                                                                             | S      | Fait (18/10) |
| 9        | Traduction FR              | §24                                                                                                                             | S      | Fait (18/10) |
| 9 bis    | Comptes liés (partie A)    | 5 comptes par Discord, sélecteur, règles anti-mules, Twitch, API interne du bot, webhooks, images, back-office                  | L      | Fait (19/10) |
| 9 ter    | Dashboard admin (partie B) | App `apps/admin` à part : TOTP, rôles, journal complet, joueurs, catalogue, économie, duel, Discord, bêta, stats, configuration | XL     | Fait (19/10) |
| 9 quater | Bot Discord (partie C)     | `/setup-serveur`, commandes, fil des drops, rappels, rôles, annonces                                                            | L      | Fait (19/10) |
| 10       | Prêt pour la bêta          | Accès, retours, tableau de bord, fiabilité, charge, e2e, remise à zéro de la bêta, gel de la série                              | L      | Fait (24/10) |

## Avant la monétisation (18/11)

| Ordre | Chantier                 | Contenu                                                                                        | État                                                                |
| ----- | ------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| A     | Taux de drop fiables     | Audit `audit:drops`, corrections, `pack_draw_log`, simulation 1 M, dashboard Taux de drop      | Fait et déployé (18/11)                                             |
| B     | Monnaie payante (Stripe) | Octets : paiement, webhook, plafonds, objets fixes, Paiements ; validation légale à faire      | Fait en mode test (27/11)                                           |
| C     | Publicités et abonnement | C1 pubs Google (TCF, mineurs, récompensée) ; C2 abonnement Pixpedia+ (4,99 €/mois)             | C1 fait (blocs de test) ; C2 fait en mode test (12/12), lots fermés |
| D     | Objets en Octets         | Avatars animés, cadres, fonds de profil, dos de carte, 6 tenues de Pix, création au dashboard  | Fait et déployé (12/12)                                             |
| E     | Bêta séparée             | Pile et base à part, synchro de nuit jeu → bêta, saisons en bêta, prod après la bêta seulement | Fait (13/12) ; NGINX après la S1 (20/12)                            |

## Hors de ce plan (volontairement)

Monétisation (coins, marché, passe VIP), boutiques partenaires (§19), chat de clan, ouverture à l'international. L'architecture les prévoit sans les coder.

## Critères de fin

- Tous les lots validés, tests verts.
- S0, S1 et S2 « prêtes » dans le planificateur ; enchaînement S0 → remise à zéro → S1 → S2 joué en accéléré sur une copie de la base, avec un événement de chaque type. _(16/10 : enchaînement joué par `pnpm sandbox` sans erreur ; restent la vraie remise à zéro, lot 10, et les événements, lot 7.)_
- Parcours complet d'un nouveau joueur sur iPhone.
- Ce fichier indique « prêt pour la bêta fermée ».
