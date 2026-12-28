import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { formatRemaining, remainingMs, sortPackSlots, type PackSlot } from '@pixpedia/shared';
import { PackArt } from '../features/pack-opening/PackStack';
import { useSession } from '../session';
import { useReducedMotionPref } from '../useReducedMotion';
import { HomePack } from './HomePack';
import { batchOf, packInfo } from './packInfo';

/** Pack ouvert en dernier dans cet onglet : au retour sur l'accueil, on reste sur lui. */
const LAST_KEY = 'pixpedia:last-pack';
export const rememberPack = (key: string) => {
  try {
    sessionStorage.setItem(LAST_KEY, key);
  } catch {
    // Stockage refusé : on revient sur le premier pack ouvrable.
  }
};
const lastPack = () => {
  try {
    return sessionStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};

/** Temps restant avant `at`, à l'heure du serveur ; seul ce texte se redessine chaque seconde. */
function Countdown({ at, testId }: { at: string; testId?: string }) {
  const { clockOffset } = useSession();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = remainingMs(at, now, clockOffset);
  return (
    <span className="px-label" data-testid={testId}>
      {left > 0 ? formatRemaining(left) : 'Arrivée…'}
    </span>
  );
}

const Arrow = ({ back }: { back?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 8 8" aria-hidden="true" shapeRendering="crispEdges">
    <path
      d="M2 0h2v1h1v1h1v1h1v2H6v1H5v1H4v1H2V7h1V6h1V5h1V3H4V2H3V1H2z"
      fill="currentColor"
      transform={back ? 'translate(8 0) scale(-1 1)' : undefined}
    />
  </svg>
);

interface Slide {
  key: string;
  code: string;
  name: string;
  body: (current: boolean, near: boolean) => ReactNode;
}

/**
 * Tous les packs en jeu (28/12), depuis les données du serveur : packs ouvrables d'abord, les
 * autres grisés avec le délai ou la façon de les obtenir, puis les packs thématiques de la
 * boutique. Défilement natif (CSS scroll-snap) : un glissement n'est jamais un clic, et toucher
 * un pack voisin ne fait que l'amener au centre. L'ordre est fixé à l'arrivée sur la page : un
 * pack qui se remplit ne bouge pas sous le doigt.
 */
export function PackCarousel({
  slots,
  max,
  disabled,
  opening,
  pulse,
  multi,
  onOpen,
}: {
  slots: PackSlot[];
  /** Stock maximum du pack standard. */
  max: number;
  /** Ouverture en cours : tous les boutons sont désactivés. */
  disabled: boolean;
  /** Clé du pack en train de s'ouvrir. */
  opening: string | null;
  /** Change à chaque arrivée d'un pack standard. */
  pulse: number;
  /** « Ouvrir 5 » et « Ouvrir 10 » (lot FEATURE_SHOP_MULTI). */
  multi: boolean;
  onOpen: (slot: PackSlot, count: number) => void;
}) {
  const reduced = useReducedMotionPref();
  const [order] = useState(() => sortPackSlots(slots).map((s) => s.key));
  const [start] = useState(lastPack);
  const track = useRef<HTMLDivElement>(null);

  const rank = (s: PackSlot) => (order.includes(s.key) ? order.indexOf(s.key) : order.length);
  const slides: Slide[] = [...slots]
    .sort((a, b) => rank(a) - rank(b))
    .map((slot) => ({
      key: slot.key,
      code: slot.code,
      name: packInfo(slot).name,
      body: (current, near) => (
        <PackSlide
          slot={slot}
          max={max}
          current={current}
          near={near}
          disabled={disabled}
          busy={opening === slot.key}
          pulse={pulse}
          multi={multi}
          onOpen={(n) => onOpen(slot, n)}
        />
      ),
    }));
  slides.push({
    key: 'shop',
    code: 'shop',
    name: 'Packs thématiques',
    body: (_, near) => <ShopSlide near={near} />,
  });

  const last = slides.length - 1;
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      slides.findIndex((s) => s.key === start),
    ),
  );
  const current = Math.min(index, last);

  /** Distance entre deux packs, mesurée (largeur et espace viennent du CSS). */
  const step = () => {
    const [a, b] = (track.current?.children ?? []) as unknown as HTMLElement[];
    return a && b ? b.offsetLeft - a.offsetLeft : 0;
  };
  const go = (to: number) => {
    const i = Math.max(0, Math.min(last, to));
    // Au bout, la flèche se désactive : si elle a le focus, il passe au carousel (clavier).
    if ((i === 0 || i === last) && document.activeElement?.closest('.pack-carousel__arrow'))
      track.current?.focus({ preventScroll: true });
    track.current?.scrollTo({ left: i * step(), behavior: reduced ? 'auto' : 'smooth' });
  };

  // Retour d'une ouverture : placé sur ce pack avant le premier affichage, une seule fois.
  useLayoutEffect(() => {
    if (track.current) track.current.scrollLeft = index * step();
    try {
      sessionStorage.removeItem(LAST_KEY);
    } catch {
      // Stockage refusé : rien à oublier.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: last }[e.key];
    if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    go(to);
  };

  return (
    <section
      className="pack-carousel"
      aria-roledescription="carrousel"
      aria-label="Tes packs"
      data-testid="pack-carousel"
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        className="pack-carousel__arrow is-prev"
        aria-label="Pack précédent"
        disabled={current === 0}
        onClick={() => go(current - 1)}
      >
        <Arrow back />
      </button>
      <div
        ref={track}
        className="pack-carousel__track"
        role="group"
        aria-label="Packs, flèches gauche et droite pour les parcourir"
        tabIndex={0}
        onScroll={(e) => {
          const s = step();
          if (s) setIndex(Math.max(0, Math.min(last, Math.round(e.currentTarget.scrollLeft / s))));
        }}
      >
        {slides.map((s, i) => (
          <div
            key={s.key}
            className={`pack-slide${i === current ? ' is-current' : ''}`}
            role="group"
            aria-roledescription="diapositive"
            aria-label={`${i + 1} sur ${slides.length} : ${s.name}`}
            data-code={s.code}
            data-testid={`pack-slide-${s.key}`}
            // Toucher un pack voisin l'amène au centre, sans l'ouvrir (clavier : `detail` = 0).
            onClickCapture={(e) => {
              if (i === current || e.detail === 0) return;
              e.preventDefault();
              e.stopPropagation();
              go(i);
            }}
          >
            {s.body(i === current, Math.abs(i - current) <= 2)}
          </div>
        ))}
      </div>
      <button
        type="button"
        className="pack-carousel__arrow is-next"
        aria-label="Pack suivant"
        disabled={current === last}
        onClick={() => go(current + 1)}
      >
        <Arrow />
      </button>
      <div className="pack-carousel__dots" aria-hidden="true">
        {slides.map((s, i) => (
          <span key={s.key} className={i === current ? 'is-current' : undefined} />
        ))}
      </div>
      <p className="sr-only" role="status">
        Pack {current + 1} sur {slides.length} : {slides[current]?.name}
      </p>
    </section>
  );
}

function PackSlide({
  slot,
  max,
  current,
  near,
  disabled,
  busy,
  pulse,
  multi,
  onOpen,
}: {
  slot: PackSlot;
  max: number;
  current: boolean;
  near: boolean;
  disabled: boolean;
  busy: boolean;
  pulse: number;
  multi: boolean;
  onOpen: (count: number) => void;
}) {
  const { name, detail, how, to } = packInfo(slot);
  const standard = slot.code === 'standard';
  const { count } = slot;
  const batch = batchOf(slot);
  const blocked = disabled || slot.packTypeId === null;
  // Le nom du pack suit l'action, sauf pour le pack standard (libellés déjà connus).
  const label = (action: string) => (standard ? action : `${action} : ${name}`);
  return (
    <>
      {near ? (
        <HomePack
          count={count}
          active={current}
          disabled={blocked || count === 0}
          label={
            count === 0
              ? label('Plus de pack')
              : label(batch > 1 ? `Ouvrir les ${batch} packs` : 'Ouvrir le pack')
          }
          testId={standard ? 'home-pack' : `home-pack-${slot.key}`}
          target={standard}
          onOpen={() => onOpen(batch)}
        >
          <PackArt
            label={(standard ? 'Pack standard · 5 cartes' : name).toUpperCase()}
            season={slot.season}
            combat={slot.code === 'combat'}
            vip={slot.code === 'subscriber'}
          />
        </HomePack>
      ) : (
        <div className="home-pack" />
      )}
      <p className="px-label pack-slide__name">{name}</p>
      <p className="stock">
        <strong
          key={standard ? pulse : undefined}
          className={standard && pulse ? 'stock-pulse' : undefined}
          data-testid={standard ? 'stock' : undefined}
        >
          {count}
        </strong>{' '}
        {standard ? `/ ${max} packs` : `pack${count > 1 ? 's' : ''}`}
      </p>
      {count > 0 ? (
        <>
          {detail && <p className="muted small">{detail}</p>}
          {standard && <NextPack at={slot.nextAt} full />}
          <div className="pack-buttons">
            <button
              type="button"
              className="btn"
              disabled={blocked}
              aria-busy={busy}
              aria-label={label(batch > 1 ? 'Ouvrir 1' : 'Ouvrir')}
              onClick={() => onOpen(1)}
            >
              {batch > 1 ? 'Ouvrir 1' : 'Ouvrir'}
            </button>
            {/* Retour #13 : 5 ou 10 d'un coup, ou tout le stock. */}
            {standard &&
              multi &&
              [5, 10]
                .filter((n) => n < count)
                .map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="btn btn-ghost"
                    disabled={blocked}
                    onClick={() => onOpen(n)}
                    data-testid={`open-${n}`}
                  >
                    Ouvrir {n}
                  </button>
                ))}
            {batch > 1 && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={blocked}
                aria-label={label(`Tout ouvrir (${batch})`)}
                onClick={() => onOpen(batch)}
              >
                {batch < count ? `Ouvrir ${batch}` : `Tout ouvrir (${batch})`}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          {slot.nextAt || standard ? (
            <NextPack at={slot.nextAt} full={standard} />
          ) : (
            <p className="muted small">{how ?? 'Plus de pack à venir'}</p>
          )}
          <div className="pack-buttons">
            <button type="button" className="btn" disabled aria-label={label('Ouvrir')}>
              Ouvrir
            </button>
            {to && (
              <Link className="btn btn-ghost" to={to} aria-label={`En savoir plus : ${name}`}>
                En savoir plus
              </Link>
            )}
          </div>
        </>
      )}
    </>
  );
}

function NextPack({ at, full }: { at: string | null; full: boolean }) {
  if (!at) return full ? <p className="muted small">Stock plein</p> : null;
  return (
    <p className="muted small">
      Prochain pack dans <Countdown at={at} testId={full ? 'next-pack' : undefined} />
    </p>
  );
}

/** Dernière carte : les packs par franchise, genre, époque… s'achètent en éclats à la boutique. */
function ShopSlide({ near }: { near: boolean }) {
  return (
    <>
      {near ? (
        <div className="home-pack">
          <div className="home-pack-layer">
            <PackArt label="FRANCHISES · GENRES · ÉPOQUES" />
          </div>
        </div>
      ) : (
        <div className="home-pack" />
      )}
      <p className="px-label pack-slide__name">Packs thématiques</p>
      <p className="muted small">Franchises, genres, plateformes, époques : à acheter en éclats.</p>
      <div className="pack-buttons">
        <Link to="/boutique" className="btn">
          Choisir un pack
        </Link>
      </div>
    </>
  );
}

/** Même hauteur que le carousel : rien ne bouge à l'arrivée des packs. */
export function PackCarouselSkeleton() {
  return (
    <div
      className="pack-carousel pack-carousel--loading"
      role="status"
      aria-label="Chargement des packs"
    >
      <div className="home-pack" />
    </div>
  );
}
