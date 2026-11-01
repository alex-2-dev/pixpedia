import { useId, type CSSProperties } from 'react';

/** Motifs pixel du design (une ligne = une rangée, `#` = pixel plein). */
export const PX = {
  starter: [
    '........',
    '........',
    '.######.',
    '##.##.##',
    '#...##.#',
    '##.##.##',
    '.##..##.',
    '........',
  ],
  bonus: [
    '...##...',
    '...##...',
    '########',
    '.######.',
    '..####..',
    '.##..##.',
    '##....##',
    '........',
  ],
  combo: [
    '....###.',
    '...###..',
    '..###...',
    '.######.',
    '...###..',
    '..###...',
    '.##.....',
    '#.......',
  ],
  boss: [
    '.######.',
    '########',
    '##.##.##',
    '#..##..#',
    '########',
    '.######.',
    '.#.##.#.',
    '........',
  ],
  final: [
    '#..##..#',
    '##.##.##',
    '########',
    '########',
    '.######.',
    '.######.',
    '........',
    '........',
  ],
  hof: [
    '########',
    '.######.',
    '#.####.#',
    '#.####.#',
    '.######.',
    '...##...',
    '..####..',
    '.######.',
  ],
  bracket: ['####', '#...', '#...', '#...'],
  flame: ['...#....', '..##....', '..###.#.', '.#####..', '.######.', '########', '########'],
  laurel: ['.#..', '.##.', '#.#.', '##..', '#.#.', '##..', '#.#.', '.##.', '..##'],
  spark: ['..#..', '..#..', '#####', '..#..', '..#..'],
  crown: ['#..#..#', '#######', '.#####.'],
  lock: ['.###.', '#...#', '#####', '##.##', '#####'],
  /** Bug pixel de la carte de saison de la bêta (« Testeur de la première heure »). */
  bug: [
    '..#....#..',
    '...#..#...',
    '..######..',
    '.########.',
    '##.####.##',
    '..######..',
    '##.####.##',
    '..######..',
    '.#..##..#.',
    '#........#',
  ],
  /** Coin ciselé du cadre or (VIP). */
  vipCorner: ['####...', '#......', '#.###..', '#.#....', '..#....', '.......'],
  /** Épées croisées (Édition Combat). */
  swords: [
    '#..........#',
    '##........##',
    '.##......##.',
    '..##....##..',
    '...##..##...',
    '....####....',
    '.....##.....',
    '....####....',
    '...##..##...',
    '.###....###.',
    '###......###',
    '##........##',
  ],
  /** Manette de la saison PRESS START (pack, dos BIOS). */
  pad: [
    '..############..',
    '.##############.',
    '##.##......##.##',
    '#...#.####.#.#.#',
    '##.##......##.##',
    '.##############.',
    '..####....####..',
  ],
  shield: ['#######', '#.....#', '#.###.#', '#.###.#', '.#.#.#.', '..#.#..', '...#...'],
  trophy: [
    '########',
    '.######.',
    '#.####.#',
    '#.####.#',
    '.######.',
    '...##...',
    '..####..',
    '.######.',
  ],
  /** Logo « Livre de cartes » (25/10) : `#` bord, `o` pages, `*` rune (carte et lignes). */
  book: [
    '.######..######.',
    '#oooooo##oooooo#',
    '#o****o##oooooo#',
    '#o*oo*o##o####o#',
    '#o*oo*o##oooooo#',
    '#o*oo*o##o####o#',
    '#o****o##oooooo#',
    '#oooooo##o###oo#',
    '#o****o##oooooo#',
    '#o*oo*o##o####o#',
    '#o****o##oooooo#',
    '.######..######.',
    '......####......',
  ],
  // Icônes du menu principal.
  navHome: [
    '...##...',
    '..####..',
    '.######.',
    '########',
    '.##..##.',
    '.##..##.',
    '.##..##.',
    '.######.',
  ],
  navCodex: [
    '.######.',
    '#.....##',
    '#.###.##',
    '#.....##',
    '#.###.##',
    '#.....##',
    '.######.',
    '........',
  ],
  navSeason: [
    '..####..',
    '.######.',
    '#.####.#',
    '...##...',
    '#.####.#',
    '.######.',
    '.##..##.',
    '........',
  ],
  /** Classeur, mode complet : cartes groupées (une par édition). */
  viewFull: [
    '##.##.##',
    '##.##.##',
    '##.##.##',
    '........',
    '##.##...',
    '##.##...',
    '##.##...',
    '........',
  ],
  /** Classeur, mode compact : grille simple (une par jeu). */
  viewCompact: [
    '###..###',
    '###..###',
    '###..###',
    '........',
    '........',
    '###..###',
    '###..###',
    '###..###',
  ],
  navSets: [
    '###.###.',
    '###.###.',
    '###.###.',
    '........',
    '###.###.',
    '###.###.',
    '###.###.',
    '........',
  ],
  navCatalogue: [
    '.####...',
    '#....#..',
    '#....#..',
    '#....#..',
    '.####...',
    '....##..',
    '.....##.',
    '......##',
  ],
  navProfile: [
    '..####..',
    '..####..',
    '..####..',
    '........',
    '.######.',
    '########',
    '########',
    '........',
  ],
  navShop: [
    '..####..',
    '.#....#.',
    '########',
    '#......#',
    '#.####.#',
    '#......#',
    '########',
    '........',
  ],
  // Enclume de la Forge (menu, page Forge du 01/11).
  navForge: [
    '........',
    '########',
    '.#######',
    '..#####.',
    '...###..',
    '..#####.',
    '.#######',
    '........',
  ],
  navAdmin: [
    '...##...',
    '.######.',
    '##.##.##',
    '########',
    '.##..##.',
    '.######.',
    '..####..',
    '...##...',
  ],
  navFriends: [
    '.##..##.',
    '.##..##.',
    '.##..##.',
    '........',
    '###..###',
    '########',
    '########',
    '########',
  ],
  navEvents: [
    '#.####.#',
    '########',
    '#......#',
    '#.#..#.#',
    '#......#',
    '#.####.#',
    '#......#',
    '########',
  ],
  navMarket: [
    '..####..',
    '.#....#.',
    '########',
    '#.#..#.#',
    '#.#..#.#',
    '#......#',
    '#.####.#',
    '########',
  ],
  gear: [
    '...##...',
    '.######.',
    '.##..##.',
    '###..###',
    '###..###',
    '.##..##.',
    '.######.',
    '...##...',
  ],
  bell: [
    '...##...',
    '..####..',
    '.######.',
    '.######.',
    '.######.',
    '########',
    '........',
    '...##...',
  ],
  navMenu: [
    '########',
    '........',
    '........',
    '########',
    '........',
    '........',
    '########',
    '........',
  ],
} as const;

