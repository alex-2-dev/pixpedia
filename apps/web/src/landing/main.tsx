import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  agoLabel,
  countdownParts,
  landingLinks,
  RARITIES,
  RARITY_KEYS,
  type CardView,
} from '@pixpedia/shared';
import { Card } from '../card/Card';
import { toCardData } from '../card/adapt';
import { Logo } from '../brand/Logo';
import './landing.css';

/**
 * Page d'accueil de pixpedia.fr (12/12) : présente le jeu avec de vraies cartes du catalogue
 * public, le compte à rebours de la S1 et les derniers Hall of Fame tirés (sans pseudo).
 * Aucune écriture : les boutons mènent à play. (pré-inscription, jeu) ou à la bêta.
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

const get = <T,>(path: string) =>
  fetch(`/api${path}`, { credentials: 'omit' }).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<T>;
  });

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Largeur des cartes de l'éventail selon l'écran. */
function useFanWidth() {
  const pick = () => (window.innerWidth < 560 ? 118 : window.innerWidth < 960 ? 150 : 188);
  const [w, setW] = useState(pick);
  useEffect(() => {
    const on = () => setW(pick());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

/** Cinq vrais Hall of Fame, page tirée au hasard ; la carte du milieu se retourne une fois. */
function CardFan() {
  const [cards, setCards] = useState<CardView[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  const width = useFanWidth();
  useEffect(() => {
    get<{ total: number }>('/catalogue?rarity=hof&pageSize=1')
      .then(({ total }) => {
        const pages = Math.max(1, Math.floor(total / 5));
        const page = 1 + Math.floor(Math.random() * pages);
        return get<{ cards: CardView[] }>(`/catalogue?rarity=hof&pageSize=5&page=${page}`);
      })
      .then((r) => setCards(r.cards.slice(0, 5)))
      .catch(() => setCards([]));
  }, []);
  useEffect(() => {
    if (!cards?.length) return;
    const t = setTimeout(() => setRevealed(true), reduced() ? 0 : 900);
    return () => clearTimeout(t);
  }, [cards]);
  if (!cards) return <div className="fan fan--loading" aria-hidden="true" />;
  if (!cards.length) return null;
  const mid = Math.floor(cards.length / 2);
  return (
    <div
      className="fan"
      style={{ ['--fan-w' as string]: `${width}px` }}
      aria-label={`Cartes Hall of Fame : ${cards.map((c) => c.name).join(', ')}`}
      role="img"
    >
      {cards.map((c, i) => (
        <div
          key={c.cardId}
          className="fan__slot"
          style={{ ['--i' as string]: i - mid, ['--a' as string]: Math.abs(i - mid) }}
        >
          <Card
            data={toCardData({ ...c, discovered: true })}
            width={width}
            tilt={i === mid}
            flipped={i === mid ? !revealed : false}
            onActivate={() => undefined}
          />
        </div>
      ))}
    </div>
  );
}

/** Compte à rebours de la S1 (heure de l'appareil, suffisante pour une vitrine). */
function Countdown({ openedAt }: { openedAt: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const p = countdownParts(openedAt, now);
  if (p.done) return <p className="season__open">La saison 1 a commencé.</p>;
  const units: [string, number][] = [
    ['jours', p.days],
    ['heures', p.hours],
    ['minutes', p.minutes],
    ['secondes', p.seconds],
  ];
  return (
    <ol className="countdown" role="timer" aria-label="Temps avant la saison 1">
      {units.map(([label, v]) => (
        <li key={label}>
          <strong>{String(v).padStart(2, '0')}</strong>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** Derniers Hall of Fame tirés par les joueurs (le jeu et l'heure, jamais le pseudo). */
function LiveDrops() {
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
    <section className="live" aria-labelledby="live-title">
      <div className="wrap">
        <h2 id="live-title">Derniers Hall of Fame tirés</h2>
        <ul className="live__list">
          {drops.map((d) => (
            <li key={d.id}>
              <span className="live__name">{d.name}</span>
              <time dateTime={d.createdAt}>{agoLabel(d.createdAt, now)}</time>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const FACTIONS = [
  { name: 'Nintendo', color: '#e60012' },
  { name: 'PlayStation', color: '#0070d1' },
  { name: 'Xbox', color: '#107c10' },
  { name: 'Sega', color: '#1b3f8b' },
  { name: 'PC', color: '#9b5de5' },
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
  const launchDay = stats?.openedAt
    ? new Date(stats.openedAt).toLocaleString('fr-FR', {
        timeZone: 'Europe/Paris',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: 'numeric',
      })
    : null;
  const totalLabel = total ? total.toLocaleString('fr-FR') : 'près de 200 000';

  return (
    <>
      <header className="top">
        <div className="wrap top__inner">
          <a href="/" className="top__logo" aria-label="Pixpedia, accueil">
            <Logo size={2} />
          </a>
          <nav className="top__nav" aria-label="Sections">
            <a href="#saison">Saison 1</a>
            <a href="#questions">Questions</a>
            <a href={DISCORD} rel="noopener">
              Discord
            </a>
          </nav>
          <a className="btn btn--ghost" href={links.login}>
            Se connecter
          </a>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="wrap hero__inner">
            <div className="hero__text">
              <h1>Chaque carte est un vrai jeu vidéo.</h1>
              <p className="hero__lead">
                Ouvre des packs gratuits, découvre {totalLabel} jeux de l’arcade aux sorties de
                l’année, et complète ta collection. Plus un jeu est connu et bien noté, plus sa
                carte est rare.
              </p>
              <div className="hero__cta">
                <a className="btn btn--primary" href={links.primary}>
                  {primaryLabel}
                </a>
                <a className="btn btn--ghost" href={links.login}>
                  Se connecter
                </a>
              </div>
              {links.beta && (
                <p className="hero__note">
                  Déjà dans la bêta ? Ta collection t’attend sur{' '}
                  <a href={links.beta}>beta.pixpedia.fr</a>.
                </p>
              )}
            </div>
            <CardFan />
          </div>
        </section>

        <section className="ladder" aria-labelledby="ladder-title">
          <div className="wrap">
            <h2 id="ladder-title">Six raretés, de Starter à Hall of Fame</h2>
            <p className="section__lead">
              La rareté d’une carte dépend de la note du jeu et de sa notoriété, comparées aux
              autres jeux de la même année. Les grands classiques finissent tout en haut.
            </p>
            <ol className="ladder__steps">
              {RARITY_KEYS.map((r) => (
                <li
                  key={r}
                  className={`ladder__step ladder__step--${r}`}
                  style={{ ['--r' as string]: RARITIES[r].color ?? undefined }}
                >
                  {RARITIES[r].label}
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="how" aria-labelledby="how-title">
          <div className="wrap">
            <h2 id="how-title">Comment on joue</h2>
            <div className="how__grid">
              <article>
                <h3>Des packs gratuits toute la journée</h3>
                <p>
                  Ton stock de packs se recharge tout seul. Chaque ouverture se révèle carte par
                  carte, et les plus rares ont droit à leur entrée.
                </p>
              </article>
              <article>
                <h3>Des sets à compléter</h3>
                <p>
                  Plateformes, décennies, franchises, studios : chaque set rassemble des jeux qui
                  vont ensemble. Chaque saison ajoute son propre album.
                </p>
              </article>
              <article>
                <h3>Échanges et duels</h3>
                <p>
                  Échange tes doublons et affronte tes amis. Les stats de chaque carte viennent du
                  jeu lui-même : sa note, sa popularité, sa durée de vie.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="season" id="saison" aria-labelledby="season-title">
          <div className="season__stripe" aria-hidden="true">
            {FACTIONS.map((f) => (
              <span key={f.name} style={{ background: f.color }} />
            ))}
          </div>
          <div className="wrap season__inner">
            <div>
              <h2 id="season-title">Saison 1 : Console Wars</h2>
              <p className="section__lead">
                Choisis ton camp parmi cinq : {FACTIONS.map((f) => f.name).join(', ')}. Chaque carte
                que tu révèles rapporte des points à ton camp, et un album de 500 cartes t’attend
                pour les trois mois de la saison.
              </p>
              {launchDay && <p className="season__date">Début {launchDay}, heure de Paris.</p>}
              <a className="btn btn--primary" href={links.primary}>
                {primaryLabel}
              </a>
              {stats && stats.count > 0 && (
                <p className="season__count">
                  {stats.count.toLocaleString('fr-FR')} pré-inscrit{stats.count > 1 ? 's' : ''}
                </p>
              )}
            </div>
            {stats?.openedAt && <Countdown openedAt={stats.openedAt} />}
          </div>
        </section>

        <LiveDrops />

        <section className="faq" id="questions" aria-labelledby="faq-title">
          <div className="wrap">
            <h2 id="faq-title">Questions</h2>
            <dl className="faq__list">
              <div>
                <dt>C’est gratuit ?</dt>
                <dd>
                  Oui. Le jeu est gratuit, et aucune carte ni aucun pack ne s’achète avec de
                  l’argent.
                </dd>
              </div>
              <div>
                <dt>Les jeux sont-ils vrais ?</dt>
                <dd>
                  Oui, chaque carte correspond à un jeu réel. Les fiches viennent de la base IGDB.
                </dd>
              </div>
              <div>
                <dt>Sur quoi on joue ?</dt>
                <dd>
                  Dans le navigateur, sur téléphone comme sur ordinateur. Tu peux aussi l’ajouter à
                  ton écran d’accueil comme une appli.
                </dd>
              </div>
              <div>
                <dt>Comment entrer dans le jeu ?</dt>
                <dd>
                  Pendant la bêta, l’inscription se fait sur invitation. Pré-inscris-toi pour
                  réserver ton pseudo et recevoir la tienne.
                </dd>
              </div>
            </dl>
          </div>
        </section>
      </main>

      <footer className="foot">
        <div className="wrap foot__inner">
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
        </div>
      </footer>
    </>
  );
}

createRoot(document.getElementById('landing') as HTMLElement).render(
  <StrictMode>
    <Landing />
  </StrictMode>,
);
