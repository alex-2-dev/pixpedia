import { useCallback, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  PIX_GUIDE_STEPS,
  discoveryMission,
  guidePending,
  parisDayKey,
  parisDaysBetween,
} from '@pixpedia/shared';
import { BookMark } from '../card/pixel';
import { useFeature } from '../flags';
import { useSession } from '../session';
import { Pix } from './Pix';
import { PixBubble } from './PixBubble';
import { findTarget, PixSpotlight } from './PixSpotlight';
import { t } from './i18n';
import type { PixKey } from './messages.fr';
import { introCookie, usePixPrefs } from './usePixPrefs';
import { useMyPix } from './useMyPix';

/** Écrans où Pix ne parle jamais : ouverture de pack, duel (le tutoriel a ses bulles), rendus. */
export const pixQuiet = (path: string) =>
  path.startsWith('/ouverture') ||
  path.startsWith('/combat/duel') ||
  path.startsWith('/rendu') ||
  path.startsWith('/dev') ||
  path.startsWith('/galerie');

const INTRO: PixKey[] = ['pix.intro.1', 'pix.intro.2', 'pix.intro.3', 'pix.intro.4'];

/** Présentation en 4 bulles ; Pix sort d'un livre ouvert (1 s). */
function Intro({ guest, onDone }: { guest: boolean; onDone: (signup: boolean) => void }) {
  const [i, setI] = useState(0);
  const last = i === INTRO.length - 1;
  return (
    <div
      className="pix-intro-backdrop"
      data-testid="pix-intro"
      role="dialog"
      aria-label="Pix présente Pixpedia"
    >
      <div className="pix-intro">
        <div className="pix-intro-stage" aria-hidden="true">
          <span className="pix-intro-book">
            <BookMark size={52} />
          </span>
          <span className="pix-intro-pix">
            <Pix mood={i === 0 ? 'happy' : last ? 'wink' : 'neutral'} size={5} talking />
          </span>
        </div>
        <PixBubble
          key={i}
          text={t(INTRO[i]!)}
          mood={i === 0 ? 'happy' : last ? 'wink' : 'neutral'}
          size={3}
          showPix={false}
          onNext={last && guest ? undefined : () => (last ? onDone(false) : setI(i + 1))}
          onSkip={() => onDone(false)}
          extra={
            guest && (
              <Link
                to="/inscription"
                className="btn btn-small"
                onClick={() => onDone(true)}
                data-testid="pix-intro-signup"
              >
                {t('pix.signup')}
              </Link>
            )
          }
        />
      </div>
    </div>
  );
}

const GUIDE_TEXT: Record<(typeof PIX_GUIDE_STEPS)[number], PixKey> = {
  pack: 'pix.guide.pack',
  codex: 'pix.guide.codex',
  season: 'pix.guide.season',
};
const GUIDE_TARGET: Record<(typeof PIX_GUIDE_STEPS)[number], string> = {
  pack: 'pack',
  codex: 'codex',
  season: 'saison',
};

/**
 * Pix qui parle tout seul (décision du 25/10) : une seule bulle à la fois, par priorité
 * présentation > premiers pas > nouveauté du jour (7 premiers jours). Jamais pendant une
 * ouverture de pack ou un duel, jamais en « Pix discret ».
 */
export function PixDirector() {
  const { me } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { prefs, update } = usePixPrefs();
  const seasons = useFeature('FEATURE_SEASONS');
  const [guestDone, setGuestDone] = useState(() => introCookie.seen());
  const [hidden, setHidden] = useState(false);
  const mine = useMyPix();

  const finishIntro = useCallback(
    (signup: boolean) => {
      introCookie.set();
      setGuestDone(true);
      if (me) void update({ introSeen: true, replay: undefined, guide: 0 });
      if (signup) navigate('/inscription');
    },
    [me, update, navigate],
  );

  if (me === undefined || hidden || pixQuiet(pathname) || prefs.discreet) return null;

  // 1. Présentation : première visite hors connexion, ou rejouée depuis les Paramètres.
  if (!me && pathname === '/' && !guestDone) return <Intro guest onDone={finishIntro} />;
  if (me && prefs.replay && pathname === '/') return <Intro guest={false} onDone={finishIntro} />;
  if (!me) return null;

  // 2. Premiers pas : pack, classeur, saison (étape sautée si sa cible n'existe pas).
  if (guidePending(prefs)) {
    let step = prefs.guide!;
    if (PIX_GUIDE_STEPS[step] === 'season' && !seasons) step++;
    const name = PIX_GUIDE_STEPS[step];
    if (!name) {
      void update({ guide: PIX_GUIDE_STEPS.length });
      return null;
    }
    if (name === 'pack' && pathname !== '/') return null;
    const next = () => update({ guide: step + 1 });
    return (
      <>
        <PixSpotlight target={GUIDE_TARGET[name]} onClick={() => void next()} />
        <div className="pix-dock" data-testid={`pix-guide-${name}`}>
          <PixBubble
            key={name}
            text={t(GUIDE_TEXT[name])}
            mood={name === 'season' ? 'happy' : 'neutral'}
            outfit={mine.outfit}
            size={3}
            onNext={() => {
              if (name !== 'pack' && findTarget(GUIDE_TARGET[name])) {
                findTarget(GUIDE_TARGET[name])!.click();
              }
              void next();
            }}
            nextLabel={name === 'pack' ? undefined : 'Y aller'}
            onSkip={() => void update({ guide: PIX_GUIDE_STEPS.length })}
          />
        </div>
      </>
    );
  }

  // 3. Les 7 premiers jours : la nouveauté du jour (mission découverte), une fois par jour.
  if (pathname === '/' && me.createdAt) {
    const now = new Date(me.serverTime);
    const day = parisDaysBetween(new Date(me.createdAt), now);
    const mission = discoveryMission(day);
    const today = parisDayKey(now);
    if (mission && prefs.dayShown !== today) {
      return (
        <div className="pix-dock" data-testid="pix-day">
          <PixBubble
            text={t(`pix.day.${mission.code}` as PixKey, { jour: day + 1 })}
            mood="wink"
            outfit={mine.outfit}
            size={3}
            onNext={() => void update({ dayShown: today })}
            nextLabel="Compris !"
            onSkip={() => {
              setHidden(true);
              void update({ dayShown: today });
            }}
          />
        </div>
      );
    }
  }
  return null;
}
