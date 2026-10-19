# Bot Twitch (plus tard, après la bêta)

Rien n'est codé ici pour l'instant (§25.3.1, décision du 18/10/2026).

Prévu :

- **Bot de chat** : `!pixpedia`, `!carte <nom>`, `!collection`. Il lira la même API interne que le bot Discord (`docs/internal-api.md`), avec son propre jeton.
- **Mode streamer** : une page `/stream/:userId` à ajouter dans OBS, qui montre les ouvertures de packs en direct. Le jeton de streamer est dans la table `streamer_tokens` (haché).
- **Pronostics en direct** pendant les événements.
- **Twitch Drops**, quand le jeu aura assez de joueurs.

Règle non négociable : **jamais** de récompense de jeu contre des Bits ou des abonnements Twitch (règle JONUM).
