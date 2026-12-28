# Décisions

Décisions prises en cours de développement, en complément de la spec (`spec.md`). Les plus récentes en premier.

## 2026-12-28 — Accueil allégé et carousel de packs

- **Tous les packs dans un carousel** (défilement natif, sans bibliothèque) : ouvrables d'abord, puis les autres grisés
  avec le délai ou la façon de les obtenir. « Bienvenue » n'apparaît que s'il y en a un ; les packs thématiques de la
  boutique tiennent en une seule carte de fin. Taux, récompenses et règles d'obtention inchangés.
- **Événement** : le bloc reste tant qu'un pack du jour est à ouvrir, puis devient une ligne en bas jusqu'à minuit
  (Paris). Un événement sans pack quotidien garde son bloc jusqu'à la fin.
- **Discord** : la présence sur le serveur vient du bot existant, sans nouvelle autorisation OAuth. Sans compte associé
  on ne peut pas la connaître : message complet. Le bot se déploie donc avec l'API (sinon : message complet, sans erreur).

## 2026-12-12 — Octets transférables par le marché (décision d'Alexis)

- La règle « Octets jamais transférés » change : le marché entre joueurs passe des coins aux Octets (lot
  `FEATURE_MARKET`, toujours fermé). Seul transfert permis : le prix d'une carte **libre** vendue au marché ; jamais
  de don ni d'échange d'Octets, jamais de retrait en euros.
- Raisonnement JONUM : la chaîne « paiement → hasard → gain revendable » n'est jamais complète. L'acheteur paie une
  carte qu'il voit ; le vendeur l'a tirée dans un pack payé en éclats (jamais achetés) ; les cartes de packs payants
  (abonné) sont liées. Interdits qui feraient basculer : pack ou éclats achetés en Octets ou en euros, carte d'un pack
  payant rendue vendable, pack offert contre un achat. Question ajoutée au courrier pour l'ANJ.
- À trancher avant l'ouverture : DAC7 (comptable), contestation d'un acheteur qui a dépensé ses Octets au marché.
- Remplace la ligne « les coins restent la monnaie du marché » du 18/11.

## 2026-11-18 / 27 — Octets, monnaie payante (chantier B, mode test)

- **Nom : Octets** (choix d'Alexis). Les coins restent la monnaie du marché entre joueurs, transférable, donc
  distincte. Lots à bonus modéré : 100 = 0,99 €, 520 = 4,99 €, 1 080 = 9,99 €, 2 200 = 19,99 €.
- **Aucun pack ne s'achète en Octets** (décision d'Alexis) : ils n'achètent que des objets fixes (tenues de Pix hors
  saison, titres). Le paiement n'achète donc jamais de hasard. Change la spec §17.1 (« cosmétiques jamais vendus »).
- **Âge** : mois de naissance demandé une seule fois avant le 1er achat (choix d'Alexis), non modifiable par le
  joueur ; 15 à 17 ans : accord parental daté, 30 € par mois ; 200 € pour tous, rappel à 50 € ; plafond commun au
  groupe de comptes liés (plafond mineur dès qu'un compte du groupe est mineur), comptes verrouillés dans l'ordre.
- **Crédit seulement par le webhook** signé et idempotent ; France seulement (sinon remboursement automatique,
  rejouable avec une clé d'idempotence) ; un remboursement ne débite que des paiements crédités (relecture de
  sécurité du 18/11). Solde négatif ou contestation : compte bloqué, alerte au dashboard.
- **CGV de Stripe** : `consent_collection` seulement avec `STRIPE_TOS_CONSENT=1`, car il exige l'URL des CGV dans le
  Dashboard Stripe ; en attendant, renonciation cochée chez nous et rappelée sous le bouton de paiement.
- Page « Mes statistiques de tirage » proposée au chantier A : **refusée** (18/11).

## 2026-11-18 — Audit des taux de drop (chantier A, avant toute vente)

- **Audit** (`pnpm audit:drops`, copie de la prod du 18/11, lecture seule) : pack classique conforme une fois la
  garantie Boss comptée (χ² p = 0,89 sur 9 049 packs), saison conforme (p = 0,06) ; aucun joueur anormal après
  correction du nombre de tests (Holm). Seul « statistiquement impossible » au seuil p < 0,001 : un compte admin
  (3 Hall of Fame pour 14,8 attendus, p ajustée 0,042), sans mécanisme trouvé dans le code. Causes confirmées :
  petits échantillons, mélange des types de packs, recalcul du catalogue S0 (6,5 % des cartes tirées ont changé de
  rareté depuis). Écartées : hasard (`crypto.randomInt` serveur), garanties (aucune manquée, compteurs reconstitués
  égaux à la base), ouvertures interrompues (rejouées à l'identique, cartes non révélées conservées).
- **Corrigé** (test qui reproduit chaque bug d'abord) : poids arrondis un par un (reste donné à la plus haute
  rareté) ; pack d'événement aux taux du classique en dur ; packs combat, collection, clan et parrainage pouvant tirer
  un jeu en quarantaine ; fiche d'un pack de set incomplet (franchise-the-sims, platform-nds affichaient 0,1 % de Hall
  of Fame jamais tiré) et des packs combat et collection (emplacement garanti absent) : la fiche publie les taux
  réellement tirés (choix : afficher les vrais taux plutôt que retirer ces sets de la boutique).
- **Gardé tel quel** (décision d'Alexis) : la protection anti-doublon de saison peut changer la rareté (« sinon la
  rareté la plus proche », spec §26.3) ; la garantie Boss reste commune au pack classique et aux packs de boutique.
- **Journal `pack_draw_log`** (migration 0071) avant toute vente, simulation d'un million d'ouvertures par type
  (écart < 0,1 point, 0,054 au plus), onglet Économie → Taux de drop (alerte : écart > 0,5 point, χ² p < 0,001 et
  au moins 5 000 cartes, réglage `drops.alert`).

## 2026-11-18 — Retours ouverts (#6, #8, #19, #20, #23)

- **#20 « packs à l'infini après le palier 40 »** : le serveur plafonnait déjà (10 packs bonus,
  1 tous les 300 XP, vérifié en prod : 4 joueurs à 10/10). C'est l'écran qui ne l'expliquait pas.
  La page Saison affiche « PACKS BONUS n / 10 · prochain dans N XP », puis « tous gagnés »
  (`overflowStatus`, shared), et la liste du passe s'arrête sur les derniers paliers.
- **#23** : Pixels déplacés à côté de leur boutique (pied du passe), jetons juste avant les
  cartes du set à fabriquer, avec une phrase sur leur origine. L'utilité des Pixels (pack de
  saison, `FEATURE_PIXEL_SEASON_PACKS`) est inchangée.
- **#6** : les amis sont propres à chaque compte. Sur un compte du même groupe Discord, l'écran
  Amis propose les amis des autres comptes (`linkedFriendSuggestions`, `fromLinked` de
  `GET /friends`), sans ajout automatique.
- **#8** : description repliée sur 6 lignes au-delà de 420 caractères (« Lire la suite »).
- **#19** (« décalé » dans la complétion du set) : les traits de la barre sont aux bons
  pourcentages (50, 80, 100 %), mais les 4 cases dessous sont réparties à égalité, donc chaque
  trait tombe au-dessus d'une autre case. Le nom de chaque palier s'affiche maintenant sous son
  trait (`season-tiers-scale`, test e2e sans chevauchement).
- **#3** : déjà corrigé le 31/10 (343e37c), reste à le passer « fait » dans le dashboard.

## 2026-11-07 — Dédommagement des packs de saison (avant la mise à jour du 2/11)

- **Erreur** : avant le 2/11 à 18 h 04 (ouverture de `FEATURE_PIXEL_SEASON_PACKS`), le bouton
  Pixels donnait un pack classique au lieu d'un pack de saison. L'équipe a aussi décidé de
  rembourser les packs obtenus par le passe avant cette heure.
- **Versé le 07/11** : 110 packs de saison bonus à 13 joueurs (24 pour les achats en Pixels, 86
  pour le passe), par `cli grant season-pack <pseudo> --count N --notify` (notification
  « dédommagement », 13 lignes au journal `grant`). Darklelazer exclu (déjà remboursé à la main).
  Les packs classiques déjà reçus sont gardés.
