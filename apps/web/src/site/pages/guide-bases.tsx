import {
  CLASSIC_PACK_ODDS,
  DEFAULT_FINISH_ODDS,
  DEFAULT_RARITY_PARAMS,
  ECONOMY_DEFAULTS,
  PACK_MAX,
  PITY_THRESHOLD,
  RARITIES,
  RARITY_KEYS,
  SET_TYPES,
  type Rarity,
} from '@pixpedia/shared';
import { auMoinsUne, nombre, pourcent } from '../format';
import { PLAY, Tableau } from '../Layout';
import type { SitePage } from '../types';

const UPDATED = '2026-12-20';
const odds = CLASSIC_PACK_ODDS[0]!;
const chance = (r: Rarity) => (odds[r] ?? 0) / 100;
const bossOuMieux = chance('boss') + chance('final') + chance('hof');
const CARTES = CLASSIC_PACK_ODDS.length;
const palier = (r: Rarity) => DEFAULT_RARITY_PARAMS.tiers.find((t) => t.rarity === r);

/** Relevé du catalogue public du 20/12/2026 (`GET /catalogue`, une requête par rareté). */
const RELEVE: Record<Rarity, number> = {
  starter: 187468,
  bonus: 7035,
  combo: 2630,
  boss: 1102,
  final: 548,
  hof: 210,
};
const TOTAL = Object.values(RELEVE).reduce((a, b) => a + b, 0);

export const debuter: SitePage = {
  path: '/guide/debuter',
  title: 'Débuter sur Pixpedia : les premiers jours pas à pas',
  heading: 'Débuter sur Pixpedia',
  description:
    'Premier pack, franchise favorite, doublons, éclats : quoi faire pendant ta première semaine, et les erreurs à éviter.',
  intro:
    'Pixpedia est un jeu de cartes à collectionner où chaque carte représente un jeu vidéo qui existe vraiment. Voici comment bien démarrer, dans l’ordre.',
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <h2>1. Choisis ta franchise favorite sans stresser</h2>
      <p>
        À l’inscription, le jeu te demande une franchise favorite parmi huit grandes séries, comme
        Zelda, Mario, Pokémon ou Final Fantasy. Ton premier pack contient un de ses jeux. Ensuite,
        dans le pack classique, une carte de cette franchise a deux fois plus de chances de sortir
        qu’une autre carte de la même rareté.
      </p>
      <p>
        Ce choix ne change pas tes chances d’obtenir une carte rare : il joue seulement sur{' '}
        <em>quelle</em> carte sort, une fois la rareté tirée. Tu peux en changer librement pendant
        ta première semaine, puis une fois par saison. Prends donc la série que tu aimes, pas celle
        que tu crois la plus rentable.
      </p>

      <h2>2. Ouvre tes packs avant que le stock soit plein</h2>
      <p>
        Les packs classiques sont gratuits. Ils se rechargent avec le temps, jusqu’à {PACK_MAX} en
        réserve. Quand la réserve est pleine, la recharge s’arrête : passer régulièrement rapporte
        donc plus que tout ouvrir d’un coup une fois par semaine. Un pack contient {CARTES} cartes,
        révélées une par une.
      </p>
      <p>
        Ne t’inquiète pas si tes premiers packs sont surtout gris et verts. Les Starter et les Bonus
        forment {pourcent(chance('starter') + chance('bonus'), 0)} des cartes tirées, et ce sont
        elles qui remplissent la plupart de tes sets. Les chiffres complets sont dans{' '}
        <a href="/guide/packs-et-taux">Packs et taux de tirage</a>.
      </p>

      <h2>3. Regarde tes sets plutôt que ton total de cartes</h2>
      <p>
        Le catalogue compte {nombre(TOTAL)} cartes. Personne ne les aura toutes, et ce n’est pas le
        but. La progression se lit dans les sets : chaque jeu compte en même temps pour sa
        plateforme, sa décennie, son année, son genre, son thème, son studio, son éditeur et sa
        franchise. Une petite franchise de cinq ou six jeux est un premier objectif réaliste.
      </p>

      <h2>4. Garde tes éclats pour un but précis</h2>
      <p>
        Les éclats sont la monnaie que l’on gagne en jouant : connexion du jour, missions, doublons
        transformés. Ils servent à acheter des packs d’un set donné dans la boutique, ou à fabriquer
        à la forge la carte exacte que tu veux. Ils ne s’achètent pas avec de l’argent.
      </p>
      <p>
        L’erreur classique consiste à tout dépenser dès le premier jour. Ajoute d’abord tes cartes
        rêvées à ta liste de souhaits ({ECONOMY_DEFAULTS['forge.wishlistSize']} places) : l’accueil
        t’indique alors combien d’éclats il te manque, et ces cartes sortent une fois et demie plus
        souvent dans le pack classique, à rareté égale.
      </p>

      <h2>5. Transforme les doublons, mais pas tous</h2>
      <p>
        Un deck de duel accepte deux exemplaires de la même carte, et les échanges se font
        uniquement avec des doublons. Avant de transformer un doublon Boss ou mieux en éclats,
        demande-toi s’il ne vaut pas davantage dans un deck ou dans un{' '}
        <a href="/guide/doublons-et-echanges">échange</a>. Pour les Starter en revanche, aucune
        hésitation.
      </p>

      <h2>6. Fais le tutoriel du duel</h2>
      <p>
        Même si tu viens pour la collection, le duel donne des packs et de l’expérience de passe.
        Les règles tiennent en trois postures, expliquées dans <a href="/guide/duel">Le duel</a>.
        Commence contre l’ordinateur : il a trois niveaux de difficulté.
      </p>
      <p>
        Prêt ? <a href={PLAY}>Ouvre ton premier pack</a>.
      </p>
    </>
  ),
};

