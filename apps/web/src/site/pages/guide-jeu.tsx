import {
  damage,
  DUEL_RULES_DEFAULTS as D,
  FAMILY_BEATS,
  FAMILY_KEYS,
  FAMILY_LABELS,
  RARITIES,
  RARITY_KEYS,
  type DuelCard,
  type Family,
  type Rarity,
} from '@pixpedia/shared';
import hof from '../data/hall-of-fame.json';
import { nombre, pourcent } from '../format';
import { Tableau } from '../Layout';
import type { SitePage } from '../types';

const UPDATED = '2026-12-20';

/** Deux vraies cartes du catalogue, pour un exemple chiffré avec le moteur du jeu. */
const carte = (name: string, year: number): DuelCard => {
  const c = hof.find((x) => x.name === name && x.year === year)!;
  return {
    cardId: 0,
    rarity: 'hof',
    family: c.family as Family,
    atk: c.atk,
    def: c.def,
    hp: c.hp,
    spd: c.spd,
    cost: 5,
  };
};
const HL2 = carte('Half-Life 2', 2004);
const RL = carte('Rocket League', 2015);
const coup = (a: DuelCard, b: DuelCard, factor = 1, ignoreDef = false) =>
  Math.round(damage(a, b, D, { ignoreDef }).damage * factor);

export const duel: SitePage = {
  path: '/guide/duel',
  title: 'Le duel Pixpedia : postures, familles et calcul des dégâts',
  heading: 'Le duel, expliqué coup par coup',
  description:
    'Attaque, parade, charge : qui bat quoi, comment les dégâts sont calculés, avec un exemple chiffré sur deux vraies cartes.',
  intro:
    'Les deux joueurs choisissent en même temps, face cachée. Tout l’intérêt du duel est de deviner ce que l’autre va faire.',
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <h2>Le but et le déroulement</h2>
      <p>
        Il faut mettre {D.koToWin} cartes adverses KO. Tu commences avec {D.handSize} cartes en main
        et tu gagnes {D.energyPerTurn} points d’énergie par tour, {D.energyMax} au plus en réserve.
        Poser une carte coûte de l’énergie selon sa rareté. À chaque tour, tu choisis une posture
        pour ta carte en jeu, et les deux choix se révèlent ensemble.
      </p>

      <h2>Les trois postures</h2>
      <Tableau
        titre="Qui bat quoi"
        colonnes={['Posture', 'Bat', 'Ce qui se passe']}
        lignes={[
          [
            'Attaque',
            'Charge',
            `La charge est interrompue et l’attaque frappe ${pourcent(D.interruptBonus, 0)} plus fort.`,
          ],
          [
            'Parade',
            'Attaque',
            `Seuls ${pourcent(D.parryBlock, 0)} des dégâts passent, puis la carte riposte avec sa défense.`,
          ],
          [
            'Charge',
            'Parade',
            `La garde est brisée : dégâts multipliés par ${nombre(D.chargeMultiplier, 1)}, défense ignorée. Coûte ${D.chargeCost} énergie.`,
          ],
        ]}
      />
      <p>
        Si les deux joueurs attaquent, ou chargent, la carte la plus rapide frappe la première : si
        elle met l’autre KO, elle ne reçoit rien en retour. Si les deux parent, chacun gagne{' '}
        {D.parryEnergy} énergie.
      </p>
      <p>
        Répéter une posture l’affaiblit : {pourcent(D.momentum[0], 0)} d’efficacité en moins la
        deuxième fois d’affilée, {pourcent(D.momentum[1], 0)} à partir de la troisième. C’est ce qui
        empêche de gagner en appuyant toujours sur le même bouton.
      </p>

      <h2>Le calcul des dégâts</h2>
      <p>
        Une frappe vaut l’attaque de ta carte moins la moitié de la défense adverse, avec un minimum
        de {D.minDamage}. Si ta famille a l’avantage, ajoute {pourcent(D.familyBonus, 0)}.
      </p>
      <Tableau
        titre="La roue des familles"
        colonnes={['Famille', 'A l’avantage sur']}
        lignes={FAMILY_KEYS.map((f) => [FAMILY_LABELS[f], FAMILY_LABELS[FAMILY_BEATS[f]]])}
      />
      <h3>Exemple : Half-Life 2 contre Rocket League</h3>
      <p>
        Half-Life 2 est une carte Tir (attaque {HL2.atk}, défense {HL2.def}, {HL2.hp} points de vie,
        vitesse {HL2.spd}). Rocket League est une carte Course & Sport (attaque {RL.atk}, défense{' '}
        {RL.def}, {RL.hp} points de vie, vitesse {RL.spd}). Le Tir a l’avantage sur la Course.
      </p>
      <ul>
        <li>
          <strong>Deux attaques</strong> : Half-Life 2, plus rapide, inflige {coup(HL2, RL)} points.
          Rocket League répond avec {coup(RL, HL2)}. Les deux survivent.
        </li>
        <li>
          <strong>Half-Life 2 charge, Rocket League pare</strong> :{' '}
          {coup(HL2, RL, D.chargeMultiplier, true)} points d’un coup. KO immédiat, malgré {RL.hp}{' '}
          points de vie.
        </li>
        <li>
          <strong>Half-Life 2 charge, Rocket League attaque</strong> : la charge échoue et Half-Life
          2 encaisse {coup(RL, HL2, 1 + D.interruptBonus)} points sur {HL2.hp}.
        </li>
      </ul>
      <p>
        La même carte peut donc tout gagner ou tout perdre au même tour. Avant de valider, l’écran
        affiche les dégâts prévus contre chaque posture adverse : sers-t’en pour comparer ce que tu
        risques, pas seulement ce que tu espères.
      </p>

      <h2>La relève</h2>
      <p>
        Pour {D.retreatCost} énergie, plus le coût de la remplaçante, tu peux rappeler ta carte en
        main. Elle garde ses points de vie actuels. C’est utile face à une famille qui te domine, ou
        pour sauver une carte presque KO : un KO évité compte autant qu’un KO infligé.
      </p>

      <h2>Les parties longues</h2>
      <p>
        À partir du tour {D.suddenDeathFrom}, la mort subite ajoute {pourcent(D.suddenDeathStep, 0)}{' '}
        de dégâts par tour. Au tour {D.maxTurns}, la partie s’arrête. Jouer uniquement la défense
        n’est donc pas une stratégie tenable.
      </p>

      <h2>Trois réflexes pour débuter</h2>
      <ol>
        <li>
          Regarde l’énergie adverse. À zéro, l’autre ne peut pas charger : la parade devient
          beaucoup plus sûre.
        </li>
        <li>Retiens sa dernière posture. La rejouer l’affaiblit, il va probablement en changer.</li>
        <li>
          N’attends pas pour relever une carte désavantagée. Une carte intacte remise en main
          servira plus tard.
        </li>
      </ol>
      <p>
        Pour la suite : <a href="/guide/construire-un-deck">construire un deck</a>.
      </p>
    </>
  ),
};

