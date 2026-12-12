/*
 * Pack abonné Pixpedia+ (12/12) : « Pack VIP » doré, aux couleurs de la Variante VIP de la
 * maquette (docs/design/pixpedia-cartes-animations.html : or #E8C060, reflet #FFD86B, brun
 * #140F07). Même gabarit que le pack de combat (210 × 330, mis à l'échelle). Le visuel dépend
 * seulement du type de pack, jamais du contenu (anti-fuite).
 */
import { BookMark } from './pixel';

const GOLD = '#E8C060';
const LIGHT = '#FFD86B';

/** Couronne pixel de la maquette (7 × 3). */
const CROWN = ['#..#..#', '#######', '.#####.'];

function Crown({ size }: { size: number }) {
  let d = '';
  CROWN.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') d += `M${x} ${y}h1v1h-1z`;
  });
  return (
    <svg
      width={size}
      height={(size * 3) / 7}
      viewBox="0 0 7 3"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <path d={d} fill={LIGHT} />
    </svg>
  );
}

export function VipPackArt({ width = 210 }: { width?: number }) {
  return (
    <div style={{ width, height: (width * 330) / 210, position: 'relative' }}>
      <div
        data-pack="vip"
        data-testid="vip-pack"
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
            'radial-gradient(ellipse 70% 50% at 50% 40%,rgba(255,216,107,.22),rgba(0,0,0,0) 70%),repeating-linear-gradient(135deg,rgba(0,0,0,0) 0 14px,rgba(0,0,0,.16) 14px 16px),linear-gradient(160deg,#3A2A0E,#1E1608 55%,#140F07)',
          border: `2px solid ${GOLD}`,
          boxSizing: 'border-box',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          boxShadow: '4px 4px 0 #5A4414,0 0 30px rgba(232,192,96,.35),0 26px 40px rgba(0,0,0,.6)',
          color: '#EADFC8',
        }}
      >
        {/* Bandes or en haut et en bas, comme les autres packs. */}
        {(['top', 'bottom'] as const).map((side) => (
          <div
            key={side}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              [side]: 0,
              height: 14,
              background: `repeating-linear-gradient(90deg,${GOLD} 0 10px,${LIGHT} 10px 20px)`,
              opacity: 0.9,
            }}
          />
        ))}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'radial-gradient(ellipse 45% 35% at 38% 35%,rgba(255,255,255,0.2),rgba(255,255,255,0))',
          }}
        />
        <div
          style={{
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Crown size={56} />
          <div
            style={{
              padding: 10,
              border: `2px solid ${GOLD}`,
              boxShadow: '0 0 0 3px #140F07,0 0 0 5px #8A6A1F',
              background: '#140F07',
            }}
          >
            <BookMark size={52} col="#EADFC8" acc={LIGHT} />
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
            <span style={{ color: LIGHT }}>PIX</span>
            <span style={{ color: '#EADFC8', fontFamily: 'Cinzel,serif', fontWeight: 700 }}>
              PEDIA+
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
            color: LIGHT,
          }}
        >
          PACK VIP
        </div>
        <div
          style={{
            position: 'relative',
            fontFamily: 'Silkscreen, monospace',
            fontSize: 9,
            color: '#C9B48A',
          }}
        >
          8 CARTES · VARIANTE VIP
        </div>
      </div>
    </div>
  );
}