export const raretes: SitePage = {
  path: '/guide/raretes',
  title: 'Les six raretés de Pixpedia et comment elles sont calculées',
  heading: 'Les six raretés et leur calcul',
  description:
    'Starter, Bonus, Combo, Boss, Boss final, Hall of Fame : la méthode exacte qui décide de la rareté d’un jeu vidéo.',
  intro:
    'Personne ne choisit la rareté d’une carte à la main. Elle vient d’un calcul, le même pour tous les jeux, que voici en entier.',
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <h2>Combien de cartes dans chaque rareté</h2>
      <Tableau
        titre="Répartition du catalogue, relevé du 20 décembre 2026"
        colonnes={['Rareté', 'Cartes', 'Part du catalogue']}
        lignes={RARITY_KEYS.map((r) => [
          RARITIES[r].label,
          nombre(RELEVE[r]),
          pourcent(RELEVE[r] / TOTAL, 2),
        ])}
      />
      <p>
        Les {nombre(TOTAL)} cartes sont en très grande majorité des Starter, et c’est logique :
        l’histoire du jeu vidéo est pleine de jeux que presque personne n’a notés. Les cinq raretés
        du dessus se partagent environ {nombre(TOTAL - RELEVE.starter)} jeux.
      </p>

      <h2>Étape 1 : le jeu est-il connu ?</h2>
      <p>
        Un jeu est dit « connu » s’il a une description et s’il remplit une de ces deux conditions :
        au moins {DEFAULT_RARITY_PARAMS.known.minVotes} votes sur IGDB, ou une popularité suffisante
        (nombre de personnes qui y ont joué, veulent y jouer, y jouent en ce moment ou consultent sa
        fiche). Un jeu inconnu est toujours Starter. Le pack classique ne tire que des jeux connus :
        les autres se trouvent par les packs de sets.
      </p>

      <h2>Étape 2 : la note, corrigée du nombre de votes</h2>
      <p>
        Un jeu noté 100 sur 100 par trois personnes n’est pas meilleur qu’un jeu noté 92 par cinq
        mille. On utilise donc une note pondérée : moins un jeu a de votes, plus sa note est ramenée
        vers la moyenne du catalogue. À {DEFAULT_RARITY_PARAMS.confidence} votes, la note du jeu et
        la moyenne pèsent exactement autant l’une que l’autre. Au-delà, c’est la note réelle qui
        l’emporte.
      </p>

      <h2>Étape 3 : la notoriété</h2>
      <p>
        On multiplie ensuite cette note par la notoriété du jeu, faite pour moitié du nombre de
        votes et pour moitié de sa popularité. Les deux sont mesurés sur une échelle logarithmique :
        passer de 100 à 1 000 votes compte autant que passer de 1 000 à 10 000, dans la limite de{' '}
        {nombre(DEFAULT_RARITY_PARAMS.notoriety.votesCap)} votes. Sans cela, quelques géants
        écraseraient tout le reste.
      </p>

      <h2>Étape 4 : le classement par année</h2>
      <p>
        C’est la règle la plus importante. Un jeu n’est comparé qu’aux jeux connus sortis{' '}
        <strong>la même année</strong>. Un jeu de 1992 n’a pas à rivaliser avec le nombre de votes
        d’un jeu de 2015 : il doit être parmi les meilleurs de 1992. Avant 1990, les sorties sont
        trop peu nombreuses, les années sont donc regroupées en deux blocs : jusqu’à 1984, puis de
        1985 à 1989.
      </p>
      <Tableau
        titre="Places disponibles parmi les jeux connus de chaque année"
        colonnes={['Rareté', 'Part des jeux connus', 'Votes minimum']}
        lignes={(['hof', 'final', 'boss', 'combo'] as const).map((r) => [
          RARITIES[r].label,
          pourcent(palier(r)!.share),
          nombre(palier(r)!.minVotes),
        ])}
      />
      <p>
        Les Bonus prennent ensuite {pourcent(DEFAULT_RARITY_PARAMS.bonusShare)} des jeux connus, et
        le reste est Starter. Chaque année a droit à au moins {palier('hof')!.minPerGroup} Hall of
        Fame si les votes le permettent. Un jeu bien classé qui n’a pas assez de votes descend au
        palier qu’il peut atteindre.
      </p>

      <h2>Et les jeux tout juste sortis ?</h2>
      <p>
        La popularité d’un jeu à son lancement ne dit pas grand-chose de ce qu’il en restera.
        Pendant ses six premiers mois, et tant qu’il n’a pas dix notes, un jeu récent n’apparaît pas
        dans les packs, et sa rareté provisoire ne dépasse pas Combo. Il ne prend la place de
        personne. Une exception : un jeu qui a déjà 100 notes et au moins 85 sur 100 de moyenne est
        considéré comme consacré, et entre tout de suite avec sa vraie rareté.
      </p>

      <h2>La rareté peut-elle changer ?</h2>
      <p>
        Non, pas au sein d’une série. Les raretés sont figées au début de la saison 1. Les notes
        continuent de bouger sur IGDB, mais ta carte Boss reste Boss. La liste complète des jeux
        tout en haut du classement est dans{' '}
        <a href="/guide/hall-of-fame">Le Hall of Fame, année par année</a>.
      </p>
    </>
  ),
};