export const deck: SitePage = {
  path: '/guide/construire-un-deck',
  title: 'Construire un deck Pixpedia : budget, stats et équilibre',
  heading: 'Construire un deck',
  description:
    'Budget, coût des raretés, lecture des quatre statistiques : une méthode simple pour un premier deck solide.',
  intro: `Un deck, c’est ${D.deckSize} cartes et un budget de ${D.deckBudget}. Impossible d’aligner uniquement des cartes rares, et c’est voulu.`,
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <h2>Le budget en pratique</h2>
      <Tableau
        titre="Coût habituel d’une carte en duel selon sa rareté"
        colonnes={['Rareté', 'Coût']}
        lignes={RARITY_KEYS.map((r: Rarity) => [RARITIES[r].label, D.costs[r]])}
      />
      <p>
        {D.deckBudget} points pour {D.deckSize} cartes, cela fait{' '}
        {nombre(D.deckBudget / D.deckSize, 1)} points par carte en moyenne, soit un peu moins qu’une
        Combo. Quelques cartes aux statistiques exceptionnelles coûtent un ou plusieurs points de
        plus, jusqu’à 6, pour garder des duels équilibrés : le coût affiché sur la carte fait foi.
        Pour chaque carte à {D.costs.final} points, il faut donc plusieurs cartes à 1 ou 2 points.
        Tu peux mettre {D.maxCopies} exemplaires de la même carte.
      </p>
      <Tableau
        titre="Un exemple de répartition qui tient dans le budget"
        colonnes={['Cartes', 'Coût unitaire', 'Total']}
        lignes={[
          ['2 Hall of Fame ou Boss finals', D.costs.final, 2 * D.costs.final],
          ['2 Boss', D.costs.boss, 2 * D.costs.boss],
          ['3 Combo', D.costs.combo, 3 * D.costs.combo],
          ['5 Bonus', D.costs.bonus, 5 * D.costs.bonus],
          ['3 Starter', D.costs.starter, 3 * D.costs.starter],
          [
            '15 cartes',
            '',
            2 * D.costs.final +
              2 * D.costs.boss +
              3 * D.costs.combo +
              5 * D.costs.bonus +
              3 * D.costs.starter,
          ],
        ]}
      />

      <h2>D’où viennent les statistiques</h2>
      <p>
        Les quatre statistiques vont de 10 à 99 et situent le jeu par rapport à tous les autres du
        catalogue :
      </p>
      <ul>
        <li>
          <strong>Attaque</strong> : la note du jeu.
        </li>
        <li>
          <strong>Défense</strong> : son nombre de votes.
        </li>
        <li>
          <strong>Points de vie</strong> : la durée pour le terminer.
        </li>
        <li>
          <strong>Vitesse</strong> : l’inverse de cette durée.
        </li>
      </ul>
      <p>
        Points de vie et vitesse s’opposent donc toujours. Pac-Man et Tetris ont 12 points de vie et
        97 de vitesse : ils frappent presque toujours les premiers, mais le moindre coup les sort. À
        l’inverse, World of Warcraft a 99 points de vie et 10 de vitesse. Un jeu dont la durée est
        inconnue a 50 dans les deux, ce qui en fait une carte équilibrée.
      </p>

      <h2>Ne choisis pas qu’à la rareté</h2>
      <p>
        La rareté ne donne aucun bonus de statistiques. Une Bonus bien notée et longue à finir peut
        valoir une Boss pour deux points de moins. Trie ton classeur par statistique et cherche les
        cartes peu chères avec beaucoup de défense : la riposte d’une parade se calcule sur la
        défense, pas sur l’attaque.
      </p>

      <h2>Mélange les familles</h2>
      <p>
        Un deck d’une seule famille offre à l’adversaire un bonus de {pourcent(D.familyBonus, 0)} à
        chaque coup s’il joue celle qui la domine. Trois familles différentes suffisent pour garder
        toujours une réponse en main. Vérifie surtout que tes cartes les plus chères ne partagent
        pas toutes la même faiblesse.
      </p>

      <h2>Vérifie ton premier tour</h2>
      <p>
        Au premier tour, tu as {D.energyPerTurn} points d’énergie : seules les Starter et les Bonus
        peuvent être posées. Avec {D.handSize} cartes en main au départ, garde au moins six ou sept
        cartes à 1 ou 2 points dans ton deck pour ne jamais commencer les mains vides.
      </p>
      <p>
        Les règles complètes du combat sont dans <a href="/guide/duel">Le duel</a>.
      </p>
    </>
  ),
};

