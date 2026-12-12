import { BOOK_SHAPE, PX } from '../../card/pixel';
import { AnimatedAvatarSvg, animatedAvatarOf } from '../cosmetics/ShopLooks';

/** Avatars pixel 8×8 de la bibliothèque de base (shared `BASE_AVATARS`). */
const AVATAR_PX: Record<string, readonly string[]> = {
  logo: BOOK_SHAPE,
  pad: PX.pad,
  shield: PX.shield,
  cartridge: [
    '.######.',
    '#......#',
    '#.####.#',
    '#.####.#',
    '#......#',
    '#.#..#.#',
    '########',
    '.#.##.#.',
  ],
  joystick: [
    '...##...',
    '..####..',
    '...##...',
    '...##...',
    '...##...',
    '.######.',
    '########',
    '########',
  ],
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
  ghost: [
    '..####..',
    '.######.',
    '##.##.##',
    '########',
    '########',
    '########',
    '##.##.##',
    '#.#..#.#',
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
  heart: [
    '.##..##.',
    '########',
    '########',
    '########',
    '.######.',
    '..####..',
    '...##...',
    '........',
  ],
  coin: [
    '..####..',
    '.##..##.',
    '##.##.##',
    '##.##.##',
    '##.##.##',
    '##.##.##',
    '.##..##.',
    '..####..',
  ],
};
/** Avatar de saison (`S0:avatar:4`) : étoile à huit branches, avec le code de la saison. */
const SEASON_PX = [
  '#..##..#',
  '.#.##.#.',
  '..####..',
  '########',
  '########',
  '..####..',
  '.#.##.#.',
  '#..##..#',
];

export const AVATAR_LABELS: Record<string, string> = {
  logo: 'Pixpedia',
  pad: 'Manette',
  shield: 'Bouclier',
  cartridge: 'Cartouche',
  joystick: 'Joystick',
  sword: 'Épée',
  crown: 'Couronne',
  ghost: 'Fantôme',
  skull: 'Crâne',
  star: 'Étoile',
  heart: 'Cœur',
  coin: 'Pièce',
};

/** Adresse d'une photo : relative à l'API (`/avatars/12`) ou externe (jaquette IGDB). */
export const avatarSrc = (image: string) =>
  image.startsWith('/') ? `${import.meta.env.BASE_URL.replace(/admin\/$/, '')}api${image}` : image;

function pathOf(rows: readonly string[]) {
  let d = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') d += `M${x} ${y}h1v1h-1z`;
  });
  return d;
}

export function Avatar({
  avatar,
  color,
  size = 48,
  label,
  image,
}: {
  avatar: string;
  color: string;
  size?: number;
  label?: string;
  /** Photo de profil (jaquette d'une carte ou image importée validée) : remplace l'avatar pixel. */
  image?: string | null;
}) {
  if (image) {
    return (
      <span
        className="px-avatar px-avatar--image"
        style={{ width: size, height: size, ['--avatar-color' as string]: color }}
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
      >
        <img
          src={avatarSrc(image)}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          draggable={false}
        />
      </span>
    );
  }
  // Avatar animé acheté en Octets (12/12).
  const animated = animatedAvatarOf(avatar);
  if (animated) {
    return (
      <span
        className="px-avatar px-avatar--animated"
        style={{ width: size, height: size, ['--avatar-color' as string]: color }}
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
      >
        <AnimatedAvatarSvg look={animated} color={color} size={size} />
      </span>
    );
  }
  const season = /^(S\d+):avatar:/.exec(avatar)?.[1];
  const rows = AVATAR_PX[avatar] ?? (season ? SEASON_PX : BOOK_SHAPE);
  const w = rows[0]!.length;
  const h = rows.length;
  const box = Math.max(w, h) + 4;
  return (
    <span
      className="px-avatar"
      style={{ width: size, height: size, ['--avatar-color' as string]: color }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <svg viewBox={`0 0 ${box} ${box}`} width={size} height={size} shapeRendering="crispEdges">
        <path
          d={pathOf(rows)}
          fill={color}
          transform={`translate(${(box - w) / 2} ${(box - h) / 2})`}
        />
      </svg>
      {season && <span className="px-avatar-season">{season}</span>}
    </span>
  );
}