export const packs: SitePage = {
  path: '/guide/packs-et-taux',
  title: 'Packs Pixpedia : taux de tirage, garantie et vraies probabilités',
  heading: 'Packs et taux de tirage',
  description:
    'Les chances exactes par carte, ce qu’elles donnent sur 1, 10 ou 200 packs, et le fonctionnement de la garantie Boss.',
  intro:
    'Un taux de 0,1 % ne parle à personne. On publie nos chiffres, et on les traduit en nombre de packs.',
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <h2>Les taux du pack classique</h2>
      <p>
        Un pack classique contient {CARTES} cartes. Chacune est tirée séparément avec les mêmes
        chances : il n’y a pas d’emplacement « spécial » dans le pack.
      </p>
      <Tableau
        titre="Chances par carte et par pack"
        colonnes={['Rareté', 'Par carte', 'Au moins une dans un pack']}
        lignes={RARITY_KEYS.map((r) => [
          RARITIES[r].label,
          pourcent(chance(r), 2),
          pourcent(auMoinsUne(chance(r), CARTES)),
        ])}
      />

      <h2>Ce que ça donne en vrai</h2>
      <p>
        La chance d’avoir au moins une carte Boss ou mieux dans un pack est de{' '}
        {pourcent(auMoinsUne(bossOuMieux, CARTES))}, soit un peu plus d’un pack sur cinq. Pour le
        Hall of Fame, il faut raisonner sur la durée :
      </p>
      <Tableau
        titre="Chance d’avoir tiré au moins un Hall of Fame"
        colonnes={['Packs ouverts', 'Cartes vues', 'Chance']}
        lignes={[10, 50, 100, 200, 500].map((n) => [
          nombre(n),
          nombre(n * CARTES),
          pourcent(auMoinsUne(chance('hof'), n * CARTES)),
        ])}
      />
      <p>
        Le résultat surprend souvent : avec une chance sur mille par carte, ouvrir mille cartes ne
        garantit rien. Environ un joueur sur trois n’aura toujours pas de Hall of Fame après 200
        packs. Le hasard n’a pas de mémoire, et un pack décevant ne rend pas le suivant meilleur, à
        une exception près : la garantie.
      </p>

      <h2>La garantie Boss</h2>
      <p>
        Si tu ouvres {PITY_THRESHOLD} packs classiques de suite sans aucune carte Boss, Boss final
        ou Hall of Fame, la cinquième carte du pack suivant est au moins Boss. Sans cette règle, une
        série de {PITY_THRESHOLD} packs vides arriverait dans{' '}
        {pourcent((1 - bossOuMieux) ** (PITY_THRESHOLD * CARTES))} des cas. Le compteur repart à
        zéro dès qu’une de ces cartes sort, avec ou sans garantie.
      </p>

      <h2>Holo et full art</h2>
      <p>
        Chaque carte peut en plus sortir dans une finition spéciale, quelle que soit sa rareté :
        holo une fois sur {nombre(1 / DEFAULT_FINISH_ODDS.holo)}, full art une fois sur{' '}
        {nombre(1 / DEFAULT_FINISH_ODDS.fullart)}. Une Starter holo est donc bien plus courante
        qu’un Hall of Fame ordinaire. La finition change l’apparence, jamais les statistiques.
      </p>

      <h2>Comment le tirage est fait</h2>
      <p>
        Le tirage a lieu sur notre serveur, avec un générateur aléatoire cryptographique. Le contenu
        d’un pack est décidé et enregistré au moment de l’ouverture, avant l’animation : aller vite
        ou lentement, toucher telle carte en premier ou recharger la page n’y change rien. Chaque
        ouverture est inscrite dans un journal avec les taux appliqués, ce qui nous permet de
        vérifier que les résultats réels correspondent aux taux annoncés.
      </p>

      <h2>Les autres packs</h2>
      <ul>
        <li>
          <strong>Packs de sets</strong> : achetés en éclats dans la boutique, ils ne contiennent
          que des cartes d’un set précis, par exemple une plateforme ou une décennie. Leurs taux
          sont affichés sur leur fiche, car un petit set n’a pas toujours de cartes dans chaque
          rareté.
        </li>
        <li>
          <strong>Packs de saison</strong> : ils arrivent à heures fixes et alimentent l’album de la
          saison. Voir <a href="/guide/saison">La saison et son album</a>.
        </li>
        <li>
          <strong>Packs d’événement</strong> : ouverts pendant un événement thématique, avec une
          édition Arène liée au compte.
        </li>
      </ul>
    </>
  ),
};

