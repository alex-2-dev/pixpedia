import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { tiltToward } from '../card/cardMotion';
import { formatRemaining } from '@pixpedia/shared';
import { PackArt, stackOffset } from '../features/pack-opening/PackStack';
import { usePackClock } from '../packClock';
import { useReducedMotionPref } from '../useReducedMotion';
import '../features/pack-opening/opening.css';

/**
 * Pack de l'accueil (visuel du design) : il flotte et suit la souris ou l'inclinaison du
 * téléphone, avec la pastille ×N du stock. Un clic ouvre tout le stock (1 pack : animation
 * d'un pack ; plusieurs : animation multi-packs). Grisé avec le décompte quand le stock est vide.
 */
export function HomePack({
  count,
  disabled,
  onOpen,
}: {
  count: number;
  disabled: boolean;
  onOpen: () => void;
}) {
  const reduced = useReducedMotionPref();
  const { remaining } = usePackClock();
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const ref = useRef<HTMLButtonElement>(null);

  // Inclinaison du téléphone, quand le navigateur la donne sans autorisation (Android).
  useEffect(() => {
    if (reduced) return;
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      // Même formule que la souris : la position du téléphone ramenée de 0 à 1.
      const t = tiltToward(
        Math.max(0, Math.min(1, 0.5 + e.gamma / 72)),
        Math.max(0, Math.min(1, 0.5 + (e.beta - 45) / 60)),
      );
      setTilt({ x: t.rx, y: t.ry });
    };
    window.addEventListener('deviceorientation', onTilt);
    return () => window.removeEventListener('deviceorientation', onTilt);
  }, [reduced]);

  const empty = count === 0;
  const label = empty ? 'Plus de pack' : count > 1 ? `Ouvrir les ${count} packs` : 'Ouvrir';
  const behind = Math.min(count, 3) - 1;

  return (
    <div className="home-pack-wrap">
      <button
        ref={ref}
        type="button"
        className={`home-pack${empty ? ' is-empty' : ''}`}
        disabled={disabled}
        aria-label={label}
        data-testid="home-pack"
        data-pix-target="pack"
        onClick={onOpen}
        onPointerMove={(e) => {
          if (reduced || e.pointerType !== 'mouse') return;
          const r = ref.current!.getBoundingClientRect();
          const t = tiltToward((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
          setTilt({
            x: t.rx,
            y: t.ry,
          });
        }}
        onPointerLeave={() => setTilt({ x: 0, y: 0 })}
      >
        <span
          className="home-pack-tilt"
          style={
            {
              transform: `perspective(900px) rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)`,
            } as CSSProperties
          }
        >
          {Array.from({ length: behind }, (_, i) => behind - i).map((k) => (
            <span key={k} className="home-pack-layer" style={stackOffset(k)}>
              <PackArt label="PACK STANDARD · 5 CARTES" />
            </span>
          ))}
          <span className={`home-pack-layer${reduced || empty ? '' : ' op-float'}`}>
            <PackArt label="PACK STANDARD · 5 CARTES" />
          </span>
        </span>
        {count > 1 && <span className="home-pack-badge">×{count}</span>}
        {empty && remaining !== null && (
          <span className="home-pack-timer px-label">{formatRemaining(remaining)}</span>
        )}
        <span className="home-pack-hint px-label" aria-hidden="true">
          {label}
        </span>
      </button>
    </div>
  );
}
