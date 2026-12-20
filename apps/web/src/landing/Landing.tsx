import { useEffect, useState } from 'react';
import { CLASSIC_PACK_ODDS, DEFAULT_FINISH_ODDS, landingLinks } from '@pixpedia/shared';
import { Logo } from '../brand/Logo';
import { PARTNERS } from '../pages/partners-data';
import { DISCORD, Pied, PLAY } from '../site/Layout';
import { get, standardPack, type StandardPack } from './data';
import { PixFixe } from './PixFixe';
import { Raretes } from './Raretes';
import { launchLabel, Saison } from './Saison';
import { Table } from './Table';
import { Taux } from './Taux';

/**
 * Page d'accueil de pixpedia.fr, direction « La table d'ouverture » (docs/design/landing-table.md).
 * Les cartes sont le spectacle : vraies cartes du pack standard, tirées avec les vrais taux.
 * Aucune écriture : les liens mènent à play. (pré-inscription, puis jeu) ou à la bêta.
 */

/** Taux du code, affichés avant la réponse de l'API (et lus par les robots sans JavaScript). */
const PACK_DU_CODE: StandardPack = { odds: CLASSIC_PACK_ODDS, finishOdds: DEFAULT_FINISH_ODDS };

interface Stats {
  count: number;
  openedAt: string | null;
}

/** Ce qu'on fait de ses cartes : seulement ce qui est ouvert aux joueurs (flags du 15/12). */
const USAGES: [string, string][] = [
  [
    'Des sets à compléter',
    'Chaque jeu compte dans plusieurs sets à la fois : sa plateforme, sa décennie, son année, son genre, son thème, son studio, son éditeur et sa franchise.',
  ],
  ['Des échanges', 'Propose tes doublons aux autres joueurs contre les cartes qui te manquent.'],
  [
    'Des duels',
    'Monte un deck avec ta collection et affronte l’ordinateur ou d’autres joueurs en partie classée. Les stats d’une carte viennent du jeu : sa note, son nombre de votes, sa durée de vie.',
  ],
  [
    'Des clans',
    'Rejoins un clan pour remplir un codex commun, viser des objectifs à plusieurs et grimper au classement du mois.',
  ],
];

/** Articles du guide mis en avant ; la liste complète est sur /guide. */
const LECTURES: [string, string, string][] = [
  [
    '/guide/packs-et-taux',
    'Packs et taux de tirage',
    'Ce que les pourcentages donnent vraiment sur 1, 10 ou 200 packs.',
  ],
  [
    '/guide/hall-of-fame',
    'Le Hall of Fame, année par année',
    'La liste complète des jeux au sommet de leur année, et ce qu’elle raconte.',
  ],
  [
    '/guide/duel',
    'Le duel, coup par coup',
    'Les trois postures et le calcul des dégâts, avec un exemple chiffré.',
  ],
  ['/guide', 'Tout le guide', 'Débuter, raretés, sets, échanges, decks, saison et lexique.'],
];

export function Landing() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [pack, setPack] = useState<StandardPack | null>(null);
  useEffect(() => {
    get<Stats>('/preregistration/stats').then(setStats, () => undefined);
    get<{ total: number }>('/catalogue?pageSize=1').then(
      (r) => setTotal(r.total),
      () => undefined,
    );
    void standardPack().then(setPack);
  }, []);
  const openedAt = stats?.openedAt ?? null;
  const links = landingLinks(openedAt, new Date());
  // Date encore inconnue (premier rendu, pré-rendu au build) : le jeu est considéré comme ouvert.
  const ouvert = links.launched || !openedAt;
  const primaryLabel = ouvert ? 'Jouer' : 'Me pré-inscrire';
  const login = ouvert ? `${PLAY}connexion` : links.login;
  const totalLabel = total ? total.toLocaleString('fr-FR') : 'près de 200 000';

  return (
    <div className="page">
      <a className="evitement" href="#contenu">
        Aller au contenu
      </a>
      <header className="entete">
        <div className="grille entete__barre">
          <a href="/" className="entete__logo" aria-label="Pixpedia, accueil">
            <Logo size={2} label="Pixpedia" />
          </a>
          <nav className="entete__liens" aria-label="Sections">
            <a href="/guide">Guide</a>
            <a href="#raretes">Raretés</a>
            {openedAt && <a href="#saison">Saison 1</a>}
            <a href={DISCORD} rel="noopener">
              Discord
            </a>
          </nav>
          <a className="entete__connexion" href={login}>
            Se connecter
          </a>
          <a className="bouton bouton--petit entete__jouer" href={links.primary}>
            {primaryLabel}
          </a>
        </div>
      </header>

      <main id="contenu">
        <section className="hero grille" aria-labelledby="titre">
          <div className="hero__texte">
            <h1 id="titre" className="hero__titre">
              Chaque carte est un vrai jeu vidéo.
            </h1>
            <p className="hero__precision">
              Ouvre des packs gratuits et complète ta collection parmi {totalLabel} jeux, de
              l’arcade aux sorties de l’année.
            </p>
            <p className="hero__action">
              <a className="bouton" href={links.primary}>
                {primaryLabel}
              </a>
            </p>
            {!links.launched && openedAt && (
              <p className="hero__date">La saison 1 commence le {launchLabel(openedAt)}.</p>
            )}
          </div>
          <div className="hero__table">
            <Table odds={pack?.odds ?? null} />
          </div>
        </section>

        <Taux pack={pack ?? PACK_DU_CODE} />

        <Raretes />

        <section className="usages grille" id="jeu" aria-labelledby="usages-titre">
          <h2 id="usages-titre" className="titre-section usages__titre">
            Et après l’ouverture
          </h2>
          <ul className="usages__liste">
            {USAGES.map(([titre, texte]) => (
              <li key={titre} className="usage">
                <h3>{titre}</h3>
                <p>{texte}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="partenaires grille" aria-labelledby="partenaires-titre">
          <h2 id="partenaires-titre" className="titre-section partenaires__titre">
            Partenaires officiels
          </h2>
          <ul className="partenaires__liste">
            {PARTNERS.filter((p) => p.category === 'main').map((p) => (
              <li key={p.name} className="partenaire">
                <a href={p.url} rel="noopener" className="partenaire__nom">
                  {p.name}
                </a>
                <p>{p.description}</p>
              </li>
            ))}
          </ul>
          <p className="partenaires__tous">
            <a href={`${PLAY}partenaires`}>Tous nos partenaires</a>
          </p>
        </section>

        {openedAt && <Saison openedAt={openedAt} launched={links.launched} />}

        <section className="usages grille" aria-labelledby="guide-titre">
          <h2 id="guide-titre" className="titre-section usages__titre">
            Comprendre avant de jouer
          </h2>
          <ul className="usages__liste">
            {LECTURES.map(([href, titre, texte]) => (
              <li key={href} className="usage">
                <h3>
                  <a href={href}>{titre}</a>
                </h3>
                <p>{texte}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="final grille" aria-labelledby="final-titre">
          <div className="final__texte">
            <h2 id="final-titre" className="titre-section">
              Ton premier pack t’attend.
            </h2>
            <p className="final__action">
              <a className="bouton" href={links.primary}>
                {primaryLabel}
              </a>
            </p>
          </div>
          <PixFixe mood="happy" message="pix.landing.cta" size={6} />
        </section>
      </main>

      <Pied />
    </div>
  );
}