export const sets: SitePage = {
  path: '/guide/sets-et-collection',
  title: 'Compléter sa collection Pixpedia : sets, boutique et forge',
  heading: 'Compléter ses sets',
  description:
    'Les huit familles de sets, comment choisir ses objectifs et quand utiliser la boutique ou la forge.',
  intro:
    'Un même jeu remplit plusieurs sets à la fois. Bien choisir ses objectifs fait avancer trois collections avec une seule carte.',
  updated: UPDATED,
  article: true,
  body: () => (
    <>
      <h2>Huit façons de ranger les jeux</h2>
      <p>Chaque carte est classée automatiquement dans {SET_TYPES.length} types de sets :</p>
      <ul>
        {SET_TYPES.map((s) => (
          <li key={s.type}>
            <strong>{s.label}</strong>
            {s.minSize > 1 && `, à partir de ${s.minSize} jeux`}
          </li>
        ))}
      </ul>
      <p>
        Prenons Super Metroid. La même carte compte pour 1994, pour les années 1990, pour sa
        plateforme, pour ses genres, pour son studio, pour son éditeur Nintendo et pour la franchise
        Metroid. Quand deux cartes te tentent autant l’une que l’autre, choisis celle qui touche le
        plus de sets déjà entamés.
      </p>

      <h2>Trois objectifs, trois échelles</h2>
      <h3>Court terme : une petite franchise</h3>
      <p>
        Une franchise entre au catalogue des sets à partir de trois jeux. C’est le seul type de set
        que tu peux viser en quelques jours, surtout si c’est ta franchise favorite.
      </p>
      <h3>Moyen terme : un studio ou un éditeur</h3>
      <p>
        Un studio rassemble souvent des jeux très différents, donc des raretés variées. C’est un bon
        compromis entre découverte et difficulté.
      </p>
      <h3>Long terme : une année ou une décennie</h3>
      <p>
        Ces sets contiennent des milliers de cartes. Ne cherche pas à les finir : laisse-les avancer
        en arrière-plan. L’année de ta naissance reste un très joli set à regarder grandir.
      </p>

      <h2>Boutique ou forge ?</h2>
      <p>
        La boutique vend, contre des éclats, des packs limités à un set. Plus le set est grand,
        moins le pack est cher : il y a plus de chances d’y trouver une carte que tu n’as pas. La
        forge, elle, fabrique la carte exacte de ton choix, pour un prix qui dépend de sa rareté.
        Seuls les Hall of Fame font exception : la forge en donne un au hasard, sans choix possible.
      </p>
      <ul>
        <li>
          <strong>Début de set</strong> : la boutique. Presque chaque carte est nouvelle, le hasard
          joue pour toi.
        </li>
        <li>
          <strong>Milieu de set</strong> : les échanges. Tes doublons valent plus chez un autre
          joueur que transformés en éclats.
        </li>
        <li>
          <strong>Trois dernières cartes</strong> : la forge. Continuer à ouvrir des packs pour une
          seule carte manquante coûte presque toujours plus cher.
        </li>
      </ul>
      <p>
        Une carte forgée est liée à ton compte : elle ne s’échange pas et ne redevient jamais des
        éclats. Une carte que tu n’as jamais tirée coûte le double. Les Hall of Fame et les Boss
        finals sont limités à quelques fabrications par saison (
        {ECONOMY_DEFAULTS['forge.seasonLimits'].hof} et{' '}
        {ECONOMY_DEFAULTS['forge.seasonLimits'].final}
        ).
      </p>

      <h2>Remakes, remasters et portages</h2>
      <p>
        Un jeu sorti sur six consoles n’a qu’une seule carte. Les remakes, remasters, portages et
        éditions Deluxe sont rattachés à l’original, et leurs votes s’additionnent. Quand tu tires
        une de ces éditions, elle est gardée en mémoire : tu peux choisir de l’afficher à la place
        de la jaquette d’origine depuis la fiche de la carte, avec « Afficher comme ».
      </p>
    </>
  ),
};

