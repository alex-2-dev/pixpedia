# Monétisation : points à faire valider avant toute vente réelle

État au 27/11/2026. Le code des Octets (chantier B) existe et fonctionne en **mode test Stripe**.
Le lot `FEATURE_PAYMENTS` est fermé, et aucune clé Stripe n'est dans `.env.prod`.
**Rien ne doit être ouvert aux joueurs avant que les points ci-dessous soient validés.**

Ce document est une liste de questions, pas un avis juridique.

## Ce qui est construit

| Sujet                       | Ce que fait le jeu                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Produit                     | Les Octets, monnaie du jeu, vendus en lots TTC : 100 Octets à 0,99 €, 520 à 4,99 €, 1 080 à 9,99 €, 2 200 à 19,99 €                                                                                                                         |
| Usage                       | Uniquement des objets **fixes** : tenues de Pix hors saison et titres. **Aucun pack**, rien d'aléatoire                                                                                                                                     |
| Interdits                   | Aucune conversion (euros, éclats, jetons, Pixels, coins), aucun transfert entre joueurs, aucun retrait. Le jeu l'impose à trois niveaux : la base de données (contrainte sur le journal), un test du code source et des tests d'intégration |
| Mineurs                     | Mois de naissance demandé avant le 1er achat. Entre 15 et 17 ans : case d'accord parental datée et plafond de 30 € par mois                                                                                                                 |
| Plafonds                    | 200 € par mois pour tous, rappel à partir de 50 €. Ils s'appliquent à tout le groupe de comptes liés (même Discord). Réglables dans le dashboard                                                                                            |
| Rétractation                | Case de renonciation expresse (art. L221-28, 13°) avant le paiement, datée. Rappel sur la page Stripe et dans l'email de confirmation                                                                                                       |
| Pays                        | France seulement : pays du compte, de l'adresse de facturation et de la carte. Sinon, remboursement automatique                                                                                                                             |
| Facturation                 | Reçu Stripe et facture Stripe numérotée à la suite, mention de TVA paramétrable (réglage `payments.vat`)                                                                                                                                    |
| Remboursement, contestation | Les Octets sont retirés. S'ils ont déjà été dépensés, le solde devient négatif et le compte est bloqué, avec une alerte au dashboard                                                                                                        |
| Données                     | Paiements et factures gardés 10 ans, même après la suppression du compte (le lien vers le compte est retiré). Page Confidentialité mise à jour                                                                                              |

## Points à faire valider

### 1. Régime JONUM (ANJ)

Le paiement n'achète jamais de hasard, et les objets achetés ne sont pas cessibles. Le montage reste-t-il hors du régime des jeux à objets numériques monétisables (loi SREN, art. 40 et 41, décret n° 2026-60) ?

Points à préciser auprès de l'ANJ (formulaire `anj.fr/form/contact-jonum`) :

- les Octets ne se retirent pas, ne s'échangent pas et n'achètent aucun pack ;
- les packs gratuits donnent des cartes revendables (marché en coins, encore fermé) ;
- les coins du marché restent une monnaie distincte, sans lien avec les Octets.

**Attention :** la spec §17.1 disait « Cosmétiques jamais vendus ». La vente de cosmétiques fixes en Octets est une décision du 18/11, à confirmer dans ce cadre.

### 2. Mineurs

- La case d'accord parental déclarative suffit-elle pour des achats de 15 à 17 ans (article 1148 du Code civil, actes de la vie courante) ? Faut-il une vérification plus forte ?
- Le plafond de 30 € par mois est-il adapté ?
- Le mois de naissance déclaratif, sans vérification d'identité, est-il acceptable ?

### 3. Droit de la consommation

- La renonciation à la rétractation : la case, la mention sur la page Stripe et l'email de confirmation forment-ils un « support durable » suffisant ?
- **Médiateur de la consommation** : obligatoire. Il faut adhérer à un médiateur et indiquer son nom dans les CGV (article 8) avant toute vente.
- Les CGV `/cgv` sont un texte de travail. Les faire relire, en particulier la perte des Octets non dépensés à la suppression du compte, et la fermeture du jeu (préavis de 30 jours).
- Les informations précontractuelles (art. L221-5) sont-elles complètes sur la page Octets ?

### 4. TVA et facturation

- Franchise en base du GIE : à confirmer par le SIE (spec §20.4), avec le seuil applicable. Si la TVA s'applique : passer `payments.vat` en mode `rate`, et mettre en place les déclarations.
- Mentions obligatoires des factures émises par Stripe : raison sociale, SIREN, adresse, numérotation. À configurer dans le Dashboard Stripe (informations publiques de l'entreprise, modèle de facture).
- Durée de conservation de 10 ans : à confirmer.

### 5. Stripe

- Compte Stripe au nom du GIE, vérification de l'identité et du compte bancaire.
- Clés de production : utiliser une **clé restreinte `rk_`**, limitée à Checkout Sessions, Refunds, Charges, Invoices et Customers. La clé de test a été collée dans une conversation : la régénérer.
- Règle Radar : refuser les cartes hors de France, en complément du contrôle du serveur.
- URL des CGV déclarée dans le Dashboard Stripe, puis activer `STRIPE_TOS_CONSENT=1` pour la case des CGV sur la page de paiement.
- Webhook de production : `https://alex2-server.fr/pixpedia/api/stripe/webhook`, avec les événements `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created` et `charge.dispute.closed`. Son secret va dans `.env.prod`.

- `STRIPE_TEST_CARD_ANY_COUNTRY` (exception de pays de carte pour les tests) : **jamais** en production. Le code
  l'ignore de toute façon avec une clé `sk_live_` ou `rk_live_` (test `stripe-env.test.ts`).

## Vérifié en mode test le 27/11 (vrai Stripe, Stripe CLI)

- Achat avec une carte française : la page Stripe affiche la renonciation, les Octets sont crédités par le webhook,
  avec reçu et facture numérotée.
- Remboursement depuis le dashboard : Stripe rembourse, et le webhook retire les Octets.
- Carte américaine (4242) : refusée hors de France, remboursée automatiquement, aucun Octet.
- Contestation (carte 0259) : Octets retirés, compte bloqué, alerte au dashboard.
- Événement rejoué (`stripe events resend`) : reconnu comme doublon, aucun second crédit.

### 6. Avant d'ouvrir le lot

- [ ] Réponse de l'ANJ (point 1)
- [ ] Mineurs validés (point 2)
- [ ] Médiateur choisi et CGV relues (point 3)
- [ ] TVA confirmée par le SIE (point 4)
- [ ] Compte Stripe de production prêt, clé restreinte, webhook, Radar (point 5)
- [ ] Accord commercial IGDB et droits sur les jaquettes (spec §17.7)
- [ ] Un achat réel de bout en bout en production par l'équipe, puis remboursé