export const saison: SitePage = {
  path: '/guide/saison',
  title: 'Saison 1 Console Wars : camps, album et packs de saison',
  heading: 'La saison et son album',
  description:
    'Cinq camps, un album de 500 cartes, cinq packs par jour : comment fonctionne la saison 1 de Pixpedia, Console Wars.',
  intro:
    'Une saison est une collection à part, avec un début et une fin. La première s’appelle Console Wars et dure 91 jours à partir du 20 décembre 2026.',
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <h2>Choisir son camp</h2>
      <p>
        Nintendo, PlayStation, Xbox, Sega ou PC : chaque joueur rejoint un camp, et chaque carte
        révélée lui rapporte des points. On peut en changer une seule fois dans la saison, jamais
        pendant les sept derniers jours : les points déjà gagnés restent à l’ancien camp. Les taux,
        les packs et les récompenses de passe sont identiques pour tous : il n’y a pas de « bon »
        camp à choisir pour progresser plus vite. Prends celui de ta première console.
      </p>

      <h2>Un album de 500 cartes</h2>
      <p>
        L’album de saison est séparé de ton classeur. Il réunit des jeux des cinq constructeurs et
        une partie multiplateforme. Une même carte peut y avoir une rareté différente de sa rareté
        habituelle : Space Invaders, Hall of Fame dans le classeur, était par exemple une Combo dans
        l’album de la saison de bêta.
      </p>
      <Tableau
        titre="Composition de l’album Console Wars"
        colonnes={['Rareté', 'Cartes']}
        lignes={[
          [RARITIES.starter.label, 170],
          [RARITIES.bonus.label, 145],
          [RARITIES.combo.label, 105],
          [RARITIES.boss.label, 50],
          [RARITIES.final.label, 22],
          [RARITIES.hof.label, 8],
        ]}
      />

      <h2>Cinq rendez-vous par jour</h2>
      <p>
        Les packs de saison arrivent à heures fixes, heure de Paris : minuit, 5 h, 10 h, 15 h et 20
        h. Ceux du jour restent disponibles jusqu’à minuit. En passant une seule fois dans la
        soirée, après 20 h, tu peux donc tous les ouvrir. Le passe de saison, gratuit, en ajoute
        d’autres au fil de ses paliers.
      </p>

      <h2>Finir l’album sans compter sur la chance</h2>
      <p>
        Plus l’album se remplit, plus un pack risque de ne contenir que des doublons. Deux
        mécanismes l’évitent. À partir de 50 % de l’album, chaque pack réserve au moins une place à
        une carte qui te manque, puis deux à 80 % et trois à 95 %. Et chaque doublon de saison donne
        des jetons, qui servent à fabriquer directement une carte manquante.
      </p>
      <p>
        Un conseil : garde tes jetons pour les raretés hautes. Les Starter et les Bonus finiront par
        tomber toutes seules, ce qui n’est pas le cas des 8 Hall of Fame.
      </p>

      <h2>Ce qui reste après la saison</h2>
      <p>
        Les cartes de saison gardent pour toujours le décor de leur saison et restent dans leur
        album. Elles sont liées à ton compte : ni échange, ni transformation en éclats. Les jetons
        restants sont convertis en éclats ; les Pixels, gagnés avec le passe, sont perdus.
        Dépense-les avant la fin.
      </p>
      <p>
        Des récompenses de complétion sont données à 50 %, 80 % et 100 % de l’album. L’objectif «
        Argent » à 80 % est à la portée d’un joueur régulier, sans avoir à chasser les dernières
        cartes.
      </p>
    </>
  ),
};

