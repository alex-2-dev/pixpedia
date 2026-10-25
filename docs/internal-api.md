# API interne du bot Discord

Référence pour la partie C (bot `apps/discord-bot`). Spec : §25.3.

Le bot **ne touche jamais la base de données** et **ne fait aucune action de jeu**. Il lit l'API interne, change le compte actif du bot ou le compte principal, et reçoit les webhooks du site. Pour tout le reste, il renvoie vers le jeu avec un lien.

## Accès

- Adresse : `http://api:3014/internal/discord/…`, sur le réseau Docker interne. Nginx renvoie 404 pour `/pixpedia/api/internal/`.
- En-tête : `Authorization: Bearer <DISCORD_BOT_TOKEN_INTERNAL>`.
- Adresse appelante dans `INTERNAL_ALLOWED_IPS` (IP ou CIDR, ex. `172.31.0.0/16`). La vérification se fait sur l'adresse de la connexion, jamais sur un en-tête de proxy.
- Limite : 300 appels par minute (60 pour les images).
- Refus :
  - `401 {"error":"unauthorized"}` : jeton absent ou faux ;
  - `403 {"error":"forbidden"}` : adresse non autorisée.
- Chaque appel est noté dans `bot_commands_log` (route, Discord ID, statut). Le back-office s'en sert pour l'état du bot.
- Erreurs métier : `{ "error": "<code>" }`. Codes utiles :
  - `discord_not_linked`
  - `link_not_found`
  - `primary_once_per_season`
  - `account_banned`
  - `player_not_found`
  - `no_season`
  - `renderer_unavailable`

## Routes

| Méthode et route | Commande | Réponse |
|---|---|---|
| `GET /accounts/:discordId` | `/comptes` | `{ discordId, username, dmSeasonReminder, primaryChangesLeft (null = libre hors saison), primaryUserId, activeUserId, accounts: [{ userId, username, isPrimary, banned }] }` |
| `POST /active/:discordId` `{ userId }` | `/switch` | Compte actif du bot (indépendant du site). Même réponse que `accounts` |
| `POST /primary/:discordId` `{ userId }` | `/principal` | Une fois par saison. Même réponse que `accounts`. Envoie aussi le webhook `primary_changed` |
| `GET /profile/:userId` | `/profil` | `{ userId, username, public, profile (vue d'un visiteur anonyme, null si caché), season }`. N'affiche publiquement que si `public` |
| `GET /card/search?q=&userId=` | `/carte` | `{ cards: [vue carte + owned: [{ copyId, finish, quantity, season }]] }`. 10 au plus ; `owned` porte sur le compte actif |
| `GET /packs/:userId` | `/packs` | `{ username, classic: { available, max, nextAt }, season: { code, available, nextAt, expiresAt } \| null }` |
| `GET /season/:userId` | `/saison` | `{ code, name, playing, playEndsAt, set: { owned, total, completedAt }, pass: { tier, tiers, xp }, rank, participants }`, sinon 404 `no_season` |
| `GET /leaderboard?userId=` | `/classement` | `{ season, top: [{ rank, username, completedAt }] (10), me, participants }` |
| `GET /predictions/open` | `/prono` | `{ matches: [{ matchId, event, eventName, phase, teamA, teamB, startsAt, path }] }`. Le lien est `PUBLIC_URL + path` |
| `GET /by-user/:userId` | webhooks | `{ userId, discordId, isPrimary }` : Discord d'un joueur |
| `GET /reminders` | rappel de 23 h | `{ reminders: [{ discordId, username, available, expiresAt }] }` : option activée, packs de saison restants du principal |
| `GET /roles/:discordId` | rôles | `{ discordId, userId (principal), roles: [...] }` (voir ci-dessous) |
| `POST /feedback` (signé) | forum #bugs | Corps `{ threadId, title, body, tags, discordId, username, attachments: [{ name, mime, data base64 }] }`, en-têtes `x-pixpedia-timestamp` et `x-pixpedia-signature` (même HMAC que les webhooks). Réponse `{ id, replayed }` ; 429 `feedback_daily_limit` (5 par jour et par membre), 413 au-delà de 5 Mo |
| `GET /render/card/:copyId.png` | `/carte`, annonces | Image PNG du vrai composant carte |
| `GET /render/profile/:userId.png` | `/profil` | Image PNG du profil |