export const doublons: SitePage = {
  path: '/guide/doublons-et-echanges',
  title: 'Doublons, éclats et échanges entre joueurs sur Pixpedia',
  heading: 'Doublons et échanges',
  description:
    'Que faire de ses doublons : les transformer, les échanger ou les jouer. Règles des échanges et cartes liées.',
  intro:
    'Au bout de quelques dizaines de packs, les doublons s’accumulent. Ils ont trois usages, et le meilleur dépend de la rareté.',
  updated: UPDATED,
  article: true,
  body: () => {
    const r = ECONOMY_DEFAULTS['recycle.shardsPerDuplicate'];
    const t = ECONOMY_DEFAULTS.trades;
    return (
      <>
        <h2>Transformer en éclats</h2>
        <Tableau
          titre="Éclats par doublon transformé"
          colonnes={['Rareté', 'Éclats']}
          lignes={RARITY_KEYS.map((k) => [RARITIES[k].label, nombre(r[k])])}
        />
        <p>
          Le barème monte vite : un seul doublon Hall of Fame rapporte autant que cent Starter. Le
          jeu garde toujours un exemplaire de chaque carte, tu ne peux donc pas casser ta collection
          par erreur. Le total gagné ainsi est plafonné chaque semaine, avec une remise à zéro le
          lundi : inutile d’attendre pour transformer tes Starter.
        </p>

        <h2>Échanger avec un autre joueur</h2>
        <p>
          Un échange se propose depuis le profil d’un joueur. Tu choisis parmi tes doublons et les
          siens, puis il accepte ou refuse. Les règles évitent les mauvaises surprises :
        </p>
        <ul>
          <li>{t.maxCardsPerSide} cartes au plus de chaque côté ;</li>
          <li>
            uniquement des doublons libres : personne ne perd son dernier exemplaire d’une carte ;
          </li>
          <li>
            les cartes les plus rares des deux côtés doivent être à {t.maxRarityGap} cran d’écart au
            plus. Un Boss s’échange contre un Combo, un Boss ou un Boss final, pas contre une
            Starter ;
          </li>
          <li>une proposition sans réponse expire au bout de {t.expiryHours / 24} jours ;</li>
          <li>l’échange se fait d’un coup : soit tout change de main, soit rien.</li>
        </ul>
        <h3>Faire une proposition qui sera acceptée</h3>
        <p>
          Regarde les sets de l’autre avant de proposer. Une Combo qui termine sa franchise préférée
          l’intéressera plus qu’un Boss au hasard. Proposer deux cartes utiles contre une seule est
          aussi une bonne façon de se débarrasser de doublons sans rien perdre.
        </p>

        <h2>Les cartes liées</h2>
        <p>
          Certaines cartes portent la mention « liée » : cartes de saison, cartes forgées, cadeaux
          de bienvenue, édition Arène. Elles comptent normalement dans ta collection, mais restent
          sur ton compte. Cette règle empêche de créer des comptes en série pour en vider les
          cadeaux vers un compte principal.
        </p>

        <h2>Garder pour le duel</h2>
        <p>
          Un deck accepte deux exemplaires de la même carte. Avant de transformer ou d’échanger un
          doublon, regarde ses statistiques : une Bonus avec beaucoup de défense et de points de vie
          est une excellente carte de <a href="/guide/duel">duel</a>, bien plus utile dans un deck
          que les quelques éclats qu’elle rapporte.
        </p>
      </>
    );
  },
};
