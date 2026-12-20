import type { ReactNode } from 'react';
import { dateFr } from '../format';
import type { SitePage } from '../types';

/**
 * Journal public des nouveautés, la plus récente en premier. Seulement ce que les joueurs peuvent
 * vraiment utiliser (drapeau ouvert), dit sans jargon. Une entrée à chaque mise en ligne visible.
 */
export const NOUVEAUTES: { date: string; titre: string; texte: ReactNode }[] = [
  {
    date: '2026-12-20',
    titre: 'Saison 1 et guide du jeu',
    texte: (
      <>
        <p>
          Console Wars, la première saison, s’ouvre le 20 décembre à 19 h, heure de Paris, avec cinq
          camps et un album de 500 cartes. Tout est expliqué dans{' '}
          <a href="/guide/saison">La saison et son album</a>. Les collections commencées pendant la
          bêta sont conservées.
        </p>
        <p>
          Le site accueille aussi un <a href="/guide">guide complet</a> : taux, calcul des raretés,
          duel, decks, et la liste des jeux du{' '}
          <a href="/guide/hall-of-fame">Hall of Fame, année par année</a>.
        </p>
      </>
    ),
  },
  {
    date: '2026-12-15',
    titre: 'Une page d’accueil qui ouvre un vrai pack',
    texte: (
      <p>
        La page d’accueil distribue désormais cinq cartes du catalogue, tirées avec les vrais taux
        du pack classique. En fin de saison, les jetons restants seront convertis en éclats, sans
        limite : 10 jetons donnent 10 éclats.
      </p>
    ),
  },
  {
    date: '2026-12-06',
    titre: 'Plus de place pour recycler',
    texte: (
      <p>
        Le plafond de recyclage passe de 700 à 1 200 éclats par semaine. Le jeu s’installe aussi sur
        l’écran d’accueil d’un téléphone ou d’un ordinateur, avec le bouton « Installer l’appli ».
      </p>
    ),
  },
  {
    date: '2026-12-05',
    titre: 'Des packs qui s’ouvrent plus vite',
    texte: (
      <p>
        Les pages se chargent à la demande et l’ouverture de plusieurs packs à la suite est
        nettement plus fluide. Le recyclage de nombreux doublons en une fois, qui échouait avec
        certaines cartes de combat, est corrigé.
      </p>
    ),
  },
  {
    date: '2026-11-27',
    titre: 'Les grands jeux récents arrivent sans attendre',
    texte: (
      <p>
        Un jeu tout juste sorti patiente normalement six mois avant d’entrer dans les packs. S’il a
        déjà 100 notes et une moyenne d’au moins 85 sur 100, il entre maintenant tout de suite, avec
        sa vraie rareté. Le détail est dans <a href="/guide/raretes">Les six raretés</a>.
      </p>
    ),
  },
  {
    date: '2026-11-01',
    titre: 'Nouveau duel, forge et liste de souhaits',
    texte: (
      <>
        <p>
          Le duel est refait autour de trois postures, attaque, parade et charge, qui se battent en
          triangle. Les parties se gagnent en cinq KO. Les règles sont dans{' '}
          <a href="/guide/duel">Le duel, expliqué coup par coup</a>.
        </p>
        <ul>
          <li>La forge a sa page, et fabrique aussi des cartes jamais tirées.</li>
          <li>Les cartes de ta liste de souhaits sortent une fois et demie plus souvent.</li>
          <li>La boutique change chaque semaine, avec trois packs en promotion chaque jour.</li>
          <li>Une série de connexion récompense les jours de suite, avec un oubli pardonné.</li>
        </ul>
      </>
    ),
  },
  {
    date: '2026-10-25',
    titre: 'Pix, les quêtes et 48 succès',
    texte: (
      <p>
        Pix, la mascotte, présente le jeu aux nouveaux et répond aux questions. Les quêtes de saison
        arrivent, avec 48 succès à débloquer, dont quelques-uns secrets.
      </p>
    ),
  },
  {
    date: '2026-10-18',
    titre: 'Clans, échanges et descriptions en français',
    texte: (
      <p>
        On peut rejoindre un clan, suivre ses amis et échanger ses doublons. Les descriptions des
        jeux commencent à être traduites en français, en partant des plus connus.
      </p>
    ),
  },
  {
    date: '2026-10-15',
    titre: 'Press Start, la saison d’essai',
    texte: (
      <p>
        La bêta reçoit sa première saison, Press Start, pour roder l’album, le passe et les packs de
        saison. Le calcul des raretés est entièrement revu : chaque jeu est comparé à ceux de son
        année.
      </p>
    ),
  },
];

export const nouveautes: SitePage = {
  path: '/nouveautes',
  title: 'Nouveautés de Pixpedia : mises à jour et changements',
  heading: 'Nouveautés',
  description:
    'Le journal des mises à jour de Pixpedia : nouvelles règles, saisons, équilibrages et corrections, par date.',
  intro: 'Ce qui a changé dans le jeu, mise à jour par mise à jour, depuis la bêta.',
  updated: NOUVEAUTES[0]!.date,
  body: () => (
    <>
      {NOUVEAUTES.map((n) => (
        <section key={n.date}>
          <h2>{n.titre}</h2>
          <p className="muted">
            <time dateTime={n.date}>{dateFr(n.date)}</time>
          </p>
          {n.texte}
        </section>
      ))}
      <p>
        Une idée ou un bug ? Dis-le sur <a href="https://discord.gg/kHtBhd982v">notre Discord</a> :
        plusieurs de ces nouveautés viennent de joueurs.
      </p>
    </>
  ),
};