export type PxName = keyof typeof PX;

/**
 * Tracé SVG d'un dessin pixel : un seul `<path>` (une bande par suite de pixels sur une ligne)
 * au lieu d'un `<rect>` par pixel. Une carte affiche des dizaines d'icônes : ça divise le nombre
 * d'éléments du DOM par 20 environ. Mis en cache par dessin.
 */
const pathCache = new Map<string, string>();
function pixelPath(rows: readonly string[], keep: (x: number, y: number) => boolean = () => true) {
  let d = '';
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] === '#' && keep(x, y)) {
        const start = x;
        while (x < row.length && row[x] === '#' && keep(x, y)) x++;
        d += `M${start} ${y}h${x - start}v1h${start - x}z`;
      } else x++;
    }
  });
  return d;
}
function cachedPath(
  key: string,
  rows: readonly string[],
  keep?: (x: number, y: number) => boolean,
) {
  let d = pathCache.get(key);
  if (d === undefined) pathCache.set(key, (d = pixelPath(rows, keep)));
  return d;
}

export function Px({
  name,
  color,
  scale,
  style,
}: {
  name: PxName;
  color: string;
  scale: number;
  style?: CSSProperties;
}) {
  const rows = PX[name];
  const w = rows[0]!.length;
  const h = rows.length;
  return (
    <svg
      width={w * scale}
      height={h * scale}
      viewBox={`0 0 ${w} ${h}`}
      fill={color}
      shapeRendering="crispEdges"
      aria-hidden="true"
      style={style}
    >
      <path d={cachedPath(name, rows)} />
    </svg>
  );
}

/** Livre en une couleur (avatars, silhouettes) : bord et rune, sans le fond des pages. */
export const BOOK_SHAPE = PX.book.map((r) => r.replace(/\*/g, '#').replace(/o/g, '.'));
const onlyChar = (c: string) =>
  PX.book.map((r) => [...r].map((x) => (x === c ? '#' : '.')).join(''));
const BOOK_EDGE = onlyChar('#');
const BOOK_PAGE = onlyChar('o');
const BOOK_RUNE = onlyChar('*');

/**
 * Logo « Livre de cartes » en pixels 16×13, sur les cartes, les dos et les packs. `size` :
 * hauteur visée, arrondie à un multiple entier de la grille (rendu net). `col` : bord, `acc` :
 * carte et lignes, `page` : fond des pages (`none` : transparent).
 */
export function BookMark({
  size = 13,
  col = '#EADFC8',
  acc = '#4FE3D1',
  page = '#2E2639',
}: {
  size?: number;
  col?: string;
  acc?: string;
  page?: string;
}) {
  const k = Math.max(1, Math.round(size / 13));
  return (
    <svg
      width={16 * k}
      height={13 * k}
      viewBox="0 0 16 13"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {page !== 'none' && <path fill={page} d={cachedPath('book:page', BOOK_PAGE)} />}
      <path fill={col} d={cachedPath('book:edge', BOOK_EDGE)} />
      <path fill={acc} d={cachedPath('book:rune', BOOK_RUNE)} />
    </svg>
  );
}

