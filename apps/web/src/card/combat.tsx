import type { CSSProperties } from 'react';

/**
 * Pack de combat (spec §23.0 ter, maquette pixpedia-cartes-animations.html, section 4) :
 * rouge sang, rayures de bataille, épées croisées pixel dans un losange, « GAGNÉ EN DUEL ».
 * Valeurs reprises telles quelles de la maquette (210 × 330), mis à l'échelle par `width`.
 */

const RED = '#E2423F';

/** Épées croisées 12 × 12 (pixels de la maquette). */
const SWORDS: [number, number][] = [
  [0, 0],
  [11, 0],
  [0, 1],
  [1, 1],
  [10, 1],
  [11, 1],
  [1, 2],
  [2, 2],
  [9, 2],
  [10, 2],
  [2, 3],
  [3, 3],
  [8, 3],
  [9, 3],
  [3, 4],
  [4, 4],
  [7, 4],
  [8, 4],
  [4, 5],
  [5, 5],
  [6, 5],
  [7, 5],
  [5, 6],
  [6, 6],
  [4, 7],
  [5, 7],
  [6, 7],
  [7, 7],
  [3, 8],
  [4, 8],
  [7, 8],
  [8, 8],
  [1, 9],
  [2, 9],
  [3, 9],
  [8, 9],
  [9, 9],
  [10, 9],
  [0, 10],
  [1, 10],
  [2, 10],
  [9, 10],
  [10, 10],
  [11, 10],
  [0, 11],
  [1, 11],
  [10, 11],
  [11, 11],
];
/** Petit sceau 5 × 5 du bandeau « GAGNÉ EN DUEL ». */
const SEAL: [number, number][] = [
  [1, 0],
  [2, 0],
  [3, 0],
  [0, 1],
  [4, 1],
  [0, 2],
  [1, 2],
  [2, 2],
  [3, 2],
  [4, 2],
  [0, 3],
  [1, 3],
  [3, 3],
  [4, 3],
  [0, 4],
  [1, 4],
  [2, 4],
  [3, 4],
  [4, 4],
];

