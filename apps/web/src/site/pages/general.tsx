import { PITY_THRESHOLD } from '@pixpedia/shared';
import { DISCORD, PLAY, Sommaire } from '../Layout';
import type { SitePage } from '../types';
import { debuter, doublons, packs, raretes, sets } from './guide-bases';
import { deck, duel, hallOfFame, lexique, saison } from './guide-jeu';

const UPDATED = '2026-12-20';
const CONTACT = 'contact@alex2.fr';

/** Articles du guide, dans l'ordre de lecture conseillé. */
export const ARTICLES: SitePage[] = [
  debuter,
  packs,
  raretes,
  hallOfFame,
  sets,
  doublons,
  duel,
  deck,
  saison,
  lexique,
];

export const guide: SitePage = {
  path: '/guide',
  title: 'Guide Pixpedia : règles, taux, raretés et stratégie',
  heading: 'Le guide du jeu',
  description:
    'Tout comprendre de Pixpedia : débuter, taux de tirage, calcul des raretés, duel, decks, échanges et saison.',
  intro: 'Écrit par l’équipe qui développe le jeu. Les chiffres sont ceux des réglages du jeu.',
  updated: UPDATED,
  body: () => <Sommaire pages={ARTICLES} />,
};

const QUESTIONS: [string, string][] = [
  [
    'Pixpedia est-il gratuit ?',
    'Oui. Les packs classiques se rechargent avec le temps et le passe de saison est gratuit. Les éclats, qui servent à la boutique et à la forge, se gagnent en jouant et ne s’achètent pas.',
  ],
  [
    'Faut-il un code d’invitation ?',
    'L’inscription peut demander un code pendant certaines périodes, pour accueillir les nouveaux joueurs progressivement. Le formulaire l’indique dans ce cas. Les codes sont envoyés aux pré-inscrits.',
  ],
  [
    'Faut-il installer une application ?',
    'Non. Le jeu fonctionne dans le navigateur, sur ordinateur, tablette et téléphone. Tu peux l’ajouter à ton écran d’accueil pour l’ouvrir comme une application.',
  ],
  [
    'À partir de quel âge peut-on jouer ?',
    'Il faut avoir 15 ans ou plus pour créer un compte, comme indiqué dans les conditions d’utilisation.',
  ],
  [
    'Les cartes représentent-elles de vrais jeux ?',
    'Oui, chacune. Nom, jaquette, date de sortie, genres et notes viennent d’IGDB, une base de données du jeu vidéo. Les cartes ne donnent pas accès aux jeux eux-mêmes.',
  ],
  [
    'Pourquoi mon jeu préféré est-il seulement Starter ?',
    'La rareté mesure à la fois la note et la notoriété, par rapport aux jeux de la même année. Un très bon jeu peu connu peut donc rester Starter. Ses statistiques de duel, elles, peuvent être excellentes.',
  ],
  [
    'Un jeu manque ou sa fiche est fausse, que faire ?',
    'Les fiches viennent d’IGDB, où chacun peut proposer une correction. Le catalogue est synchronisé régulièrement. Si une carte te paraît inappropriée, utilise « Signaler ce jeu » : elle sera revue par un modérateur.',
  ],
  [
    `Que se passe-t-il après ${PITY_THRESHOLD} packs sans carte Boss ?`,
    'La cinquième carte du pack suivant est au moins Boss. Le compteur repart ensuite à zéro.',
  ],
  [
    'Puis-je vendre mes cartes contre de l’argent ?',
    'Non. Les cartes et les monnaies du jeu n’ont aucune valeur monétaire. Les échanges se font carte contre carte, entre joueurs, dans le jeu.',
  ],
  [
    'Puis-je avoir plusieurs comptes ?',
    'La règle est d’un compte par personne. Si plusieurs comptes sont liés au même Discord, un seul est classé et reçoit les récompenses individuelles, et ils ne peuvent pas se parrainer entre eux.',
  ],
  [
    'Je joue contre un bot ou contre de vraies personnes ?',
    'Les deux. Tu choisis : entraînement contre l’ordinateur, avec trois niveaux, ou duel contre d’autres joueurs en partie classée.',
  ],
  [
    'Comment supprimer mon compte ?',
    'Depuis tes réglages, à tout moment. La suppression est définitive. Les délais d’effacement sont détaillés dans la politique de confidentialité.',
  ],
  [
    'Comment signaler un bug ?',
    'Avec « Donner mon avis » dans le menu du jeu, ou dans le forum des bugs de notre Discord. Indique ce que tu faisais, l’appareil utilisé et ajoute une capture si possible.',
  ],
];

export const faq: SitePage = {
  path: '/faq',
  title: 'Questions fréquentes sur Pixpedia',
  heading: 'Questions fréquentes',
  description:
    'Prix, âge minimum, cartes, comptes, bugs : les réponses courtes aux questions que l’on nous pose le plus.',
  intro: 'Des réponses courtes. Pour les règles détaillées, le guide va plus loin.',
  updated: UPDATED,
  body: () => (
    <>
      {QUESTIONS.map(([q, r]) => (
        <section key={q}>
          <h2>{q}</h2>
          <p>{r}</p>
        </section>
      ))}
      <p>
        Pas trouvé ta réponse ? Lis <a href="/guide">le guide</a> ou{' '}
        <a href="/contact">écris-nous</a>.
      </p>
    </>
  ),
};

