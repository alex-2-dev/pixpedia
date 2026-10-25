import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { PixMood } from '@pixpedia/shared';
import { api } from '../api';
import { useMaybeSession } from '../session';
import { useReducedMotionPref } from '../useReducedMotion';
import { Pix } from './Pix';
import { pixQuiet } from './PixDirector';
import { PIX_TIPS, t } from './i18n';

/** Chargement : Pix pensif et une astuce au hasard. */
export function PixLoading({ label }: { label?: string }) {
  const tip = useMemo(() => PIX_TIPS[Math.floor(Math.random() * PIX_TIPS.length)]!, []);
  return (
    <div className="pix-loading" role="status" data-testid="pix-loading">
      <Pix mood="thinking" size={3} />
      <p className="muted small">{label ?? t('pix.loading', { astuce: t(tip) })}</p>
    </div>
  );
}

/** Page introuvable : Pix triste, « partie en Game Over ». */
export function NotFound() {
  return (
    <section className="panel pix-notfound" data-testid="not-found">
      <Pix mood="sad" size={6} />
      <h1>404</h1>
      <p>{t('pix.notfound')}</p>
      <Link to="/" className="btn">
        {t('pix.notfound.home')}
      </Link>
    </section>
  );
}

/** Pix qui passe une seconde dans un coin (grosse carte), déclenché par `pixPeek`. */
export function pixPeek(mood: PixMood, text: string) {
  window.dispatchEvent(new CustomEvent('pix:peek', { detail: { mood, text } }));
}

/** Confettis pixel (40 au plus), démontés à la fin ; rien en mode réduit. */
function Confetti() {
  const bits = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.6,
        color: ['#4FE3D1', '#F2C14E', '#FF4FB0', '#39FF6A', '#EADFC8'][i % 5],
        drift: (Math.random() - 0.5) * 80,
      })),
    [],
  );
  return (
    <div className="pix-confetti" aria-hidden="true">
      {bits.map((b, i) => (
        <i
          key={i}
          style={{
            left: `${b.left}%`,
            background: b.color,
            animationDelay: `${b.delay}s`,
            ['--drift' as string]: `${b.drift}px`,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Moments de Pix (25/10) : surpris une seconde à un Boss final ou un HoF (après la révélation
 * serveur), content avec des confettis à un set complet ou au passe fini. Jamais en « Pix
 * discret » ; la surprise se coupe dans les Paramètres ; les fêtes attendent la fin d'une
 * ouverture ou d'un duel.
 */
export function PixMoments() {
  const session = useMaybeSession();
  const me = session?.me;
  const prefs = me?.preferences.pix ?? {};
  const { pathname } = useLocation();
  const reduced = useReducedMotionPref();
  const [peek, setPeek] = useState<{ mood: PixMood; text: string } | null>(null);
  const [party, setParty] = useState<{ text: string }[]>([]);

  useEffect(() => {
    const on = (e: Event) => setPeek((e as CustomEvent<{ mood: PixMood; text: string }>).detail);
    window.addEventListener('pix:peek', on);
    return () => window.removeEventListener('pix:peek', on);
  }, []);
  useEffect(() => {
    if (!peek) return;
    const id = setTimeout(() => setPeek(null), 1200);
    return () => clearTimeout(id);
  }, [peek]);

  // Fêtes : sets complétés et passe fini depuis la dernière visite (relu toutes les 30 s).
  useEffect(() => {
    if (!me) return;
    const key = `pixpedia:pix-party:${me.id}`;
    let since: string | null = null;
    try {
      since = localStorage.getItem(key);
    } catch {
      /* rien */
    }
    let alive = true;
    const load = () =>
      api<{ items: { kind: 'set' | 'pass'; name: string }[]; cursor: string }>(
        `/pix/celebrations${since ? `?since=${encodeURIComponent(since)}` : ''}`,
      ).then(
        (r) => {
          if (!alive) return;
          since = r.cursor;
          try {
            localStorage.setItem(key, since);
          } catch {
            /* rien */
          }
          if (r.items.length) {
            setParty((p) => [
              ...p,
              ...r.items.map((it) => ({
                text:
                  it.kind === 'set'
                    ? `${t('pix.celebrate.set')} (${it.name})`
                    : t('pix.celebrate.pass'),
              })),
            ]);
          }
        },
        () => undefined,
      );
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [me]);

  const current = party[0];
  useEffect(() => {
    if (!current || pixQuiet(pathname)) return;
    const id = setTimeout(() => setParty((p) => p.slice(1)), 3500);
    return () => clearTimeout(id);
  }, [current, pathname]);

  if (prefs.discreet) return null;
  return (
    <>
      {peek && prefs.drops !== false && (
        <div className="pix-peek" role="status" data-testid="pix-peek">
          <Pix mood={peek.mood} size={4} />
          <span className="px-label">{peek.text}</span>
        </div>
      )}
      {current && !pixQuiet(pathname) && (
        <div className="pix-party" role="status" data-testid="pix-party">
          {!reduced && <Confetti />}
          <div className="pix-party__card">
            <Pix mood="happy" size={5} talking />
            <p>{current.text}</p>
          </div>
        </div>
      )}
    </>
  );
}
