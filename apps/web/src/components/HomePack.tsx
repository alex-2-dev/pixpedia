import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { tiltToward } from '../card/cardMotion';
import { stackOffset } from '../features/pack-opening/PackStack';
import { useReducedMotionPref } from '../useReducedMotion';
import '../features/pack-opening/opening.css';

/**
 * Pack de l'accueil (visuel du design en `children`) : au centre du carousel (`active`), il
 * flotte et suit la souris ou l'inclinaison du téléphone, avec la pastille ×N du stock. Un clic
 * ouvre tout le stock (1 pack : animation d'un pack ; plusieurs : animation multi-packs). Grisé
 * quand le stock est vide.
 */
export function HomePack({
  count,
  active,
  disabled,
  label,
  testId,
  target,
  onOpen,
  children,
}: {
  count: number;
  active: boolean;
  disabled: boolean;
  label: string;
  testId: string;
  /** Pack montré par Pix pendant la visite guidée. */
  target: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotionPref();
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const ref = useRef<HTMLButtonElement>(null);
  const moving = active && !reduced;

  // Inclinaison du téléphone, quand le navigateur la donne sans autorisation (Android).
  useEffect(() => {
    if (!moving) return;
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
  }, [moving]);

  const empty = count === 0;
  const behind = Math.min(count, 3) - 1;
  const { x, y } = moving ? tilt : { x: 0, y: 0 };

  return (
    <button
      ref={ref}
      type="button"
      className={`home-pack${empty ? ' is-empty' : ''}`}
      disabled={disabled}
      aria-label={label}
      data-testid={testId}
      data-pix-target={target ? 'pack' : undefined}
      onClick={onOpen}
      onPointerMove={(e) => {
        if (!moving || e.pointerType !== 'mouse') return;
        const r = ref.current!.getBoundingClientRect();
        const t = tiltToward((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        setTilt({ x: t.rx, y: t.ry });
      }}
      onPointerLeave={() => setTilt({ x: 0, y: 0 })}
    >
      <span
        className="home-pack-tilt"
        style={
          { transform: `perspective(900px) rotateX(${x}deg) rotateY(${y}deg)` } as CSSProperties
        }
      >
        {Array.from({ length: Math.max(0, behind) }, (_, i) => behind - i).map((k) => (
          <span key={k} className="home-pack-layer" style={stackOffset(k)}>
            {children}
          </span>
        ))}
        <span className={`home-pack-layer${moving && !empty ? ' op-float' : ''}`}>{children}</span>
      </span>
      {count > 1 && <span className="home-pack-badge">×{count}</span>}
    </button>
  );
}