export const aPropos: SitePage = {
  path: '/a-propos',
  title: 'À propos de Pixpedia et du studio Alex²',
  heading: 'À propos de Pixpedia',
  description:
    'Qui développe Pixpedia, pourquoi, d’où viennent les données et les règles que l’on s’impose.',
  intro:
    'Un jeu de cartes, une encyclopédie du jeu vidéo, et deux développeurs dans les Hautes-Pyrénées.',
  updated: UPDATED,
  body: () => (
    <>
      <h2>L’idée</h2>
      <p>
        On se souvient tous d’une jaquette, d’une console prêtée, d’un jeu fini un dimanche
        pluvieux. Pixpedia transforme cette mémoire en collection : chaque carte est un jeu vidéo
        réel, des salles d’arcade de la fin des années 1970 aux sorties de l’année. Ouvrir un pack,
        c’est parfois tomber sur un chef-d’œuvre, et souvent découvrir un jeu dont on n’avait jamais
        entendu parler.
      </p>

      <h2>Qui sommes-nous ?</h2>
      <p>
        Pixpedia est développé par Alexis Rodrigues Dos Reis, à Lourdes, et Alexandre Bouvy, à
        Tarbes. Ensemble, nous formons le studio Alex². Nous concevons les règles, écrivons le code,
        répondons aux messages et hébergeons nous-mêmes le jeu, en France.
      </p>

      <h2>D’où viennent les données</h2>
      <p>
        Les informations sur les jeux proviennent d’
        <a href="https://www.igdb.com">IGDB</a>, partenaire officiel de Pixpedia. Nous y ajoutons
        notre propre travail : le calcul des raretés, les statistiques de combat, les familles, le
        regroupement des remakes et portages, et un filtrage des contenus pour adultes.
      </p>

      <h2>Nos règles</h2>
      <ul>
        <li>
          <strong>Des taux publiés.</strong> Les chances de chaque rareté sont affichées dans le jeu
          et expliquées dans <a href="/guide/packs-et-taux">le guide</a>.
        </li>
        <li>
          <strong>Des règles identiques pour tous.</strong> Aucun taux personnalisé, aucun camp
          avantagé.
        </li>
        <li>
          <strong>Aucune valeur monétaire.</strong> Les cartes et les éclats ne se convertissent
          jamais en argent.
        </li>
        <li>
          <strong>Le respect du choix.</strong> Si des publicités s’affichent, ce n’est jamais
          pendant l’ouverture d’un pack ou un duel, et aucun cookie publicitaire n’est déposé sans
          accord. Le détail est dans la <a href="/confidentialite">politique de confidentialité</a>.
        </li>
      </ul>

      <h2>Indépendance</h2>
      <p>
        Pixpedia n’est ni affilié ni approuvé par les éditeurs, studios et constructeurs des jeux
        cités. Les noms et jaquettes appartiennent à leurs titulaires, qui peuvent demander un
        retrait depuis la page <a href="/contact">Contact</a>.
      </p>
    </>
  ),
};

export const contact: SitePage = {
  path: '/contact',
  title: 'Contacter l’équipe de Pixpedia',
  heading: 'Nous contacter',
  description:
    'Une question, un bug, un partenariat ou une demande de retrait : à qui écrire et quoi indiquer.',
  intro: 'Pixpedia est fait par deux personnes. C’est l’une d’elles qui te répondra.',
  updated: UPDATED,
  body: () => (
    <>
      <p>
        Email : <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
      </p>
      <p>
        Discord : <a href={DISCORD}>rejoindre le serveur</a>, le plus rapide pour une question de
        jeu.
      </p>
      <h2>Un bug ou un problème de compte</h2>
      <p>
        Indique ton pseudo, l’appareil et le navigateur utilisés, et ce que tu faisais juste avant.
        Une capture d’écran aide beaucoup. Ne nous envoie jamais ton mot de passe : nous ne te le
        demanderons pas.
      </p>
      <h2>Tes données personnelles</h2>
      <p>
        Pour accéder à tes données, les corriger ou les faire effacer, écris depuis l’adresse email
        de ton compte. Tu peux aussi supprimer ton compte seul, dans{' '}
        <a href={`${PLAY}reglages`}>tes réglages</a>.
      </p>
      <h2>Ayants droit</h2>
      <p>
        Tu représentes un éditeur ou un studio et souhaites le retrait ou la correction d’un contenu
        ? Donne le nom du jeu et ta fonction : la demande est traitée rapidement.
      </p>
      <h2>Presse, boutiques et partenariats</h2>
      <p>
        Précise ton projet en quelques lignes. Nos partenaires actuels sont présentés sur la page{' '}
        <a href="/partenaires">Partenaires</a>.
      </p>
      <p>
        Les adresses postales et les numéros de téléphone sont dans les{' '}
        <a href="/mentions-legales">mentions légales</a>.
      </p>
    </>
  ),
};

export const introuvable: SitePage = {
  path: '/404',
  title: 'Page introuvable : Pixpedia',
  heading: 'Cette page n’existe pas',
  description: 'L’adresse demandée n’existe pas sur pixpedia.fr.',
  updated: UPDATED,
  noindex: true,
  body: () => (
    <p>
      Retourne à <a href="/">l’accueil</a>, parcours <a href="/guide">le guide</a> ou{' '}
      <a href={PLAY}>ouvre le jeu</a>.
    </p>
  ),
};