const ANNEES = [...new Set(hof.map((c) => c.year))].sort((a, b) => a - b);
const compte = (re: RegExp) => hof.filter((c) => re.test(c.name)).length;
const parFamille = FAMILY_KEYS.map((f) => ({
  label: FAMILY_LABELS[f],
  n: hof.filter((c) => c.family === f).length,
})).sort((a, b) => b.n - a.n);
const extreme = (k: 'hp' | 'spd' | 'atk', max: boolean) => {
  const v = hof.map((c) => c[k]);
  return max ? Math.max(...v) : Math.min(...v);
};

export const hallOfFame: SitePage = {
  path: '/guide/hall-of-fame',
  title: `Le Hall of Fame Pixpedia : les ${hof.length} jeux, année par année`,
  heading: 'Le Hall of Fame, année par année',
  description: `Les ${hof.length} jeux vidéo classés au sommet de leur année de sortie, de Space Invaders à aujourd’hui, et ce que cette liste raconte.`,
  intro: `Sur près de 200 000 cartes, ${hof.length} seulement sont Hall of Fame. Voici la liste complète, et ce qu’on remarque en la lisant.`,
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <p>
        Cette liste n’est pas un classement de nos goûts. Elle sort du calcul décrit dans{' '}
        <a href="/guide/raretes">Les six raretés</a> : la note des joueurs, corrigée du nombre de
        votes, multipliée par la notoriété, puis comparée aux seuls jeux de la même année. Relevé du
        20 décembre 2026.
      </p>

      <h2>Ce que la liste raconte</h2>
      <h3>Zelda et Super Mario à égalité</h3>
      <p>
        {compte(/^The Legend of Zelda/)} jeux The Legend of Zelda et {compte(/^Super Mario/)} jeux
        Super Mario (Super Mario Kart compris) sont au Hall of Fame, des années 1980 à 2023. Aucune
        autre série n’est présente aussi souvent. Resident Evil suit avec {compte(/^Resident Evil/)}{' '}
        jeux, puis Grand Theft Auto avec {compte(/^Grand Theft Auto/)}. Ces derniers ont un profil
        bien à eux : très longs, donc riches en points de vie et très lents.
      </p>
      <h3>Le jeu de rôle et l’aventure dominent, la course est rare</h3>
      <Tableau
        titre="Familles des jeux Hall of Fame"
        colonnes={['Famille', 'Jeux', 'Part']}
        lignes={parFamille.map((f) => [f.label, f.n, pourcent(f.n / hof.length, 0)])}
      />
      <p>
        Attention à la lecture : la famille vient des genres indiqués sur IGDB, et un jeu en a
        souvent plusieurs. C’est pourquoi plusieurs Zelda sont rangés en Réflexion, à cause de leurs
        énigmes, et les Grand Theft Auto en Course & Sport. On a préféré une règle fixe, parfois
        surprenante, à des exceptions décidées au cas par cas.
      </p>
      <h3>Les vieux jeux d’arcade font des cartes extrêmes</h3>
      <p>
        Space Invaders, Pac-Man et Donkey Kong partagent {extreme('hp', false)} points de vie et{' '}
        {extreme('spd', true)} de vitesse, le minimum et le maximum de toute la liste : une partie
        se termine en quelques minutes. Dans un deck, ce sont des cartes qui frappent d’abord et
        disparaissent aussitôt.
      </p>
      <h3>Plus de places dans les années récentes</h3>
      <p>
        Chaque année offre environ 1 % de ses jeux connus. Comme il sort beaucoup plus de jeux
        qu’avant, le nombre de places augmente : trois par an au début des années 1990, huit à dix
        de 2015 à 2025. Cela ne veut pas dire que les jeux récents sont meilleurs, seulement qu’ils
        sont plus nombreux.
      </p>
      <h3>Des absents qui font débat</h3>
      <p>
        Trois ou quatre places pour des années comme 1998 ou 2001, c’est très peu. Des jeux
        excellents s’arrêtent donc à Boss final, parfois pour quelques votes. Si un oubli te choque,
        viens en parler sur <a href="https://discord.gg/kHtBhd982v">notre Discord</a> : c’est le
        sujet préféré du serveur.
      </p>

      <h2>La liste complète</h2>
      <p>
        Les noms sont ceux de la fiche IGDB, en version originale. L’année est celle de la première
        sortie du jeu, quel que soit le pays.
      </p>
      <Tableau
        titre={`${hof.length} jeux Hall of Fame, relevé du 20 décembre 2026`}
        colonnes={['Année', 'Jeux']}
        lignes={ANNEES.map((y) => [
          y,
          hof
            .filter((c) => c.year === y)
            .map((c) => c.name)
            .join(', '),
        ])}
      />
    </>
  ),
};