- **Calcul du passe** (rien n'était noté avant le 2/11) : packs de saison ouverts avant l'heure,
  moins les packs gratuits du jour (`season_packs_daily`) et les cadeaux de la 1re semaine. Le
  2/11, compté par journée entière : un pack ouvert avant 18 h 04 est d'abord un pack gratuit.
- Bandeau du site daté (`maintenance.until`, champ « Jusqu'au » de la page Configuration) jusqu'au
  14/11 ; annonce `annonces/2026-11-dedommagement.json` testée dans #staff-annonces-test.

## 2026-10-25 — Règles du serveur, mot de passe, test des annonces (bot Pix)

- **Règles** : 11 règles FR et EN (la règle de confidentialité bêta, en double, fusionnée). `server-layout.json` donne la version de départ ; les modifications du dashboard sont des versions (`discord_rules`, journalisées), la dernière est publiée par le bot (`GET /internal/discord/rules`). Le message de #règles est retrouvé par sa clé de pied de page et modifié sur place : jamais de doublon (test).
- **Écran « Règles » de Discord** : pas d'API officielle pour son texte (dépistage des membres). On ne contourne pas : `/setup-serveur` et le dashboard donnent le texte à coller à la main, et #logs-bot le rappelle.
- **Mot de passe** : même texte (règle 11) épinglé dans #règles, #lier-mon-compte, #échanges et #aide, dans le MP de bienvenue, en pied de page de /lier et sur la page « Mes comptes liés ». AutoMod « mot de passe » (mot de passe, password ou mdp avec un lien ou une demande en MP) : **alerte** dans #alertes seulement, aucune sanction automatique.
- **Annonces** : test obligatoire dans `#staff-annonces-test` (Staff seulement) pour la version exacte (empreinte du titre, du texte, de l'image, du bouton et de la mention) ; « Publier » et « Programmer » refusés côté serveur sans ce test (409). La commande `/annonce`, qui publiait sans test, est remplacée par `/pix-staff annonce-test` (choix d'Alexis : une commande staff unique `/pix-staff`).

## 2026-10-25 — Logo « Livre de cartes » et mascotte Pix

- **Logo partout, cartes et packs compris** (choix d'Alexis) : le livre 16×13 remplace la rune sur les rectos, les dos (`backs.tsx`, toujours générés depuis la maquette, logo substitué) et les packs ; « PEDIA » en Cinzel 700 sur les cartes. Favicon SVG/PNG/ICO, PWA 192, 512 et maskable (marge 20 %), Open Graph 1200×630, emails HTML (logo fond clair en PNG absolu), dashboard (livre et étiquette ADMIN), filigrane des images du bot.
- **Pix** : une seule bulle à la fois, par priorité présentation, puis premiers pas, puis nouveauté du jour ; jamais pendant une ouverture de pack ou un duel (sauf le tutoriel). Présentation vue : cookie `pix_intro` hors connexion, `preferences.pix` une fois connecté. La surprise aux grosses cartes part de `RevealOverlay`, donc **après** la révélation serveur (règle anti-fuite).
- **« Demande à Pix » sans IA** : fiches en base, amorcées depuis `docs/aide` (seul ce dossier de `docs/` entre dans l'image Docker), éditables dans le dashboard, jamais écrasées ensuite. Recherche sans dépendance : synonymes, pluriels, fautes (Damerau-Levenshtein bornée par mot), bonus pour les fiches de la page. Questions notées pour les statistiques et effacées à 30 jours (job `help-purge`), ajouté à la page Confidentialité.
- **« Mon Pix »** : l'obtention des tenues se **vérifie sur les données du jeu** à l'ouverture de « Mon Pix » (pas d'événement à ne pas rater, rattrapage automatique pour les joueurs déjà concernés), avec une table `user_pix_items` pour garder ce qui est gagné. Tenues et expressions **non remises à zéro** avec la bêta (cosmétiques, comme la carte de testeur). Seules les tables de Pix référencent les tenues (test) : ni échange, ni marché, ni pack.
- **Avatar du bot** : posé une fois par `pnpm discord:setup --avatar` (Discord limite les changements d'avatar).

## 2026-10-25 — Retours de test n° 1 : quêtes, XP de compte, gros événements (D3, D4, D5)

- **XP et niveau de compte** (D3) : `users.account_xp`, niveau calculé (`accountLevel`, réglage `account.xp` : 100 XP pour le niveau 2, +50 par niveau). Gagnée par les missions (10 / 40 / 15 XP) et les quêtes, **jamais par les messages Discord**. Affichée sur le profil, l'image et le titre de `/profil` du bot. Remise à zéro avec la bêta (comme le reste de la progression).
- **Quêtes de compte** (D3) : 15 quêtes simples du jeu et 4 quêtes Discord (lier son Discord, `/profil`, un pronostic, un bug corrigé), page `/quetes`. Progression **calculée depuis les données du jeu** (`questStats`), récompense **réclamée** une fois (`user_quests`, clé primaire). `/profil` est noté par l'API interne (`?by=<discordId>`, `discord_links.profile_used_at`), jamais sur du texte. Quêtes Discord : compte principal du groupe seulement.
- **Quêtes de saison** (D4) : réglage `quests.season` par saison (code, semaine, mesure, objectif, XP de passe, jetons), 13 mesures (packs de saison, jeux possédés entre deux années, famille, album, duels gagnés dont « avec des cartes d'une époque », etc.). Débloquées chaque semaine, comptées depuis le début de la saison. Chaîne PRESS START (S0 et S1) : 36 quêtes, 3 par semaine sur 12 semaines ; CONSOLE WARS (S1 depuis le 06/12) : 39 quêtes sur 13 semaines. Onglet « Quêtes » du planificateur (tableau, JSON, export et import) ; **modifiable même saison lancée** (contenu, pas d'effet sur la simulation ni sur les validations).
- **Gros événements** (D5, demande d'Alexis : un gros pour la bêta, un gros pour l'ouverture) : un thématique peut porter une **jauge commune** (`config.goal`), en plus de ses packs gratuits. Préparés dans `events/` (à importer dans la page Événements du dashboard) : « La Grande Chasse de la bêta » (6 au 23/11, 2 packs Arcade par jour, 15 000 packs en commun) et « INSERT COIN » (lancement S1, 8 au 25/01, 2 packs par jour dès le premier jour, 300 000 packs). Aucun bonus de taux, rien de payant (JONUM).

## 2026-10-24 — Lot 10 (prêt pour la bêta) et retours de test n° 1 (lots A et B)

- **Remise à zéro de la bêta** : `pnpm admin:beta-reset --dry-run` puis `--confirm "REMISE A ZERO"`, ou le bouton de la page Saisons du dashboard (admin, code récent, phrase recopiée). Une transaction, tables verrouillées, maintenance pendant l'opération, journal et `currency_ledger` (`beta_reset`). Carte, titre et thème S0 gardés (décision d'Alexis, `BETA_RESET_KEEP_S0_COSMETICS`). Message à l'inscription et à J−7 (notification et annonce Discord). Essayée sur une copie de la prod : restauration en 30 s, remise à zéro en 2,5 s.
- **Série figée** au démarrage d'une saison numérotée à partir de 1 (`released_at`) ; la synchro de la nuit ne la recalcule plus.
- **Fiabilité** : Nginx résout l'API à la volée (fini les 502 après un redémarrage) ; santé API, worker, bot ; `pnpm deploy:prod` (variables obligatoires, sauvegarde, images une à une, santé, vérification publique) ; alerte aux admins au premier échec d'un job.
- **Charge** : 100 joueurs × 10 packs sans pause, en dev : 103 appels/s, p95 de 0,9 à 1,6 s, aucune erreur. Large pour 10 à 20 testeurs.
- **Thème de saison** (retours A1) : suivi aussi par l'ouverture des packs et les révélations ; seules les cartes gardent la DA d'origine (règle changée).
- **Coûts de duel bornés à 6** (A2) : `sim:duel` avait mis 20 cartes à 7 le 16/10. Le schéma refuse désormais au-delà de 6 ; à recalculer en prod avec `sim:duel --apply-costs 0.9` (en attendant, coûts par rareté). Constructeur : coût croissant, toute la collection, filtres, jauge du budget.
- **Duel** (A3, B2) : la carte détruite reste lisible 1,2 s au moins, journal des tours ; écran sans défilement (ordinateur peu haut : main à droite, choix d'Alexis ; mobile : cartes réduites à la hauteur).
- **Profil mobile, badges nommés, déconnexion en bas des Paramètres** (B1) ; barre de défilement du thème (B4) ; échanges en grand (B5) ; 2 ou 3 cartes par ligne sur mobile (B6).
- **Lot C appliqué** (valeurs par défaut d'`economy_config`, modifiables dans la page Économie) : marché 3 j, échanges 1 j, cartes de combat liées 7 j, participation 10 packs + palier 3, clan 24 h ; passe : 60 XP en S0 (déjà réglé) et 100 XP en S1 (`seasons/S1-press-start.json`). `sim:economy` sur 91 jours : le joueur régulier finit le set au jour 66 en médiane (jour 59 pour les 10 % les plus rapides, jamais avant la semaine 6) et le passe au jour 64 (avant : 49 % de finisseurs au jour 87). Les messages d'erreur affichent la valeur en vigueur (`{days}`, `{until}`), plus de nombre écrit en dur.

## 2026-10-19 — Dashboard admin terminé (partie B) et fil complet du bot

- Pages finies : **Statistiques** (§26.12, 7/30/90 jours, courbes SVG faites main avec la bande de cible), **Configuration** (message de maintenance affiché en bandeau par le jeu, version en ligne, recalcul des stats, lots et tâches), **Journal** (filtres auteur, action, cible, dates ; export CSV qui redemande le code), **Bêta** (comptes créés par code, désactivation, plafond de comptes, liste d'attente avec un code à usage unique par personne), **Modération** : liste noire et jaquettes neutres.
- Sortir un jeu de la liste noire le remet en **quarantaine**, jamais directement dans les tirages (action `unblock`).
- Liste d'attente : formulaire sous l'inscription quand la bêta est sur invitation et sans code ; ajoutée à la politique de confidentialité (email effacé à la fin de la bêta).
- « Pseudos signalés » pas fait : il n'existe pas de signalement de pseudo côté jeu (renommage possible depuis la fiche joueur).
- **Fil des drops du bot** : Hall of Fame, Boss final, Full art et set terminé (événements `card_drop`, `set_completed`), réglable par `DROP_FEED` (ex. `hof,final`) en plus de la limite par minute.
- **Compte à rebours** de la saison dans #saison le lundi à 10 h (`season_countdown`, une fois par semaine, sauf semaine de lancement et 3 derniers jours).
- Bot branché (`DISCORD_BOT_WEBHOOK_URL` et secret) : les annonces des planificateurs de saisons et d'événements passent par lui (#annonces, #événements) et le job `discord-drops` s'arrête (pas de doublon). Sinon, anciens webhooks Discord.

## 2026-10-19 — Bot Discord (partie C)

- **Dashboard admin mis en pause** (demande d'Alexis) pour faire le bot d'abord. Fait côté dashboard : sécurité (TOTP, rôles, journal), app `apps/admin`, onglets migrés et `/admin` retiré du jeu, Joueurs, Discord, Catalogue, Économie, Duel, API Bêta/Statistiques/Configuration/Journal. Reste : pages Bêta, Statistiques, Configuration et Journal, puis la mise en ligne (migrations 0055 à 0058).
- Bot dans `apps/discord-bot` (discord.js 14, TypeScript, tsx), même image que l'API, service `discord-bot` sous le profil Docker `bot` (il ne démarre pas tant que `DISCORD_BOT_TOKEN` manque).
- **/setup-serveur idempotent** : tout est repéré par le nom (pas d'ID stocké) ; messages épinglés repérés par leur pied `pixpedia:<clé>`. Annonces et forums demandent un serveur « Communauté » : sinon salons texte. Rôles « Membre » après ✅ sur les règles (le reste du serveur devient visible).
- Réponses personnelles en privé (éphémères) ; publiques : /classement, /profil si le profil est public, annonces. Le bot ne lie jamais un compte lui-même : /lier et /delier renvoient vers « Mes comptes liés ».
- Fil des drops limité (`DROP_FEED_PER_MINUTE`, 6 par défaut) ; profil privé = annonce sans nom.
- Rappels de 23 h et recalcul des rôles à 4 h 30 (heure de Paris) par le bot ; liste des rappels via `/internal/discord/reminders` (option activée, packs de saison restants du compte principal).
- Limite : 6 commandes par 20 s et par personne ; chaque commande notée dans #logs-bot.

## 2026-10-19 — Comptes liés, Discord et Twitch, API du bot (partie A, `FEATURE_LINKED_ACCOUNTS`)

- **Groupe = un compte Discord** : jusqu'à 5 comptes Pixpedia (`discord_links`, réglage `linkedAccounts.maxAccounts`). Pour grouper un 2e compte, on s'y connecte et on refait « Lier mon Discord ». Le premier compte du groupe est le **principal** ; s'il est délié, le plus ancien restant le devient. Changement de principal **une fois par saison** (`primaryChangesPerSeason`), libre hors saison, forcé par un admin avec une raison.
- **Twitch** (`twitch_links`) : un par compte, partageable seulement entre comptes du **même** groupe Discord (refus `twitch_other_group`), jamais entre un compte sans Discord et un autre. Connexion « avec Twitch » : le principal du groupe, sinon le plus ancien. Twitch ne groupe jamais de comptes.
- **Délai de 30 jours** (`link_cooldowns`, levable par un admin) : un compte délié ne rejoint pas un **autre** Discord (le même, tout de suite) ; un Twitch délié ne se relie pas à un **autre** compte. Un compte délié garde ses cartes.
- **Jetons OAuth jamais enregistrés** (lus une fois pour l'identifiant et le pseudo) : c'est le strict minimum. S'il en faut un jour, ils seront chiffrés en AES-GCM avec une clé dans `.env`.
- **Règles entre comptes liés** (module `linked-accounts`, shared + API) :
  - échanges : doublons seulement, carte contre carte (déjà vrai pour tous ; vérifié à part, message propre) ;
  - pas de vente (`linked_market`) ni de parrainage (`linked_referral`), et un parrainage en attente est refusé par le job si les comptes sont liés après coup ;
  - **un seul pronostic par match** : le premier choix du groupe est recopié sur les autres comptes (s'ils ont l'ancienneté) ; un compte qui a déjà pronostiqué change celui du groupe. Pack d'événement pour chaque compte, **bonus outsider au principal seulement** (décision d'Alexis) ;
  - classement, top 100, rangs % : seul le principal (et les comptes sans Discord) ; carte de saison numérotée et thème : au principal ;
  - faction : celle du premier compte du groupe s'impose ; clans : seul le compte du groupe entré le premier dans le clan compte pour le coffre et les objectifs (`linked_clan` pour les autres).
- **Sanction grave = bannissement de tout le groupe** (décision d'Alexis) : `users.banned_at` et `ban_reason`, sessions supprimées, connexion refusée (`account_banned`), retrait des classements. Levée par un admin. **Journal : `moderation_log`** fait office de `moderation_actions` (décision d'Alexis : un seul journal).
- **Changement de compte direct** : `POST /me/switch`, le serveur vérifie le groupe et que la cible n'est pas bannie, ouvre une session neuve et supprime l'ancienne (une session par compte). Le front recharge la même page ; bandeau « Compte actif » 4 s.
- **API interne du bot** (`/internal/discord/*`, doc `docs/internal-api.md`) : jeton `DISCORD_BOT_TOKEN_INTERNAL` comparé en temps constant, adresse de la **connexion** dans `INTERNAL_ALLOWED_IPS` (jamais un en-tête de proxy), limite de débit, journal `bot_commands_log`. Nginx renvoie 404 pour `/pixpedia/api/internal/`. Aucune action de jeu : lecture, compte actif du bot (`/switch`, indépendant du site) et compte principal.
- **Images du bot : vrai rendu** (décision d'Alexis) : service `renderer` (Playwright + Chromium, 768 Mo au plus) qui photographie les pages `/rendu/carte/:id` et `/rendu/profil/:id` du front ; cache disque par empreinte des données ; 2 rendus en même temps au plus.
- **Webhooks vers le bot** (`bot_webhooks`, job `bot-webhooks` chaque minute) : signés HMAC-SHA256 sur « horodatage.corps », 5 min de tolérance, nouvelles tentatives espacées (12 au plus, 24 h au plus), clé anti-doublon. Le job `discord-drops` (webhook Discord direct) reste en place jusqu'au bot (partie C).
- **OAuth simulé** pour les tests (`OAUTH_FAKE=1`, ignoré en production).
- Prévu, pas codé : mode streamer (`streamer_tokens`), bot de chat Twitch, Twitch Drops. Jamais de récompense contre des Bits ou des abonnements.

## 2026-10-18 — Lot 9 : descriptions en français (`FEATURE_TRANSLATION`)

- **LibreTranslate sur le serveur** (décision d'Alexis) plutôt que DeepL ou l'API Claude : gratuit et illimité, rien ne sort du serveur. Conteneur `libretranslate` (`deploy/libretranslate.compose.yml`, anglais → français seulement, 2 Go de mémoire au plus, branché aux réseaux dev et prod, port local 5005). Qualité correcte mais parfois maladroite (« water chip » → « puce d'eau ») : d'où la correction manuelle.
- **Table `game_translations`** (jeu, langue, texte, source, empreinte de l'anglais, à revoir) plutôt que des colonnes `summary_fr` : les autres langues (§24.5) viendront sans migration. L'anglais reste dans `games.summary`.
- **Noms jamais traduits** : le nom du jeu est remplacé par un jeton avant l'envoi, puis remis.
- Commande `cli translate [--limit] [--all] [--concurrency] [--dry-run]` (cartes de la série d'abord, Hall of Fame en tête, puis tout le catalogue) ; job `translate` chaque nuit à 3 h (nouvelles cartes et descriptions changées) ; traduction à la demande à l'ouverture d'une fiche non traduite. Pas de retraduction si l'anglais n'a pas changé.
- **Correction manuelle** (back-office, onglet Traductions) : jamais écrasée ; si l'anglais change, elle est marquée « à revoir ». Fiche : français s'il existe, sinon l'anglais avec la mention « Description en anglais ».

## 2026-10-18 — Lot 8 : parrainage (`FEATURE_REFERRAL`)

- Code personnel de 8 caractères (sans 0/O ni 1/I/L), lien `/inscription?parrain=CODE`. **Le code ne remplace pas l'invitation de la bêta** : il ne sert qu'aux récompenses. Code invalide à l'inscription : l'inscription passe quand même. Parrain choisi à l'inscription ou dans les 7 jours (page Parrainage), ni soi-même, ni croisé, ni un joueur bloqué.
- **Filleul** : un pack de bienvenue en plus (menu « Packs »), cartes **liées 30 jours** puis libérées par le job ; titre « Recrue » à la validation. **Parrain** : un pack de parrainage (cartes libres) à la validation du filleul (7 jours d'ancienneté et 5 jours avec un pack ouvert), un autre à sa première collection terminée, **au plus 1 par semaine** (le reste attend la semaine suivante) ; paliers 3, 10, 25 filleuls validés (badge, cadre, titre « Ambassadeur »), jamais plafonnés. Réglages `referral`.
- **Anti-abus** : empreinte d'appareil hachée dans le navigateur (inscription et connexion) : même appareil que le parrain = refus ; empreinte brouillée de l'adresse IP d'inscription : plus de 3 filleuls sur la même adresse = revue manuelle (back-office, onglet Parrainages) ; pas d'échange ni de vente entre parrain et filleul pendant 30 jours. **E-mail vérifié exigé seulement si `FEATURE_EMAIL_VERIFICATION` est ouvert** (pas de SMTP en prod pour l'instant : à ouvrir avant le parrainage).
- Job `referrals` chaque jour à 4 h 15 (Paris).

## 2026-10-18 — Lot 7 : événements (`FEATURE_EVENTS`, fermé aux joueurs)

- **Planificateur** (back-office, onglet Événements, utilisable lot fermé) : 3 types (esport, thématique, communautaire), statuts brouillon → prêt → programmé → en cours → résultats → terminé, frise commune avec les saisons et alertes (chevauchement, deux saisons, semaine de transition, pas prêt à J−7), éditeur à onglets, liste de contrôle, **2 admins** pour « prêt », verrou une fois lancé (seuls nom, texte, visuels et annonces changent ; matchs des phases suivantes ajoutables), export/import JSON décalé d'une année sur l'autre. Réglages copiés de l'événement précédent du même type.
- **Esport** : pronostics gratuits, modifiables jusqu'au début du match puis verrouillés côté serveur, compte de 30 jours ; répartition des pronostics affichée seulement après le verrou (pas d'effet de foule). Résultat **saisi par un admin, confirmé par un autre** avant toute distribution. Bon pronostic : pack de 3 cartes d'équipe **liées** (en priorité celles qui manquent), XP de passe, bonus outsider en coins (compte de 30 jours, plafond par événement, journal). Correction journalisée (rien n'est repris, les lésés reçoivent leur dû) ; match annulé : pronostics annulés, joueurs prévenus. Tableau de bord en direct.
- **Cartes d'équipe** : nom en texte et visuel maison envoyé dans le back-office (ré-encodé, `event_artworks`), jamais de logo ni de joueur pro (§18.5). Sans visuel : initiales de l'équipe.
- **Thématique** : 1 pack gratuit par jour (réglable), tiré dans les sets du thème aux taux du pack classique, dernière carte en **Édition Arène** de l'événement (liée), même ouverture et révélation que les autres packs (anti-fuite).
- **Communautaire** : jauge collective (packs ouverts, cartes révélées ou duels gagnés) alimentée dans la transaction des actions ; objectif atteint = palier pour tous les participants.
- **Fin** (job `event-lifecycle`, toutes les 5 min) : cosmétique de participation, cosmétiques par collections complétées (esport) ou objectif atteint (communautaire), notification. Annonces envoyées au webhook Discord des annonces à l'heure prévue.
- **Reporté** : **tournoi de duels communautaire** (inscriptions, tableau, horaires), à faire après la bêta ou à la demande ; missions d'événement (le thématique a déjà son pack du jour) ; bac à sable avec faux résultats (les tests d'intégration jouent un événement complet) ; API de résultats esport. **Avant la bêta** : préparer un événement de chaque type et programmer un vrai tournoi pendant la S0 (calendrier des matchs à fournir).

## 2026-10-17 — Marché en coins (`FEATURE_MARKET`, fermé aux joueurs)

- Demande d'Alexis : un marché **en coins** pour que les joueurs vendent leurs cartes (§17.5), construit tout de suite mais **fermé** ; les admins le voient (bandeau « fermé aux joueurs ») pour le tester en prod. L'ouvrir attend toujours la réponse de l'ANJ, Stripe et les règles fiscales (§17, §20).
- Seulement les **doublons libres** (mêmes règles que les échanges). L'exemplaire **quitte la collection pendant la vente** (séquestre) et revient au vendeur s'il retire l'annonce ou si elle expire (7 jours). Achat en un bloc : coins de l'acheteur, coins du vendeur moins la **taxe de 8 %** (retirée du jeu), exemplaire libre chez l'acheteur, journal `currency_ledger` ; deux achats simultanés : un seul passe.
- Garde-fous (réglages `market`) : compte de 14 jours pour vendre, 10 mises en vente par jour, 20 annonces en cours, **prix plancher par rareté** (2 à 500 coins, contre les ventes à 1 coin entre comptes liés), plafond 100 000 ; vente refusée dans un pays où l'on ne peut pas gagner de coins (`country_features.can_earn_coins`). Fiche d'une carte : prix le plus bas, dernières ventes, exemplaires en circulation.
- **Achat de coins en mode test** (18/10, demande d'Alexis) : onglet Coins du Marché, offres et prix en euros prévus dans `coinShop` ; **aucun paiement** : seuls les admins créditent, gratuitement (`POST /coins/buy`, journal des coins `test_purchase` et journal de modération). Le paiement Stripe remplacera cette route. Aussi `cli grant coins <pseudo> --count 500`. Aucun retrait en euros.
- **Reste avant ouverture** : réponse ANJ, achat de coins (Stripe, France seulement), CGU du marché, simulation de l'économie avec le marché, détection des comptes liés (§11).

## 2026-10-17 — Lot 6 : échanges, succès, partage, bandeau en direct, sons (`FEATURE_TRADES`)

- **Profil (demande d'Alexis)** : l'onglet Profil ouvre son profil public, « Paramètres » est à part (menu et bouton sur le profil). Photo de profil au choix : avatar pixel, jaquette d'une de ses cartes, ou image importée, ré-encodée par le serveur (WebP 256 px, sans métadonnées) et **visible des autres seulement après validation** (back-office, onglet Photos de profil ; refus notifié, retour à l'avatar pixel). Raison : jeu ouvert dès 15 ans.
- **Échanges** carte contre carte, proposés depuis le profil d'un joueur (profil ouvert au proposant), acceptés par l'autre, exécutés tout ou rien (exemplaires revérifiés et verrouillés ; un exemplaire disparu = échec sans rien bouger). Seulement les **doublons libres** : jamais le dernier exemplaire, ni carte liée, Arène, forgée, de saison ou d'événement (§17.4). Garde-fous contre le farm multi-comptes (§25.8, « don déguisé ») : comptes de 7 jours, **5 échanges par jour**, 10 propositions en attente, 3 cartes par côté, **raretés les plus hautes à un cran au plus** l'une de l'autre, expiration 48 h. Réglages `trades`. L'édition tirée (remake) suit l'exemplaire.
- **Succès** : 9 mesures (cartes, Hall of Fame, Boss final, sets complets, packs, victoires en duel, échanges, amis, forge), paliers et éclats dans `achievements` ; vérifiés après les actions et sur `/succes`, éclats versés une fois. Comptes existants : les paliers déjà atteints sont versés à la première vérification.
- **Partage du tirage** (§10.2) : image 1080 × 1350 dessinée dans le navigateur (6 plus belles cartes, pseudo, compteurs, adresse du jeu), menu de partage du téléphone, sinon téléchargement ; rien n'est envoyé au serveur.
- **Bandeau Hall of Fame en direct** : flux SSE `/drops/stream` (un lecteur des `drop_events` toutes les 3 s, seulement avec des abonnés), sauf ses propres tirages, l'activité masquée et les blocages. Une annonce à la fois, jamais pendant une ouverture.
- **Sons** synthétisés en 8 bits (Web Audio, aucun fichier) : déchirure (bruit neutre), retournement, son de rareté, fanfares Boss / Boss final / Hall of Fame, finition, récap. **Anti-fuite** : aucune note avant la révélation serveur (test e2e qui espionne Web Audio). Option « Sons » et volume dans Paramètres, actifs par défaut.
- Corrigé au passage : les victoires en duel du profil comptaient le statut `ended` au lieu de `over` (toujours 0).
- **Reste** : réactions sur les vitrines ; marquer « à l'échange » depuis la fiche pour qu'un autre joueur trouve qui a la carte (recherche par carte) ; succès cachés ou saisonniers ; sons de duel et de menu ; lecteur des drops en mémoire (une seule instance d'API).

## 2026-10-17 — Lot 5 : communauté (profils, amis, fil, clans, Discord et Twitch)

- **Aucun texte libre** (§25.1) : avatar (12 icônes pixel, plus les avatars de saison), titre (gagné en jouant : collection, Hall of Fame, sets complets, duels ; ou cosmétique de saison ou de clan), emblème et devise de clan se choisissent dans des listes. Seul le nom du clan est saisi, avec la règle de format des pseudos ; un nom inapproprié se renomme avec `cli clan rename`.
- **Profil public** `/joueur/:pseudo` : statistiques, badges, clan, vitrine de 6 exemplaires (avec leur finition, édition Saison comprise), comparaison « N cartes qui te manquent / M des tiennes lui manquent » et la liste des 60 plus rares. Confidentialité public / amis / privé : un profil fermé montre seulement pseudo, avatar et titre, pour pouvoir demander en ami.
- **Amis** : 200 au plus, demandes comprises ; deux demandes croisées valent acceptation. **Blocage** : supprime l'amitié et les défis en attente, cache le profil, la recherche, le fil et les défis dans les deux sens.
- **Notifications** : cloche dans la barre du haut (mobile) et la barre latérale ; demandes d'ami, défis de duel (le « reste » du lot 4 : un défi se voit depuis tout l'écran), invitations et demandes de clan, première réaction sur son activité. Relues toutes les 30 s et à chaque page (pas encore de temps réel).
- **Fil d'activité** : entrées écrites par le jeu dans la transaction de l'action (Hall of Fame et Boss final à la révélation, set terminé une seule fois, nouveau meilleur rang de duel, arrivée dans un clan, coffre de clan ouvert). Trois fils (amis, clan, global = Boss final et Hall of Fame des joueurs qui ne masquent pas leur activité). Réactions 🔥 GG 👑 😱 🫡, une par joueur et par entrée, jamais sur la sienne, seulement sur une entrée d'un de ses fils (revue de sécurité).
- **Clans** (réglages `clans` d'`economy_config`) :
  - 30 membres au plus ; **classés à partir de 10 membres** (lecture de « 10 à 30 » : un clan se crée seul et recrute, le classement mensuel attend 10 membres) ;
  - chef, 3 officiers, membres ; le chef exclut tout le monde, un officier seulement les membres ; un chef qui part passe la main à l'officier le plus actif, sinon au membre le plus actif ; chef inactif 30 jours (`users.last_active_at`, une écriture par heure) remplacé à la lecture du clan ;
  - **48 h après un départ et aussi après une exclusion** (sinon une exclusion arrangée contourne le délai) ;
  - 3 objectifs par semaine tirés selon leur poids (packs ouverts, nouvelles cartes, Boss ou mieux, doublons recyclés, duels classés gagnés), **cible = par membre × taille du clan (5 au moins)** fixée à la création des objectifs ; progression dans la transaction de chaque action, même si le lot Économie est coupé ;
  - **coffre = celui de la semaine passée**, palier selon le nombre d'objectifs remplis (30 / 60 / 100 éclats, pack de clan à partir de 2, 20 % de chance d'un badge à 3) ; un membre actif (au moins un point la semaine) arrivé 3 jours ou plus avant la fin de la semaine ; **un coffre par joueur et par semaine, même en changeant de clan** ; pack de clan : cartes toujours liées (JONUM) ;
  - classement mensuel = objectifs remplis × 100 + cartes du codex × 0,1 ; le 1er du mois (job `clan-month`), cosmétiques aux membres des 3 premiers clans (titre « Clan champion d'octobre 2026 » pour le premier).
- **Discord et Twitch** : liaison facultative depuis les réglages, puis connexion par ce compte ; **pas d'inscription par Discord ou Twitch** (âge, CGU et invitation de la bêta restent obligatoires). Seuls l'identifiant et le pseudo sont gardés. Annonce des Hall of Fame dans #drops par webhook (job `discord-drops`, toutes les 2 min, tirages de la dernière heure seulement, mention du compte lié, jamais @everyone). Lien vers le Discord officiel dans le menu (`DISCORD_INVITE_URL`). Tout est éteint tant que les identifiants ne sont pas dans `.env.prod`.
- **Reste** : réactions sur les vitrines (seulement sur le fil pour l'instant), rôles de rang et de clan sur le serveur Discord (bot), lien Discord après le premier tirage, notifications en temps réel, outil de renommage de clan dans le back-office (CLI seulement), guerres de pronostics (avec les événements du lot 7).

## 2026-10-17 — Combat : trois façons de jouer (demande d'Alexis)

- **Contre un bot** : entraînement en 3 niveaux (Facile : un coup sur deux au hasard ; Normal : joueur moyen ; Difficile : presque pas de bluff). Ni classement ni pack.
- **Duel classé contre un joueur** : file d'attente (adversaire de cote la plus proche, joueur retiré de la file s'il ferme la page, nombre de joueurs en recherche affiché). **Plus de bot imposé après 20 s** : le joueur attend ou choisit de s'entraîner contre un bot. Le placement (5 premiers classés de la carrière) reste contre des bots.
- **Défier un joueur** : duel amical (mode `friendly`, sans classement ni pack : rien à gagner à s'arranger entre amis). Recherche par pseudo (sans accents ni casse) avec le rang, derniers adversaires pour une revanche, défi reçu à accepter ou refuser avec son propre deck, expiration à 5 minutes, un seul défi en attente entre deux joueurs. Table `duel_challenges` (migration 0038).
- **Reste** : prévenir en temps réel d'un défi reçu (aujourd'hui relu toutes les 5 s sur l'écran Combat, pas de notification hors de cet écran ; viendra avec les amis du lot 5), matchmaking multi-instances (file en mémoire).

## 2026-10-16 — Propositions validées d'un bloc (« me va sur tes propositions »)

- **Duel** : fatigue au tour 6 et limite à 24 tours (la moitié des duels se gagnent en vidant le deck adverse). Le tutoriel a ses règles figées (`TUTORIAL_RULES`) et enseigne la fatigue au tour 6.
- **Coûts de duel** : `pnpm sim:duel --apply-costs 0.9` donne +1 de coût aux 10 % de cartes les plus fortes de chaque rareté (1 721 cartes en dev). Familles entre 45,8 et 52,8 %, sous le plafond de 53 %. Les corrections suivent les identifiants des cartes : à relancer à chaque nouvelle série, et à réajuster pendant la bêta.
- **Saisons** : un pack de saison dès l'ouverture (S1 à 19 h n'attend plus minuit).
- **Simulation de l'économie** : le régulier joue 5 jours sur 7. Il finit alors le set vers J69 (semaine 10) au lieu de la semaine 8 visée ; on ne touche pas aux réglages, l'équilibrage se fera pendant la bêta, et la case « simulation » du planificateur le signalera d'ici là.
- **Dates** : S1 le 08/01/2027 à 19 h, S2 le 09/04/2027 ; S0 : fin des packs le 01/01/2027 à 19 h, fin le 08/01/2027.
- **Saisons de combat** : retour partiel des cotes en début de saison (`duel.ranking.softReset`, à mi-chemin du départ), placement contre des bots une seule fois par compte ; en fin de saison, cosmétiques selon le meilleur rang atteint (`duel.ranking.seasonRewards` : badge dès Argent, cadre dès Or, dos de carte et titre en Diamant et Légende).
- **Pack de combat** : visuel rouge sang à l'ouverture.

## 2026-10-16 — Saisons de combat = saisons du jeu (décision d'Alexis)

- Les saisons de combat ont **le même rythme et le même thème** que les saisons du jeu : pas de calendrier ni de thème propres au combat. Seules les cartes changent d'habit : elles portent la **bordure de combat** (Édition Combat).
- Le classement de duel repart à chaque saison du jeu (`duel_ratings.season_key` = la saison en cours, déjà en place).

## 2026-10-16 — Lot 4 : duel (moteur, bots, simulation, duel jouable)

- **Moteur** (4a) : règles du §23.0 en fonctions pures (`packages/shared/src/duel`), tous les chiffres dans `duel.rules`. La pose est obligatoire quand une carte est payable ; le temps écoulé pose la moins chère en défense. La fatigue tombe à l'ouverture du tour. Fin : plus de cartes, ou après 20 tours le plus de cartes restantes, puis le plus de PV.
- **Première simulation** (20 000 duels entre bots « joueur moyen », 17 166 vraies cartes, règles de la spec) : pose simultanée équitable (joueur 0 à 49,7 %), durée estimée 2 min 09 à 4 min 29 (environ 3 min). Trois signaux à trancher :
  - **90 % des duels vont jusqu'à la limite de 20 tours** : on gagne presque toujours aux points. Fatigue au tour 6 : 29 % de victoires par épuisement ; avec en plus une limite à 24 tours : 53 %.
  - **La VIT est un handicap** : le deck le plus rapide gagne 44 à 46 %. Raison : PV et VIT viennent du temps de jeu, l'un à l'endroit et l'autre à l'envers.
  - **Familles** : RPG & Aventure à 54 % (au-dessus du plafond de 53 %), Action et Stratégie vers 45 à 47 %. Écarts de stats moyennes de 2 à 4 points (RPG a le plus d'ATK et de PV). Levier prévu par la spec : `duel.costOverrides` sur les cartes trop fortes, pas les stats.
- **Duel jouable** (4b) : état, choix verrouillés et échéance en base, résolution dès les deux choix ou à l'échéance (balayage chaque seconde, survit aux redémarrages), déconnexion = défaite après 30 s. Le WebSocket ne fait que prévenir ; les données passent par l'API (jamais la main ni le choix adverse).
- **Classé** : placement des 5 premiers duels contre des bots (Elo contre un bot coté au départ, K doublé), puis file d'attente (adversaire le plus proche en cotation, bot après 20 s, sans cotation). Elo caché, rangs Bronze à Légende (`duel.ranking`). Entraînement contre un bot : ni cotation ni pack.
- **Récompenses** : 1 pack de combat par victoire en classé, 3 par jour (jour de Paris), 2 contre le même adversaire. Tutoriel : 1 pack la première fois. Pack de combat : taux du §23.0 ter, une Combo ou mieux, Édition Combat, lié avant 30 jours de compte.
- **Decks** : 15 cartes de la collection classique (une version Saison est un autre album), en autant d'exemplaires possédés, 2 au plus par jeu, coût 40.
- **Tutoriel** : decks et scénario imposés (cartes inventées, ids négatifs), le serveur impose le choix attendu à chaque tour. Les 10 étapes du §23.0 bis tombent aux tours 1 (stats, deck, énergie), 2 (la plus rapide frappe d'abord), 3 (attaque contre défense), 4 (défense contre défense), 5 (la carte survit), 6 (famille), 7 (énergie gardée, grosse carte) et 10 (fatigue, victoire).
- **Reste** : visuel rouge sang du pack de combat à l'ouverture (le pack s'ouvre avec le visuel standard), saisons de combat avec retour partiel des rangs et cosmétiques de fin de saison, tableau de bord d'équilibrage (§23.5), replays partageables, matchmaking entre plusieurs instances d'API (file en mémoire, une seule instance).

## 2026-10-16 — Lot 3c : restes terminés

- **Missions par saison** : réglage `missions.pool` (missions du jour et de la semaine et leur poids), édité dans l'onglet Missions du planificateur. Tirage pondéré stable (même joueur, même jour, même tirage), poids 0 = jamais. La liste de contrôle demande assez de missions actives pour le jour et la semaine.
- **Factions** : le thème de la saison prend la couleur du camp du joueur (accent éclairci jusqu'à 4,5:1), aussi pour le thème gardé ensuite. À la fin de la saison, le camp à la meilleure moyenne par joueur actif gagne : titre et cosmétiques (`factions.winnerRewards`, par défaut « Vainqueur des {name} », bannière et dos de carte) pour ses membres actifs, une fois.
- **Alertes** : bascule, J−3, prolongation et camp vainqueur partent au journal, au webhook Discord admin et par email à chaque admin (SMTP). Un envoi raté ne bloque jamais la bascule. L'envoi d'emails est passé dans `@pixpedia/db` (partagé API et worker).
- **Aperçu jour J** : `/saison?apercu=S1` pour les admins (bouton dans l'éditeur) : page Saison, set, récompenses, factions et thème de la saison comme à son ouverture, sans rien écrire. Le nom de la saison remplace « PRESS START » en dur sur l'en-tête et le pack de saison.
- **Bac à sable** (`pnpm sandbox`) : copie de la base (dev, ou prod lue seulement) dans `pixpedia_sandbox`, comptes de test (assidus, réguliers, occasionnels), S0 → remise à zéro → S1 → S2 joués par la vraie API et le vrai job, versement des récompenses de classement simulé, rapport (frise, alertes, participation, sets finis, HoF, factions, erreurs), copie supprimée. Avec des saisons raccourcies, seul le contrôle « simulation » est sauté (écrit dans le rapport). La remise à zéro de la bêta y est simulée : la commande arrive au lot 10, comme les événements (lot 7).
- **Première répétition complète** (16/10, copie de la base de dev, 20 comptes, vraies durées 84 + 7 jours) : S0 → remise à zéro → S1 → S2 joués sans erreur, 16 580 packs de saison ouverts. S1 et S2 passent toute la liste de contrôle (simulation comprise). Alerte J−3 envoyée tant que la remise à zéro n'est pas faite. Classement calculé puis versé à chaque fin de saison ; camp Nintendo vainqueur de S2 (7 membres récompensés). Sets finis en S1 et S2 : 7 comptes sur 20, soit les assidus seulement ; les réguliers (5 jours sur 7, un passage par jour) finissent vers 290 / 328. La simulation de l'économie fait finir son « régulier » vers la semaine 8 : ses hypothèses (jours joués, passages par jour) sont à rapprocher de ce profil avant la bêta.
- **À trancher** : une saison qui ouvre à 19 h (S1 proposée le 08/01 à 19 h) n'a aucun pack de saison avant le créneau de minuit, car seuls les créneaux après l'ouverture comptent. Soit on ouvre à minuit, soit le premier pack arrive à l'ouverture.
- Reste hors 3c : images des thèmes (300 Ko, seuls les jetons de couleur s'envoient), annonces sur Discord (lot 5), événements (lot 7), vraie remise à zéro (lot 10).

## 2026-10-16 — Classeur classique et albums de saison séparés

- **Constat** : un exemplaire de saison comptait comme un exemplaire classique partout où le jeu vérifie la possession. Une carte de saison (ex. Half-Life, Boss final en S0) débloquait la forge du Hall of Fame classique, son dos spécial et sa fiche « découverte », faisait avancer les sets classiques et retirait l'effet « nouvelle » au vrai tirage classique.
- **Décision (validée par Alexis)** : deux collections. Le **classeur** = collection classique seulement ; un **album par saison** (`/albums`, `/albums/:code`), lecture seule, avec la rareté du set de la saison et la progression ; la saison en cours garde la fabrication sur la page Saison.
- Forge, liste de souhaits, catalogue, sets, boutique, carte « nouvelle » du pack classique, pack collection et découverte de la fiche classique ne comptent que les exemplaires classiques. Une version Saison ne débloque que sa fiche Saison.
- Le classeur affiche « Aussi dans l'album S0 » sous une carte possédée dans les deux, avec un lien vers la version Saison. Le filtre « Saison » du classeur est retiré.
- Pas de migration, pas de rétroactivité à corriger : aucune forge ni récompense n'avait encore été obtenue grâce à une version Saison (lots ouverts depuis le 15/10).

## 2026-10-16 — Lot 3c : planificateur de saisons

- Derrière **`FEATURE_SEASON_PLANNER`** (onglet Saisons du back-office, coupé aussi pour les admins tant qu'il est fermé ; `pnpm worker:season` reste disponible). Règles pures dans shared `season-planner.ts`.
- **Statuts** brouillon → prête → programmée → en cours → transition → terminée. « Prête » exige la liste de contrôle entière (dates sans chevauchement, set conforme à `seasonSet.distribution`, simulation dans la cible `planner.simulationTarget`, passe et missions, carte et thème validés en aperçu, 4 annonces, **2 admins distincts**). Tout changement du contenu d'une saison prête ou programmée la ramène en brouillon et efface les validations.
- **Verrou** : une saison en cours, en transition ou terminée garde son set, ses taux et ses dates ; nom, description, teaser et carte de saison restent corrigeables, chaque changement au journal.
- **Bascule** (job `season-lifecycle`) : alerte à J−3 (une fois, journal + `DISCORD_ADMIN_WEBHOOK` facultatif) ; à J0, si la suivante n'est pas programmée (ou attend la remise à zéro de la bêta), la saison en cours est **prolongée de 7 jours** et la suivante décalée d'autant. S1 a `requires_beta_reset` : elle ne démarre qu'une fois `beta_reset_at` renseigné par la commande de remise à zéro (lot 10).
- **Générateurs du set** : best-of (époques), par faction (familles de plateformes IGDB, le reste en « multiplateforme », rareté au rang dans son camp), copie d'une autre saison (S1 = set de S0). Édition à la main ligne par ligne.
- **Factions** génériques (`season_factions`, `user_factions`, `faction_points`, `season_fronts`) : camp choisi une fois ; points au pack de saison, à chaque carte de son camp **révélée** (anti-fuite : rien à l'ouverture), au set fini ; ×2 sur le front de la semaine (`factions.points`). Classement en moyenne par joueur actif.
- **Thèmes** envoyés depuis le planificateur : jetons de couleur seulement (`ui_themes.vars`), contrôle AA 4,5:1, appliqués par variables CSS sur `<html>` (jamais dans les cartes). Les thèmes livrés en CSS (PRESS START) ne se modifient pas ici. Le thème d'une saison suit `seasons.theme_slug` : PRESS START est actif et gardé en S0 comme en S1.
- **S1 et S2** prêtes à importer : `seasons/S1-press-start.json` (13 semaines, dates proposées 08/01/2027) et `seasons/S2-console-wars.json` (09/04/2027, 60/60/45/45/50 + 68 multiplateforme). En dev : 328 cartes conformes, simulation semaine 8 ; restent l'aperçu et les 2 validations. Les dates sont des propositions à confirmer.
- **Reste pour plus tard** : bac à sable à horloge accélérée sur une copie de la base (critère du lot 10), thème décliné par faction et dos de carte du camp vainqueur, liste des missions par saison (seuls les réglages `missions.*`), envoi des annonces sur Discord (lot 5), email aux admins à la bascule, images des thèmes (300 Ko).

## 2026-10-16 — Lot 3b : récompenses de saison

- Derrière **`FEATURE_SEASON_REWARDS`** (le moteur reste sous `FEATURE_SEASONS`). Tous les réglages dans `economy_config` : `seasonSet.tiers`, `collectionPack`, `season.topRewards`, `season.percentRanks`, `season.participation`. Règles pures dans shared `season-rewards.ts`.
- **Paliers du set** (Bronze 50 %, Argent 80 %, Or 100 %, Or rapide avant la fin de la semaine 8) : versés dans la transaction de la carte qui les franchit (révélation ou fabrication), une fois chacun (`season_tier_claims`) : packs collection, cosmétiques (`user_cosmetics`), titre (texte gardé dans la référence).
- **Pack collection** : type `collection` (migration 0035), ouvert par `/packs/open` sur les packs gagnés (`user_seasons.collection_packs`, même après la saison) : 5 cartes du pool du pack de base (jeux connus), jamais du set de la saison qui l'a donné, la dernière au moins Combo, toutes liées. Le thème PRESS START étant un « best of » de toutes les époques, le pack prend tout le catalogue connu hors du set.
- **Participation** (20 packs de saison et palier 5) : numéro dans l'ordre d'arrivée (verrou par saison) et carte de saison donnée tout de suite (S0 « Testeur de la première heure », S1 « Pionnier PRESS START », maquette section 3), liée et jamais fabricable.
- **Classement** en direct (`/season/leaderboard`) : heure exacte, puis passe, puis ancienneté ; comptes créés avant la saison (réglable par saison : `season.leaderboard.requireAccountBeforeStart`, ajouté le 14/11 car la S0 de la bêta excluait tous les joueurs arrivés après son lancement), email vérifié, pas sanctionnés (`users.sanctioned_at`, nouveau). Récompenses du top 100 (Légende, Top 100, carte Holo numérotée) et des rangs en % des participants **calculées** à la fin des packs par le job `season-lifecycle`, **versées** après vérification à la main : `pnpm worker:season awards S0 [--grant]`.
- **Thème d'interface** PRESS START (`ui_themes`, `user_ui_themes`) : activé pour tous pendant la saison, choix dans Profil → Apparence (saison en cours, Pixpedia, thèmes gardés), gardé pour toujours par les participants à la fin de la saison. Variables CSS dans `apps/web/src/themes/press-start.css` (quelques Ko, livré avec l'appli plutôt que servi à part), posé avant le premier affichage par `index.html` (`data-ui-theme`). Les cartes et l'ouverture gardent la DA Pixpedia. Contraste AA vérifié à la main.
- Une saison sans date de fin (S0) reste en cours : pas de classement final tant que sa fin n'est pas fixée (`worker:season end`).
- Reste pour plus tard : la conversion des jetons restants en fin de saison (`seasonTokens.endConversionMax`), le set permanent « Cartes de saison », l'affichage des titres et cadres sur un profil public (lot 5).

## 2026-10-16 — Classeur : éditions compact / complet, version Saison, plaque Boss final, recherche

- **Classeur et cartes possédées d'un set** : modes Compact (par défaut, une vignette par jeu, édition choisie ou meilleure, flèches ‹ › / points / ← → / balayage) et Complet (une vignette par édition, ordre fixe). Règles pures dans shared `editions-view.ts` ; choix par jeu dans `user_card_display` (migration 0034, `PUT /collection/display/:gameId`) ; mode dans l'URL et le profil (`view`). Les exemplaires d'une même édition sont regroupés : deux Arène d'événements différents font une vignette Arène. Le compteur de collection compte des jeux.
- Le classeur n'est **pas virtualisé** (il ne l'était pas avant) : pagination « Afficher plus » + rendu à la demande ; une vignette = un élément de la grille.
- **Version Saison** : rareté effective (`effectiveRarity`, shared `card-version.ts`) = rareté du set de la saison de l'exemplaire, pour toujours. Fiche `?version=S0` avec sélecteur Classique / Saison (rareté, cadre, dos, taux du pack, exemplaires) ; classeur, récap et page Saison ouvrent la version Saison ; catalogue « Aussi dans le set … en rareté … ».
- **Plaque « BOSS FINAL »** sous la couronne (remontée à −38 px), sur toutes les éditions, au-dessus des effets (maquette du 16/10).
- **Recherche** : le champ ne perd plus de lettres (il ne reprend plus la valeur de l'URL qu'il vient d'envoyer), une réécriture de l'URL ne remonte plus en haut, requête précédente annulée, anciens résultats gardés pendant le chargement ; recherche **mot par mot** (« zelda breath » trouve Breath of the Wild).
- Pas de vitrine de profil pour l'instant : le choix d'édition y sera repris quand elle existera.

## 2026-10-15 — Cartes : la rareté passe devant (Boss+), sens de rotation unique, Full art

- **Boss, Boss final, Hall of Fame** : cadre, ornements et dos de rareté toujours conservés ; l'édition s'ajoute en calques (maquette `pixpedia-rarete-editions.html`). Arène : 2ᵉ cadre néon et LED, projecteurs, foule, bandeau, bas violet. VIP : 2ᵉ cadre or ciselé et couronne, reflet et points d'or, liseré, bas doré. Combat : 2ᵉ cadre acier riveté et liseré rouge, rayures, épées, bas rouge, bandeau « Gagnée en duel » (visuel prêt pour le lot 4, `CardData.combat`). Saison : sceau et bandeau seulement. Full art : illustration dans le cadre de rareté, zoom lent. Dos : dos de rareté, même 2ᵉ cadre, emblème dans un coin, reflet pour le Holo.
- Starter à Combo : inchangé (l'édition peut remplacer le design), priorité des dos Arène > Full art > Holo > Saison > Combat > VIP / Événement > standard.
- **Nouvelle carte Hall of Fame** : couronne de lauriers pixel au-dessus de la carte, plaque descendue, nom sur une ligne. Les cellules de grille ont une marge haute à la taille de la carte (rendu à la demande sans couper la couronne).
- **Sens unique** : retournement de droite à gauche partout (la révélation Boss était déjà dans ce sens ; carte du classeur, Holo, Full art et Arène corrigés) ; la demande précédente « sens inversé » du drop Boss est remplacée par cette règle. Reflet or et holo sans aller-retour.
- **Révélation Full art** : plus de bandes ni de travelling vertical ; flash blanc puis dézoom 1,35 → 1 ; le masque du gros plan est retiré à la fin pour laisser les ornements entiers.
- Correctif au passage : la fin d'un retournement de carte n'était jamais enregistrée (minuteur annulé), sans effet visible.

## 2026-10-15 — Éditions commerciales et « Afficher comme »

- **Éditions commerciales regroupées** (Deluxe, Gold, Complete, GOTY, Special… : `version_parent` IGDB, type `version`) sous la carte de leur jeu, comme les remakes : environ 3 900 cartes en double disparaissent (Rainbow Six Siege en avait 9). Votes et popularité additionnés. Les exemplaires possédés sont rattachés à la carte du jeu (`merge-editions`), leur édition est gardée.
- **« Afficher comme »** (fiche carte, demande d'Alexis) : le joueur choisit l'édition affichée pour une carte, parmi la carte d'origine et les éditions **qu'il a déjà tirées** (`user_edition_unlocks`, gardées même après recyclage). Nom, jaquette, année et plateforme changent partout chez lui (classeur, sets, saison, souhaits, doublons) ; rareté, stats et sets restent ceux de la carte. Choix dans `user_card_looks` (`PUT /cards/:id/look`).
- Une édition commerciale affichée n'a pas de bandeau (son nom suffit) ; un remake ou remaster garde son bandeau.
- **Jaquette par défaut = celle du jeu d'origine** (demande d'Alexis) : la règle « jaquette du remake le plus récent » du lot 1 est retirée (`display_cover_game_id` supprimée, migration 0033). Une autre jaquette s'obtient en tirant l'édition puis en la choisissant dans « Afficher comme ». L'étiquette d'édition est accrochée sous la carte, pas sur l'illustration.
- Une carte d'un set de saison n'est jamais supprimée par un recalcul de série.

## 2026-10-15 — Lot 3a : moteur de saison

- **Saison** (`seasons`, `season_cards`) créée par `pnpm worker:season create S0 --name "PRESS START" --starts … --play-days 28 --transition-days 7 --economy docs/sim/s0-accelere.json` : set « best of » de 328 cartes (`generateBestOfSet`, 5 époques, 2 cartes par franchise au plus), rareté du set selon la place dans l'époque, réglages propres à la saison dans `economy_config`. Statuts `draft` → `scheduled` ; la saison joue entre `starts_at` et `play_ends_at`, puis transition jusqu'à `ends_at`. Dates calculées en jours de Paris (changement d'heure compris).
- **Packs de saison** : un type `pack_types` « season » (inactif en boutique, cartes liées), ouvert par la même route `/packs/open` et la même révélation (règle anti-fuite inchangée). Stock du jour calculé à la demande (`seasonDailyStock`, créneaux de `seasonPack.hours`, perdus à minuit), puis packs bonus du passe. Taux `seasonPack.odds`, 5 cartes différentes par pack, Hall of Fame qui manque garanti au `seasonPack.hofGuaranteeEvery`e pack sans Hall of Fame (sinon Boss final qui manque), protection anti-doublon sur le 1er pack du jour (1 carte qui manque à 80 % du set, 2 à 95 %).
- **Édition Saison** : exemplaire à part (`user_cards.season_id`, toujours lié), un seul par carte ; un doublon devient des **jetons de saison** (`seasonTokens.perDuplicate`) ; le set complet est daté à la seconde (`user_seasons.completed_at`, pour le classement du lot 3b). Jamais recyclée. Rareté affichée = rareté du set de saison.
- **Jetons** : fabrication d'une carte qui manque (`seasonTokens.craftCost`), `POST /season/craft`. Conversion de fin de saison : lot 3b.
- **Passe** (40 paliers gratuits) : XP 1 par pack de base, 5 par pack de saison, 10 par mission du jour, 40 par mission de la semaine, seulement pendant les jours de jeu ; récompenses de chaque palier versées tout de suite (packs bonus, jetons, Pixels, éclats journalisés `season_pass`, cosmétiques `user_cosmetics`), puis 1 pack bonus tous les 300 XP (10 au plus). XP de duel, de pronostic et de set complété : avec leur lot.
- **Pixels** : un pack classique pour 100 Pixels, 3 par semaine (`pixel_weekly`) ; le pack rejoint le stock de packs gratuits, au-delà du maximum s'il le faut (cartes libres : les Pixels ne viennent que du passe gratuit).
- **Missions de saison** (`day_season_all`, `week_season_20`) proposées seulement quand `FEATURE_SEASONS` est ouvert. Cadeau de la 1re semaine (2 packs bonus) versé à l'ouverture de la page Saison dès qu'une saison joue.
- **Forge** : la limite par saison compte sur le code de la saison en cours (trimestre hors saison).
- **Front** : onglet « Saison » à la place de « Sets » (Sets reste dans « Plus » et la barre latérale). Page Saison : packs du jour, rappel dans la dernière heure avant minuit, passe de combat, boutique Pixels, set avec silhouettes et fabrication. Édition Saison (cadre vert et ambre, sceau, bandeau « Liée »), dos BIOS (dos spécial : jamais pendant l'ouverture) et pack PRESS START repris de la maquette, section 3 (`apps/web/src/card/season.tsx`, keyframes `ps-`).
- Flag coupé : rien ne change pour les joueurs (pas d'XP, pas de pack de saison, pas d'onglet).

## 2026-10-15 — Lot 2 : économie

- **Simulation d'abord** (`pnpm sim:economy`, `packages/shared/src/sim-economy.ts`) : modèle de la spec §26 sur les vraies données (pack de base par rareté, prix moyen de la boutique) et les réglages d'`economy_config`, profils occasionnel (1 jour sur 2, 8 packs), régulier (95 %, 20) et assidu (40), graine fixe, réglages à essayer en JSON (`--config`). Résultats validés par Alexis : stock médian à J90 de 141 / 915 / 2 937 éclats, régulier 308 packs de boutique par an, set de saison fini en J52 (semaine 8), inflation supprimée.
- **Passe à 140 XP par palier** (100 dans la spec) : régulier fini en semaine 10, assidu en semaine 7-8 ; l'occasionnel s'arrête vers le palier 19 (cible de la spec : 26 à 28), largement au-dessus du palier 5 de participation.
- **Forge** : 0,75 Hall of Fame par régulier et par saison (cible 0,3 à 0,6) ; rien changé avant la bêta, la limite de 1 par saison suffit, à ajuster sur le tableau de bord.
- **S0 accélérée** (`docs/sim/s0-accelere.json`, à appliquer à la saison S0 au lot 3) : 10 packs de saison par jour, jetons ×2, Hall of Fame garanti tous les 60 packs, passe à 60 XP par palier ; régulier : set fini en J23, passe en J22.
- **Recyclage** : barème d'`economy_config`, plafond de 700 éclats par semaine, **1 200 depuis le 06/12** (lundi 0 h, Paris) compté sur les éclats et les éclats liés ; au-delà, les doublons restent dans le classeur ; l'action groupée recycle d'abord ce qui rapporte le plus ; le recyclage automatique des Starter s'arrête au plafond.
- **Boutique** : 10 packs payés en éclats par semaine, pack standard en plus compris ; refus sans débit.
- **Éclats de départ et de connexion** : 300 à l'inscription, 15 par jour de connexion (30 les 7 premiers jours du compte), versés au premier `/me` du jour de Paris. La date de création du compte suit l'heure du jeu (temps accéléré).
- **Forge** : cartes découvertes seulement, coût par rareté, 1 Hall of Fame et 3 Boss finals par saison (trimestre de Paris en attendant les saisons), exemplaire à part (`user_cards.forged`) lié, finition normale, jamais recyclé ni échangé ; idempotente. Liste de souhaits de 5 cartes découvertes, jauge à l'accueil.
- **Missions** : 3 du jour (une remplaçable par jour), 3 de la semaine, 1 « découverte » par jour pendant 7 jours (récompense de 20 éclats, non chiffrée par la spec) ; tirage stable par joueur et période ; jamais de paiement ni d'achat en boutique (la mission « ouvrir un pack de la boutique » a été écartée pour cette raison) ; missions de saison, de communauté et de pronostics à ajouter avec leur lot (`requires`).
- **7 premiers jours** : franchise favorite parmi 8, modifiable pendant la semaine, le 1er pack en contient un jeu (Combo ou mieux si possible). Le Boss avant le 15e pack est déjà garanti par la garantie de 10 packs. Cadeau de la 1re semaine (2 packs de saison bonus) enregistré dans `user_rewards`, versé au lot 3.
- **Soldes existants** conservés ; comptes au-dessus de 6 000 éclats listés dans l'onglet Équilibrage.
- Flag coupé : règles d'avant (ancien barème, pas de plafond, pas de limite, pas de missions).

## 2026-10-15 — Lot 1 : jeux connus, rareté v2, éditions (première partie)

- **Notes et raretés définitives figées au début de la S1** (et non avant la bêta) : la série reste un brouillon recalculable pendant toute la S0.
- **Données IGDB ajoutées** : versions d'un jeu (`game_versions` : remakes, remasters, portages listés sur l'original), `version_parent`, `hypes`, collections, et popularité (`popularity_primitives` : vues de la page, « veulent y jouer », « y jouent », « y ont joué »), rafraîchie chaque semaine dans le créneau de la sync. Les portages (type 11) sont importés comme éditions (`edition:port`), jamais comme cartes. Les indicateurs Steam ne sont pas utilisés (jeux PC seulement).
- **Éditions regroupées** : un original et ses versions forment une famille, une seule carte (l'original ; si l'original ne peut pas être une carte, la version éligible la plus ancienne). Votes et popularité de toute la famille s'additionnent, la note est la moyenne pondérée par les votes. `games.merge_override` garde un jeu en carte à part (décision manuelle, à trancher sur la liste des gros remakes : RE2 2019, RE4 2023, TLOU Part I, XCOM, Black Mesa…).
- **Jeu connu** : 20 votes ou plus, ou popularité en rang ≥ 55 (rang parmi les jeux qui ont des données ; pondération « y ont joué » 50 %, « veulent y jouer » 25 %, vues 15 %, « y jouent » 10 %), et une description. Un premier essai en rang sur tous les jeux faisait passer des jeux pas encore sortis (les deux tiers des jeux n'ont aucune donnée) : corrigé. Le pack de base ne tire que dans les jeux connus ; les autres restent des cartes Starter, dans les sets et la boutique.
- **Rareté v2** (`packages/shared/src/rarity.ts`, réglages dans `series.rarity_params`) : score = note fiabilisée × notoriété (moitié votes sur échelle log jusqu'à 6 000, moitié popularité sur échelle réelle : en rang, tous les grands jeux plafonnaient à 100). Classement par année à partir de 1990, groupes 1985-1989 et avant 1985 (moins d'une centaine de jeux bien notés par an avant 1990). Paliers en part des jeux connus du groupe, arrondis au-dessus : Hall of Fame 1 % (3 au moins), Boss final 3 %, Boss 6 %, Combo 14,5 %, Bonus 37,5 %, le reste Starter ; votes minimum 120 / 60 / 30 / 15 (un jeu qui ne les a pas descend). Hall of Fame à 1 % et arrondi au-dessus à la demande d'Alexis : Minecraft (12 éditions, la plus forte popularité de 2011) et Dark Souls sont Hall of Fame en 2011.
- **Pack de base** : taux par carte 55 / 28 / 12 / 4 / 0,9 / 0,1 (migration 0024, journalisée), mêmes taux pour la boutique ; garantie Boss après 10 packs gardée. Tableau des taux simplifié en « Chaque carte ».
- **Jeux récents** : sortis il y a moins d'un an, hors des packs (de base et boutique) avant 6 mois et 10 notes ; ils restent au catalogue.
- Résultat en dev : 196 420 cartes, 18 181 jeux connus, 7 856 éditions regroupées. Pack de base : 6 614 Starter, 6 654 Bonus, 2 466 Combo, 1 047 Boss, 527 Boss final, 200 Hall of Fame. Un joueur régulier aurait toutes les cartes du pack de base en environ 27 ans avec les seuls packs (le Hall of Fame bloque) : collection de long terme voulue, le set de saison étant l'objectif qu'on finit.
- **En prod le 15/10** : 196 421 cartes, 18 176 jeux connus, pack de base de 17 502 cartes (6 610 Starter, 6 653 Bonus, 2 465 Combo, 1 047 Boss, 527 Boss final, 200 Hall of Fame). Premier essai annulé (transaction entière) : `card_reviews` empêchait de supprimer les cartes des remakes fusionnés ; la revue d'une carte retirée part maintenant avec elle. 108 lignes possédées (3 comptes de l'équipe) sont des éditions à fusionner.
- **6 familles du duel** : Action (combat, beat'em all, arcade, flipper, plateforme, musique), Stratégie (stratégie, tactique, MOBA, simulation), Réflexion (puzzle, quiz, cartes et plateau), Tir, Course & Sport, RPG & Aventure (RPG, aventure, point and click, visual novel). Le puzzle compte comme un genre à part entière. Un jeu connu sur trois est à égalité de genres : la plus petite famille l'emporte (avec RPG en premier, RPG & Aventure prenait la moitié des jeux ; désormais 9 à 26 % par famille). L'équilibre réel sera mesuré par `sim:duel` (lot 4).
- **Jeux récents** : rareté provisoire, Combo au maximum, sans prendre de place aux jeux installés de leur année (_Resident Evil Requiem_, _007 First Light_, _Pragmata_ étaient Hall of Fame sur leur popularité de lancement).
- **Édition de chaque exemplaire** : tirée en proportion des votes parmi l'original et ses versions, gardée à la révélation dans `user_card_editions` (combien d'exemplaires de la ligne `user_cards` sont tel remake ; le reste est l'original). Les doublons se comptent toujours par carte, sans toucher au recyclage ; un déclencheur SQL retire d'abord les originaux, puis l'édition la plus nombreuse, quand le nombre d'exemplaires baisse. Bandeau de la maquette (section 3 bis) avec la jaquette, l'année et les plateformes de l'édition ; éditions possédées listées sur la fiche.
- **Fusion des remakes déjà possédés** (`pnpm worker:merge-editions`, `--dry-run` d'abord) : en prod, 108 lignes, 113 exemplaires, 3 comptes (tous de l'équipe), 5 lignes devenues des doublons ; 4 709 exemplaires avant et après ; journalisé (`merge_editions`).
- **Remakes gardés à part** (`merge_override`) : aucun pour l'instant, tous fusionnés ; liste des plus notés (RE2 2019, RE4 2023, TLOU Part I, XCOM, Black Mesa…) soumise à l'équipe.
- **Jaquette de la version la plus récente** (demande d'Alexis, « plus clean ») : une carte fusionnée affiche la jaquette de son remake ou remaster le plus récent (`games.display_cover_game_id`, à date égale le plus voté, jamais un portage) : Age of Empires II prend celle de la Definitive Edition, Half-Life celle de Black Mesa, The Last of Us celle de la Part I. Nom, année et sets restent ceux de l'original ; un exemplaire tiré dans une édition garde la sienne. 1 783 cartes concernées en prod.
- **Reporté** : édition de `merge_override` dans le back-office (aujourd'hui en base seulement), remontées manuelles de rareté (« monuments » comme Pong ou Metal Gear Solid) à la demande.

## 2026-10-15 — Socle des lots

- **Feature flags** : un par lot (`FEATURE_CATALOGUE` … `FEATURE_TRANSLATION`) plus `FEATURE_EMAIL_VERIFICATION`, tous coupés par défaut. Table `feature_flags`, changement journalisé dans `moderation_log` (`action = 'flag'`), effet immédiat dans l'API et en 5 s au plus dans le worker (cache). Une route d'un lot coupé répond 404, comme si elle n'existait pas ; **les admins voient et utilisent les lots coupés**, pour les tester en prod avant de les ouvrir.
- **`economy_config`** : une ligne par clé, globale ou par saison (la clé étrangère vers `seasons` viendra au lot 3). Chaque clé a un schéma : une valeur invalide est refusée à l'écriture et ignorée à la lecture. Valeurs de départ = celles de la spec §26 ; le back-office les affiche avec leur source, la modification se fera dans le planificateur de saisons (lot 3c). Les valeurs déjà en service (barème actuel, prix de boutique) ne sont pas encore lues depuis la config : elles basculent avec le lot 2, qui les change.
- **Heure du jeu** : tout le calendrier se calcule à l'heure de Paris (journées de 23 h et 25 h aux changements d'heure testées). Temps accéléré `SEASON_TIME_SCALE` avec une origine commune à l'API et au worker (`SEASON_CLOCK_ORIGIN`, minuit à Paris par défaut), toujours désactivé en production. Limite connue : en temps accéléré, le décompte des packs du front reste en temps réel (il se recale à chaque lecture de `/me`) ; à reprendre avec la page Saison si besoin.
- **Planificateur unique** : la boucle de sync IGDB est remplacée par un planificateur (un passage par minute) qui lance les jobs dus, noté dans `job_runs`, avec un index unique qui empêche deux exécutions simultanées et une reprise des exécutions interrompues. La sync IGDB n'est jamais rattrapée en dehors de son heure (`maxLateMinutes: 60`), pour que dev et prod ne dépassent pas 4 requêtes/s à deux ; au premier démarrage, l'échéance manquée est notée « sautée ».
- **Barre d'onglets mobile** : Accueil, Classeur, Sets, Profil et « Plus » (le tiroir existant, avec tout le menu, l'avis et le compte). Sets laisse sa place à Saison au lot 3. Libellés en Silkscreen, trait rune sur l'onglet actif (maquette, thème d'interface). Bandeau Hall of Fame, toasts et défilement automatique (`scroll-padding-bottom`) passent au-dessus.
- **Vérification d'email** : lien de 48 h à usage unique (seul le hash est stocké), valable sans être connecté, refusé si l'email du compte a changé ; renvoi 3 fois par heure. SMTP de prod : le compte `noreply@alex2.fr` du site alex2.fr (Infomaniak, port 587), expéditeur « Pixpedia », connexion vérifiée le 15/10 ; `FEATURE_EMAIL_VERIFICATION` reste coupé jusqu'à son ouverture dans le back-office ; sans SMTP, le lien est seulement écrit dans les logs, et seulement en dev. Politique de confidentialité complétée.
- Corrigé en passant : le back-office débordait en largeur sur mobile dès qu'un tableau était large (élément de grille sans `min-width: 0`).

## 2026-10-15 — Lot 0 : audit avant la bêta

La bêta fermée attend que le jeu soit complet (spec v1.9 : saisons, économie, duel, communauté). Le travail est découpé en lots validés un par un (`docs/roadmap.md`). Audit fait sur le code et sur la base de prod en lecture seule : 3 comptes, tous de l'équipe, 4 079 cartes possédées, série S0 encore en brouillon. Spec passée en v1.10 pour refléter les décisions ci-dessous.

- **Règle des 6 mois et 10 notes (§3.3)** : seulement pour les jeux sortis il y a moins de 6 mois. Appliquée à tout le catalogue, elle le ramenait de 198 467 à 10 865 cartes, sans un seul Starter.
- **Jeux inconnus** : deux cartes tirées sur trois en prod venaient de jeux avec moins de 10 votes. Le pack classique ne tirera plus que dans les jeux « connus » (§26.4), calculés aussi avec les indicateurs de popularité d'IGDB. Les autres restent des cartes du catalogue et des sets.
- **Rareté** : les minimums par décennie donnaient Boss ou Combo à des jeux des années 70 avec 9 à 14 votes. Ajout d'un nombre de votes minimum par rareté haute et baisse des minimums par décennie, seuils fixés au lot 1 sur liste d'exemples.
- **Taux du pack classique** : par carte, 55 / 28 / 12 / 4 / 0,9 / 0,1 (Starter → Hall of Fame), au lieu du tirage par emplacement (environ 45 / 27 / 21 / 5,4 / 1,6 / 0,2 par carte). Sinon le pack classique donnait plus de Combo que le pack de combat, censé être boosté. Garantie Boss après 10 packs conservée.
- **Familles** : passage aux 6 familles du duel (§23.0) au lot 1, tant que la série est en brouillon.
- **Set de saison** : rareté propre au set (rang de prestige dans le set, 100 / 90 / 70 / 40 / 20 / 8). La carte classique garde sa rareté du catalogue.
- **S0** : 5 semaines (4 de jeu, 1 de transition avant la S1). Même set que la S1, rythme accéléré dans son `economy_config`, valeurs fixées par la simulation (cible : set fini par un régulier vers la fin de la semaine 3).
- **Menu** : barre d'onglets en bas sur mobile (Accueil, Classeur, Saison, Profil, et « Plus » pour le reste), barre latérale sur desktop.
- **Boutique** : prix 75 / 100 / 150 éclats selon la taille du set conservés, en configuration.
- **Éditions** : colonnes `edition_parent_id`, `edition_kind`, `merge_override` ; `parent_game_id` reste aux DLC et extensions.
- **Email** : vérification activée (obligatoire pour le classement et le parrainage), envoi par SMTP configuré dans `.env`.
- **Rappel de 23 h** : bandeau dans l'application pour tous, notification push activée par le joueur.
- **Série** : la série « S0 » (catalogue) est renommée « Série 1 » pour ne pas la confondre avec la saison S0, et figée au lot 10, juste avant la bêta.

## 2026-10-14 — DLC, extensions et éditions en quarantaine

- **Revue Boss et plus** : validée en bloc à la demande d'Alexis (1 725 cartes, journal `review_all`).
- **Éditions en quarantaine** (Baldur's Gate 3 Digital Deluxe, Mass Effect Andromeda Deluxe, GTA V Premium, Watch Dogs Vigilante…) : la règle R4 (contenu sexuel + moins de 10 votes) les attrapait parce qu'une édition a peu de votes à elle. Une édition (« Jeu : Édition », « Jeu - Édition ») et un DLC comptent maintenant les votes de leur jeu de base (`baseVotes`, titres comparés par `normalizeTitle`, chiffres romains compris ; jeu principal IGDB `parent_game`). La quarantaine est reclassée à chaque import (`reclassifyFromDb`, ou `pnpm worker:reclassify`). Restent en quarantaine les vrais contenus adultes (mots-clés) et 8 jeux obscurs.
- **DLC et extensions** : types IGDB 1 (DLC), 2 (extension) et 4 (extension autonome) ajoutés. Toutes les extensions sont gardées ; les DLC seulement à partir de 5 votes (`MIN_DLC_VOTES`, sinon `inclusion:minor_dlc`) : sur 10 320 DLC, la plupart sont des costumes ou des objets. Packs (skins, musiques), épisodes et saisons restent exclus. Badge « DLC » / « EXTENSION » sur la carte, « Extension de _jeu_ » avec lien sur la fiche (`games.parent_game_id`). Import ciblé : `pnpm worker:import --types 1,2,4`.
- En dev : 2 215 DLC et extensions éligibles, série S0 passée de 196 165 à 198 409 cartes. La série étant un brouillon, les seuils de rareté (percentiles) bougent un peu : quelques cartes existantes peuvent changer de rareté.

## 2026-10-14 — Phase 7 : bêta fermée

- **Inscription sur invitation** : `REGISTRATION_MODE=invite` (prod, `docker-compose.prod.yml`) ; codes `PIX-XXXX-XXXX` créés dans le back-office (nombre d'inscriptions, expiration, note), vérifiés et consommés dans la transaction d'inscription ; lien d'invitation `?invitation=CODE` qui pré-remplit le formulaire. Les comptes existants ne sont pas touchés. `GET /auth/config` dit au formulaire s'il faut un code.
- **CGU obligatoires** à l'inscription (`termsAccepted`, date gardée dans `users.terms_accepted_at`).
- **Pages légales** `/mentions-legales`, `/confidentialite`, `/cgu` (pied de page) : éditeurs repris du site alex2.fr (Alexis Rodrigues Dos Reis et Alexandre Bouvy, GIE « Alex 2 Dev » en cours de constitution), hébergement par Alexandre Bouvy, Cloudflare en transit. Texte de travail, à faire relire avant toute fonction payante.
- **Suppression de compte** (RGPD) depuis les réglages : mot de passe et « SUPPRIMER », effacement en cascade de toutes les données du joueur.
- **Retours** : bouton « Donner mon avis » dans le menu (bug, idée, équilibrage, autre, avec la page), onglet Retours du back-office.
- **Équilibrage** : onglet du back-office (joueurs actifs, packs par jour, raretés tirées comparées aux taux publiés, éclats, packs de boutique les plus ouverts) et taux du pack standard modifiables (100 % par emplacement, appliqués aussi à la boutique, journalisés).
- **Sauvegardes** : Pixpedia ajouté au `dump-all-db.sh` existant du serveur (tous les jours à 5 h, disque de sauvegarde séparé `/mnt/backups`), conservation 14 jours comme annoncé dans la politique de confidentialité ; restauration testée le 14/10 (mêmes comptes, cartes et migrations que la prod). Journaux Docker de la prod plafonnés (3 × 10 Mo).

## 2026-10-14 — Phase 6 : modération

- **Signalement** (`POST /games/:id/report`, bouton « Signaler ce jeu » sur la fiche) : motifs contenu sexuel ou inapproprié, jaquette, information fausse, autre ; un signalement ouvert par joueur et par jeu, 10 par heure. Au 3e signalement de joueurs différents (`REPORT_QUARANTINE_THRESHOLD`), quarantaine automatique ; les signalements restent ouverts pour qu'un modérateur tranche.
- **Décisions gardées aux réimports** : `game_moderation` (`approved` lève la quarantaine automatique des règles R3/R4, `quarantine` la force, `cover_hidden` remplace la jaquette par le visuel neutre) lue par le worker et passée à `classifyGame` ; l'exclusion passe par `blocked_games` (raison et auteur). Les règles d'exclusion et d'inclusion restent prioritaires sur toute décision.
- **Effet immédiat** : la décision change `games.status` tout de suite ; le tirage ignore les jeux non éligibles (case ignorée, nouveau tirage) sans attendre le calcul de série ; les sets les masquent sauf à ceux qui les possèdent ; les exemplaires possédés restent dans les classeurs.
- **Back-office** `/admin` (rôle `admin`, donné par `pnpm worker:admin <pseudo>`, jamais à la main) : signalements regroupés par jeu, quarantaine (les plus connus d'abord), revue initiale des cartes Boss et plus (« OK » / « Problème », progression), journal `moderation_log`. Jaquettes floutées par défaut dans le back-office.
- Les 867 jeux en quarantaine et les 1 725 cartes Boss et plus de la prod restent à revoir à la main avant la bêta.

## 2026-10-14 — Boutique d'éclats

- Validé avec Alexis : une page Boutique et un pack par set assez grand, prix « option B » (plus de 1 000 cartes : 75 éclats ; 200 à 1 000 : 100 ; moins de 200 : 150). 356 packs en dev (6 décennies, 51 années, 23 genres, 21 thèmes, 58 plateformes, 64 franchises, 71 développeurs, 62 éditeurs).
- Les 10 packs écrits à la main sont remplacés par la génération (`rebuildShopPacks`) ; ils gardent leur id et leur nom (code stable « type-clé », le pack RPG est renommé `genre-role-playing-rpg` par la migration 0016).
- **Tirage sans copie** : avant, chaque pack thématique recopiait son set dans `draw_pool` ; à 350 packs, plus d'un million de lignes de plus à chaque calcul de série. Les packs de set tirent maintenant dans `set_cards` (colonnes `rarity` et `draw_idx`, 1..n par set et rareté, `null` si la carte n'est pas tirable) avec les compteurs `set_draw_counts`. `draw_pool` ne garde que le pack standard (196 057 lignes).
- `/packs` ne liste plus que les packs hors boutique ; `GET /shop` (packs, progression du joueur dans chaque set, « À la une ») et `GET /packs/:id` (écran d'ouverture).
- « À la une » : 6 packs tirés de façon stable à partir du numéro de semaine (lundi 0 h UTC), les mêmes pour tous les joueurs.

## 2026-10-14 — Retours de test iPhone

### 1. Rareté visible avant la révélation

- **Cause** : l'ancienne carte se retournait en 3D (`preserve-3d`, `rotateY(180deg)`, faces en `backface-visibility: hidden`). Les enfants du recto créent leurs propres calques (`filter: drop-shadow`, reflet `.c-sheen::after` animé, feuille holo, étincelles) : WebKit, et parfois Chrome selon le GPU pendant une animation, aplatit ces calques et n'applique plus `backface-visibility`, d'où le recto en miroir à travers le dos. Seconde fuite : l'ancien `/packs/open` renvoyait toutes les raretés.
- **Correction** (en ligne depuis le 13/10 au soir, complétée ici) : une seule face rendue, recto monté à 90° ; révélation carte par carte côté serveur (`POST /packs/openings/:id/reveal`, un aller-retour par toucher) ; clé React `${ouverture}-${index}` par carte, qui remet tout à zéro entre deux cartes.
- Test `e2e/anti-leak.spec.ts` sur WebKit (iPhone 13), Chromium et Firefox : 50 ouvertures d'affilée (1 et 7 packs), le DOM de l'écran d'ouverture ne contient ni texte, ni classe, ni `data-*`, ni couleur de rareté tant que la carte est cachée.

### 2. Dos spécial seulement si la carte est découverte

- `discovered` = une ligne `user_cards` existe pour le joueur et la carte (les lignes ne sont jamais supprimées : le recyclage garde un exemplaire, un échange futur gardera la ligne). Calculé côté serveur dans `/cards/:id` (exemplaires possédés), `/sets/:type/:key` (possédée) et `/collection` (toujours vrai).
- L'API n'envoie aucun type de dos : le front le calcule avec `getCardBack(card, { special, discovered })`, qui renvoie `standard` sans découverte. Une carte tirée mais pas encore révélée n'est pas découverte (elle n'est pas encore dans `user_cards`).
- Les drops du catalogue gardent le dos standard dans tous les cas.

### 3. Stock de packs figé à 0

- **Cause** : l'accueil appelait `/me` une seule fois quand son décompte (calculé avec l'horloge du téléphone) passait à 0. Téléphone en avance sur le serveur : `/me` renvoyait encore l'ancien stock et le même `nextPackAt`, le décompte restait à 0 et rien ne relançait l'appel. Onglet en arrière-plan sur iOS : minuteries gelées, aucune resynchronisation au retour.
- **Correction** : `/me` renvoie `serverTime` ; le front mesure le décalage au milieu de l'aller-retour (`clockOffset`, shared) et décompte à l'heure du serveur. `PackClockProvider` (contexte à part pour ne pas re-rendre toute l'application chaque seconde) redemande `/me` à 0, puis réessaie à 2 s, 5 s et toutes les 15 s tant que le pack n'est pas là ; resynchronisation sur `visibilitychange` et `focus`. Le front ne s'ajoute jamais de pack. Arrivée d'un ou plusieurs packs : pulsation du compteur et toast « +N packs » (sans animation en mode réduit). L'accueil relit le stock à chaque arrivée sur la page.

### 4. Tri et filtres conservés

- Une description par liste (`LISTS` dans `packages/shared/src/lists.ts` : Codex, sets, détail d'un set, catalogue) sert à lire l'URL, l'écrire et valider ce que le serveur enregistre. Priorité : paramètres de l'URL > préférences du profil > défauts. Une valeur inconnue dans l'URL est ignorée (le reste du lien s'applique), plus d'erreur 400 sur `/collection`.
- Préférences dans `users.preferences` (jsonb : `lists.<liste>` et `sidebarCollapsed`), qui remplace `collection_filters` (migration 0012 qui recopie les anciens filtres, 0013 qui supprime la colonne). Routes `PUT` / `DELETE /me/preferences/lists/:list` et `PATCH /me/preferences`.
- Codex : raretés, familles, finitions et plateformes en choix multiple (pastilles), doublons seulement, tri par nombre d'exemplaires, sens du tri. Chaque tri a un sens naturel (nom A → Z, rareté la plus rare d'abord…), `dir` sert seulement à l'inverser.
- Hook `useListState` : réécrit l'URL sans nouvelle entrée d'historique et enregistre côté serveur 500 ms plus tard. Il garde la dernière URL écrite (la navigation de React Router est asynchrone : deux choix rapprochés s'écrasaient) et un état affiché tout de suite (sinon une case cochée revenait décochée le temps de la transition).

### 5. Ouverture interrompue

- **Constat** : le tirage part dès l'arrivée sur l'écran d'ouverture (stock débité, clé d'idempotence), mais aucune page ne proposait de reprendre un tirage non révélé, et l'accueil gardait un stock périmé. Les cartes, qui n'entrent au classeur qu'à leur révélation (règle anti-fuite), restaient inaccessibles dans `pack_openings`.
- **Choix** (validé) : les cartes entrent toujours au classeur à leur révélation. Une ouverture est « à révéler » tant que `revealed_count < total` (pas de nouvelle colonne) ; elle n'expire jamais.
- `GET /openings/pending` et `GET /packs/openings/:id` ne décrivent que les cartes déjà révélées. Accueil : encart « Tu as un tirage à révéler » avec « Reprendre » (première carte non révélée) et « Tout révéler » (récap direct). Stock relu sur le serveur à chaque arrivée sur l'accueil.
- Après l'ouverture, l'URL devient `/ouverture?reprise=<ids>` (`history.replaceState`, sans remonter l'écran) : un rafraîchissement, une fermeture d'onglet ou un autre appareil reprennent au même endroit, et le retour depuis la fiche d'une carte retrouve le récap.
- Tests e2e : la limite de 5 inscriptions par heure et par IP visant `CF-Connecting-IP`, chaque compte de test envoie une IP fictive (dev seulement ; en prod l'en-tête vient de Cloudflare, Nginx n'acceptant que ses IP).

### 6. Doublons : garder ou transformer en éclats

- Barème des nouvelles raretés (Starter 1, Bonus 3, Combo 10, Boss 40, Boss final 150, Hall of Fame 500), déjà dans `SHARDS_PER_DUPLICATE` ; spec §5.6 mise à jour.
- **Cartes liées (décidé avec Alexis)** : le point 6 demandait de pouvoir les transformer en éclats, ce que la spec §17.4 interdisait (un abonné recyclerait ses cartes payées, achèterait des packs en éclats et obtiendrait des cartes libres revendables : contournement JONUM). Retenu : elles donnent des **éclats liés** (`users.bound_shards`, `currency_ledger.currency = 'bound_shards'`), au même barème, qui n'achètent jamais un pack (cosmétique, plus tard). L'Arène ne se recycle toujours pas.
- `user_cards.for_trade` (doublons « gardés pour échange », cartes libres hors Arène) et `user_cards.locked_quantity` (verrou des annonces et échanges à venir) : jamais recyclés ; contrainte SQL `for_trade + locked_quantity < quantity` (le dernier exemplaire n'est jamais engagé).
- Idempotence : table `recycle_requests` (clé par joueur, résultat d'origine renvoyé au double clic).
- Codex : résumé « X doublons · Y éclats possibles », filtre « Doublons seulement » et tri par nombre d'exemplaires (point 4). Écran `/codex/doublons` : liste, total, action groupée filtrable par rareté, confirmation obligatoire avec récapitulatif. Fiche carte : quantité à transformer, confirmation avec le gain, « Garder pour échange ».
- Réglage « Recycler automatiquement les doublons Starter » (désactivé par défaut), appliqué à la révélation dans la même transaction.
- Échange et marché ne sont pas codés : seul l'état « disponible à l'échange » existe.

### 7. Menu à gauche

- `components/Layout.tsx` : barre latérale (logo, Accueil, Classeur, Sets, Catalogue, Profil ; en bas stock, prochain pack, éclats et éclats liés, pseudo). Desktop ≥ 1024 px : 240 px, repliable en icônes (72 px), choix dans `users.preferences.sidebarCollapsed`. Tablette : icônes par défaut, dépliable. Mobile : barre du haut et tiroir (fond assombri, Échap, clic dehors, glissé vers la gauche, focus gardé dans le tiroir, `aria-current` sur le lien actif). Liens non déplaçables, sinon le glisser-déposer natif d'un lien interrompt le geste.
- Boutique, Événements et Admin n'existent pas encore : ils apparaîtront avec leurs pages (décidé avec Alexis). Ajout d'une page **Catalogue** (`/catalogue`, route `GET /catalogue`) : toutes les cartes de la série, dos standard tant qu'une carte n'est pas découverte.
- Recherche tolérante (sans accents ni casse) : extension `unaccent`, fonction immuable `px_unaccent` et index trigramme `games_name_unaccent_trgm_idx` (migration 0015), via `nameMatches` (catalogue, Codex, sets).
- Le menu n'est pas rendu sur `/ouverture` (plein écran).

### 8. Accueil, fiche carte et ouverture (8.1 à 8.4)

- **Retour depuis la fiche** : « ← Retour » (et Échap sur desktop, sauf fenêtre ouverte) revient à la page précédente, sinon au classeur. Les filtres sont dans l'URL ; la position de défilement est notée par entrée d'historique (`useScrollRestoration`, BrowserRouter n'ayant pas de ScrollRestoration) au `pointerdown` ou à Entrée qui précèdent la navigation (un événement de défilement arrivé après le changement de page écrasait la bonne valeur), et le nombre de pages chargées (« Afficher plus ») est rechargé au retour.
- **Pack de l'accueil** (`components/HomePack.tsx`) à la place des 3 dos : visuel du design qui flotte, suit la souris ou l'inclinaison (Android, sans autorisation), pastille ×N ; un clic ouvre tout le stock, « Ouvrir 1 » reste à côté ; grisé avec le décompte quand le stock est vide. Pack et boutons désactivés dès le premier clic (une seule série de clés d'idempotence).
- **« Déchirer » visible sans défiler** : bouton juste sous le pack ; échelle de la scène calculée sur `visualViewport` (la hauteur réellement visible sous la barre de Safari), écran en `100dvh`, marge `safe-area-inset-bottom`. Vérifié en 375 × 667, 390 × 844 et 1440 × 900.
- **Récap** : sorti de la scène « téléphone » mise à l'échelle, en plein écran ; toutes les cartes (et non plus les seules meilleures au-delà d'un pack), de la plus rare à la plus commune, NEW visibles ; largeur de carte calculée pour tout faire tenir (`recapCardWidth` : 5 sur une ligne sur desktop, 3 + 2 sur téléphone, 4 colonnes et défilement vertical pour 7 packs), jamais de défilement horizontal (marge pour le halo des cartes rares). Clic sur une carte : sa fiche, et le retour ramène au récap (`/ouverture?reprise=`).

### 8.5 Sets : recherche et tri

- Liste des sets : « Dans quels sets est ce jeu ? » (`GET /sets/search?q=`, dès 2 caractères, debounce 250 ms, sans accents ni casse) : les 20 meilleures cartes, chacune avec ses sets et un lien vers chacun. Recherche gardée dans l'URL (`game`). La recherche d'un set par son nom devient elle aussi tolérante.
- Détail d'un set : recherche par nom, tri (numéro, rareté, nom, année, possédées ou manquantes d'abord, sens inversible), raretés multiples, Toutes / Possédées / Manquantes, « X résultats ». La progression reste celle du set entier. Mêmes composants et même mémoire (URL > profil) que le Codex ; l'ancien paramètre `missing` reste accepté.
- Pas de fuite : les silhouettes des cartes manquantes affichent déjà le nom, la rareté et l'année du jeu, donc la recherche porte sur toutes les cartes du set ; elles n'ont pas de dos, rien de plus n'est dévoilé.
- Le menu affiche ses liens aux visiteurs non connectés (Sets et Catalogue sont publics ; Classeur et Profil mènent à la connexion).

## 2026-10-13 — Finitions, éditions et anti-fuite (étape 1 : données et règles)

- Finitions sur l'exemplaire (`user_cards.finish`) : `normal | holo | fullart | arena`. L'ancien `full_art` est renommé en base par la migration, et encore lu par le front.
- `user_cards` a maintenant un identifiant propre (`id`) ; l'unicité porte sur carte + finition + liaison + événement (`coalesce(event_id, 0)`), pour qu'une même carte gagnée en Arène à deux événements reste en deux exemplaires distincts.
- La base garantit qu'une Édition Arène est liée et rattachée à un événement (contrainte `user_cards_arena_check`). Recyclage, échange et vente refusés pour l'Arène dans `shared` (`canRecycle`, `canTrade`, `canSell`) et dans l'API.
- Taux de finition en configuration (`pack_types.finish_odds`, holo 0,05 et full art 0,01 par défaut), publiés par `GET /packs`. Full art passe de 1 sur 200 à 1 sur 100.
- `pack_types.binds_cards` : un type de pack lie toutes ses cartes (VIP, événement), quelle que soit la finition. Les packs actuels (gratuits ou payés en éclats, monnaie gagnée en jouant) ne lient pas.
- Table `events` minimale (code, nom, dates) pour le nom affiché sur l'Édition Arène.
- `getRevealAnimation(rarity, finish)` renvoie une liste d'étapes (`flip`, `flip-combo`, `drop-*`, `finish-*`). À la lecture : la première animation plein écran de la liste fait le retournement ; une finition jouée après un drop démarre quand la face apparaît.
- `user_cards` n'est écrit qu'à la révélation, dans la même transaction que `pack_openings.revealed_count`. Le tirage complet reste privé dans `pack_openings` ; `/packs/open` ne renvoie aucun `cardId`, aucune rareté et aucune finition. `/collection` et `/cards/:id` ne peuvent donc pas divulguer une carte encore cachée.
- Les ouvertures antérieures au déploiement de la révélation serveur sont marquées complètes par `0011_backfill_opening_reveals`, car leur résultat avait déjà été renvoyé au client.
- Les filtres du Codex (rareté, famille, finition, recherche et tri) sont partagés entre les appareils via `users.collection_filters` et partageables dans l'URL ; les paramètres URL priment sur le profil.
- Pas encore obtenables, faute de fonctionnalité : Full art en récompense de collection, Édition Arène (événements), vitrine de profil. Designs, règles et animations prêts.
- « Le mécanisme des correctifs » pour l'anti-fuite côté API n'existait dans aucun document : retenu, la révélation côté serveur (voir étape 3).

## 2026-10-13 — Animations d'ouverture et de drop

Référence exacte : `docs/design/pixpedia-animations.html` (timelines et keyframes repris tels quels).

- **Ouverture** (`apps/web/src/features/pack-opening/`) : idle → déchirure → révélation → récap. Déchirure 1,75 s pour 1 pack ; à plusieurs packs, un pack toutes les 0,38 s en version accélérée (3,26 s pour 7). Carte face cachée seule au centre, qui respire ; 1er toucher retourne (ou lance le drop), 2e passe à la suivante ; la plus rare de chaque pack sort en dernier. « Tout révéler » mène au récap.
- « Ouvrir 7 packs » de la maquette généralisé en **« Ouvrir mes N packs »** (2 à 10 selon le stock) : N ouvertures côté serveur, chacune avec sa clé d'idempotence, toutes gardées dans l'historique (un rechargement ne consomme rien). Les cartes cachées sont demandées ensuite par `/packs/openings/:id/reveal`, ou toutes ensemble par `reveal-all`.
- La déchirure au doigt (V2) se branchera sur `TearDriver` ; seule la déchirure automatique existe.
- **Révélations** (`apps/web/src/components/reveal/`) : Boss ~1,4 s, Boss final ~3 s, Hall of Fame ~4,5 s, puis finitions éventuelles. Keyframes de la maquette renommés avec un préfixe par animation (`bs`, `ff`, `hf`, `hl`, `fa`, `ae`), les noms communs des iframes s'écrasant sinon. Correspondance rareté + finition → étapes dans `getRevealAnimation` (`packages/shared`).
- CSS + des hooks à minuteries (`useStepSequence`, `useRevealSequence`), sans bibliothèque d'animation : `motion` a été retiré.
- **Saut** : un toucher amène les animations ponctuelles à leur état final, les boucles (halos, braises, confettis, bandeau) continuent. « Tout révéler » saute tout. Premier Hall of Fame : saut bloqué 1,5 s, mémorisé côté serveur (`users.first_hof_seen_at`).
- **Animations réduites** : `prefers-reduced-motion` ou option du profil (`users.reduced_motion`, page Réglages). État final en fondu de 0,3 s, sans secousse, flash ni rotation.
- **Écarts validés avec la maquette** :
  - Hall of Fame : 40 particules visibles au maximum (une particule sur deux par salve de feux d'artifice, 16 confettis au lieu de 40). Particules extraites de la maquette (`particles.ts`, généré).
  - Pourcentages calculés depuis les vrais taux du pack (Boss 5,4 % · 1 sur 19, Boss final 1,6 % · 1 sur 63, Hall of Fame 0,2 % · 1 sur 500) au lieu des valeurs d'exemple.
  - « Ajouter au codex » mène au codex : les cartes révélées y sont enregistrées par le serveur. « Classeur » est renommé « Codex » (`/classeur` redirige).
  - « Rejouer » rouvre le même nombre de packs si le stock le permet, sinon retour à l'accueil.
  - **Plein écran, sans cadre** (demande de l'équipe après essai sur ordinateur) : fonds, chaleur, flashs, confettis et bandeau couvrent toute la fenêtre ; la carte, les anneaux, les particules et les titres gardent les positions de la maquette (390 × 844) dans un cœur centré, mis à l'échelle de l'écran (`.dp-core`). L'ouverture laisse aussi déborder ses rayons et halos.
  - Récap : vraies cartes réduites à 104 px au lieu de la mini-carte simplifiée.
  - Drop Boss : le retournement tourne dans l'autre sens que la maquette (le dos part vers −90°, la face arrive depuis +90°), à la demande de l'équipe.
  - Bouton ✕ ajouté sur l'écran du pack fermé, pour revenir sans ouvrir.
- **Fiche carte** : « ▶ Voir l'animation » pour les drops et finitions, même sans posséder la carte pour les drops ; sélecteur d'exemplaire possédé pour jouer sa finition, date et événement Arène inclus ; dos spécial retournable.
- **Annonce Hall of Fame** : événement `card_drop_hof` (table `drop_events`) écrit à la révélation, lu par `GET /drops/hof` ; composant `HofBanner` prêt. Le temps réel (SSE ou WebSocket) reste à faire.
- **Sons** : signaux `onCue` (`rumble`, `crack`, `impact`, `explode`, `slam`, `crown`, `title`, `fanfare`, `firework`, `trophy`) aux moments clés, sans fichier audio.
- **Tests** : Vitest (`getRevealAnimation`, séquence de drop, ordre de révélation) et Playwright dans l'image Docker officielle (`pnpm test:e2e`, Arch Linux n'étant pas pris en charge). Les clics sur les cartes qui respirent sont forcés dans les tests, Playwright attendant sinon qu'elles s'immobilisent.

## 2026-10-13 — Mise en ligne sur alex2-server.fr/pixpedia

- Pile de production séparée du dev : base dédiée (catalogue copié depuis le dev, sans aucun compte), API sans rechargement à chaud, front en build statique servi par Nginx. Le serveur Vite de dev n'est jamais exposé.
- Front construit avec `VITE_BASE=/pixpedia/` : routes, API (`/pixpedia/api`), manifeste et service worker sous ce chemin. En dev, tout reste à la racine.
- L'origine `/pixpedia/` n'accepte que Cloudflare (`cloudflare-allow.inc`), ce qui rend `CF-Connecting-IP` fiable pour limiter le débit par joueur ; sinon tous les joueurs partageraient les IP de Cloudflare.
- Cookie de session limité à `/pixpedia/` : le domaine héberge d'autres applications qui ne doivent pas le recevoir.
- Syncs IGDB décalées (dev 4 h, prod 3 h UTC) pour ne jamais dépasser 4 requêtes/s à deux.
- Correctif trouvé en ligne : recharger la page d'ouverture ouvrait un nouveau pack. La clé d'idempotence est maintenant créée au clic et gardée dans l'historique du navigateur.
- À faire avant d'ouvrir largement (spec §21.1) : mentions légales, politique de confidentialité, CGU, suppression de compte.

## 2026-10-13 — Phase 5 : sets, packs thématiques, éclats

- **Sets** sur 8 dimensions, à la demande de l'équipe : plateforme, décennie, année, genre, thème, développeur, éditeur, franchise. Une carte compte dans tous ses sets.
- Éditeurs et franchises désormais importés d'IGDB (`companies`, `game_companies` avec le rôle, `franchises`, `game_franchises`).
- Taille minimum d'un set : 5 cartes pour développeurs et éditeurs, 3 pour les franchises, aucune pour les autres types. Sinon des milliers de sets d'un seul jeu.
- Les sets sont reconstruits avec la série, dans la même transaction que le pool. Seuls les jeux éligibles comptent. La progression est calculée en partant des cartes du joueur (le set « PC » contient plus de 100 000 cartes).
- Cartes manquantes affichées en silhouette : numéro, nom, année et rareté visibles, pas la jaquette.
- **Packs thématiques** : un pack thématique est un pack dont le pool est un set (`pack_types.filter = {set: {type, key}}`). 10 packs de départ à 100 éclats (années 80, 90, 2000, RPG, Plateforme, Horreur, N64, PS2, Final Fantasy, FromSoftware). Mêmes taux de drop que le standard ; désactivé automatiquement si son set a moins de 5 cartes.
- Repli de rareté : si une rareté manque au pool, on essaie en dessous puis au-dessus (avant : en dessous seulement).
- **Recyclage** (spec §5.6) : Starter 1, Bonus 3, Combo 10, Boss 40, Boss final 150, Hall of Fame 500 éclats par doublon. Un exemplaire de chaque carte et finition est toujours gardé. Les cartes liées ne se recyclent jamais (spec §17.4). Chaque mouvement est tracé dans `currency_ledger`.
- **Pack standard en plus** : 50 éclats quand le stock gratuit est vide. Les éclats se gagnent uniquement en jouant : aucun argent réel, les cartes obtenues restent libres (règle JONUM respectée).

## 2026-10-13 — Phase 4 : front de jeu

- Composant carte porté fidèlement depuis le design `pixpedia-carte.html` (6 raretés, variante VIP, carte d'événement, verso), dans `apps/web/src/card/`. Taille de référence 240 × 336, les autres tailles sont obtenues par `transform: scale`.
- Police pixel : **Silkscreen** (celle du design), à la place de Press Start 2P.
- Finitions, absentes du design : le reflet `.foil` du design sur l'illustration, plus une étiquette HOLO ou FULL ART. À revoir si un design dédié arrive.
- VIP et cartes d'événement : rendus prêts, aucune donnée ne les utilise encore.
- Numéro de carte : rang dans la série par id IGDB croissant (`cards.number`), figé avec la série.
- Plateforme affichée : la plateforme officielle d'id IGDB le plus petit (souvent la plateforme d'origine).
- Le front appelle l'API via `/api` sur la même origine (proxy Vite en dev, Nginx en prod) : pas de CORS, le cookie de session suit.
- Écrans : accueil (stock, compte à rebours, taux de drop publiés), ouverture (révélation carte par carte, « tout révéler », éclat à partir de Boss), classeur (filtres, tri, pagination), détail (carte en grand, résumé, plateformes, exemplaires, lien IGDB), connexion et inscription. Galerie `/galerie` en dev seulement.
- Le recalcul d'une série brouillon met les cartes à jour sur place au lieu de les recréer : les id restent stables et une carte possédée n'est jamais supprimée (spec §3.4). Avant cette correction, la sync nocturne aurait échoué dès la première carte possédée.
- Les résumés des jeux viennent d'IGDB, donc en anglais.

## 2026-10-13 — Phase 3 : comptes, ouverture de packs, collection

- Connexion par **email + mot de passe seulement** (décision ouverte n°6). Discord ou Twitch plus tard.
- **15 ans minimum** (décision ouverte n°20) : case obligatoire à l'inscription, date enregistrée dans `users.age_confirmed_at`.
- **Vérification d'email préparée, pas active** : colonne `users.email_verified_at`, aucun envoi de mail tant qu'il n'y a pas de SMTP.
- Mots de passe en argon2id (19 Mio, 2 passes, recommandation OWASP). Un email inconnu coûte le même temps qu'un mauvais mot de passe.
- Sessions en base (`sessions`) : seul le SHA-256 du jeton est stocké, le jeton vit dans un cookie `httpOnly`, `Secure`, `SameSite=Lax`, valable 30 jours. Pas de `SESSION_SECRET` nécessaire.
- Pseudo et email uniques sans tenir compte de la casse. Pays déclaré obligatoire à l'inscription.
- Limites de débit par IP : inscription 5 par heure, connexion 10 par minute, ouverture 30 par minute.
- Ouverture de pack : transaction de la spec §8.3, verrou `FOR UPDATE` sur le joueur, clé d'idempotence (le même tirage est renvoyé en cas de double clic). Les packs gratuits donnent des **cartes libres** (`is_bound = false`).
- Une carte est « nouvelle » si le joueur ne la possédait dans aucune finition.
- Base de test séparée `pixpedia_test` (`TEST_DATABASE_URL`) pour les tests d'intégration ; ils sont ignorés si la variable est absente.

## 2026-10-13 — Phase 2 : tirage

- Taux de drop du pack standard repris de la spec §5.4 avec les raretés Pixpedia (Commun→Starter, Peu commun→Bonus, Rare→Combo, Épique→Boss, Ultra rare→Boss final, Légendaire→Hall of Fame) :
  emplacements 1-3 Starter 75 / Bonus 22 / Combo 3 ; emplacement 4 Bonus 70 / Combo 24 / Boss 5 / Boss final 1 ; emplacement 5 Combo 70 / Boss 22 / Boss final 7 / Hall of Fame 1.
- Garantie : après 10 packs sans Boss ou mieux, l'emplacement 5 est Boss au minimum.
- Taux stockés dans `pack_types.odds` (jsonb validé par zod), valeurs de départ dans `DEFAULT_PACK_ODDS`. Tirage en dix-millièmes, avec un entier aléatoire fourni par l'appelant (`crypto.randomInt` côté serveur).
- `draw_pool` reconstruit **dans la même transaction** que le recalcul de la série : les joueurs ne voient jamais un pool vide ni des cartes supprimées. Seuls les jeux `eligible` et `is_drawable` de la série la plus récente y entrent.
- Index sur `draw_pool.card_id` : sans lui, recalculer une série prenait plusieurs minutes (vérification de clé étrangère sur tout le pool).
- Seul le pack standard existe. Les packs filtrés (thématiques) sont refusés jusqu'à la phase 5.
- À surveiller en bêta : avec 1 pack toutes les 5 minutes, un joueur très actif peut ouvrir jusqu'à 288 packs par jour, soit environ 3 Hall of Fame par jour.

## 2026-10-13 — Premier import complet

- 277 119 jeux reçus en 9 min 44 s, 1 113 requêtes IGDB, aucun 429.
- 196 053 inclus, 80 199 exclus (sans date 47 191, plateforme 19 411, thème Erotic 9 684, à venir 3 889, ESRB AO 19, sans jaquette 5), 867 en quarantaine (surtout le tag « nsfw » sur des visual novels adultes).
- Série S0 : 135 Hall of Fame, 565 Boss final, 1 025 Boss, 2 559 Combo, 21 311 Bonus, 170 458 Starter (87 % des jeux n'ont aucune note). Moyenne C = 68,0.
- Test visuel du top par décennie (spec §5.2) : validé, les Hall of Fame sont les classiques attendus.

## 2026-10-12 — Phases 0 et 1 (socle + catalogue)

### Identité et règles qui priment sur la spec

- Le jeu s'appelle **Pixpedia** (décision ouverte n°1 tranchée pour le nom).
- Raretés Starter → Hall of Fame (6 paliers) à la place de Commun → Légendaire. Correspondance : C→Starter, U→Bonus, R→Combo, E→Boss, UR→Boss final, L→Hall of Fame.
- Stats en percentiles 10–99 (ATK, DEF, PV, VIT) à la place des formules de la spec §5.3.
- Débit IGDB : **4 req/s** (au lieu des 3 de la spec §3.4) et 8 requêtes en parallèle, plafonds non dépassables par configuration.

### Rareté

- Seuils par décennie, en part des jeux notés : Hall of Fame 0,5 %, Boss final 2 %, Boss 4 %, Combo 10 %, Bonus le reste. Jeux sans note (ou sans vote) : Starter.
- Minimums par décennie gardés de la spec (10 Hall of Fame, 60 Boss final), plafonnés à 5 % et 15 % de la décennie pour les petites décennies.
- Égalité de score : le jeu le plus voté passe devant, puis l'id le plus petit (déterministe).
- `C` = moyenne des notes des jeux éligibles notés, recalculée à chaque série.
- Les `rarity_overrides` relèvent une rareté sans prendre de place dans les quotas, et ne la baissent jamais.
- Rareté stockée en texte (`starter`…`hof`) avec contrainte CHECK, plutôt qu'en smallint.

### Séries

- `pnpm worker:import` et `sync` recalculent la série brouillon **S0** à la fin. Une série dont `released_at` est rempli est figée : le worker refuse de la recalculer.
- Une série brouillon est recalculée entièrement (suppression puis recréation de ses cartes). Possible tant qu'aucune carte n'est possédée par un joueur.

### Stats

- Population de référence : les jeux éligibles de la série **qui ont la donnée** (pas par décennie). Pour DEF, seulement les jeux avec au moins 1 vote : avec les 170 000 jeux sans vote dans la population, tout jeu noté dépassait le 87e percentile et DEF valait 99 partout.
- Ex æquo : même stat. La plus petite valeur donne 10, la plus grande 99.
- Valeurs par défaut : ATK 40 sans note (un jeu non noté est en général obscur), PV et VIT 50 sans durée de jeu. DEF n'est jamais manquante (0 vote = 10).
- Temps de jeu : champ `normally` de `game_time_to_beats`.

### Familles

| Famille   | Genres IGDB (slug)                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Action    | fighting, shooter, hack-and-slash-beat-em-up, arcade, pinball                                                                  |
| Stratégie | real-time-strategy-rts, strategy, turn-based-strategy-tbs, tactical, moba, card-and-board-game, puzzle, quiz-trivia, simulator |
| Vitesse   | racing, sport, platform, music                                                                                                 |
| Aventure  | adventure, point-and-click, visual-novel                                                                                       |
| RPG       | role-playing-rpg                                                                                                               |

- `indie` est ignoré. `puzzle` est un genre **secondaire** : il ne compte que si le jeu n'a aucun autre genre reconnu (sur les 500 premiers jeux, Stratégie faisait 40 % des cartes, Skyward Sword et Portal y tombaient). Famille majoritaire parmi les genres. Égalité : RPG > Stratégie > Aventure > Vitesse > Action. Sans genre reconnu : Action.
- Correspondance par **slug** (stable) et non par id.

### Catalogue

- Types de jeux inclus : jeu principal (0), remake (8), remaster (9), chacun avec sa propre carte (décision ouverte n°4). Portages, DLC, extensions, bundles, mods exclus. Réglable dans `INCLUDED_GAME_TYPES`.
- Plateformes historiques incluses (décision ouverte n°5) : Arcade, Atari, Neo Geo, Amiga, plus DOS dans la famille PC. Liste blanche par slug dans `packages/shared/src/platforms.ts`, vérifiée avec `pnpm worker:probe` le 2026-10-12 (56 plateformes reconnues sur 220).
- Jeu sans date de sortie : exclu avec la raison `inclusion:no_release_date` (47 191 jeux au premier import complet), distincte de `inclusion:unreleased` (date future, reclassé automatiquement à sa sortie).
- L'import complet ne demande à IGDB que les jeux des types retenus avec jaquette. Les jeux non sortis ou sans plateforme de la liste blanche sont stockés en `excluded` avec une raison `inclusion:*`. Un jeu non sorti est reclassé automatiquement quand sa date passe.
- La sync incrémentale prend tous les jeux modifiés (sans filtre de type ni de jaquette), pour pouvoir aussi exclure un jeu qui change.
- Point de départ de la sync : `max(games.igdb_updated_at)`.
- Mots-clés, descripteurs de contenu et ESRB AO sont stockés sur `games` pour reclasser sans rappeler IGDB.

### Exclusion du contenu sexuel

- Ordre des règles : liste noire (R5), thème Erotic (R1), ESRB Adults Only (R2) ⇒ exclu ; puis critères d'inclusion ; puis mots-clés (R3) et « Strong Sexual Content » avec moins de 10 votes (R4) ⇒ quarantaine.
- R4 : la « faible popularité » est mesurée par `total_rating_count < 10`, sans appel à `popularity_primitives`.
- R3 : recherche en mots entiers (pas de faux positif sur « Hero » ou « Essex »). Liste complète (sex, nudity…) dans le **nom** seulement. Dans les **keywords IGDB**, seuls les termes explicites comptent (hentai, eroge, porn, nsfw, 18+…) : au premier import réel, les tags « sex work » et « nudity » mettaient en quarantaine BioShock, Mass Effect 2, God of War, etc. (58 jeux sur 500).
- Identifiants ESRB / thème résolus par leur nom ou slug via des champs IGDB étendus, jamais codés en dur.

### Technique

- Paquet `packages/db` ajouté (schéma partagé entre api et worker).
- Tables créées dès maintenant : catalogue, `series`, `cards`, `rarity_overrides`, `blocked_games`, `sync_runs`, `country_features` (vide).
- **Reportées à la phase 3 (auth)** : `users` (avec `shards` et `coins`), `user_cards` (avec `is_bound`), `currency_ledger`, `pack_*`, `draw_pool`.
- Recherche `GET /games` : `pg_trgm` (ILIKE + similarité), jeux éligibles uniquement, avec la carte de la série la plus récente.
- Docker de dev : image `node:22-bookworm-slim`, dépôt monté, `pnpm install` sur l'hôte. Ports hôte liés à 127.0.0.1.
- TypeScript 6.0 (et pas 7) : typescript-eslint ne supporte pas encore TS 7.
- Icône PWA en SVG seulement pour l'instant ; PNG 192/512 à ajouter avant la mise en ligne.

## Retours bêta du 31/10

- **Forge (retour #17, option a)** : toute carte se forge ; jamais tirée en classique = coût × `forge.undiscoveredMultiplier` (par rareté : 2, sauf Hall of Fame à 1 pour l'instant, décision du 01/11). Limites par saison inchangées (1 Hall of Fame, 3 Boss finals), donc pas plus de cartes rares en jeu (`sim:economy`, pire cas tout au double : moins de forges). Liste de souhaits ouverte à toutes les cartes.
- **Pixels** : la boutique Pixels donne des packs de saison (bonus), plus des packs classiques. Paliers et achats notifiés (`season_packs`).
- **Franchise favorite** : ×2 (`favorite.drawWeight`) à rareté égale dans le pack classique, taux de rareté inchangés ; libre la 1re semaine puis un changement par saison ; badge « Fan de … ». Le « +50 % d'éclats sur les paliers du set » est abandonné : les sets classiques n'ont pas de paliers.
- **Combat v2 (retour #14)** : trois postures (Attaque > Charge > Parade > Attaque), élan, relève, 5 KO pour gagner, mort subite dès le tour 12, 20 tours au plus, plus de fatigue. Valeurs retenues après `pnpm sim:duel --health` (600 à 800 duels par mesure) : riposte 1,3, parade 20 %, charge ×1,5, interruption +45 %, famille +30 %, Hall of Fame à 5 d'énergie. Résultat : une seule posture contre le Difficile ≤ 27 %, médiane 12 à 13 tours, ~1 % au dernier tour, ~1,7 % de nuls, miroir 50 %, deck Boss+ contre Bonus/Combo 60 à 64 %, famille 58,5 %, relève dans 32 à 34 % des duels. Seul écart : le Difficile charge 24,4 % du temps (cible 25 %), à cause du coût en énergie ; accepté. La mesure « deck rare contre deck Starter » a été remplacée (un deck Starter n'utilise que 15 points de budget sur 40).
- **Elo** : remis à zéro au passage au combat v2 (`cli duel reset-ratings --confirm "COMBAT V2"`, inscrit au journal).

## Boutique et forge (01/11)

- **Boutique en rotation** (`FEATURE_SHOP_ROTATION`) : 12 packs de la semaine au prix de base (un par rayon à tour de rôle, renouvelés le lundi, heure de Paris) et 3 packs du jour remisés de 5 à 50 % (minuit). Seuls ces packs s'achètent ; réglage `shop.rotation`.
- **Achat ×5 / ×10** étendu aux packs classiques de l'accueil (ouvrir ou acheter), sous `FEATURE_SHOP_MULTI`.
- **Forge mystère** (`FEATURE_FORGE_PAGE`) : les Hall of Fame se forgent au hasard parmi tous ceux du jeu (doublon possible), 6 000 éclats, 1 par saison, carte liée (règle JONUM : payé en éclats gagnés en jouant). Un Hall of Fame précis ne se choisit plus. Page Forge dédiée.
- **Dashboard** : taux de drop par rareté et par famille de packs dans la fiche joueur.

## Rétention (01/11)

- **Série de connexion** : cadeaux aux jours 3 (20 éclats), 7 (1 pack de saison), 10 (30 éclats), 14 (1 pack), 21 (50 éclats + 1 pack), 30 (100 éclats + 2 packs), en cycle de 30 jours ; un jour manqué pardonné une fois par tranche de 7 jours.
- **Souhaits ×1,5** dans le pack classique, à rareté égale (×3 si la carte est aussi de la franchise favorite).
- **Stock** : finir le set de saison en Or donne 11 packs de stock maximum la saison suivante, 12 en Or rapide.
- **Rappel « stock plein »** à 18 h en message privé, pour ceux qui ont activé les rappels.
  Remplacé le 20/12 par les alertes de packs (`FEATURE_PACK_ALERTS`) : pop-up, téléphone et Discord, regroupés, 3 par jour au plus,
  3 h d'écart, silence de 22 h à 9 h, rien hors du jeu pour un pack déjà signalé dans le jeu (Alexis).
- **Paliers de collection** : 20 éclats toutes les 100 cartes différentes jusqu'à 1 000 (mesure à part des succès « Collection » ; les titres Collectionneur, Archiviste et Conservateur existaient déjà).

## Publicités (C1, 27/11)

- **Google Ad Manager** (GPT) avec la CMP Google certifiée TCF v2.2 ; « Ne pas consentir » au premier niveau. Rien ne se charge avant le choix, ni sans CMP.
- **Âge inconnu = mineur** : pubs non personnalisées et `underAgeOfConsent` tant que le mois de naissance n'est pas déclaré (Réglages, une seule fois).
- **Écrans** : accueil, classeur, fin de duel classé ou amical, classements. Jamais pendant une ouverture, un duel, le tutoriel, ni sur les pages d'achat.
- **Pubs récompensées** (`FEATURE_REWARDED_ADS`, 27/11) : +1 pack classique (3 par jour, 2 au départ), une relance de mission du jour (1), les éclats de connexion du jour doublés (1), plafonds par groupe de comptes liés (`ads.rewarded`). Jamais d'XP de passe, de pack de saison ni de jeton (avantage au classement). Une mission n'est remplacée qu'une fois.
- **Plus de bannières** (27/11) : catalogue, sets, albums, profil d'un joueur, toujours en bas et après le chargement de la liste ; pas de pub plein écran (interstitielle). Pas de vérification côté serveur de Google sur le web : limite acceptée, récompense petite et plafonnée.
- Abonnés : aucune pub (branchement `adsFree`, faux tant que l'abonnement n'existe pas).

## Anti-CSRF et confirmation des échanges (04/12)

- **Constat** : aucune protection CSRF, seulement `SameSite=lax`. Or Fastify lisait le `text/plain` (formulaire HTML sans contrôle CORS) : un `<form>` pouvait déclencher `POST /trades/:id/accept`. Et `SameSite` ne protège pas des autres sous-domaines d'alex2-server.fr.
- **Origine** : toute requête qui modifie doit venir du site (`Origin` = même hôte, `PUBLIC_URL` ou `CORS_ORIGIN` ; sans `Origin`, `Sec-Fetch-Site` ni `same-site` ni `cross-site`). Le `text/plain` n'est plus lu (415).
- **Jeton** : dès qu'un cookie de session est présent, en-tête `x-csrf-token` = HMAC de la session (jeu, ou cookie admin sur `/admin`). Pas de table : renvoyé dans chaque réponse, gardé en mémoire par le front, rejoué une fois sur un refus `csrf_token`. Bot, webhook Stripe (sans cookie) : non concernés.
- **Confirmation renforcée** : accepter un échange où l'on cède une carte Boss ou plus (réglage `trades.confirmFromRarity`, `null` = jamais) demande de retaper le pseudo de l'autre joueur, avec un jeton signé par la session (428 au premier appel), valable de 2 s à 10 min.
- **Limite connue** : Pixpedia partage l'origine `alex2-server.fr` avec d'autres applis (`/orbital`, `/love`, `/brainstorm`, `/app-fournier`). Une faille XSS dans l'une d'elles lirait le jeton. Seul un sous-domaine dédié l'empêcherait (modification NGINX et DNS, à décider).

## Pubs, recyclage en masse et ouverture des packs (05/12)

- **Pubs moins insistantes** : l'accueil ne propose plus la pub « +1 pack » quand le stock n'est pas vide (elle s'affichait en haut, stock plein compris). Les offres sont des tuiles dans la même rangée que l'achat d'un pack classique en éclats, sous les boutons d'ouverture, pour comparer d'un coup d'œil : « Avec tes éclats », « Avec une pub » (+1 pack, stock vide seulement), « Éclats avec une pub » (double de la connexion, s'il sert encore). **Règle serveur inchangée** (3 packs par jour, sans condition de stock) : `useful` de `/ads/reward/status` ne sert qu'à l'affichage.
- **Recyclage en masse — cause** : `recycle()` sélectionnait et décrémentait les exemplaires par carte, finition et liaison, **sans `combat`**. Avec la même carte en version normale et en Édition Combat, les deux lignes baissaient : contrainte `quantity > 0` violée (500, tout annulé), ou exemplaires Combat perdus. Reproduit sur le code d'avant. Corrigé : une seule lecture verrouillée des lignes (clé carte, finition, liaison, Combat), mises à jour et journal par lots de 500. La fiche carte désigne l'exemplaire exact (`copyId`), recyclage et « garder pour l'échange » compris ; un exemplaire d'événement, de forge ou de saison est refusé au lieu de viser une autre ligne.
- **Erreurs** : gestionnaire global de l'API. Une erreur inattendue renvoie `internal_error`, sans le message brut (qui contenait la requête SQL et ses paramètres). Une `ApiError` non interceptée garde son code.
- **Ouverture plus rapide** : tirage par requête indexée mémorisée (≈ 0,1 ms) au lieu de charger tout le pool à chaque pack (≈ 90 ms pour le classique, jusqu'à 0,8 s pour un gros set) ; détection des sets terminés limitée aux sets pas plus grands que la collection (207 ms → 4 ms pour 8 000 cartes) ; vérification des succès regroupée par joueur ; `POST /packs/open-batch` et `POST /packs/openings/reveal-batch` (20 au plus, une transaction et une clé par pack, arrêt au premier refus avec les packs déjà ouverts) pour « Ouvrir 5 / Tout ouvrir / Tout révéler ».

## Chargement plus léger et adresses propres (05/12)

- **Pages chargées à la demande** : `main.tsx` ne charge d'emblée que le cadre, l'accueil et la
  connexion ; les autres pages passent par `lazy()` (aide `page()`), avec Pix en attente sous
  l'en-tête (`Suspense` autour de l'`Outlet` du `Layout`). JS du premier affichage : 278 → 172 Ko
  compressés. Le service worker précache toujours tous les morceaux (hors ligne inchangé).
- Les pages ne s'importent pas entre elles pour ce qui sert ailleurs : l'état de l'ouverture
  (`openPackState`, `resumeState`) vit dans `pages/openPackState.ts`, pas dans `OpenPack.tsx`.
- **Adresse d'ouverture propre** : plus de numéros de tirage dans l'URL (`/ouverture?reprise=…`).
  La reprise passe par l'état de l'historique (`history.state.usr`, celui de React Router), qui
  survit au rechargement et au bouton retour. Les anciennes adresses `?reprise=…&recap=1` marchent
  encore et sont aussitôt ramenées à `/ouverture`.
- Côté serveur, rien à changer : fichiers `assets/` en `immutable` un an, servis par le cache
  Cloudflare.

## Plafond de recyclage relevé (06/12)

- **`recycle.weeklyCap` : 700 → 1 200 éclats par semaine** (demande d'Alexis : « monter un peu » le plafond des doublons). Valeur par défaut d'`economy_config` ; une valeur posée dans la page Économie reste prioritaire.
- `pnpm sim:economy` (364 jours, 200 joueurs par profil) : occasionnels et réguliers presque inchangés (ils n'atteignent pas le plafond) ; les assidus forgent davantage : Hall of Fame 0,5 → 1 par saison (au-dessus de la cible 0,3 à 0,6, la limite de 1 par saison tient), Boss finals 2 → 7 par an. Set et passe de saison inchangés. Accepté tel quel.

## CONSOLE WARS devient la S1 et aperçu du thème partout (06/12)

- **CONSOLE WARS = saison 1** (décision d'Alexis) : `seasons/S1-console-wars.json`, ouverture avancée au **20/12/2026 à 19 h** (décision d'Alexis du 06/12, au lieu du 08/01/2027) après la remise à zéro de la bêta, 91 jours de jeu (3 mois, le temps de finir le passe et la collection ; fin des packs le 21/03/2027 à 19 h, transition jusqu'au 28/03), passe à 100 XP par palier, 39 quêtes sur 13 semaines (les semaines 7 à 13 ajoutées ; semaine 13 : palier 40, album complet, 60 missions). PRESS START bis est archivée (`seasons/archive/`) ; la S0 garde PRESS START jusqu'à sa fin. Événement INSERT COIN, annonces, bac à sable et tests suivent.
- **Thème d'interface** `console-wars.css` (maquette validée le 06/12) : écran de sélection des jeux de combat des années 90, fond nuit, titres or à ombre dure, diagonale, liseré des cinq camps en bas de l'écran ; `--rune` suit le camp du joueur. Jamais dans les cartes.
- **Aperçu du thème partout** (demande d'Alexis) : bouton « Aperçu du thème partout » dans l'éditeur de saison du dashboard → le jeu s'ouvre avec `?apercu-theme=S1`, gardé dans le navigateur (`pixpedia:theme-preview`) jusqu'à « Quitter l'aperçu ». Admins seulement : le serveur refuse `/themes?apercu=` aux autres (403) et l'aperçu est alors oublié. Pastille fixe en haut (en bas, au-dessus des onglets, sur mobile). Test `e2e/theme-preview.spec.ts` (Chromium et WebKit).
- **Visuels de saison selon le thème** : pack de saison, Édition Saison (écusson S1, bandeau, liseré des camps), dos « SELECT YOUR SIDE » et carte de participation « Soldat des CONSOLE WARS » (`card/season-console-wars.tsx`). Le choix suit le thème de la saison de la carte (`SeasonSeal.theme`), pas le thème d'interface : les cartes S0 restent PRESS START pour toujours, celles de la S1 sont CONSOLE WARS dès l'ouverture du 20/12. Avant, les admins les voient dans l'aperçu jour J et sur `/dev/cards`.
- **Simulation de la S1** : avec 91 jours, un régulier médian finit le set au jour 66, dans la cible (jours 50 à 68). Restent à cocher dans le dashboard : cosmétiques validés en aperçu et validations.

## Bourse d'échange (06/12)

- **Demande d'Alexis** : mettre en commun les cartes recherchées et celles que les joueurs veulent échanger. Page `/bourse` (onglet Bourse de la Communauté), drapeau `FEATURE_TRADE_BOARD`, fermée aux joueurs par défaut.
- **Cherchées** = liste de souhaits (5 cartes, celle de la forge) ; **proposées** = doublons gardés « pour échange » depuis la fiche d'une carte. Pas de nouvelle liste à remplir : les deux existent déjà.
- **Correspondances par joueur** : « tu l'as, il la cherche » et « il l'a, tu la cherches », les échanges possibles dans les deux sens en premier. Sections « Proposées par les joueurs » et « Cherchées par les joueurs » (celles que j'ai en double d'abord).
- **Proposer** ouvre la proposition d'échange habituelle déjà remplie (`?donner=…&recevoir=…`) : la bourse ne crée rien, toutes les règles des échanges (ancienneté, écart de rareté, limite du jour, confirmation renforcée) s'appliquent à l'envoi.
- **Visibles** : mêmes joueurs que pour proposer un échange (profil public, ou amis et ami ; ni blocage ni banni). Jamais le dernier exemplaire ni un exemplaire engagé. La liste de souhaits, privée jusque-là, n'est montrée que pour les joueurs qui gardent au moins un doublon pour l'échange (revue de sécurité du 06/12) ; la page le dit.
- Tests : `apps/api/src/trade-board.int.test.ts`, `e2e/trade-board.spec.ts`.

## Dons de cartes (06/12)

- **Décision d'Alexis** : don libre entre joueurs, contre l'interdit du §25.8 (risque de farm multi-comptes). Spec mise à jour (§25.8 bis). Drapeau `FEATURE_GIFTS`, fermé aux joueurs par défaut.
- **Ce qui part** : des doublons libres seulement, comme les échanges (jamais le dernier exemplaire, ni carte liée, Arène, forgée ou de saison). La carte reçue reste libre.
- **Sans acceptation** : reçu tout de suite, notification « X t'a offert des cartes ». Confirmation avant l'envoi ; pour un Boss ou plus, le pseudo du joueur est retapé (même règle que les échanges, `confirmFromRarity`).
- **Garde-fous des échanges, sans nouveau réglage** : ancienneté des deux comptes, profil ouvert et pas de blocage, parrainage récent refusé, 3 cartes par don (`maxCardsPerSide`), 5 dons par jour envoyés ou reçus (`dailyLimit`, compte à part des échanges). Le plafond « reçus » freine l'entonnoir de plusieurs comptes vers un seul.
- **Jamais entre comptes liés** (§25.3.1) : un joueur ne se fait pas de dons à lui-même.
- Limite du jour sûre en cas de dons simultanés : les deux comptes sont verrouillés dans l'ordre des id avant le comptage (revue de sécurité du 06/12).
- Remise à zéro de la bêta : `gifts` vidée avec les échanges. Tests : `apps/api/src/gifts.int.test.ts`, `e2e/gifts.spec.ts`.

## Installer l'appli et rejoindre le Discord (06/12)

- **Demande d'Alexis** : un bouton pour installer et un bouton pour rejoindre le Discord (https://discord.gg/kHtBhd982v).
- Panneau « Pixpedia partout » sur l'accueil (`components/AppLinks.tsx`) et lien « Installer l'appli » dans le menu, sous « Discord officiel ».
- **Installer** : invite du navigateur (`beforeinstallprompt`, gardée dès le chargement dans `install.ts`) sur Chrome, Edge et Android ; sur iPhone et iPad, la marche à suivre (Partager, Sur l'écran d'accueil). Caché dans l'appli déjà installée et sur les navigateurs sans installation (Firefox ordinateur).
- **Discord** : invitation par défaut dans le code (`DISCORD_INVITE`, shared) ; `DISCORD_INVITE_URL` la remplace. Elle n'était réglée ni en dev ni en prod, donc le lien du menu ne s'affichait pas. Elle reste visible même lot Communauté coupé.
- Test `e2e/app-links.spec.ts` (invite simulée, iPhone).

## Calendrier d'événements, un vendredi sur deux (06/12)

- **Demande d'Alexis** : des événements plus réguliers, un tous les 15 jours, préparés au-delà de la S1. Fichiers prêts à importer dans `events/` (dashboard, onglet Événements, ou `content-cli`), statut brouillon : il reste à les valider (2 admins) et à les programmer.
- **S1 avancée au 20/12** : INSERT COIN suit (20/12 → 03/01, pendant les fêtes, jauge ramenée à 250 000 packs) ; l'événement de Noël de la bêta (La Veillée pixel) est retiré, INSERT COIN le remplace.
- **Rythme** : ouverture le vendredi à 19 h, fin le lundi à minuit dix jours plus tard (deux week-ends), puis quatre jours de pause. Thématique et communautaire en alternance. Rien pendant la semaine de transition de la S1 (21/03 → 28/03).
- **Calendrier** : S1-LANCEMENT (INSERT COIN, 20/12), S1-FRONT (08/01, duels), S1-16-BIT (22/01), S1-REVELATIONS (05/02, cartes révélées), S1-DEUX-MANETTES (19/02), S1-ASSAUT (05/03, avant la fin des packs du 21/03), PORTABLES (02/04), PRINTEMPS-DUELS (16/04), FRISSONS (30/04), ALBUM-COMMUN (14/05), GRAND-PRIX (28/05), FETE-DES-PACKS (11/06), SALLE-ARCADE (25/06 → 04/07).
- **Tout gratuit** (JONUM) : packs d'événement gratuits (2 par jour), aucun coin ni XP de pronostic, récompenses cosmétiques seulement (badge de participation, puis cadre, fond, avatar, dos de carte ou titre pour tous si la jauge commune est remplie). 3 jours d'ancienneté pour participer (0 pour INSERT COIN).
- **Jauges à ajuster** selon le nombre de joueurs actifs une fois la S1 lancée : 150 000 packs pour un thématique, 250 000 à 300 000 pour les jauges de packs communautaires, 20 000 à 25 000 duels gagnés, 500 000 à 600 000 cartes révélées.
- **À savoir** : les événements après le 28/03 tombent dans la future S2 : à revoir quand elle sera planifiée (thème, dates). Vérifiés avec `eventAlerts` et `eventChecklist` (aucune alerte, S0 finie le 20/12).
- **En prod, avant le 20/12 à 19 h** : avancer la fin de la S0 (`pnpm worker:season end S0 --play-ends 2026-12-19T19:00:00+01:00 --transition-days 1`), importer et programmer la S1, sauvegarder la base puis faire la remise à zéro de la bêta (`beta-reset`) ; sans elle, la S1 attend (`waiting_beta_reset`).

## Mission du 12/12 : S1 sans remise à zéro, dons de l'équipe, import CSV

Audit complet dans `AUDIT_PIXPEDIA.md` (statut de chaque priorité, bugs par gravité).

- **Pas de remise à zéro de la bêta avant la S1** (décision d'Alexis du 12/12, remplace la dernière
  ligne de la section précédente). La S1 avait `requiresBetaReset: true` : le job `season-lifecycle`
  ne l'aurait jamais lancée (`waiting_beta_reset`) et aurait prolongé la S0 d'une semaine. Corrigé
  dans `seasons/S1-console-wars.json` ; **en prod, décocher la case dans le dashboard (onglet Saisons)**.
- **Rôle Discord Top 100** : il lit aussi le classement archivé (`season_awards`, rang ≤ 100) de la
  dernière saison classée ; avant, seul le classement en cours comptait et le Top 100 de la S0
  perdait son rôle au lancement de la S1.
- **Dons de cartes par l'équipe** (compensation, récompense d'événement) : cartes **liées par
  défaut**, libres sur option ; motif obligatoire (contrainte `gifts_source_check`) ; un joueur, une
  liste ou tous (bannis exclus) ; une transaction par joueur et une clé d'envoi (`batch`) pour
  relancer sans doubler personne. CLI `grant card`, dashboard → Dons de cartes (admins, code de
  double authentification, aperçu obligatoire, « TOUS » à recopier), historique de tous les dons
  avec filtres (modérateurs en lecture). Les dons de l'équipe ne comptent pas dans la limite du jour
  des joueurs. Migration 0076 ; retour arrière `packages/db/rollback/0076_admin_gifts.down.sql`.
- **Pas de commande de don dans le bot** : la règle « le bot ne fait jamais d'action de jeu » est
  maintenue (décision du 12/12). Le bot envoie seulement un **MP** au receveur d'un don (joueur ou
  équipe, compte Discord lié), jamais pour un envoi à 20 joueurs ou plus.
- **Service de transfert commun** : `takeCopy` / `giveCopy` déplacés dans `packages/db`
  (`card-transfer.ts`), utilisés par échanges, marché, dons entre joueurs et dons de l'équipe.
- **Offrir** depuis la fiche d'une carte en double (`/dons/nouveau?carte=<exemplaire>`) et par pseudo
  (`/dons/nouveau`).
- **Import en masse des cartes d'un set** : `content-cli season-cards <code> <fichier.csv>
[--replace] [--dry-run]`, format `igdb_id;rarete;faction;nom` (modèle `seasons/modele-cartes.csv`).
  Jeux absents de la série ou factions inconnues : rien n'est écrit. Pour la S1, l'autre levier
  reste d'augmenter les `quotas` du générateur par faction.
- **Domaines** (`pixpedia.fr`, `play.`, `beta.`) : en dernier, après validation du reste par Alexis.

### S1 à 500 cartes (12/12, demande d'Alexis : « 500 cartes en 3 mois »)

- Simulation (`sim-economy`, 200 joueurs par profil, 91 jours de packs) : avec le rythme actuel
  (4 packs de saison par jour), un set de 500 cartes est fini par un régulier au jour 86 à 89 et
  seulement 8 à 59 % y arrivent : hors cible du planificateur (j50 à j68), la S1 serait bloquée.
- Réglages retenus, **S1 seulement** (`seasons/S1-console-wars.json`) : quotas par camp ×1,52
  (Nintendo 91, PlayStation 91, Xbox 69, Sega 69, PC 76, multiplateforme 104), répartition
  Starter 170, Bonus 145, Combo 105, Boss 50, Boss final 22, Hall of Fame 8 (HoF inchangés),
  **5 packs de saison par jour** (0 h, 5 h, 10 h, 15 h, 20 h) et anti-doublon dès 50 % du set
  (1, 2 puis 3 cartes manquantes garanties à 50, 80 et 95 %).
- Résultat simulé : occasionnel 25 % finissent, régulier jour 66, assidu jour 47 ; quasiment la
  courbe du set de 328 avec les anciens réglages (27 %, j66, j46).
- Vérifié sur la base de dev : 500 cartes générées, au moins un Hall of Fame par camp (Xbox le plus
  juste : 115 exclusivités connues pour 69 places). Quête « Complète l'album » portée à 500, annonce
  de lancement et réplique de Pix corrigées (plus de « 6 heures » ni de « 4 packs »).
- **En prod** : la S1 est un brouillon importé avec l'ancien fichier. Il faut y reporter ces
  réglages (dashboard → Saisons → S1 : réglages, puis « Générer le set » par faction avec les
  nouveaux quotas), relancer la simulation et refaire les 2 validations.

## 12/12 — Sous-domaines pixpedia.fr

- Une seule pile et une seule base (pas de remise à zéro) : `beta.pixpedia.fr` = le jeu pendant la S0 ;
  `play.pixpedia.fr` = compte à rebours et pré-inscription jusqu'au lancement de la S1, puis le jeu ; à ce moment,
  `beta.` renvoie vers `play.` (front, `launchGate` shared). Date du lancement : `preregistration.openedAt`
  (réglage existant, qui ne servait qu'à la réservation des pseudos et à l'effacement RGPD).
- `pixpedia.fr` renvoie vers `play.` ; `admin.pixpedia.fr` = dashboard, **Tailscale seulement** (demande d'Alexis),
  `/admin/` et `/api/admin/` refusés ailleurs (NGINX de l'hôte et du conteneur).
- Session partagée entre `beta.` et `play.` (`COOKIE_DOMAIN=pixpedia.fr`) : pas de reconnexion au lancement, et la
  connexion Discord/Twitch qui revient sur `PUBLIC_URL` (beta.) garde son état. Contrepartie : jamais de contenu tiers
  sur un sous-domaine de pixpedia.fr. Le cookie du dashboard reste limité à son hôte.
- Ancienne adresse alex2-server.fr/pixpedia/ : 301 vers `beta.`, API relayée pendant la transition, service worker de
  transition (`deploy/legacy/sw.js`) pour les applis installées.
- Page d'accueil de pixpedia.fr (12/12) : 2ᵉ entrée Vite (`landing.html`), servie à la racine de pixpedia.fr par le
  conteneur web (`map $host`), toute autre adresse du domaine → play. Elle ne lit que l'API publique (catalogue,
  derniers Hall of Fame sans pseudo, pré-inscrits) et n'écrit rien : les boutons mènent à play. ou à la bêta.
- Paiement des Octets dans le site (12/12) : Stripe Embedded Checkout (`ui_mode: 'embedded_page'`) dans une fenêtre
  du jeu (`CheckoutDialog`, Stripe.js chargé à l'ouverture seulement), au lieu de la redirection vers
  checkout.stripe.com. Le formulaire reste un cadre servi par Stripe : aucune donnée bancaire ne passe par le jeu, et le
  crédit vient toujours du seul webhook. Clé publique `STRIPE_PUBLISHABLE_KEY` lue par l'API (pas besoin de
  reconstruire le front) ; sans elle, repli automatique sur la page hébergée. Carte seulement (Apple Pay et Google Pay
  compris), cohérent avec la vérification du pays de la carte.

## 12/12 — Abonnement Pixpedia+

- 4,99 € par mois (`subscription.priceCents`), Stripe Checkout en mode abonnement dans la même fenêtre intégrée.
  Chaque facture payée (`invoice.paid`) devient une ligne de `payments` (`bundle_code 'pixpedia-plus'`) qui crédite
  150 Octets (`subscription.monthlyOctets`, motif `subscription`), une seule fois par facture (index unique sur
  `invoice_id`). Les plafonds de dépense et l'accord parental s'appliquent comme pour les Octets.
- Avantages tant que `subscriptions.paid_until` n'est pas passé : sans pub (`adsFree`), badge sur le profil, vitrine
  de 12 au lieu de 6, pack abonné quotidien de 8 cartes **toujours liées** (pool du pack de base, taux classiques,
  journal `pack_draw_log` catégorie `abonné`). Payant + hasard ⇒ lié : règle JONUM respectée.
- Résiliation en fin de période (`cancel_at_period_end`), reprise possible avant ; portail client Stripe pour la carte et
  les factures. Remboursement total, contestation ou pays hors de France : arrêt immédiat.
- Lots `FEATURE_SUBSCRIPTION` et `FEATURE_SUBSCRIBER_PACK` fermés (admins seulement). Le pack abonné reste fermé
  jusqu'à l'avis sur l'ANJ (`docs/legal/monetisation.md`). CGV : section « Résiliation de Pixpedia+ ».

## 12/12 — Objets de profil en Octets

- Nouveaux types d'offre : `avatar` (animé, images 8×8), `frame` (cadre d'avatar), `background` (fond de l'en-tête du
  profil), `card_back` (dos de carte décoratif), en plus de `pix` et `title`. Les visuels sont des données du
  catalogue shared `shop-cosmetics.ts` ; `shop_offers.ref` = code du visuel, l'objet obtenu est
  `user_cosmetics` `shop:<type>:<code>`. Toujours un objet fixe, jamais un pack ni du hasard.
- Dates de vente facultatives (`available_from`, `available_until`) : hors période, l'offre n'est ni montrée ni
  achetable. Création et modification depuis le dashboard (Paiements → Offres, avec aperçu) ; une tenue de Pix
  vendue doit avoir la source `shop` (jamais celles du passe ou d'une saison).
- Le dos décoratif ne remplace que le **dos standard d'une carte découverte du joueur** (fiche, classeur…) ; jamais à
  l'ouverture d'un pack (anti-fuite inchangée), et les dos de rareté et d'édition restent devant. Il suit le joueur qui
  regarde (`/me.cardBackRef`).
- Les cadres de saison existants restent des badges ; seuls les cadres `shop:frame:…` se portent autour de l'avatar.
  Animations des cadres, fonds et avatars coupées en mode réduit.

## 12/12 — Variante VIP pour le pack abonné

- Demande d'Alexis : les cartes du pack abonné et le pack lui-même en doré, comme la maquette d'origine (« Variante
  VIP : cadre or animé, abonnés. Liée, mêmes stats »). Le rendu existait déjà (`variant: 'vip'`, dos VIP, règle « la
  rareté passe devant » pour Boss et plus) ; il manquait l'exemplaire : colonne `user_cards.vip` (migration 0079,
  index d'unicité reconstruit, contrainte `vip ⇒ is_bound`).
- Une VIP est un exemplaire à part (comme Combat) : doublons, recyclage (éclats liés), filtre « VIP » du classeur.
  Elle n'est jamais échangée, donnée ni vendue (liée). Marquée à la révélation seulement (anti-fuite inchangée).
- Pack « Pack VIP Pixpedia+ » doré (or #E8C060, couronne de la maquette). La fiche publique du pack abonné publie
  désormais ses taux (oubli du lot 1 : elle répondait 404).
- Sécurité (revue automatique) : seules les factures `subscription_create` et `subscription_cycle` au prix enregistré
  créditent ; à chaque renouvellement, blocage et plafonds du groupe revérifiés, sinon remboursé et arrêté.

## 13/12 — Bêta séparée du jeu (docs/plan-beta-separee.md)

- Demande d'Alexis : un seul jeu et les mêmes comptes ; la bêta montre en plus ce qui est en test, et ce qu'on y
  gagne ne donne **aucune avance** sur le jeu. Choix : deux piles séparées dans le même dépôt
  (`docker-compose.prod.yml` pour le jeu, `docker-compose.beta.yml` pour la bêta), base à part pour la bêta.
- **Synchro de nuit en sens unique** jeu → bêta (`deploy/beta-sync.sh`, minuterie `pixpedia-beta-sync.timer` à
  5 h 30 heure de Paris, le serveur est en UTC) : copie du jeu en flux, migrations du code de la bêta, recopie des
  données propres à la bêta (`BETA_KEEP` : saisons de test et leur progression, choix de saison, sessions),
  bascule des bases (`pixpedia_prev` gardée une nuit). Jamais rien de la bêta vers le jeu. Numérotation de la bêta
  au-dessus de `BETA_ID_BASE` (1e9) pour ne jamais croiser celle du jeu. Toute nouvelle colonne de saison doit être
  classée (`BETA_KEEP` ou `BETA_GAME_ONLY_SEASON_TABLES`, test).
- **Testeurs choisis** (décision du 20/12, remplace « tout le monde est testeur » du 13/12) : seuls les joueurs cochés
  « Bêta-testeur » au dashboard et les admins entrent, dès la copie de la nuit suivante. Pas d'inscription sur la bêta, cookie à part (`pixpedia_beta_session`).
- La bêta refuse de démarrer avec ce qui parle à l'extérieur (`BETA_FORBIDDEN_VARS` : email, bot et webhooks
  Discord, Twitch, OAuth, traductions, cookie partagé) ou une vraie clé Stripe ; jobs `BETA_DISABLED_JOBS` coupés.
- **Saisons en bêta** : « Ouvrir en bêta » (planificateur, `seasons.beta_opened_at`) ; à la synchro suivante, copie
  de test `S…-beta` (`beta_of_id`) avec le contenu et la progression déjà faite, jouable tout de suite sans date de
  fin. Chaque testeur choisit sa saison dans le bandeau (`beta_season_choices`, lu par `currentSeason` via un
  contexte de requête, bêta seulement). Le cycle de vie des saisons ignore les copies. Pas de badge
  « Bêta-testeur ».
- **Bêta d'abord** : `pnpm deploy:beta` note la version (`deploy/.beta-history`) ; `pnpm deploy:prod` n'accepte
  qu'une version passée par la bêta, construite depuis une copie propre (git worktree). `--urgence-sans-beta` pour
  un correctif, `--verifier` pour contrôler sans rien changer.
- beta.pixpedia.fr reste le vrai jeu (S0) jusqu'au lancement de la S1 (20/12 19 h) ; NGINX basculé ensuite vers la
  pile bêta (configuration prête dans `deploy/nginx/`), avec l'accord d'Alexis.

## 15/12 — Fin de saison, Pixpedia+ et page Partenaires (décisions d'Alexis)

- **Jetons de saison → éclats** à la fin de chaque saison, **10 jetons = 10 éclats, sans limite** (la spec §26
  prévoyait 1 pour 1 plafonné à 500). Réglage `seasonTokens.endConversion` `{ tokens, shards, max }` (`max: null` =
  sans limite), qui remplace `seasonTokens.endConversionMax` (une ancienne ligne en base est ignorée). Calcul pur
  `seasonTokensToShards` (le reste sous une tranche est perdu). Versé par `convertSeasonTokens` dans le job
  `season-lifecycle` à la fin de la saison : éclats **libres**, journal `currency_ledger` motif `season_tokens`,
  notification `season_tokens`, solde de jetons remis à 0 dans la même transaction (deux passes ne versent rien en
  double), ligne `moderation_log`. Rappel sur la page Saison.
- **Pixels perdus** en fin de saison (spec §26.8 inchangée) : ils restent dans `user_seasons` de la saison close et
  ne servent plus ; rappel affiché en permanence sous la boutique Pixels.
- **Pack abonné Pixpedia+ : 4 par jour, au moins 3 h entre deux** (au lieu d'un par jour). Réglages
  `subscription.dailyPacks` (4) et `subscription.packIntervalHours` (3), avec valeurs par défaut pour qu'un réglage
  déjà enregistré reste valide. Règle pure `subscriberPackSlot` (jour de Paris, l'écart compte par-dessus minuit,
  pas d'accumulation). Refus `subscriber_pack_wait` (trop tôt) et `subscriber_pack_used` (4 ouverts). CGV mises à jour.
- **Page Partenaires** `/partenaires` (ouverte avant le lancement, liens dans les pieds de page du jeu et de
  pixpedia.fr) : IGDB et Twitch en grand en haut, puis Boutiques TCG, Boutiques de jeux vidéo, Autres. Ajout d'un
  partenaire = une entrée dans `apps/web/src/pages/partners-data.ts`. Pas de logo de marque sans accord écrit.
  IGDB et Twitch sont des **partenaires officiels** (confirmé par Alexis le 15/12) : section « Partenaires officiels ».
- **Boutique d'éclats liés** (`FEATURE_BOUND_SHOP`, rayon « Objets en éclats liés » en bas de la page Boutique) : les
  éclats liés achètent des objets de profil **fixes** (titres, cadres, fonds, dos de carte), jamais un pack (JONUM).
  Offres dans le réglage `boundShop.offers` (code, type, visuel du catalogue ou texte du titre, prix), contrôlées par
  `boundShopOffersSchema` ; visuels propres à cette boutique (cristal, prisme, facettes, poussière, mine), **jamais
  ceux vendus en Octets** (test). Achat `POST /shop/bound/:code` en une transaction (`services/bound-shop.ts`) :
  `user_cosmetics` (même référence `shop:<type>:<code>` que les Octets), débit `bound_shards`, journal motif
  `bound_shop`. Prix de départ 150 à 800 éclats liés.
