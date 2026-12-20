import type { ReactNode } from 'react';
import { Logo } from '../brand/Logo';
import { dateFr } from './format';
import type { SitePage } from './types';

export const DISCORD = 'https://discord.gg/kHtBhd982v';
export const PLAY = 'https://play.pixpedia.fr/';

/** Liens communs au pied de toutes les pages publiques, page d'accueil comprise. */
export const FOOTER_LINKS: [string, string][] = [
  ['/guide', 'Guide du jeu'],
  ['/nouveautes', 'Nouveautés'],
  ['/faq', 'Questions fréquentes'],
  ['/a-propos', 'À propos'],
  ['/contact', 'Contact'],
  [DISCORD, 'Discord'],
  ['/partenaires', 'Partenaires'],
  ['/mentions-legales', 'Mentions légales'],
  ['/cgu', 'CGU'],
  ['/confidentialite', 'Confidentialité'],
];

export function Pied() {
  return (
    <footer className="pied">
      <div className="grille pied__grille">
        <div className="pied__marque">
          <Logo size={2} label="Pixpedia" />
          <p>
            Un jeu indépendant du studio Alex². Données des jeux fournies par{' '}
            <a href="https://www.igdb.com" rel="noopener">
              IGDB
            </a>
            , partenaire officiel. Les noms et jaquettes des jeux appartiennent à leurs éditeurs.
          </p>
        </div>
        <nav className="pied__liens" aria-label="Informations">
          {FOOTER_LINKS.map(([href, label]) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}

export function Layout({
  page,
  next,
  children,
}: {
  page: SitePage;
  next: SitePage[];
  children: ReactNode;
}) {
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
            <a href="/nouveautes">Nouveautés</a>
            <a href="/faq">FAQ</a>
            <a href="/a-propos">À propos</a>
          </nav>
          <a className="entete__connexion" href={`${PLAY}connexion`}>
            Se connecter
          </a>
          <a className="bouton bouton--petit entete__jouer" href={PLAY}>
            Jouer
          </a>
        </div>
      </header>
      <main id="contenu" className="grille lecture">
        <p className="fil">
          <a href="/">Accueil</a>
          {page.article && (
            <>
              {' / '}
              <a href="/guide">Guide</a>
            </>
          )}
        </p>
        {page.heading && <h1>{page.heading}</h1>}
        {page.intro && <p className="chapo">{page.intro}</p>}
        {page.article && (
          <p className="signature">
            Par l’équipe de Pixpedia, mis à jour le{' '}
            <time dateTime={page.updated}>{dateFr(page.updated)}</time>
          </p>
        )}
        <div className="texte">{children}</div>
        {next.length > 0 && (
          <nav aria-labelledby="suite">
            <h2 id="suite">À lire ensuite</h2>
            <Sommaire pages={next} />
          </nav>
        )}
      </main>
      <Pied />
    </div>
  );
}

export function Sommaire({ pages }: { pages: SitePage[] }) {
  return (
    <ul className="sommaire">
      {pages.map((p) => (
        <li key={p.path}>
          <a href={p.path}>{p.heading}</a>
          <p>{p.description}</p>
        </li>
      ))}
    </ul>
  );
}

export function Tableau({
  titre,
  colonnes,
  lignes,
}: {
  titre: string;
  colonnes: string[];
  lignes: ReactNode[][];
}) {
  return (
    <div className="tableau">
      <table>
        <caption>{titre}</caption>
        <thead>
          <tr>
            {colonnes.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={i}>
              {l.map((v, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {v}
                  </th>
                ) : (
                  <td key={j}>{v}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
