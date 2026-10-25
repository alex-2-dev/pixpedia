import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  PIX_BODY,
  PIX_MOOD_GRIDS,
  PIX_OUTFITS_BY_CODE,
  PIX_PALETTE,
  PIX_PALETTE_LIGHT,
  PIX_SLOT_ORDER,
  type PixColor,
  type PixGrid,
  type PixMood,
  type PixOutfit,
  type PixSlot,
} from '@pixpedia/shared';
import { useReducedMotionPref } from '../useReducedMotion';

/** Tenue portée : code d'une tenue livrée, ou tenue complète (créée dans le dashboard). */
export type PixOutfitRef = string | PixOutfit;
export type PixOutfitSet = Partial<Record<PixSlot, PixOutfitRef | null>>;

const resolve = (o: PixOutfitRef | null | undefined) =>
  !o ? null : typeof o === 'string' ? (PIX_OUTFITS_BY_CODE.get(o) ?? null) : o;

/** Un chemin SVG par couleur (rangées de pixels fusionnées), lignes `from` à `to` exclues. */
function paths(grid: PixGrid, from = 0, to = 16) {
  const out = new Map<string, string>();
  grid.forEach((row, y) => {
    if (y < from || y >= to) return;
    let x = 0;
    while (x < row.length) {
      const c = row[x]!;
      if (c === '.') {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x] === c) x++;
      out.set(c, (out.get(c) ?? '') + `M${start} ${y}h${x - start}v1h${start - x}z`);
    }
  });
  return [...out.entries()];
}

function Layer({
  grid,
  light,
  from,
  to,
  className,
}: {
  grid: PixGrid;
  light: boolean;
  from?: number;
  to?: number;
  className?: string;
}) {
  const p = useMemo(() => paths(grid, from, to), [grid, from, to]);
  return (
    <g className={className}>
      {p.map(([c, d]) => (
        <path
          key={c}
          d={d}
          fill={(light && PIX_PALETTE_LIGHT[c as PixColor]) || PIX_PALETTE[c as PixColor]}
        />
      ))}
    </g>
  );
}

/** Clignement : toutes les 3 à 6 s, au hasard (rien en mode réduit). */
function useBlink(enabled: boolean) {
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(
        () => {
          setBlink(true);
          t = setTimeout(() => {
            setBlink(false);
            next();
          }, 140);
        },
        3000 + Math.random() * 3000,
      );
    };
    next();
    return () => clearTimeout(t);
  }, [enabled]);
  return blink;
}

/**
 * Pix, la mascotte (décision du 25/10) : grille 12×16, `size` = pixels d'écran par pixel de
 * la grille (entier, rendu net). Corps, tenues, puis yeux et bouche au-dessus. Respire, cligne
 * des yeux, saute quand il parle (`talking`) ; tout coupé en mode réduit.
 */
export function Pix({
  mood = 'neutral',
  outfit,
  size = 4,
  theme = 'dark',
  talking = false,
  still = false,
  label,
  clanColor,
  className,
}: {
  mood?: PixMood;
  outfit?: PixOutfitSet;
  size?: number;
  theme?: 'dark' | 'light';
  talking?: boolean;
  /** Sans animation (captures, aperçus en liste). */
  still?: boolean;
  label?: string;
  clanColor?: string;
  className?: string;
}) {
  const reduced = useReducedMotionPref();
  const animate = !still && !reduced;
  const blink = useBlink(animate);
  const k = Math.max(1, Math.round(size));
  const light = theme === 'light';
  const worn = PIX_SLOT_ORDER.map((s) => resolve(outfit?.[s])).filter(
    (o): o is PixOutfit => !!o,
  );
  const aura = worn.find((o) => o.slot === 'aura')?.effect;
  const face = PIX_MOOD_GRIDS[mood];
  return (
    <span
      className={[
        'pix',
        animate && 'pix-alive',
        animate && talking && 'pix-talking',
        aura && `pix-aura-${aura}`,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      style={
        {
          width: 12 * k,
          height: 16 * k,
          '--pix-k': `${k}px`,
          ...(clanColor ? { '--pix-clan': clanColor } : {}),
        } as CSSProperties
      }
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-mood={mood}
    >
      {mood === 'thinking' && (
        <span className="pix-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      <svg
        width={12 * k}
        height={16 * k}
        viewBox="0 0 12 16"
        shapeRendering="crispEdges"
        className="pix-svg"
      >
        <Layer grid={PIX_BODY} light={light} />
        {worn.map((o) => (
          <Layer key={o.code} grid={o.grid} light={light} />
        ))}
        <Layer
          grid={face}
          light={light}
          to={6}
          className={blink && mood !== 'wink' ? 'pix-eyes is-blinking' : 'pix-eyes'}
        />
        <Layer grid={face} light={light} from={6} className="pix-mouth" />
      </svg>
    </span>
  );
}
