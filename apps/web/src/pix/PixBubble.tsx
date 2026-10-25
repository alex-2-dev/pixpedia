import { useEffect, useState, type ReactNode } from 'react';
import type { PixMood } from '@pixpedia/shared';
import { useReducedMotionPref } from '../useReducedMotion';
import { Pix, type PixOutfitSet } from './Pix';
import { t } from './i18n';

/** Texte écrit lettre par lettre (≈ 35 lettres/s) ; `finish` l'affiche d'un coup. */
function useTypewriter(text: string, instant: boolean) {
  const [st, setSt] = useState({ text, n: instant ? text.length : 0 });
  // Nouveau texte : on repart de zéro (calculé, sans réécrire l'état pendant le rendu).
  const n = instant ? text.length : st.text === text ? st.n : 0;
  useEffect(() => {
    if (instant) return;
    const id = setInterval(
      () =>
        setSt((prev) => {
          const at = prev.text === text ? prev.n : 0;
          if (at >= text.length) clearInterval(id);
          return { text, n: Math.min(text.length, at + 1) };
        }),
      28,
    );
    return () => clearInterval(id);
  }, [text, instant]);
  return {
    shown: text.slice(0, n),
    done: n >= text.length,
    finish: () => setSt({ text, n: text.length }),
  };
}

/**
 * Bulle de Pix : Pix à gauche (il saute pendant qu'il parle), texte en Alegreya Sans dans
 * une bordure pixel de 2 px, écrit lettre par lettre ; un clic sur le texte l'affiche en
 * entier. Boutons « Suivant » (ou `nextLabel`) et « Passer ». Mode réduit : tout d'un coup.
 */
export function PixBubble({
  text,
  mood = 'neutral',
  outfit,
  onNext,
  onSkip,
  nextLabel,
  skipLabel,
  extra,
  size = 4,
  className,
  testId = 'pix-bubble',
  showPix = true,
}: {
  text: string;
  mood?: PixMood;
  outfit?: PixOutfitSet;
  onNext?: () => void;
  onSkip?: () => void;
  nextLabel?: string;
  skipLabel?: string;
  /** Boutons en plus (ex. « Créer mon compte »), toujours visibles. */
  extra?: ReactNode;
  size?: number;
  className?: string;
  testId?: string;
  /** `false` : Pix est déjà dessiné à côté (présentation). */
  showPix?: boolean;
}) {
  const reduced = useReducedMotionPref();
  const { shown, done, finish } = useTypewriter(text, reduced);
  return (
    <div className={`pix-bubble-wrap${className ? ` ${className}` : ''}`} data-testid={testId}>
      {showPix && <Pix mood={mood} outfit={outfit} size={size} talking={!done} />}
      <div className="pix-bubble" role="status" aria-live="polite">
        <p className="pix-bubble__text" onClick={finish} aria-label={text}>
          <span aria-hidden="true">{shown}</span>
          {!done && <span className="pix-caret" aria-hidden="true" />}
        </p>
        <div className="pix-bubble__actions">
          {extra}
          {onSkip && (
            <button type="button" className="btn-link" onClick={onSkip} data-testid="pix-skip">
              {skipLabel ?? t('pix.skip')}
            </button>
          )}
          {onNext && (
            <button
              type="button"
              className="btn btn-small"
              onClick={() => (done ? onNext() : finish())}
              data-testid="pix-next"
            >
              {nextLabel ?? t('pix.next')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
