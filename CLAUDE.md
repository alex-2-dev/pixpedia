# Pixpedia — règles du projet

Jeu web de cartes à collectionner, chaque carte = un jeu vidéo réel (IGDB). Studio Alex² (GIE, 2 devs).
Spec : `docs/spec.md` (v1.10). **Les règles ci-dessous priment sur la spec.** Décisions : `docs/decisions.md`.
Avancement : `docs/roadmap.md` (lots avant la bêta, un à la fois : plan, validation, code, tests, récap).

## Stack et commandes

- Monorepo pnpm : `apps/{web,api,worker}`, `packages/{shared,db}`. TypeScript strict, ESLint, Prettier, Vitest.
- Les paquets internes exportent leur `src/*.ts` directement (pas de build), exécutés via `tsx`.
- Dev : `docker compose up` (pnpm install sur l'hôte avant). Ports hôte : Postgres 5436, API 3014, web 5186.
- **Prod en ligne** : https://pixpedia.fr (page d'accueil `apps/web/landing.html` + `src/landing/`, vraies cartes du
  catalogue public, liens shared `landing.ts`), https://beta.pixpedia.fr (S0 jusqu'au 20/12, puis bêta séparée), https://play.pixpedia.fr (S1 : compte à rebours et
  pré-inscription jusqu'au lancement, `LaunchGate` + shared `launch-gate.ts`, date = `preregistration.openedAt`), dashboard
  https://admin.pixpedia.fr **par Tailscale seulement** ; ancienne adresse alex2-server.fr/pixpedia/ redirigée
  (config NGINX de l'hôte dans `deploy/nginx/`). Jamais de contenu tiers sur un sous-domaine de pixpedia.fr
  (cookie de session sur `COOKIE_DOMAIN=pixpedia.fr`). Via `docker-compose.prod.yml` (secrets `.env.prod`). Mise à jour : **`pnpm deploy:beta` puis `pnpm deploy:prod`** (`deploy/deploy.sh` : seulement une version passée par la bêta, construite en git worktree ; variables de `deploy/required-env.txt`, sauvegarde,
  images construites une à une, santé API/worker/bot, vérification publique) ; toute nouvelle variable obligatoire va dans
  `deploy/required-env.txt`. Un job en échec alerte les admins (une fois par série). Ne jamais tester avec des comptes dans la base de prod sans les supprimer ensuite.
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm worker:{probe,import,sync,series,shop,admin,jobs,job}`, `pnpm db:{generate,migrate}`.
- Toute logique de calcul va dans `packages/shared`, en fonctions pures, **avec tests Vitest**.
- Tests d'intégration API sur la base `pixpedia_test` (`TEST_DATABASE_URL`), regroupés dans `apps/api/src/*.int.test.ts`.
- Schéma : `packages/db/src/schema.ts` puis `pnpm db:generate`. Jamais de modification manuelle de la base en prod.

## Règles de jeu

- **Raretés** (clé / nom / couleur / coût) : `starter` Starter #8A93A6 1, `bonus` Bonus #3FB27F 2, `combo` Combo #3D8BFF 3,
  `boss` Boss #A05CFF 4, `final` Boss final #FF8A3D 5, `hof` Hall of Fame (holo, dégradé) 6. Source : `packages/shared/src/constants.ts`.
- Rareté v2 (`packages/shared/src/rarity.ts`, `DEFAULT_RARITY_PARAMS`) : `score = WR × notoriété`, notoriété = moitié
  votes (log) + moitié popularité IGDB (log). Classement **par année** (1985-1989 et avant 1985 groupés) parmi les jeux
  **connus** ; paliers HoF 1 %, Boss final 3 %, Boss 6 %, Combo 14,5 %, avec un minimum de votes. Jeu inconnu → Starter.
- **Jeu connu** (`games.is_known`, calculé à chaque série) : 20 votes, ou popularité en rang ≥ 55, et une description.
  Le pack de base ne tire que dans les jeux connus ; les autres restent dans les sets et la boutique.
- **Éditions** (spec §3.3 bis) : remakes, remasters, portages et éditions commerciales (Deluxe, Gold… : `version`)
  regroupés sous l'original (`resolveEditions`, shared
  `editions.ts`, `games.edition_parent_id`/`edition_kind`), une seule carte, votes et popularité additionnés. Une édition
  n'est jamais tirée, ni dans un set, ni au catalogue. `games.merge_override` = carte à part. L'édition tirée est gardée
  par exemplaire (`user_card_editions`, déclencheur `trim_user_card_editions`) ; les doublons se comptent par carte.
  « Afficher comme » : édition choisie par le joueur parmi celles tirées (`user_edition_unlocks`, `user_card_looks`),
  appliquée par `applyLooks(db, userId, views)` (`apps/api/src/cards.ts`) sur toute vue de carte propre au joueur.
- **Jeux récents** (sortis il y a moins d'un an) : hors des packs avant 6 mois et 10 notes, rareté provisoire ≤ Combo.
- **Rareté figée par série** (`series.released_at` non nul = figée), **au début de la S1** (posé par `season-lifecycle`, `freezeCurrentSeries`) : brouillon recalculable pendant la S0 ; la synchro de la nuit ne recalcule jamais une série figée. La cote hebdo (`games.prestige_score`) est affichée seulement.
- **Stats** en percentiles 10–99 : ATK = note, DEF = nb de votes, PV = temps de jeu, VIT = inverse du temps de jeu.
  Défauts : ATK 40 sans note, PV/VIT 50 sans durée. **Figées à la création de la carte.**
- **Familles** (6, spec §23.0, depuis les genres IGDB) : Action, Stratégie, Réflexion, Tir, Course & Sport, RPG & Aventure.
  Roue Action > Stratégie > Réflexion > Tir > Course > RPG > Action, +20 % de dégâts. Égalité : la plus petite famille.
- **Duel** (lot 4, `FEATURE_DUEL`) : moteur pur `packages/shared/src/duel` (`resolveTurn`, `playerView`, bots,
  `simulateDuels`, tutoriel imposé), réglages `duel.rules`, `duel.costOverrides` (on équilibre par le coût, jamais par
  les stats ; coût toujours entre 1 et 6, `DUEL_COST_MAX`), `duel.ranking`, `combatPack`. `pnpm sim:duel [--rules '{…}']` avant tout changement. **Combat v2** (31/10) :
  postures `attack` / `parry` / `charge` en triangle (`BEATS`), élan (`momentum`), relève (`retreat`), victoire à
  `koToWin` KO, mort subite (`suddenDeathFrom`), plus de fatigue ; ancienne « defense » = parade (`normalizePosition`).
  Bots `duelBot('easy'|'medium'|'hard')` (Difficile : équilibre du 3 × 3 sur les vrais dégâts, jamais la main adverse),
  aperçu des dégâts `previewClash`. Toute retouche passe par `pnpm sim:duel --health` (cibles affichées ✓/✗). Serveur
  `services/duel.ts` : état, choix verrouillés et échéance en base (`duels`), balayage `tickDuels` chaque seconde,
  replays `duel_turns`, Elo `duel_ratings` par saison ; le WebSocket ne fait que prévenir. Jamais la main ni le choix
  adverse dans une réponse. Decks = collection classique. Pack de combat : `openCombatPack`, Édition Combat =
  `user_cards.combat` (dans l'unicité des doublons : toute requête `on conflict` sur `user_cards` inclut `combat`).
- Tirage : taux dans `pack_types.odds` (pack de base : mêmes taux par carte, `CLASSIC_PACK_ODDS`), `draw_pool` reconstruit dans la transaction du calcul de série. Hasard via `crypto.randomInt` uniquement.
- **Journal des tirages et audit** (audit A3, 18/11) : toute ouverture écrit sa ligne `pack_draw_log` (`logDraw`,
  `logStandardDraw` dans `services/draw-log.ts`) **dans la transaction du tirage** : taux appliqués après garantie et
  repli, empreinte des taux, pool, raretés dans l'ordre des emplacements, garantie avant/après, attendu (shared
  `drop-model`). Tout nouveau type de pack fait de même. Poids d'un emplacement : `slotWeights` (toujours 10 000,
  plus grands restes), taux non nul ≥ 0,01 %. La fiche `/packs/:id` publie les taux réellement tirés
  (`effectiveSlotOdds` pour un set incomplet, `guaranteedSlotOdds` pour combat et collection). Tout tirage filtre
  `games.status = 'eligible'`. Audit en lecture seule : `pnpm audit:drops` (sur une copie restaurée de la prod, rapport
  dans `~/pixpedia-audits/`) ; non-régression : `pnpm test:drops` (1 million d'ouvertures par type, ~4 min) ; dashboard
  Économie → Taux de drop (alerte `drops.alert`). Les modules `shared/stats.ts` (stats des cartes) et
  `shared/drop-stats.ts` (fiche joueur) sont distincts de `audit-stats.ts`.
- Sets (8 types : plateforme, décennie, année, genre, thème, développeur, éditeur, franchise) reconstruits avec la série.
  **Boutique** : un pack par set assez grand (`SHOP_MIN_CARDS`, prix `thematicPackCost`, shared `shop.ts`), généré par
  `rebuildShopPacks` (série, ou `pnpm worker:shop`). Les packs de set tirent **directement dans `set_cards`**
  (`rarity`, `draw_idx`, compteurs `set_draw_counts`) : jamais de copie dans `draw_pool`, réservé au pack standard.
- Éclats : gagnés en jouant (recyclage, connexion, missions, passe), jamais achetés ni convertis en coins ou en argent.
  Économie (lot 2, `FEATURE_ECONOMY`) : règles via `economyRules(settings)` (`apps/api/src/services/economy.ts`), barème et
  plafonds en `economy_config` ; flag coupé = règles d'avant. Missions : `MISSIONS` (shared) + `trackMissions` appelé dans
  la transaction de chaque action ; jamais de mission qui demande de payer. Forge : `user_cards.forged` (lié, jamais
  recyclé). Toute nouvelle requête `on conflict` sur `user_cards` inclut `forged` dans la cible.
  Simulation avant tout changement de réglage : `pnpm sim:economy [--config fichier.json]`.
  Une carte liée recyclée donne des **éclats liés** (`users.bound_shards`), qui n'achètent **jamais** un pack (règle JONUM) :
  seulement les objets de profil de la boutique d'éclats liés (`FEATURE_BOUND_SHOP`, `services/bound-shop.ts`, shared
  `bound-shop.ts`, réglage `boundShop.offers`, jamais un visuel vendu en Octets).
  L'Arène ne se recycle pas ; le dernier exemplaire, les doublons marqués pour l'échange (`for_trade`) et les exemplaires
  verrouillés (`locked_quantity`) non plus.
- Exclusion du contenu sexuel (spec §4) : `eligible` / `quarantine` / `excluded`, en cas de doute quarantaine.
  **Modération** (phase 6) : signalements (`reports`, quarantaine auto au 3e), décisions gardées aux réimports
  (`game_moderation` lu par `classifyGame`, exclusion via `blocked_games`), effet immédiat (le tirage saute les jeux non
  éligibles). Liste noire et jaquettes neutres dans le dashboard (sortie de liste noire = quarantaine), journal `moderation_log`.

## Lots avant la bêta (règles communes)

- Chaque lot est derrière un **feature flag** (`FEATURE_*`), activable ou coupable depuis le back-office sans redéployer.
- Toute valeur d'équilibrage (taux, barèmes, plafonds, coûts, XP) est dans `economy_config` (par saison), jamais en dur.
- Tirages, garanties, plafonds, classements et duels : côté serveur, en transaction SQL quand de la monnaie bouge.
- Rien de ce qui est ajouté ne s'achète ; éclats, jetons, Pixels et packs ne se convertissent jamais en argent.
- Mobile d'abord. Capture mobile et desktop de chaque nouvel écran avant de passer au lot suivant.
- À la fin d'un lot : CLAUDE.md, `docs/decisions.md` et `docs/roadmap.md` à jour, récap (fait, testé dont iPhone et Safari, reste).
- **Feature flags** : liste et libellés dans `FEATURE_FLAGS` (shared `flags.ts`), table `feature_flags`, lus par
  `createSettings(db)` (packages/db, cache 5 s). API : garde `requireFlag(settings, 'FEATURE_…')` (404 si coupé, les
  admins passent). Front : `useFeature('FEATURE_…')` (vrai aussi pour les admins). Back-office : onglet Lots et réglages.
- **Réglages** : clés, schémas zod et valeurs de départ dans `ECONOMY_SCHEMAS` / `ECONOMY_DEFAULTS` (shared
  `economy.ts`) ; priorité saison > global > défaut (`resolveEconomy`) ; lecture par `settings.economy(seasonId)`.
  Toute nouvelle valeur d'équilibrage = une clé ici, jamais une constante.
- **Heure du jeu** : calendrier toujours à l'heure de Paris (shared `gameclock.ts` : `parisDayKey`, `startOfParisWeek`,
  `parisSlots`…), jamais `Date#getHours`. Temps accéléré par `SEASON_TIME_SCALE` (dev seulement, ignoré en production) :
  l'API reçoit l'horloge du jeu dans `deps.now`.
- **Jobs** : un seul planificateur (`apps/worker/src/scheduler.ts`, journal `job_runs`) ; un nouveau job s'ajoute dans
  `jobs.ts` (`clock: 'game'` s'il suit l'heure du jeu, `maxLateMinutes` s'il ne doit pas être rattrapé), jamais une
  deuxième boucle. `pnpm worker:job <nom> --dry-run` pour l'essayer.
- **Alertes de packs** (20/12, `FEATURE_PACK_ALERTS`) : `waitingPacks` (`services/pack-notices.ts`) = stock plein, saison, VIP,
  événement ; une clé par pack, jamais signalée deux fois (`pack_notice_state`). Pop-up `PackNotice` ; hors du jeu, job `pack-notices` →
  `/internal/pack-notices/run` → Web Push (`VAPID_*`, `push_subscriptions`, `public/push-sw.js`) et MP Discord (`pack_notice`,
  option des rappels). Réglage `packNotices`. Tout nouveau type de pack gratuit s'ajoute dans `waitingPacks`.
- **Accueil allégé** (28/12) : carousel `PackCarousel` de tous les packs (`GET /me/pack-stock` → `PackSlot[]`, triés par
  `sortPackSlots`), même à 0 si leur lot est ouvert ; textes par type dans `components/packInfo.ts` (un code inconnu
  s'affiche quand même). Tout nouveau type de pack s'ajoute dans `routes/stock.ts`. Bloc d'événement réduit à une ligne
  quand les packs du jour sont ouverts (`eventPackSlot`), série en badge sur mobile, message Discord selon
  `discordPrompt` (présence demandée au bot par `GET /control/member/:id`, en cache ; inconnue = message complet).
  L'affichage ne donne jamais le droit d'ouvrir. Test `e2e/home-lighter.spec.ts`.
- **Emails** : `createMailer` (SMTP_*), liens construits sur `PUBLIC_URL`. Vérification d'email derrière
  `FEATURE_EMAIL_VERIFICATION` (`users.email_verified_at`).
- **Saisons** (lot 3a, `FEATURE_SEASONS`) : `seasons`, `season_cards`, `user_seasons` ; contexte via `seasonContext`
  (`apps/api/src/services/season.ts`), porté par `economyRules(settings, db, now)` (`rules.season`). Pack de saison =
  type `season` ouvert par `/packs/open` (`openSeasonPack`) ; exemplaires `user_cards.season_id` (liés, un par carte,
  doublon ⇒ jetons, jamais recyclés). XP du passe : `addSeasonXp` dans la transaction de l'action. Création :
  `pnpm worker:season create|list|delete`. Front : `apps/web/src/card/season.tsx` (Édition Saison, dos BIOS, pack),
  page `/saison`.
- **Récompenses de saison** (lot 3b, `FEATURE_SEASON_REWARDS`) : paliers du set via `afterSeasonCard` (révélation,
  fabrication), participation via `checkParticipation` (dans `addSeasonXp`), pack collection (`openCollectionPack`),
  classement `seasonLeaderboard` (ancienneté exigée selon `season.leaderboard`, coupable par saison) ; fin de saison par le job `season-lifecycle`, récompenses de classement versées après
  vérification (`pnpm worker:season awards S0 --grant`). Thème d'interface : `data-ui-theme` sur `<html>`, suivi par toutes
  les pages, fenêtres et l'ouverture des packs, jamais par les cartes (`.pxcard-box`) ; fichiers `apps/web/src/themes/*.css`,
  `useUiTheme` ; écrans plein écran en jetons (`var(--ink)`…), jamais en couleurs en dur. Test `e2e/theme.spec.ts`.
  Thèmes CSS : `press-start` (S0), `console-wars` (S1, depuis le 06/12). **Pas de remise à zéro avant la S1** (décision du 12/12) :
  `requiresBetaReset` à `false` pour la S1. **Fin de saison** : jetons restants → éclats libres (`convertSeasonTokens`,
  réglage `seasonTokens.endConversion`, 10 = 10 sans limite depuis le 15/12), Pixels perdus. Cartes d'un set en masse : `content-cli season-cards` (CSV, shared
  `season-cards-import.ts`, `importSetCards`). Aperçu d'un thème partout pour les admins :
  `?apercu-theme=S1` (bouton du dashboard), `themePreview`/`setThemePreview` (`uiTheme.ts`), `ThemePreviewBanner`.
  Visuels de saison selon le thème (`SeasonSeal.theme` = `seasons.theme_slug`) : `card/season.tsx` (PRESS START) et
  `card/season-console-wars.tsx` (pack, Édition Saison, dos, carte de participation) ; les cartes d'une saison gardent
  son thème pour toujours.
- **Planificateur de saisons** (lot 3c, `FEATURE_SEASON_PLANNER`) : back-office onglet Saisons
  (`pages/admin/SeasonsTab.tsx`), routes `/admin/seasons*` (`routes/admin-seasons.ts`,
  `services/season-planner.ts`), règles pures `shared/season-planner.ts`. Un changement d'une saison prête la remet
  en brouillon (`markChanged`) ; une saison lancée n'accepte que textes et visuels. Saisons prêtes à importer dans
  `seasons/*.json`. Factions : `services/factions.ts` (points de carte à la **révélation**, jamais à l'ouverture).
  Le thème de la saison est `seasons.theme_slug` (pas `ui_themes.season_id`). Missions d'une saison :
  `missions.pool` (poids, 0 = jamais). Aperçu jour J : `?apercu=S1` (admins, routes Saison en lecture seule).
  **Bac à sable** : `pnpm sandbox [--source dev|prod] [--keep] [--bots 20 --play-days 84]` copie la base dans
  `pixpedia_sandbox` et joue S0 → remise à zéro (simulée) → S1 → S2 avec l'horloge accélérée (`apps/api/src/sandbox.ts`) ;
  jamais lancé sur une autre base (garde sur le nom), aucun email ni webhook.
- **Classeur et albums séparés** (décision du 16/10) : le classeur (`/codex`, `GET /collection`) ne contient que les
  exemplaires classiques (`season_id is null`) ; chaque saison a son album (`/albums`, `/albums/:code`). Toute
  vérification « le joueur possède / a découvert la carte » côté classique (forge, liste de souhaits, catalogue, sets,
  boutique, carte « nouvelle », pack collection, dos spécial de la fiche classique) filtre `season_id is null` ; une
  version Saison ne débloque que sa propre fiche (`?version=S0`).
- **Communauté** (lot 5, `FEATURE_COMMUNITY`) : jamais de texte libre (listes fermées), sauf le nom de clan.
  Profils et amis : `services/community.ts` (`profileVisibility` shared, blocage dans les deux sens à vérifier
  dans toute nouvelle route qui montre un joueur), notifications `notify()` (table `notifications`, cloche
  `NotificationBell`). Fil : `services/activity.ts`, `recordActivity` dans la transaction de l'action, toute
  lecture ou réaction passe par `scopeWhere`. Clans : `services/clans.ts`, réglages `clans`, progression des
  objectifs par `trackClan` (appelé par `trackMissions` et la fin de duel), classement et cosmétiques du mois
  dans `packages/db/src/clan-month.ts` (job `clan-month`). Discord et Twitch : `services/oauth.ts` (liaison,
  connexion, jamais d'inscription ; groupes par `linked-accounts.ts`), annonces #drops par le job `discord-drops` (worker).
- **Échanges, succès, partage, sons** (lot 6, `FEATURE_TRADES`) : échanges `services/trades.ts` (doublons libres
  seulement, `tradeOfferCopies` shared, acceptation tout ou rien avec `for update`, toute requête `on conflict` sur
  `user_cards` garde sa cible complète), réglages `trades`. Succès `services/achievements.ts` (`playerStats` de
  `community.ts`, `checkAchievementsLater` après une action ; tests : `settleAchievements()` avant de vider la base).
  Image du tirage dessinée dans le navigateur (`features/share`). Bandeau en direct : SSE `routes/drops-stream.ts`.
  Sons : `apps/web/src/sound/sfx.ts` (Web Audio) ; **un son lié à la rareté ne joue jamais avant la révélation
  serveur** (même règle que l'anti-fuite visuelle). Photos de profil importées : `services/avatars.ts`, visibles des
  autres après validation (back-office).
- **Bourse d'échange** (`FEATURE_TRADE_BOARD`, 06/12, sous `FEATURE_TRADES`) : `/bourse`, `GET /trades/board`
  (`services/trade-board.ts`). Cherchées = liste de souhaits, proposées = doublons marqués `for_trade` ; joueurs
  visibles comme pour proposer un échange (profil ouvert, ni blocage ni banni). « Proposer » ouvre
  `/echanges/nouveau/:pseudo?donner=…&recevoir=…` (exemplaires) : rien de créé, les règles des échanges s'appliquent.
- **Dons de cartes** (`FEATURE_GIFTS`, 06/12, spec §25.8 bis) : `services/gifts.ts`, `POST/GET /gifts`, tables `gifts`
  et `gift_items`. Doublons libres, reçus tout de suite ; garde-fous des échanges (réglages `trades`), jamais entre
  comptes liés. Page `/dons/nouveau/:pseudo` (bouton « Offrir une carte » du profil), historique sous les échanges.
  **Dons de l'équipe** (12/12) : `adminGiftCards` et `giftHistory` (packages/db `card-transfer.ts`, avec `takeCopy` /
  `giveCopy`, service de transfert commun à tous les échanges de cartes), `gifts.from_user` nul + `admin_id`, `reason`
  (obligatoire), `bound` (liées par défaut), `batch`. CLI `grant card`, routes `/admin/gifts*`, page Dons de cartes du
  dashboard. MP Discord au receveur par l'événement bot `gift_received`. Jamais de don par le bot.
- **Marché en coins** (`FEATURE_MARKET`, fermé aux joueurs, ouvert aux admins pour tester) : `services/market.ts`
  (séquestre de l'exemplaire, achat en une transaction avec `for update`, taxe), transfert d'exemplaires commun aux
  échanges dans `services/copies.ts` (`takeCopy`, `giveCopy`), réglages `market`, règles pures shared `market.ts`.
  Coins de test : `cli grant coins`. Ne pas l'ouvrir avant l'ANJ et le paiement (§17).
- **Événements** (lot 7, `FEATURE_EVENTS`) : règles pures shared `events.ts` (statuts, alertes, liste de contrôle,
  `nextEventStatus`, export). Planificateur `services/event-planner.ts` + `routes/admin-events.ts` (admins, lot fermé
  compris). Joueurs `services/events.ts` (pronostics verrouillés à l'heure du match, résultats confirmés par 2 admins,
  `rewardMatch` idempotent, `trackCommunity` appelé par `trackMissions` et la fin de duel), pack thématique
  `services/event-pack.ts` (type `event`, Arène liée avec `event_id`). Cycle de vie et récompenses de fin dans
  `packages/db/src/event-lifecycle.ts` (job `event-lifecycle`). Jamais « mise », « cote » ni « gain ».
- **Parrainage** (lot 8, `FEATURE_REFERRAL`) : règles pures shared `referral.ts`, service `services/referral.ts`
  (code, rattachement, `assertNoReferralTransfer` appelé par les échanges et le marché), packs `services/referral-pack.ts`
  (types `referral` libre et `welcome` lié 30 jours), job `packages/db/src/referral-job.ts` (validation, 1 pack par
  semaine, paliers, libération des cartes de bienvenue). Empreinte d'appareil `apps/web/src/device.ts`.
- **Traductions** (lot 9, `FEATURE_TRANSLATION`) : LibreTranslate maison (`deploy/libretranslate.compose.yml`,
  `LIBRETRANSLATE_URL`), table `game_translations` (une ligne par jeu et langue, `manual` jamais écrasée),
  `translateGames` dans `packages/db/src/translate.ts` (noms protégés par jetons), commande `cli translate`, job
  `translate` la nuit, correction dans le back-office. Les noms des jeux ne sont jamais traduits.
- **Comptes liés, Discord et Twitch** (§25.3.1, `FEATURE_LINKED_ACCOUNTS` pour le sélecteur et l'écran) : un Discord =
  un groupe de 5 comptes (`discord_links`, principal ★), Twitch un par compte et jamais sur deux groupes, délai de
  30 jours après une déliaison (`link_cooldowns`). **Toute règle entre deux joueurs ou de classement passe par
  `services/linked-accounts.ts`** (`areLinked`, `groupIds`, `discordOf`, règles pures shared `linked-accounts.ts`) :
  échanges de doublons, ni vente ni parrainage, un pronostic par groupe, seul le principal est classé et reçoit les
  récompenses par personne, faction commune, un compte par groupe pour le clan. Ces règles s'appliquent même flag
  coupé. Sanction grave : `sanctionGroup` (bannissement de tout le groupe, `users.banned_at`). Changement de compte :
  `POST /me/switch`. OAuth simulé en dev : `OAUTH_FAKE=1`.
- **API interne du bot** (`routes/internal-discord.ts`, doc `docs/internal-api.md`) : jeton, adresses autorisées,
  limite de débit, journal `bot_commands_log`, **jamais d'action de jeu**. Webhooks vers le bot : `enqueueBotEvent`
  (packages/db `bot-webhooks.ts`) dans la transaction de l'action, envoyés signés par le job `bot-webhooks`. Images :
  service `renderer` (Chromium) qui photographie `/rendu/carte/:id` et `/rendu/profil/:id`
  (`docker compose --profile render up -d renderer` en dev).
- **Bot Discord** (partie C, `apps/discord-bot`, discord.js 14) : **jamais d'accès à la base ni d'action de jeu**, tout
  passe par l'API interne (`api.ts`). Structure du serveur dans `server-layout.json` ; `/setup-serveur` = plan pur
  (`setup-plan.ts`, testé : zéro changement la 2e fois) + application (`setup-apply.ts`), aussi en
  `pnpm discord:setup [--dry-run] [--prune]`. Commandes en données (`commands.ts`, réponses `BotReply`, testables sans
  Discord), automatismes sur les webhooks signés (`events.ts`), serveur HTTP `/webhooks` + `/control/*` (`http.ts`).
  Rôles calculés par l'API (shared `discord-roles.ts`), seuls les rôles `managed` du fichier sont touchés. En prod :
  service `discord-bot` du profil `bot`. Fil des drops : `card_drop_hof`, `card_drop` (Boss final, Full art),
  `set_completed`, réglé par `DROP_FEED` ; compte à rebours `season_countdown` le lundi. Bot branché
  (`botConfigured`) : annonces des planificateurs par lui, job `discord-drops` coupé.
  **Règles du serveur** (25/10) : `rules` de `server-layout.json` = version de départ, versions suivantes dans
  `discord_rules` (dashboard → Discord et Twitch → Règles) ; le message de #règles est construit par `rulesBody`
  (signé Pix, FR puis EN, ✅), retrouvé par sa clé et modifié sur place. L'écran « Règles » de Discord n'a pas d'API :
  `/setup-serveur` donne le texte à coller (`rulesPasteText`), jamais de contournement. Rappel « jamais ton mot de
  passe » (`PASSWORD_NOTICE`) : épinglé, MP de bienvenue, /lier, page « Mes comptes liés » ; AutoMod en alerte seule.
  **Annonces** : test obligatoire (`announcement_tests`, empreinte `announcementHash` shared) dans
  `#staff-annonces-test`, même rendu (`announcementMessage`, bandeau « 🧪 TEST — non publié », mention simulée)
  avant de publier ou programmer (refus 409 côté serveur). Commande staff unique `/pix-staff` (règles,
  annonce-test, état, setup).
- **Dashboard admin** (partie B, `apps/admin`, https://admin.pixpedia.fr par Tailscale, dev port 5187) : session à part
  (cookie `pixpedia_admin`, `admin_sessions`), TOTP obligatoire (`ADMIN_TOTP_KEY`), rôles `readonly`/`moderator`/`admin`
  (shared `admin-permissions.ts`, refus par défaut : toute nouvelle route `/admin/*` doit avoir sa permission),
  ré-authentification pour les actions sensibles, chaque requête qui modifie notée dans `moderation_log`. La session
  joueur ne donne plus accès à `/admin/*`. Rôle : fiche joueur dans le dashboard, ou `pnpm worker:admin <pseudo>`.
- **Quêtes et XP de compte** (retours D3, D4) : règles pures shared `quests.ts` (niveau `accountLevel`, `ACCOUNT_QUESTS`,
  quêtes de saison `quests.season` validées par `seasonQuestsSchema`), service `services/quests.ts` (progression
  calculée en SQL, jamais stockée ; `user_quests` = récompense réclamée une fois ; `addAccountXp` dans la transaction).
  Quêtes Discord : compte principal seulement, `/profil` noté par l'API interne. Page `/quetes`, onglet Quêtes du
  planificateur de saisons. Jamais d'XP pour des messages Discord. Événements prêts à importer : `events/*.json`
  (un thématique peut avoir une jauge commune `config.goal`).
- **Logo et Pix** (décision du 25/10) : logo « Livre de cartes » = `Logo` (`apps/web/src/brand/Logo.tsx`, SVG en ligne,
  taille = multiple entier de la grille) dans l'interface, `BookMark` (livre 16×13, `card/pixel.tsx`) sur les cartes,
  dos et packs ; icônes et image Open Graph générées par `scripts/brand-icons.ts`. Mascotte Pix : grilles 12×16 dans
  `packages/shared/src/pix` (expressions `moods.ts`, tenues `outfits/*.ts`, remplaçables sans toucher au code ; une
  tenue ne touche jamais le visage, test), composants `apps/web/src/pix` (`Pix`, `PixBubble`, `PixDirector` : une
  bulle à la fois, jamais pendant une ouverture ou un duel, « Pix discret »). Répliques **toujours** dans
  `pix/messages.fr.ts` (`t('pix.…')`, 2 phrases au plus, tutoiement). Aide : fiches `docs/aide/*.md` (amorcées en
  base au démarrage, jamais écrasées), recherche shared `help-search.ts`, questions effacées à 30 jours ; IA prévue
  derrière `PIX_AI_ENABLED` (coupé). « Mon Pix » : `services/pix.ts` (obtention vérifiée sur les données du jeu,
  `source` de `pix_items`), jamais échangé ni tiré d'un pack ; vendu en Octets seulement pour les tenues hors saison
  (source `shop`, jamais données automatiquement), jamais celles du passe. Contrôle visuel : `/dev/pix`.
- **Retours bêta du 31/10** : chaque nouveauté a son lot, ouvert aux admins d'office et aux joueurs quand on veut
  (Lots et réglages) : `FEATURE_FORGE_ANY`, `FEATURE_FAVORITE_BOOST`, `FEATURE_PIXEL_SEASON_PACKS`, `FEATURE_SHOP_MULTI`,
  `FEATURE_PACK_NOTICES`. Côté serveur, `featureFor` / `featureForTx` (`services/feature-access.ts`) : lot ouvert ou
  joueur admin ; coupé = l'ancien fonctionnement. Le combat v2 se teste avec `FEATURE_DUEL` coupé (admins seulement).
  **Boutique en rotation** (01/11, `FEATURE_SHOP_ROTATION`) : `shopRotation` (shared `shop.ts`, réglage `shop.rotation`),
  `currentRotation` (`services/shop-rotation.ts`) : packs de la semaine au prix de base (un par rayon à tour de rôle,
  lundi heure de Paris) et packs du jour remisés (minuit) ; `openPack` refuse un pack hors sélection
  (`shop_pack_unavailable`) et applique la remise.
  **Page Forge** (01/11, `FEATURE_FORGE_PAGE`, `/forge`, `pages/Forge.tsx`) : forge mystère d'un Hall of Fame au hasard
  parmi ceux du pack classique (`forgeRandomHof`, coût et limite du Hall of Fame, carte liée), un Hall of Fame précis ne
  se forge plus (`hof_random`) ; résumé `GET /forge` (`forgeOverview`), écran `ForgeScreen` en mode `mystery`.
  **Rétention** (01/11) : série de connexion (`FEATURE_LOGIN_STREAK`, shared `streak.ts`, réglage `streak`, versée par
  `claimStreakReward` dans `claimDailyLogin`, packs via `user_rewards`) ; souhaits ×`wishlist.drawWeight`
  (`FEATURE_WISHLIST_BOOST`) et franchise dans le même tirage pondéré (`boostedSlots` / `boostedPick`) ; stock maximum
  par joueur `packMaxFor` (`FEATURE_GOLD_STOCK`, `stock.seasonBonus` : Or +1, Or rapide +2 la saison suivante) — tout
  calcul de stock passe par lui ; rappel Discord de 18 h « stock plein » (`FEATURE_STOCK_REMINDER`, même option que
  celui de 23 h) ; paliers de collection = mesure de succès `milestones` (`FEATURE_COLLECTION_MILESTONES`), jamais
  ajoutés dans `cards` (les succès sont notés par numéro de palier).
- **Mobile** : barre d'onglets en bas (`TABS` dans `components/Layout.tsx`, « Plus » ouvre le tiroir) ; tout élément fixé
  en bas utilise `var(--tabbar-h)` pour passer au-dessus.

## Bêta séparée (13/12, `docs/plan-beta-separee.md`)

- Pile à part `docker-compose.beta.yml` (projet `pixpedia-beta`, secrets `.env.beta`, conteneur `pixpedia-beta-web`),
  `PIXPEDIA_ENV=beta` (shared `deploy-env.ts`) : refus de démarrer avec email, Discord, Twitch, OAuth, traductions,
  cookie partagé ou vraie clé Stripe (`BETA_FORBIDDEN_VARS`, même liste dans `deploy/deploy-beta.sh`), jobs
  `BETA_DISABLED_JOBS` coupés, cookie `pixpedia_beta_session`, pas d'inscription, accès `canEnterEnv` (testeur ou
  admin). Bandeau `BetaBanner` (build `VITE_PIXPEDIA_ENV=beta`).
- **Synchro de nuit jeu → bêta, jamais l'inverse** : `deploy/beta-sync.sh [--source prod|dev]`, minuterie
  `pixpedia-beta-sync.timer` (5 h 30 Europe/Paris). `keepBetaData` (packages/db `beta-sync.ts`) recopie `BETA_KEEP`
  dans la copie neuve ; **toute nouvelle table ou colonne de saison propre à la bêta va dans `BETA_KEEP`**, sinon dans
  `BETA_GAME_ONLY_SEASON_TABLES` (test `beta-sync.int.test.ts`). Ids de la bêta au-dessus de `BETA_ID_BASE`. Les
  testeurs (`users.beta_tester`) viennent tels quels du jeu : joueurs cochés au dashboard, jamais tout le monde.
- Saisons : « Ouvrir en bêta » (`seasons.beta_opened_at`, dashboard) ⇒ copie `S…-beta` (`beta_of_id`,
  `createBetaSeasonCopies`, contenu et progression `BETA_COPY_TABLES`). Choix par testeur `beta_season_choices`,
  lu par `currentSeason` (`services/beta-season.ts`, contexte de requête, bêta seulement) ; toute requête qui
  cherche « la » saison en cours sans `currentSeason` exclut `beta_of_id` (ex. `season-lifecycle`).

## Bêta fermée (phase 7)

- **Remise à zéro de la bêta** (lot 10, une seule fois avant S1) : `packages/db/src/beta-reset.ts`, `pnpm admin:beta-reset
--dry-run` puis `--confirm "REMISE A ZERO"`, ou bouton de la page Saisons du dashboard. Toute nouvelle table de
  progression d'un joueur doit être ajoutée à `BETA_RESET_TABLES` (et au test `beta-reset.int.test.ts`).
- Grilles de cartes : `CardGrid` + `useGridCardWidth` (2 par ligne sous 400 px, 3 jusqu'à 640 px), jamais de largeur fixe.
- Charge : `pnpm load-test [--players 100 --packs 10]` (local seulement).

- Prod en `REGISTRATION_MODE=invite` : codes d'invitation, plafond de comptes et liste d'attente dans le dashboard (page Bêta). Bandeau de maintenance : page Configuration (`/site/notice`).
- Pages légales `/mentions-legales`, `/confidentialite`, `/cgu`, `/cgv` (Octets) : toute nouvelle donnée collectée doit y être ajoutée.
- Page `/partenaires` : liste dans `apps/web/src/pages/partners-data.ts` (IGDB et Twitch en principaux).
- La politique de confidentialité promet : sauvegardes 14 jours (`/usr/local/bin/dump-all-db.sh`), journaux 30 jours au plus.

## Argent — non négociable

- Chaque carte possédée a `is_bound` (liée = non revendable). Les packs gratuits donnent des cartes libres.
- **Règle JONUM : on ne peut jamais payer pour obtenir au hasard une carte revendable.** Payant + aléatoire ⇒ cartes liées.
- Paiements **en France uniquement** au lancement (pays du compte, de facturation et de la carte).
- **Octets** (chantier B, `FEATURE_PAYMENTS` fermé, mode test Stripe ; à valider : `docs/legal/monetisation.md`) :
  monnaie payante qui n'achète que des objets **fixes** (`shop_offers` : tenues de Pix `shop`, titres `shop:title:…`, objets de profil),
  **jamais un pack ni rien d'aléatoire**, jamais convertie en euros. Seul transfert permis : le prix d'une carte **libre** vendue au marché (décision du 12/12, marché fermé, à faire valider par l'ANJ) ; jamais de don ni d'échange d'Octets. Seuls `services/payments.ts` (crédit par le
  webhook Stripe signé, idempotent par `stripe_events`, remboursements et contestations) et `services/octets-shop.ts`
  (dépense) écrivent des Octets (test `octets-guard.test.ts` ; contrainte de `currency_ledger` sur les motifs).
  Règles pures shared `payments.ts` (âge, plafonds du groupe de comptes liés, prorata) ; réglages `payments.*`.
  Passerelle `services/stripe.ts` (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` dans `.env` seulement ; absentes =
  paiements coupés); `STRIPE_PUBLISHABLE_KEY` présente = formulaire de paiement **intégré au site** (Embedded Checkout,
  `ui_mode: 'embedded_page'`, fenêtre `CheckoutDialog`, retour sur `/achats?paiement=…&session_id=…`), absente = page
  hébergée par Stripe ; carte seulement, `allowed_payment_method_types`). Remise à zéro de la bêta : jamais les Octets, les paiements ni les objets achetés. Pages
  `/octets`, `/achats`, `/cgv` ; dashboard → Paiements (admins, `payments.*`). Événements Stripe dans le désordre
  (contestation avant `checkout.session.completed`) : `paymentForIntent` retrouve le paiement par les métadonnées et
  traite d'abord sa session ; introuvable = erreur (Stripe renvoie). Test réel : relais `docker run -d --name
pixpedia-stripe-listen --network pixpedia_pixpedia-net stripe/stripe-cli:v1.30.0 listen --forward-to
http://api:3014/stripe/webhook`, puis `STRIPE_E2E=1` + `e2e/stripe-checkout.spec.ts` (carte française 4000 0025 0000 0003) ; contestation 0259 : `STRIPE_TEST_CARD_ANY_COUNTRY=1`, accepté avec une clé de test seulement.
- **Pixpedia+** (12/12, `FEATURE_SUBSCRIPTION`, pack `FEATURE_SUBSCRIBER_PACK`, fermés) : abonnement Stripe
  (`mode: 'subscription'`, réglages `subscription.*`), chaque `invoice.paid` = une ligne `payments` qui crédite les
  Octets du mois (`creditInvoice`, motif `subscription`) ; état dans `subscriptions` (`paid_until` fait foi),
  `services/subscription.ts` (`isSubscriber`, `showcaseSizeOf`, `openSubscriberPack` : 8 cartes **liées**, un par jour,
  journal `abonné`, 4 par jour avec 3 h d'écart : `subscriberPackSlot`, réglages `subscription.dailyPacks` /
  `packIntervalHours`), règles pures shared `subscription.ts`, page `/abonnement`. Cartes du pack abonné = **Variante VIP**
  (`user_cards.vip`, toujours liée, dans l'unicité des doublons : toute requête `on conflict` sur `user_cards` inclut
  `vip`, toute clé d'exemplaire aussi), cadre or de la maquette ; pack doré `VipPackArt` (`card/vip.tsx`). Webhook : ajouter `invoice.paid`,
  `invoice.payment_failed`, `customer.subscription.*`. Toute vérification « abonné » passe par `isSubscriber`.
- **Objets de profil en Octets** (12/12) : catalogue des visuels dans shared `shop-cosmetics.ts` (avatars animés,
  cadres, fonds, dos de carte ; références `shop:<type>:<code>`), offres `shop_offers` (6 types, dates de vente),
  création au dashboard (Paiements → Offres). Rendu `apps/web/src/components/cosmetics/ShopLooks.tsx`. Le dos
  décoratif ne remplace que le dos standard d'une carte **découverte** avec `special` (jamais à l'ouverture).
- **Publicités** (chantier C1, `FEATURE_ADS` et `FEATURE_REWARDED_ADS` fermés ; à faire : `docs/legal/monetisation.md`) :
  règles pures shared `ads.ts` (`AD_PLACES` liste blanche, `AD_FORBIDDEN_PATHS`, `isMinorForAds` : âge inconnu = mineur,
  `adMode` selon le TCF, `gptPrivacy`). Front `apps/web/src/ads/` : `AdsProvider` (CMP Google, **aucun script
  publicitaire avant le choix**, GPT chargé ensuite), `<AdSlot place>` (place réservée, jamais sur un écran interdit :
  ouverture, duel en cours, tutoriel, Octets, achats, CGV), `RewardedAdButton`. API `routes/ads.ts` (`/ads/config`, jamais
  la date de naissance ; `/me/birth-month` ; `/ads.txt`), variables `ADS_GPT_NETWORK`, `ADS_PUBLISHER_ID`, `ADS_CMP`
  (absentes en prod = aucune pub ; en dev, blocs de test Google). Pub récompensée `services/ad-rewards.ts` : jeton haché
  avant la pub, réclamé après `rewardedSlotGranted`, types `AD_REWARD_KINDS` (+1 pack, relance de mission comptée par
  `adRerollsToday`, éclats de connexion doublés), plafonds `ads.rewarded` par groupe de comptes liés ; jamais d'XP.
  Prod sans `ADS_GPT_NETWORK` : aperçu des admins seulement (blocs de test, pubs limitées, sans CMP).
  Accueil (05/12) : offres en tuiles `.pack-offer` à côté de l'achat en éclats (`RewardedOffers`), pack seulement stock vide (affichage ; le serveur garde 3 par jour).
  Tests e2e `ads-consent`, `ads-places`, `ads-rewarded` (fausse `__tcfapi`, faux GPT).

## Sécurité et qualité

- Secrets (`TWITCH_*`, `DATABASE_URL`, …) dans `.env` uniquement, jamais dans le code ni git.
- Auth : email + mot de passe (argon2id), sessions en base (jeton haché), 15 ans minimum, email non vérifié pour l'instant.
- **Anti-CSRF** (04/12, `apps/api/src/auth/csrf.ts`) : toute requête qui modifie vérifie l'origine, et l'en-tête
  `x-csrf-token` (HMAC de la session, renvoyé dans chaque réponse) dès qu'un cookie de session est là ; le `text/plain`
  n'est jamais lu. Tout nouvel appel du front passe par `api()` (web ou admin), qui gère le jeton. Coupé dans les tests
  par `PIXPEDIA_CSRF=off` (`vitest.setup.ts`), jamais en production ; test `csrf.int.test.ts`. Action sensible à
  confirmer : jeton `auth/confirm.ts` (ex. échange où l'on cède un Boss ou plus, `trades.confirmFromRarity`).
- **Erreurs** (05/12) : gestionnaire global dans `app.ts` ; une erreur inattendue renvoie `{ error: 'internal_error' }`, jamais le message brut (SQL). Recyclage et marquage pour l'échange depuis la fiche : `copyId` (exemplaire exact, `copyTarget`) ; toute requête qui vise un exemplaire par sa clé inclut `combat`.
- Entrées validées avec zod. IGDB : jamais plus de 4 req/s ni 8 requêtes en parallèle (plafond codé dans `apps/worker/src/config.ts`).
- Commits petits, clairs, **en français**.

## Direction artistique

- Page d'accueil pixpedia.fr : direction « La table d'ouverture » (15/12, `docs/design/landing-table.md`) : jetons du
  jeu, Archivo seule, accent `--rune` pour les actions seulement, cartes tirées par `GET /catalogue/sample` (pool du
  pack standard) ; polices auto-hébergées dans `src/landing/fonts/` ; ce qui suit vaut pour le jeu.
- Sombre, gaming, pixel. Encre #120E1A, Pierre #1E1828, Ombre #2E2639, Parchemin #EADFC8, Cendre #A79DB3, Rune #4FE3D1.
- Police pixel **Silkscreen** pour labels et chiffres, Cinzel pour les titres, Alegreya Sans pour le texte.
- Composant carte : `apps/web/src/card/` (porté du design `pixpedia-carte.html`). Galerie de contrôle sur `/galerie` en dev.
- Menu principal : barre latérale (`components/Layout.tsx`) sur tablette et desktop ; sur mobile, barre d'onglets en bas
  et tiroir ouvert par « Plus » ; aucun des deux sur `/ouverture`. Recherche de noms sans accents ni casse : `nameMatches` (`apps/api/src/games.ts`, index `px_unaccent`). Tri et filtres de toutes les listes : `LISTS` (shared) + `useListState` (URL > profil > défauts).
- Le front appelle l'API sur `/api` (même origine : proxy Vite en dev, Nginx en prod).
- **Anti-fuite visuelle (toutes les cartes face cachée de l'ouverture)** : dos standard uniquement, sans couleur, halo,
  reflet, tremblement, dos spécial ni finition ; ni classe, ni `data-*`, ni variable CSS, ni texte liés à la rareté ou à la
  finition dans le DOM. Le recto n'est jamais rendu face cachée (rendu conditionnel, monté à 90° du retournement ; jamais
  de `backface-visibility`, que Safari iOS ne respecte pas sur les calques du recto). Clé React par carte
  (`${ouverture}-${index}`). Le tremblement Boss et plus ne commence qu'avec le drop, après le toucher. S'applique à tout
  dos spécial ou finition ajouté plus tard. Test `e2e/anti-leak.spec.ts` (WebKit, Chromium, Firefox, 50 ouvertures).
- **La rareté passe devant pour Boss+** (spec §23.0 ter) : une carte Boss, Boss final ou Hall of Fame garde toujours
  son cadre, ses ornements (bannière, couronne et flammes, couronne de lauriers) et son dos de rareté. L'édition
  (Holo, Full art, Arène, VIP, Saison, Combat) s'ajoute par-dessus : 2ᵉ cadre extérieur (néon, or, acier), effets
  dans l'illustration, badges, emblème au dos ; elle ne retire jamais rien. Starter à Combo : l'édition peut
  remplacer le design. Règle pure `resolveCardLayers(rarity, finish, provenance)` (shared `card-layers.ts`), rendu en
  calques `EditionRing` / recto de rareté / `EditionLayers` (`apps/web/src/card/layers.tsx`). Les ornements qui
  dépassent sont au-dessus de tout (z-index 9) et jamais coupés (test `e2e/card-layers.spec.ts`). Contrôle : `/dev/cards`.
- **Sens de rotation unique** : toutes les cartes tournent de droite à gauche (rotateY 0 → −180°, puis −360°, jamais
  en arrière) ; une seule face rendue, donc sortie vers −90° et entrée depuis +90°. Variables `--card-flip-out`,
  `--card-flip-in`, `--card-spin-in`, `--card-sheen-angle`, `--card-breath-*` (`card.css`) et `card/cardMotion.ts`
  (`tiltToward`) : jamais d'angle en dur. Reflets de gauche à droite à 105°, hue-rotate positif, même respiration et
  même inclinaison pour toutes. Mode réduit : fondu. Test de sens Chromium et WebKit.
- **Dos spécial = carte découverte** : une carte n'affiche son dos spécial (Boss, Boss final, Hall of Fame, Holo, Full art,
  Arène, VIP, Événement) que si `specialBack && discovered`, où `discovered` (calculé par le serveur dans `/cards/:id`,
  `/sets/:type/:key`, `/collection`) = le joueur a une ligne `user_cards` pour la carte. Sinon dos standard partout :
  catalogue, fiche, silhouettes des sets, drops du catalogue. `getCardBack(card, { special, discovered })` (shared).
- **Anti-fuite des packs** : le tirage complet reste privé dans `pack_openings`. `/packs/open` (et `/packs/open-batch`, plusieurs clés, 05/12) ne renvoie que l'identifiant et le nombre ; ne crée pas l'exemplaire dans `user_cards` et ne révèle pas son lien au joueur via `/collection` ou les exemplaires de `/cards/:id` avant la révélation serveur. L'upsert `user_cards` se fait dans la transaction de reveal. Garder le test WebKit `e2e/anti-leak.spec.ts` vert.
- Ombres dures en pixel, pas de halos flous.
- **Animations** : référence exacte `docs/design/pixpedia-cartes-animations.html` (section 6 ; sections 3 et 4 : saison PRESS START, Édition Combat). Ouverture dans `apps/web/src/features/pack-opening/` (keyframes `op-`), révélations plein écran dans `apps/web/src/components/reveal/` (`RevealOverlay` enchaîne drop puis finition ; préfixes `bs-`, `ff-`, `hf-` pour les drops, `hl-`, `fa-`, `ae-` pour les finitions, jamais de nom de keyframe sans préfixe). Rareté + finition → étapes : `getRevealAnimation(rarity, finish)` (shared). Uniquement `transform` et `opacity` (sauf halos flous et holo), 40 particules max, tout démonté à la fin, pas de `will-change` permanent.
- Saut des animations, blocage 1,5 s du premier Hall of Fame (profil), mode réduit (`prefers-reduced-motion` ou option du profil) : à respecter pour toute nouvelle animation.
- Validation visuelle : `/dev/animations` (dev) et `pnpm test:e2e` (Playwright en Docker, captures dans `e2e/captures/`).
- 3D et animations en CSS (`transform`, `opacity`) avec des hooks à minuteries ; @use-gesture prévu pour la déchirure au doigt (V2). Toujours respecter `prefers-reduced-motion`.