export function Wordmark({ fs = 7 }: { fs?: number }) {
  return (
    <span className="wm" style={{ fontSize: fs }}>
      <b>PIX</b>
      <span className="wm-pedia">PEDIA</span>
    </span>
  );
}

export function Lock({ text, color }: { text: string; color: string }) {
  return (
    <span className="f-lock" style={{ color }}>
      <Px name="lock" color={color} scale={2} />
      {text}
    </span>
  );
}

function seedRand(seed: number) {
  let s = seed * 9301 + 49297;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}

/** Paysage pixel généré, utilisé quand le jeu n'a pas de jaquette. */
export function Scene({
  seed,
  colors,
}: {
  seed: number;
  colors: readonly [string, string, string, string];
}) {
  const [sky1, sky2, hill, sun] = colors;
  const gradientId = useId();
  const rnd = seedRand(seed);
  let h = 18;
  const cols: number[] = [];
  for (let x = 0; x < 60; x++) {
    h += [-1, 0, 0, 1][Math.floor(rnd() * 4)]!;
    h = Math.max(10, Math.min(24, h));
    cols.push(h);
  }
  const stars = Array.from({ length: 14 }, () => ({
    x: Math.floor(rnd() * 60),
    y: Math.floor(rnd() * 11),
    o: [0.3, 0.5, 0.8][Math.floor(rnd() * 3)],
  }));
  return (
    <svg
      viewBox="0 0 60 30"
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sky1} />
          <stop offset="1" stopColor={sky2} />
        </linearGradient>
      </defs>
      <rect width="60" height="30" fill={`url(#${gradientId})`} />
      {stars.map((s, i) => (
        <rect key={i} x={s.x} y={s.y} width={1} height={1} fill="#fff" opacity={s.o} />
      ))}
      <rect x="42" y="5" width="6" height="6" fill={sun} />
      <rect x="41" y="6" width="8" height="4" fill={sun} />
      <g fill={hill} opacity={0.55}>
        {cols.map((c, x) => (
          <rect key={x} x={x} y={30 - c} width={1} height={c} />
        ))}
      </g>
      <g fill={hill}>
        {cols
          .slice()
          .reverse()
          .map((c, x) => {
            const v = Math.max(4, c - 9);
            return <rect key={x} x={x} y={30 - v} width={1} height={v} />;
          })}
      </g>
    </svg>
  );
}

/** Découpe en escalier des coins, pour le cadre Starter. */
export const step = (s: number) =>
  `polygon(0 ${s}px,${s}px ${s}px,${s}px 0,calc(100% - ${s}px) 0,calc(100% - ${s}px) ${s}px,100% ${s}px,100% calc(100% - ${s}px),calc(100% - ${s}px) calc(100% - ${s}px),calc(100% - ${s}px) 100%,${s}px 100%,${s}px calc(100% - ${s}px),0 calc(100% - ${s}px))`;

/**
 * Couronne de lauriers du Hall of Fame (maquette pixpedia-rarete-editions.html) : feuilles en
 * deux tons d'or, tiges, ruban rose, gemme cyan. Une lettre = une couleur (`.` = vide).
 */
export const LAUREL = {
  rows: [
    '.............................................',
    'de.........................................ed',
    'd...........................................d',
    'b...........................................b',
    '.b..de.................................ed..b.',
    '..bdd.de.............................ed.ddb..',
    '...bbdd.de.........................ed.ddbb...',
    '..debbedd...........................ddebbed..',
    '.ed.debb..de..........f..........ed..bbed.de.',
    '...ed.dbbdddede......fgf......ededddbbd.de...',
    '.....ed..bbedd.de....hfh....ed.ddebb..de.....',
    '........debbbedd.dede.h.eded.ddebbbed........',
    '.......eddedebbbdedd.....ddedbbbededde.......',
    '........eded.deebbbaaaaaaabbbeed.dede........',
    '............ed.dedcaaaaaaacded.de............',
    '..............edecc.......ccede..............',
  ],
  palette: {
    a: '#FF4FB0',
    b: '#9A6A1C',
    c: '#B8307E',
    d: '#FFE38A',
    e: '#E0A92C',
    f: '#2EE6FF',
    g: '#FFFFFF',
    h: '#1A9FB8',
  } as Record<string, string>,
};

/** Dessin pixel en plusieurs couleurs : un tracé par couleur. */
export function PxArt({
  art,
  scale,
  name,
}: {
  art: { rows: readonly string[]; palette: Record<string, string> };
  scale: number;
  /** Clé du cache des tracés. */
  name: string;
}) {
  const w = art.rows[0]!.length;
  const h = art.rows.length;
  return (
    <svg
      width={w * scale}
      height={h * scale}
      viewBox={`0 0 ${w} ${h}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {Object.entries(art.palette).map(([k, color]) => (
        <path
          key={k}
          fill={color}
          d={cachedPath(
            `${name}:${k}`,
            art.rows.map((r) =>
              r.replace(new RegExp(`[^${k}]`, 'g'), '.').replace(new RegExp(k, 'g'), '#'),
            ),
          )}
        />
      ))}
    </svg>
  );
}
