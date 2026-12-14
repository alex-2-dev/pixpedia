import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { agoLabel, landingLinks } from '@pixpedia/shared';
import { Logo } from '../brand/Logo';
import { Classeur } from './Classeur';
import { get } from './data';
import { Raretes } from './Raretes';
import { Saison } from './Saison';
import './fonts.css';
import './tokens.css';
import './landing.css';

/**
 * Page d'accueil de pixpedia.fr, direction « Le Classeur » (docs/design/landing-classeur.md) :
 * vraies cartes du catalogue public, compte à rebours de la S1 et derniers Hall of Fame tirés
 * (sans pseudo). Aucune écriture : les liens mènent à play. (pré-inscription, jeu) ou à la bêta.
 */

const DISCORD = 'https://discord.gg/kHtBhd982v';
const PLAY = 'https://play.pixpedia.fr/';

interface Stats {
  count: number;
  openedAt: string | null;
}
interface Drop {
  id: number;
  cardId: number;
  name: string;
  createdAt: string;
}

/** Derniers Hall of Fame tirés par les joueurs (le jeu et l'heure, jamais le pseudo). */
function Inventaire() {
  const [drops, setDrops] = useState<Drop[] | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const load = () =>
      get<{ drops: Drop[] }>('/drops/hof?limit=6').then(
        (r) => {
          setDrops(r.drops);
          setNow(new Date());
        },
        () => setDrops([]),
      );
    void load();
    const id = setInterval(() => void load(), 60_000);
    return () => clearInterval(id);
  }, []);
  if (!drops?.length) return null;
  return (
    <section className="inventaire" aria-labelledby="inventaire-titre">
      <div className="cadre">
        <div className="inventaire__feuille">
          <h2 id="inventaire-titre" className="titre-section">
            <span className="dymo dymo--noir">Derniers Hall of Fame tirés</span>
          </h2>
          <ul className="inventaire__liste">
            {drops.map((d) => (
              <li key={d.id}>
                <span className="main inventaire__jeu">{d.name}</span>
                <time className="main" dateTime={d.createdAt}>
                  {agoLabel(d.createdAt, now)}
                </time>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

const QUESTIONS: [string, string][] = [
  [
    'C’est gratuit ?',
    'Oui. Le jeu est gratuit, et aucune carte ni aucun pack ne s’achète avec de l’argent.',
  ],
  [
    'Les jeux sont-ils vrais ?',
    'Oui, chaque carte correspond à un jeu réel. Les fiches viennent de la base IGDB.',
  ],
  [
    'Sur quoi on joue ?',
    'Dans le navigateur, sur téléphone comme sur ordinateur. Tu peux aussi l’ajouter à ton écran d’accueil comme une appli.',
  ],
  [
    'Comment entrer dans le jeu ?',
    'Pendant la bêta, l’inscription se fait sur invitation. Pré-inscris-toi pour réserver ton pseudo et recevoir la tienne.',
  ],
];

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
  const links = landingLinks(stats?.openedAt ?? null, new Date());
  const primaryLabel = links.launched ? 'Jouer' : 'Me pré-inscrire à la saison 1';
  const totalLabel = total ? total.toLocaleString('fr-FR') : 'près de 200 000';

  return (
    <div className="couverture">
      <header className="haut">
        <a href="/" className="haut__logo" aria-label="Pixpedia, accueil">
          <Logo size={2} />
        </a>
        <nav className="onglets" aria-label="Sections">
          <a href="#saison">Saison 1</a>
          <a href="#questions">Questions</a>
          <a href={DISCORD} rel="noopener">
            Discord
          </a>
        </nav>
        <a className="dymo dymo--noir haut__connexion" href={links.login}>
          Se connecter
        </a>
      </header>

      <main>
        <Classeur
          totalLabel={totalLabel}
          primary={links.primary}
          primaryLabel={primaryLabel}
          beta={links.beta}
        />

        <Raretes />

        <section className="regles" aria-labelledby="regles-titre">
          <div className="cadre">
            <article className="seyes">
              <h2 id="regles-titre" className="titre-section">
                <span className="dymo">Comment on joue</span>
              </h2>
              <section className="note">
                <h3>Des packs gratuits toute la journée</h3>
                <p>
                  Ton stock de packs se recharge tout seul. Chaque ouverture se révèle carte par
                  carte, et les plus rares ont droit à leur entrée.
                </p>
              </section>
              <section className="note">
                <h3>Des sets à compléter</h3>
                <p>
                  Plateformes, décennies, franchises, studios : chaque set rassemble des jeux qui
                  vont ensemble. Chaque saison ajoute son propre album.
                </p>
              </section>
              <section className="note">
                <h3>Échanges et duels</h3>
                <p>
                  Échange tes doublons et affronte tes amis. Les stats de chaque carte viennent du
                  jeu lui-même : sa note, sa popularité, sa durée de vie.
                </p>
              </section>
            </article>
          </div>
        </section>

        <Saison
          openedAt={stats?.openedAt ?? null}
          count={stats?.count ?? null}
          primary={links.primary}
          primaryLabel={primaryLabel}
        />

        <Inventaire />

        <section className="questions" id="questions" aria-labelledby="questions-titre">
          <div className="cadre">
            <h2 id="questions-titre" className="titre-section">
              <span className="dymo">Questions</span>
            </h2>
            <div className="poche">
              {QUESTIONS.map(([q, r]) => (
                <details key={q} className="fiche">
                  <summary>{q}</summary>
                  <p>{r}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="bas">
        <Logo size={1} />
        <p>Un jeu du studio Alex². Projet non officiel, sans lien avec les éditeurs.</p>
        <nav aria-label="Informations">
          <a href={`${PLAY}mentions-legales`}>Mentions légales</a>
          <a href={`${PLAY}confidentialite`}>Confidentialité</a>
          <a href={`${PLAY}cgu`}>CGU</a>
          <a href={DISCORD} rel="noopener">
            Discord
          </a>
        </nav>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('landing') as HTMLElement).render(
  <StrictMode>
    <Landing />
  </StrictMode>,
);