const LEXIQUE: [string, string][] = [
  ['Album', 'Collection propre à une saison, séparée du classeur.'],
  ['Arène (édition)', 'Version d’une carte gagnée pendant un événement. Toujours liée au compte.'],
  ['Budget', `Total des coûts des cartes d’un deck, ${D.deckBudget} au plus.`],
  ['Classeur', 'Toutes tes cartes classiques, hors saisons. Aussi appelé Codex dans les adresses.'],
  ['Doublon', 'Tout exemplaire d’une carte au-delà du premier.'],
  ['Éclats', 'Monnaie gagnée en jouant, pour la boutique et la forge. Ne s’achète pas.'],
  ['Édition', 'Remake, remaster ou portage, regroupé sous la carte du jeu d’origine.'],
  ['Élan', 'Perte d’efficacité d’une posture répétée plusieurs tours de suite.'],
  ['Famille', 'L’une des six catégories de duel, déduite des genres du jeu.'],
  ['Finition', 'Apparence spéciale d’un exemplaire : holo ou full art.'],
  ['Forge', 'Atelier où l’on fabrique la carte de son choix avec des éclats.'],
  ['Garantie', 'Règle qui assure une carte Boss ou mieux après une série de packs sans chance.'],
  ['Jetons', 'Monnaie de saison, obtenue avec les doublons de saison, pour finir l’album.'],
  ['Jeu connu', 'Jeu assez noté ou assez populaire pour sortir du pack classique.'],
  ['Liée (carte)', 'Carte attachée à ton compte : elle ne s’échange pas.'],
  ['Mort subite', `Hausse des dégâts à chaque tour, dès le tour ${D.suddenDeathFrom} d’un duel.`],
  ['Pixels', 'Gagnés avec le passe de saison, à échanger contre des packs de saison.'],
  ['Posture', 'Choix du tour en duel : attaque, parade ou charge.'],
  ['Relève', 'Rappel de la carte en jeu, remplacée par une autre de la main.'],
  ['Set', 'Groupe de cartes à compléter : une plateforme, une année, un studio, une franchise…'],
];

export const lexique: SitePage = {
  path: '/guide/lexique',
  title: 'Lexique Pixpedia : tous les mots du jeu expliqués',
  heading: 'Lexique',
  description:
    'Éclats, jetons, Pixels, posture, carte liée : les mots du jeu, définis en une phrase.',
  intro: 'Tu croises un mot inconnu dans le jeu ou sur le Discord ? Il est sûrement ici.',
  updated: UPDATED,
  article: true,
  body: () => (
    <Tableau titre="Les mots du jeu, de A à Z" colonnes={['Mot', 'Définition']} lignes={LEXIQUE} />
  ),
};
