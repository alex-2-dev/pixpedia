import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { landingLinks } from '@pixpedia/shared';
import { Logo } from '../brand/Logo';
import { get } from './data';
import { Table } from './Table';
import './fonts.css';
import './tokens.css';
import './landing.css';

/**
 * Page d'accueil de pixpedia.fr, direction « La table d'ouverture » (docs/design/landing-table.md).
 * Les cartes sont le spectacle : vraies cartes du catalogue public, tirées avec les vrais taux.
 * Aucune écriture : les liens mènent à play. (pré-inscription, puis jeu) ou à la bêta.
 */

const DISCORD = 'https://discord.gg/kHtBhd982v';

interface Stats {
  count: number;
  openedAt: string | null;
}

/** « dimanche 20 décembre à 19 h », heure de Paris. */
function launchLabel(iso: string) {
  const d = new Date(iso);
  const jour = d.toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const heure = d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: 'numeric' });
  return `${jour} à ${heure}`;
}

function Landing() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    get<Stats>('/preregistration/stats').then(setStats, () => undefined);
    get<{ total: number }>('/catalogue?pageSize=1').then(
      (r) => setTotal(r.total),
      () => undefined,
    );
  }, []);
  const openedAt = stats?.openedAt ?? null;
  const links = landingLinks(openedAt, new Date());
  // [À COMPLÉTER] après le lancement : inscription ouverte à tous ou sur invitation ? (libellé du bouton)
  const primaryLabel = links.launched ? 'Jouer' : 'Me pré-inscrire';
  const totalLabel = total ? total.toLocaleString('fr-FR') : 'près de 200 000';

  return (
    <div className="page">
      <header className="entete">
        <div className="grille entete__barre">
          <a href="/" className="entete__logo" aria-label="Pixpedia, accueil">
            <Logo size={2} label="Pixpedia" />
          </a>
          <nav className="entete__liens" aria-label="Sections">
            <a href="#raretes">Raretés</a>
            <a href="#saison">Saison 1</a>
            <a href={DISCORD} rel="noopener">
              Discord
            </a>
          </nav>
          <a className="entete__connexion" href={links.login}>
            Se connecter
          </a>
          <a className="bouton bouton--petit entete__jouer" href={links.primary}>
            {primaryLabel}
          </a>
        </div>
      </header>

      <main>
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
              <p className="hero__date">La saison 1 commence {launchLabel(openedAt)}.</p>
            )}
          </div>
          <div className="hero__table">
            <Table />
          </div>
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById('landing') as HTMLElement).render(
  <StrictMode>
    <Landing />
  </StrictMode>,
);