### Rôles

Les rôles sont calculés sur le **compte principal** du groupe, par la fonction pure `discordRoles` de shared. Liste des clés stables :

- `verified`
- `tester_s0` et `pioneer_s1`
- `duel_bronze` à `duel_legend`
- `top100`
- `hof_1`, `hof_10` ou `hof_50` (un seul : le plus haut palier atteint)
- `clan_leader`
- `faction_<slug>`

Un compte banni n'a aucun rôle. Les noms affichés et les couleurs sont dans `server-layout.json` (partie C).

## Webhooks sortants

Le site envoie `POST DISCORD_BOT_WEBHOOK_URL`. Le corps est `{ id, event, createdAt, data }`, avec trois en-têtes :

- `x-pixpedia-event` : l'événement ;
- `x-pixpedia-timestamp` : en secondes ;
- `x-pixpedia-signature` : `sha256=` suivi du HMAC-SHA256 hex de `"<timestamp>.<corps>"`, calculé avec `DISCORD_BOT_WEBHOOK_SECRET`.

Pour vérifier : `verifyBotSignature` (`packages/db/src/bot-webhooks.ts`). La comparaison se fait en temps constant, avec 5 minutes de tolérance. Le bot répond 2xx, sinon le site réessaie.

Envoi et nouvelles tentatives :

- Le job `bot-webhooks` tourne chaque minute.
- Après un échec, le site réessaie après 1, 2, 4… minutes, avec 1 h au plus entre deux essais.
- Il abandonne après 12 essais.
- Un événement de plus de 24 h n'est plus envoyé.
- Tant que `DISCORD_BOT_WEBHOOK_URL` est vide, la file attend.

| Événement | `data` | Quand |
|---|---|---|
| `card_drop_hof` | `{ userId, cardId, copyId }` | Révélation d'un Hall of Fame |
| `card_drop` | `{ userId, cardId, copyId, rarity, finish }` | Révélation d'un Boss final ou d'un Full art |
| `set_completed` | `{ userId, setId, name, type, key }` | Set du classeur terminé |
| `season_countdown` | `{ code, name, playEndsAt, daysLeft }` | Lundi 10 h, une fois par semaine |
| `season_started` | `{ code, name, startsAt, playEndsAt }` | Début d'une saison |
| `season_ending` | `{ code, name, playEndsAt, endsAt }` | 3 jours avant la fin des packs |
| `match_soon` | `{ event, eventName, matchId, phase, teamA, teamB, startsAt }` | 30 minutes avant un match |
| `rank_changed` | `{ userId, from, to }` | Rang de duel changé (compte lié) |
| `primary_changed` | `{ discordId, userId, previous }` | Nouveau compte principal |
| `announcement` | `{ title, body, by, channel? }` | Annonce du dashboard ou des planificateurs (`channel` : salon, sinon #annonces) |
| `feedback_status` | `{ threadId, status, tags, message }` | Statut d'un retour changé ou fusionné dans le dashboard : tags du post et réponse dans le fil |
| `sanction_applied` | `{ userIds, discordId, reason, lifted }` | Bannissement d'un groupe, ou levée (`lifted: true`) |

## Service de rendu

Le conteneur `renderer` utilise Playwright et Chromium. Le chemin d'une image :

1. L'API reçoit la demande et appelle `POST renderer:3100/shot { path }`, avec le même jeton.
2. Le service ouvre la page `/rendu/carte/:id` ou `/rendu/profil/:id` du front.
3. Il fait passer les appels `render-data` de cette page vers l'API interne.
4. Il attend `data-render-ready`, puis renvoie la capture.

Côté API :

- Les images sont mises en cache sur disque (`RENDER_CACHE_DIR`). La clé est l'empreinte des données affichées et de `RENDER_VERSION`.
- Deux rendus au plus en même temps.

## Plus tard (prévu, pas codé)

- **Mode streamer** : page `/stream/:userId` à ajouter dans OBS, avec un jeton de streamer (table `streamer_tokens`, haché).
- **Bot de chat Twitch** (`!pixpedia`, `!carte`, `!collection`) : il lira la même API interne, avec son propre jeton.
- **Twitch Drops** : quand le jeu aura assez de joueurs.
- **Jamais** de récompense contre des Bits ou des abonnements (règle JONUM).