function Pixels({
  cells,
  grid,
  size,
  color,
}: {
  cells: [number, number][];
  grid: number;
  size: number;
  color: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${grid} ${grid}`}
      fill={color}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} />
      ))}
    </svg>
  );
}

/** Épées croisées pixel, à toute taille (écran Combat, fin de duel). */
export function SwordsIcon({ size = 24, color = RED }: { size?: number; color?: string }) {
  return <Pixels cells={SWORDS} grid={12} size={size} color={color} />;
}

const band = (edge: 'top' | 'bottom'): CSSProperties => ({
  position: 'absolute',
  [edge]: 0,
  left: 0,
  right: 0,
  height: 16,
  opacity: 0.7,
  background: `repeating-linear-gradient(90deg,${RED} 0 7px,rgba(0,0,0,.35) 7px 14px)`,
});

/** Pack de combat fermé (210 × 330 dans la maquette). */
export function CombatPackArt({ width = 210 }: { width?: number }) {
  return (
    <div style={{ width, height: (width * 330) / 210, position: 'relative' }}>
      <div
        data-pack="combat"
        data-testid="combat-pack"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: 210,
          height: 330,
          transform: `scale(${width / 210})`,
          transformOrigin: 'top left',
          borderRadius: 12,
          background:
            'radial-gradient(ellipse 70% 50% at 50% 40%,rgba(226,66,63,.22),rgba(0,0,0,0) 70%),repeating-linear-gradient(135deg,rgba(0,0,0,0) 0 14px,rgba(0,0,0,.18) 14px 16px),linear-gradient(160deg,#4A1418,#24090C 55%,#120507)',
          border: `2px solid ${RED}`,
          boxSizing: 'border-box',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          boxShadow: '4px 4px 0 #5A1418,0 0 30px rgba(226,66,63,.35),0 26px 40px rgba(0,0,0,.6)',
          color: '#EADFC8',
        }}
      >
        <div style={band('top')} />
        <div style={band('bottom')} />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'radial-gradient(ellipse 45% 35% at 38% 35%,rgba(255,255,255,0.18),rgba(255,255,255,0))',
          }}
        />
        <div
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 110,
            height: 110,
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'radial-gradient(circle,rgba(226,66,63,.35),rgba(226,66,63,0) 65%)',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 14,
              border: `2px solid ${RED}`,
              transform: 'rotate(45deg)',
              boxShadow: '0 0 0 3px #1A0B0E,0 0 0 5px #7A1C22',
            }}
          />
          <div style={{ position: 'relative' }}>
            <Pixels cells={SWORDS} grid={12} size={72} color="#F3D7C8" />
          </div>
        </div>
        <div style={{ position: 'relative' }}>
          <span
            style={{
              fontFamily: 'Silkscreen, monospace',
              fontSize: 16,
              letterSpacing: 1,
              lineHeight: 1,
              whiteSpace: 'nowrap',
            }}
          >
            <span style={{ color: '#4FE3D1' }}>PIX</span>
            <span style={{ color: '#EADFC8', fontFamily: 'Cinzel,serif', fontWeight: 700 }}>
              PEDIA
            </span>
          </span>
        </div>
        <div
          style={{
            position: 'relative',
            fontFamily: 'Cinzel, serif',
            fontWeight: 700,
            fontSize: 14,
            letterSpacing: 2,
            textAlign: 'center',
            lineHeight: 1.3,
            padding: '0 14px',
          }}
        >
          PACK DE COMBAT
        </div>
        <div
          style={{
            position: 'relative',
            fontFamily: 'Silkscreen, monospace',
            fontSize: 8,
            color: '#C9BFD6',
            textAlign: 'center',
            padding: '0 12px',
            lineHeight: 1.5,
          }}
        >
          5 CARTES · 1 COMBO+ GARANTIE
          <br />
          HAUTES RARETÉS BOOSTÉES
        </div>
        <div style={{ position: 'relative' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              background: 'rgba(18,5,7,.85)',
              border: '1px solid #F3A39B',
              borderRadius: 3,
              padding: '2px 6px',
            }}
          >
            <Pixels cells={SEAL} grid={5} size={10} color="#F3A39B" />
            <span style={{ fontFamily: 'Silkscreen, monospace', fontSize: 7, color: '#F3A39B' }}>
              GAGNÉ EN DUEL
            </span>
          </div>
        </div>
        <div
          className="c-sheen"
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            ['--sh' as string]: 'rgba(255,240,200,.3)',
            ['--shd' as string]: '4s',
          }}
        />
      </div>
    </div>
  );
}

/** Bouclier pixel 10 × 10 (position Défense). */
const SHIELD: [number, number][] = [
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
  [5, 0],
  [6, 0],
  [7, 0],
  [8, 0],
  [0, 1],
  [1, 1],
  [4, 1],
  [5, 1],
  [8, 1],
  [9, 1],
  [0, 2],
  [1, 2],
  [4, 2],
  [5, 2],
  [8, 2],
  [9, 2],
  [0, 3],
  [1, 3],
  [2, 3],
  [3, 3],
  [4, 3],
  [5, 3],
  [6, 3],
  [7, 3],
  [8, 3],
  [9, 3],
  [0, 4],
  [1, 4],
  [4, 4],
  [5, 4],
  [8, 4],
  [9, 4],
  [1, 5],
  [2, 5],
  [4, 5],
  [5, 5],
  [7, 5],
  [8, 5],
  [1, 6],
  [2, 6],
  [4, 6],
  [5, 6],
  [7, 6],
  [8, 6],
  [2, 7],
  [3, 7],
  [4, 7],
  [5, 7],
  [6, 7],
  [7, 7],
  [3, 8],
  [4, 8],
  [5, 8],
  [6, 8],
  [4, 9],
  [5, 9],
];

export function ShieldIcon({ size = 24, color = '#8CB8FF' }: { size?: number; color?: string }) {
  return <Pixels cells={SHIELD} grid={10} size={size} color={color} />;
}

/** Éclair de la Charge (combat v2) : même grille de pixels que le bouclier. */
const BOLT: [number, number][] = [
  [5, 0],
  [6, 0],
  [4, 1],
  [5, 1],
  [3, 2],
  [4, 2],
  [2, 3],
  [3, 3],
  [4, 3],
  [5, 3],
  [6, 3],
  [7, 3],
  [5, 4],
  [6, 4],
  [4, 5],
  [5, 5],
  [3, 6],
  [4, 6],
  [2, 7],
  [3, 7],
  [2, 8],
];

export function ChargeIcon({ size = 24, color = '#FFD23F' }: { size?: number; color?: string }) {
  return <Pixels cells={BOLT} grid={10} size={size} color={color} />;
}
