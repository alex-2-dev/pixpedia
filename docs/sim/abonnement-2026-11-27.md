# Abonnement : proposition simulée (chantier C2, 27/11/2026)

Proposition seulement. **Aucun code d'abonnement** (Stripe Billing, portail, rappel avant renouvellement) avant ta
validation.

## Méthode

`pnpm sim:economy --subscription '{…}'` (nouvelle option) : chaque profil est joué deux fois avec **les mêmes vies**
(même hasard pour tout ce que l'abonnement ne touche pas), une fois sans et une fois avec l'abonnement. Réglages
actuels d'`economy_config`, vrai pack de base (11 265 cartes connues), 400 joueurs par profil, 1 an (4 saisons de
91 jours dont 84 de jeu), graines 1 à 3.

Avantages modélisés :

- **Pack lié quotidien** : 1 pack classique de plus chaque jour joué, cartes liées. Ses doublons donnent des éclats liés
  (qui n'achètent jamais un pack), **dans le même plafond de recyclage de 700/semaine** que les éclats (décision du
  31/10), après les doublons normaux.
- **XP du passe +10 %**.
- **Choix du pack de boutique parmi 2** : le joueur garde le tirage qui lui apporte le plus de cartes nouvelles.

**Écart de classement** : sur toutes les paires (abonné, non-abonné) du même profil, P(l'abonné passe devant) −
P(il passe derrière), selon la vraie règle du classement de saison (`rankFinishers` : jour de fin du set, puis niveau du
passe). 0 = neutre. Le bruit de mesure est d'environ **± 3 points** (même scénario sur 3 graines).

## Résultats (un an, médianes)

| Profil                               | Classeur        | Éclats liés / an | Set de saison fini (jour médian) | Passe fini | Écart de classement                  |
| ------------------------------------ | --------------- | ---------------- | -------------------------------- | ---------- | ------------------------------------ |
| Occasionnel sans                     | 35,7 %          | 0                | 7 % (J81)                        | —          |                                      |
| + pack lié                           | 38,9 %          | 334              | 7 % (J81)                        | —          | −0,3 / +0,9 / 0,0                    |
| + XP +10 %                           | 35,8 %          | 0                | 8 % (J80)                        | —          | −0,3 / +0,7                          |
| Régulier sans                        | 76,3 %          | 0                | 99 % (J68)                       | J86        |                                      |
| + pack lié                           | 77,8 %          | 1 036            | 98 à 100 % (J68)                 | J86        | +3,2 / −1,1 / +0,8                   |
| + XP +10 %                           | 76,3 %          | 0                | 99 % (J68)                       | **J82**    | **+5,4 / +2,9**                      |
| Assidu sans                          | 96,2 %          | 0                | 100 % (J48)                      | J52        |                                      |
| + pack lié                           | 96,4 %          | 83               | 100 % (J48)                      | J52        | +0,1 / −1,4 / −2,0                   |
| + XP +10 %                           | 96,2 %          | 0                | 100 % (J47-48)                   | **J48**    | **+10,7 / +14,9**                    |
| + choix parmi 2 (régulier)           | 76,7 %          | 0                | 99 % (J68)                       | J86        | −0,9                                 |
| Tout (régulier / assidu)             | 78,2 % / 96,5 % | 1 041 / 85       | J68 / J48                        | J82 / J48  | **+6,5 / +11,9**                     |
| Pack lié + choix (régulier / assidu) | 78,2 % / 96,5 % | 1 036 / 85       | J68-69 / J48-49                  | J86 / J52  | −1,0 / −0,5 (graine 2 : −2,8 / −1,8) |

Le pack lié avec XP de passe (ouverture normale) : +2,5 et +3,4 points, le passe fini un jour plus tôt pour l'assidu.

## Lecture

1. **XP du passe +10 % : refusé.** Il n'avance pas la fin du set, mais le passe est le **départage** du classement de
   saison : un abonné assidu passe devant dans 11 à 15 % de paires de plus, le passe se finit 4 jours plus tôt
   (régulier et assidu), et les paliers du passe donnent des packs de saison. C'est un avantage compétitif payé.
   Remplacement proposé : **une tenue de Pix ou un titre d'abonné par saison** (cosmétique, hors passe).
2. **Pack classique lié quotidien : retenu, à conditions.** Écart de classement dans le bruit (± 3 points). Gain sur le
   classeur : +3,2 points pour l'occasionnel, +1,5 pour le régulier, +0,2 pour l'assidu (qui a déjà presque tout).
   Conditions pour que l'écart reste nul :
   - **aucune XP de passe ni de compte, aucune progression de mission, de quête, de clan ou de succès** à son ouverture
     (avec l'XP, l'écart monte à +2,5 / +3,4 points) ;
   - cartes liées (règle JONUM), sa propre garantie Boss, jamais de carte de saison ;
   - ses doublons partagent le plafond de recyclage, après les doublons normaux : l'assidu, déjà au plafond, n'en tire
     presque rien (83 éclats liés par an), le régulier environ 1 000. Les éclats liés n'achètent toujours aucun pack ;
   - pas cumulable : un pack par jour joué, perdu à minuit s'il n'est pas ouvert (comme les packs de saison).
3. **Choix du pack de boutique parmi 2 : refusé.** Effet minime (+0,4 point de classeur), mais il améliore avec de
   l'argent les tirages de packs qui donnent des **cartes libres** : la spec (§17.2) classe « pack à rareté garantie »
   et « accélération des packs gratuits » parmi ce qui ne passe pas. Risque JONUM pour un gain presque nul.
4. **Ne touchent à rien de compétitif (retenus sans simulation)** : aucune pub (branchement `adsFree` déjà prêt),
   cosmétique mensuel (tenue de Pix ou titre, jamais du passe), badge PRO sur le profil, statistiques avancées
   (fiche « Mes statistiques de tirage » refusée le 18/11 pour tous ; à reprendre seulement si tu le veux pour les
   abonnés), emplacements de deck et de vitrine en plus.

## Proposition

**Pixpedia PRO** : 3,99 € par mois, ou 39,99 € par an (2 mois offerts).

- Aucune publicité (pub récompensée toujours possible, pour qui veut son pack).
- 1 pack classique lié par jour joué, sans XP ni progression.
- 1 cosmétique d'abonné par mois (tenue de Pix ou titre).
- Badge PRO, emplacements de deck et cases de vitrine en plus (nombres à fixer).

À trancher avec la validation légale (déjà listée pour les Octets) : le pack quotidien en cartes liées est noté « oui, à
confirmer par l'ANJ » dans la spec (§17.2). Abonnement réservé aux majeurs (même âge et mêmes pays que les Octets),
pour l'annuel, rappel par email entre 3 mois et 1 mois avant la reconduction (art. L215-1 du code de la consommation), résiliation en ligne en 3 clics (loi du 16/08/2022).

## Rejouer

```sh
pnpm sim:economy --players 400 --subscription '{"dailyBoundPack":1}'
pnpm sim:economy --players 400 --subscription '{"passXpBonus":0.1}'
pnpm sim:economy --players 400 --subscription '{"dailyBoundPack":1,"boundPackXp":true}'
pnpm sim:economy --players 400 --subscription '{"dailyBoundPack":1,"passXpBonus":0.1,"featuredChoice":2}'
```

Limite : la simulation ne modélise ni le combat, ni les missions déclenchées par une ouverture (d'où la condition « sans
progression »), ni la S0 de 35 jours (personne n'y finit le set dans le modèle, l'écart y est donc toujours nul).
