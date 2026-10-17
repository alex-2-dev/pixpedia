/** Emblèmes pixel 8×8 des clans (shared `CLAN_EMBLEMS`). */
const EMBLEM_PX: Record<string, readonly string[]> = {
  sword: [
    '......##',
    '.....###',
    '....###.',
    '#..###..',
    '.####...',
    '..##....',
    '.#.#....',
    '#...#...',
  ],
  shield: [
    '########',
    '#......#',
    '#.####.#',
    '#.####.#',
    '#..##..#',
    '.#....#.',
    '..#..#..',
    '...##...',
  ],
  crown: [
    '#..##..#',
    '##.##.##',
    '########',
    '########',
    '.######.',
    '.#.##.#.',
    '.######.',
    '........',
  ],
  skull: [
    '.######.',
    '########',
    '#..##..#',
    '#..##..#',
    '########',
    '.##..##.',
    '..####..',
    '..#..#..',
  ],
  star: [
    '...##...',
    '...##...',
    '########',
    '.######.',
    '..####..',
    '.##..##.',
    '##....##',
    '........',
  ],
  flame: [
    '...#....',
    '..##....',
    '..###.#.',
    '.#####..',
    '.######.',
    '########',
    '########',
    '.######.',
  ],
  bolt: [
    '....###.',
    '...###..',
    '..###...',
    '.######.',
    '...###..',
    '..###...',
    '.##.....',
    '#.......',
  ],
  moon: [
    '..####..',
    '.###....',
    '###.....',
    '###.....',
    '###.....',
    '###.....',
    '.###....',
    '..####..',
  ],
  eye: [
    '........',
    '..####..',
    '.#....#.',
    '#..##..#',
    '#..##..#',
    '.#....#.',
    '..####..',
    '........',
  ],
  tower: [
    '#.#..#.#',
    '########',
    '.######.',
    '.##..##.',
    '.######.',
    '.##..##.',
    '.######.',
    '########',
  ],
  dragon: [
    '##....##',
    '.##..##.',
    '..####..',
    '.##.###.',
    '########',
    '..####..',
    '.##..##.',
    '##....##',
  ],
  gem: [
    '..####..',
    '.#.##.#.',
    '########',
    '.#.##.#.',
    '..#..#..',
    '...##...',
    '........',
    '........',
  ],
};

function pathOf(rows: readonly string[]) {
  let d = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') d += `M${x} ${y}h1v1h-1z`;
  });
  return d;
}

export const EMBLEM_LABELS: Record<string, string> = {
  sword: 'Épée',
  shield: 'Bouclier',
  crown: 'Couronne',
  skull: 'Crâne',
  star: 'Étoile',
  flame: 'Flamme',
  bolt: 'Éclair',
  moon: 'Lune',
  eye: 'Œil',
  tower: 'Tour',
  dragon: 'Dragon',
  gem: 'Gemme',
};

/** Blason du clan : emblème pixel sur fond d'encre, liseré à la couleur du clan. */
export function ClanEmblem({
  emblem,
  color,
  size = 48,
  label,
}: {
  emblem: string;
  color: string;
  size?: number;
  label?: string;
}) {
  const rows = EMBLEM_PX[emblem] ?? EMBLEM_PX.shield!;
  return (
    <span
      className="clan-emblem"
      style={{ width: size, height: size, ['--clan-color' as string]: color }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <svg viewBox="-2 -2 12 12" width={size * 0.8} height={size * 0.8} shapeRendering="crispEdges">
        <path d={pathOf(rows)} fill={color} />
      </svg>
    </span>
  );
}
