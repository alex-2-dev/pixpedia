import { useEffect, useState } from 'react';

/** Premier élément visible marqué `data-pix-target="<name>"`. */
export function findTarget(name: string): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(`[data-pix-target="${name}"]`)];
  return all.find((el) => el.getClientRects().length > 0 && el.offsetParent !== null) ?? null;
}

/**
 * Surlignage de l'élément visé par Pix (premiers pas, tutoriel) : un cadre Rune autour, le
 * reste assombri ; les clics passent (l'élément reste utilisable). Suit défilement et
 * redimensionnement. Rien si l'élément n'est pas à l'écran.
 */
export function PixSpotlight({ target, onClick }: { target: string; onClick?: () => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    let frame = 0;
    let last = '';
    const tick = () => {
      const el = findTarget(target);
      const r = el?.getBoundingClientRect() ?? null;
      const key = r ? `${r.x}|${r.y}|${r.width}|${r.height}` : '';
      if (key !== last) {
        last = key;
        setRect(r);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [target]);
  useEffect(() => {
    if (!onClick) return;
    const handler = (e: MouseEvent) => {
      const el = findTarget(target);
      if (el && e.target instanceof Node && el.contains(e.target)) onClick();
    };
    document.addEventListener('click', handler, true);
    return () => document.removeEventListener('click', handler, true);
  }, [target, onClick]);
  if (!rect) return null;
  const pad = 6;
  return (
    <div
      className="pix-spotlight"
      aria-hidden="true"
      data-testid={`pix-spotlight-${target}`}
      style={{
        left: rect.left - pad,
        top: rect.top - pad,
        width: rect.width + pad * 2,
        height: rect.height + pad * 2,
      }}
    />
  );
}
