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

- les Octets ne se retirent pas et n'achètent aucun pack ;
- les packs gratuits (payés en éclats, qui ne s'achètent jamais) donnent des cartes revendables ;
- **changement du 12/12** : le marché passe en Octets (encore fermé). Un joueur peut vendre une carte **libre**
  (jamais une carte d'un pack payant, toujours liée) à un autre joueur contre des Octets. L'acheteur voit la carte
  et son prix : pas de hasard du côté payant. Le vendeur reçoit des Octets, sans retrait possible en euros.
  Question à poser : ce montage reste-t-il hors du régime JONUM, la chaîne « paiement → hasard → gain revendable »
  n'étant jamais complète ?
- Autres points à vérifier pour le marché en Octets : déclaration DAC7 des vendeurs (art. 1649 ter A du CGI) et
  récapitulatif annuel (art. 242 bis du CGI), à faire confirmer par le comptable.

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

## Publicités Google (chantier C1, lots `FEATURE_ADS` et `FEATURE_REWARDED_ADS`, fermés)

Construit le 27-28/11 avec les blocs de test publics de Google (aucun compte encore).

- **Consentement** : CMP Google « Confidentialité et messages » (certifiée TCF v2.2). Aucun script ni cookie
  publicitaire avant le choix ; GPT n'est chargé qu'après `tcloaded` / `useractioncomplete`. Refus : pubs non
  personnalisées si le TCF les autorise (finalités 1, 3, 4 et Google, fournisseur 755), sinon aucune. Sans CMP : aucune
  pub. Lien « Gérer mes cookies » en pied de page (rouvre la CMP).
- **Mineurs** : âge inconnu ou moins de 18 ans → `nonPersonalizedAds` + `underAgeOfConsent`. Le mois de naissance se
  déclare une fois (Réglages ou premier achat d'Octets) ; le serveur ne renvoie qu'un booléen.
- **Écrans** : accueil, classeur, catalogue, sets, albums, profil d'un joueur, fin de duel classé ou amical,
  classements (toujours en bas de page, affichés après le chargement de la liste). Jamais : ouverture de pack, duel en cours,
  tutoriel, Octets, achats, CGV, dashboard (liste blanche + garde, testés en e2e). Place réservée (CLS < 0,1 mesuré).
- **Pubs récompensées** : jeton à usage unique (haché, 10 min, au moins 15 s), plafonds par jour pour le groupe de
  comptes liés (réglage `ads.rewarded`) : +1 pack classique ×3 (cartes libres, pack gratuit), une relance de mission
  du jour ×1, les éclats de la connexion du jour une 2e fois ×1. Jamais d'XP, de pack de saison ni de jeton. Pas de vérification côté serveur de Google sur le web :
  limite connue et acceptée (27/11), la récompense reste petite et plafonnée.

### À faire avant d'ouvrir les lots

1. Créer le compte Google Ad Manager (et AdSense / Ad Exchange lié), récupérer le **code réseau** et le **numéro
   d'éditeur** `pub-…`.
2. Créer 5 blocs d'annonces (noms exacts, un bloc sert plusieurs emplacements, voir `AD_PLACES`) :
   `pixpedia_home` (320×100, 728×90 : accueil), `pixpedia_collection` (320×50, 728×90 : classeur, catalogue,
   sets, albums), `pixpedia_community` (320×100, 728×90 : classements, profil d'un joueur), `pixpedia_duel_end`
   (300×250 : fin de duel) et `pixpedia_rewarded` (format récompensé).
3. Dans « Confidentialité et messages » : message RGPD (TCF), **bouton « Ne pas consentir » au premier niveau**, langue
   française, lien vers `/confidentialite` ; message de retrait activé.
4. Dans Ad Manager : traitement des mineurs (le signal `underAgeOfConsent` est envoyé par le jeu), catégories sensibles
   bloquées (jeux d'argent, alcool, rencontres, contenus pour adultes).
5. Variables dans `.env.prod` (avec ton accord) : `ADS_GPT_NETWORK=<code réseau>`, `ADS_PUBLISHER_ID=pub-…`,
   `ADS_CMP=google`. Sans `ADS_GPT_NETWORK` en production, rien ne se charge.
6. **`ads.txt` à la racine du domaine** (`https://alex2-server.fr/ads.txt`) : l'API le sert sur `/api/ads.txt`, mais
   Google ne lit que la racine. Bloc NGINX à ajouter (ton accord requis) :
   `location = /ads.txt { proxy_pass <api pixpedia>/ads.txt; }`. Le domaine étant partagé avec d'autres sites,
   vérifier qu'aucun autre `ads.txt` n'existe.
7. Ouvrir `FEATURE_ADS` aux admins, vérifier la CMP réelle (accepter, refuser, retirer), puis aux joueurs ;
   `FEATURE_REWARDED_ADS` ensuite.
