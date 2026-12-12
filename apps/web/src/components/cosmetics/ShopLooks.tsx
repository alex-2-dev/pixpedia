/*
 * Objets de profil achetés en Octets (12/12) : dos de carte décoratif, cadre d'avatar, fond de
 * profil et avatar animé. Les données (couleurs, motifs, images) viennent du catalogue shared
 * `shop-cosmetics.ts` ; ici, seulement le rendu. Animations en CSS (`transform`, `opacity`,
 * position du fond), coupées en mode réduit.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  animatedAvatarOf,
  decorCardBackOf,
  profileBackgroundOf,
  profileFrameOf,
  type AnimatedAvatar,
  type DecorCardBack,
} from '@pixpedia/shared';
import { BookMark } from '../../card/pixel';
import { useReducedMotionPref } from '../../useReducedMotion';

/** Motif d'arrière-plan en CSS (dégradés seulement, aucune image). */
export function patternCss(pattern: string, color: string, alpha = 0.16): CSSProperties {
  const c = `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;
  switch (pattern) {
    case 'grid':
      return {
        backgroundImage: `linear-gradient(${c} 1px,transparent 1px),linear-gradient(90deg,${c} 1px,transparent 1px)`,
        backgroundSize: '12px 12px',
      };
    case 'dots':
    case 'stars':
      return {
        backgroundImage: `radial-gradient(${c} 1.5px,transparent 1.6px),radial-gradient(${c} 1px,transparent 1.1px)`,
        backgroundSize: '22px 22px, 13px 13px',
        backgroundPosition: '0 0, 7px 9px',
      };
    case 'scanlines':
      return {
        backgroundImage: `repeating-linear-gradient(0deg,${c} 0 2px,transparent 2px 5px)`,
      };
    case 'checker':
      return {
        backgroundImage: `conic-gradient(${c} 25%,transparent 0 50%,${c} 0 75%,transparent 0)`,
        backgroundSize: '20px 20px',
      };
    case 'diagonal':
      return {
        backgroundImage: `repeating-linear-gradient(135deg,${c} 0 6px,transparent 6px 16px)`,
      };
    case 'circuit':
      return {
        backgroundImage: `linear-gradient(90deg,${c} 2px,transparent 2px),linear-gradient(${c} 2px,transparent 2px),radial-gradient(${c} 3px,transparent 3.5px)`,
        backgroundSize: '32px 32px, 32px 32px, 32px 32px',
        backgroundPosition: '0 0, 0 16px, 16px 16px',
      };
    case 'aurora':
      return {
        backgroundImage: `linear-gradient(120deg,transparent 20%,${c} 40%,transparent 55%,${c} 75%,transparent 90%)`,
        backgroundSize: '300% 100%',
      };
    default:
      return {};
  }
}

/** Dos de carte décoratif : même gabarit que le dos standard, aux couleurs de l'objet. */
export function DecorBack({ look }: { look: DecorCardBack }) {
  const k = look.colors;
  return (
    <div
      data-decor-back={look.code}
      style={{
        position: 'relative',
        width: '240px',
        height: '336px',
        borderRadius: '14px',
        background: k.ring,
        padding: '4px',
        boxSizing: 'border-box',
        boxShadow: '3px 3px 0 rgba(0,0,0,.5),0 22px 34px rgba(0,0,0,.55)',
      }}
    >
      <div
        style={{
          position: 'relative',
          height: '100%',
          borderRadius: '11px',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '18px',
          background: `radial-gradient(ellipse 60% 45% at 50% 45%,color-mix(in srgb, ${k.accent} 22%, transparent),transparent 70%),${k.base}`,
        }}
      >
        <div style={{ position: 'absolute', inset: 0, ...patternCss(look.pattern, k.pattern) }} />
        <div
          style={{
            position: 'absolute',
            inset: '10px',
            border: `1px solid color-mix(in srgb, ${k.ring} 45%, transparent)`,
            borderRadius: '8px',
          }}
        />
        <div style={{ position: 'relative' }}>
          <BookMark size={96} col={k.book} acc={k.accent} />
        </div>
        <div
          style={{
            position: 'relative',
            fontFamily: 'Silkscreen,monospace',
            fontSize: '22px',
            letterSpacing: '1px',
            lineHeight: 1,
            whiteSpace: 'nowrap',
          }}
        >
          <span style={{ color: k.accent }}>PIX</span>
          <span style={{ color: k.book, fontFamily: 'Cinzel,serif', fontWeight: 700 }}>PEDIA</span>
        </div>
      </div>
    </div>
  );
}

/** Dos décoratif d'une référence `shop:cardBack:…` (rien si elle est inconnue). */
export function DecorBackOf({ refId }: { refId: string | null | undefined }) {
  const look = decorCardBackOf(refId);
  return look ? <DecorBack look={look} /> : null;
}

/** Fond de profil : calque derrière l'en-tête du profil. */
export function ProfileBackdrop({ refId }: { refId: string | null | undefined }) {
  const bg = profileBackgroundOf(refId);
  const reduced = useReducedMotionPref();
  if (!bg) return null;
  return (
    <div
      className={`shop-backdrop shop-backdrop--${bg.pattern}${bg.animated && !reduced ? ' is-animated' : ''}`}
      aria-hidden="true"
      style={{ background: bg.base }}
    >
      <div
        className="shop-backdrop-pattern"
        style={patternCss(bg.pattern, bg.accent, bg.pattern === 'aurora' ? 0.45 : 0.3)}
      />
    </div>
  );
}

/** Cadre d'avatar : entoure l'avatar sans en changer la taille. */
export function FramedAvatar({
  refId,
  children,
}: {
  refId: string | null | undefined;
  children: ReactNode;
}) {
  const frame = profileFrameOf(refId);
  const reduced = useReducedMotionPref();
  if (!frame) return <>{children}</>;
  return (
    <span
      className={`shop-frame shop-frame--${frame.style}${frame.animated && !reduced ? ' is-animated' : ''}`}
      data-frame={frame.code}
      style={
        {
          '--frame-a': frame.colors[0],
          '--frame-b': frame.colors[1],
        } as CSSProperties
      }
    >
      {children}
    </span>
  );
}

function pathOf(rows: readonly string[], ch: string) {
  let d = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === ch) d += `M${x} ${y}h1v1h-1z`;
  });
  return d;
}

/** Avatar animé (images 8×8 : `#` couleur de l'avatar, `*` accent). Mode réduit : 1re image. */
export function AnimatedAvatarSvg({
  look,
  color,
  size,
}: {
  look: AnimatedAvatar;
  color: string;
  size: number;
}) {
  const reduced = useReducedMotionPref();
  const [i, setI] = useState(0);
  useEffect(() => {
    if (reduced || look.frames.length < 2) return;
    const t = window.setInterval(
      () => setI((n) => (n + 1) % look.frames.length),
      Math.round(1000 / look.fps),
    );
    return () => window.clearInterval(t);
  }, [reduced, look]);
  const rows = look.frames[reduced ? 0 : i % look.frames.length]!;
  const box = rows[0]!.length + 4;
  return (
    <svg viewBox={`0 0 ${box} ${box}`} width={size} height={size} shapeRendering="crispEdges">
      <g transform="translate(2 2)">
        <path d={pathOf(rows, '#')} fill={color} />
        <path d={pathOf(rows, '*')} fill={look.accent} />
      </g>
    </svg>
  );
}

export { animatedAvatarOf };
