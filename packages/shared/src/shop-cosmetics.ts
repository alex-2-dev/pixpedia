/**
 * Objets de profil vendus en Octets (12/12) : cadres d'avatar, fonds de profil, avatars animés
 * et dos de carte décoratifs. Des objets FIXES, décrits avant l'achat : jamais de hasard, jamais
 * revendables ni échangeables (règle JONUM). Les visuels sont des données (couleurs, motifs,
 * grilles pixel) : le dashboard crée une offre en choisissant un visuel de ce catalogue.
 *
 * Références en base (`user_cosmetics.cosmetic_ref`, `shop_offers.ref`) : `shop:<type>:<code>`.
 */

/** Types d'offre de la boutique d'Octets (`shop_offers.kind`). */
export const SHOP_OFFER_KINDS = [
  'pix',
  'title',
  'avatar',
  'frame',
  'background',
  'card_back',
] as const;
export type ShopOfferKind = (typeof SHOP_OFFER_KINDS)[number];
export const SHOP_OFFER_KIND_LABELS: Record<ShopOfferKind, string> = {
  pix: 'Tenue de Pix',
  title: 'Titre',
  avatar: 'Avatar animé',
  frame: 'Cadre d’avatar',
  background: 'Fond de profil',
  card_back: 'Dos de carte',
};

/** Types d'objet de profil avec un visuel dans ce catalogue. */
export type ProfileCosmeticKind = 'avatar' | 'frame' | 'background' | 'card_back';

/** Cadre autour de l'avatar. `animated` : mouvement lent (coupé en mode réduit). */
export interface ProfileFrame {
  code: string;
  name: string;
  style: 'solid' | 'double' | 'dashed' | 'corners' | 'checker' | 'neon' | 'rainbow';
  colors: readonly [string, string];
  animated?: boolean;
}

/** Fond de l'en-tête du profil : une couleur de base et un motif pixel. */
export interface ProfileBackground {
  code: string;
  name: string;
  pattern: 'grid' | 'stars' | 'scanlines' | 'checker' | 'diagonal' | 'circuit' | 'aurora';
  base: string;
  accent: string;
  animated?: boolean;
}

/** Avatar animé : 2 à 4 images 8×8 (`#` = couleur de l'avatar, `*` = couleur d'accent). */
export interface AnimatedAvatar {
  code: string;
  name: string;
  frames: readonly (readonly string[])[];
  accent: string;
  /** Images par seconde. */
  fps: number;
}

/** Dos de carte décoratif (dos standard repeint : jamais pendant une ouverture de pack). */
export interface DecorCardBack {
  code: string;
  name: string;
  /** Cadre, fond, motif, livre, texte. */
  colors: { ring: string; base: string; pattern: string; book: string; accent: string };
  pattern: 'grid' | 'diagonal' | 'checker' | 'dots' | 'scanlines' | 'circuit';
}

export const PROFILE_FRAMES: readonly ProfileFrame[] = [
  { code: 'rune', name: 'Cadre rune', style: 'solid', colors: ['#4FE3D1', '#120E1A'] },
  { code: 'or', name: 'Cadre doré', style: 'double', colors: ['#F2C14E', '#8A6A1F'] },
  { code: 'braise', name: 'Cadre braise', style: 'corners', colors: ['#FF8A3D', '#E04848'] },
  { code: 'damier', name: 'Cadre damier', style: 'checker', colors: ['#EADFC8', '#2E2639'] },
  { code: 'pointille', name: 'Cadre pointillé', style: 'dashed', colors: ['#A05CFF', '#120E1A'] },
  {
    code: 'neon',
    name: 'Cadre néon',
    style: 'neon',
    colors: ['#FF4FB0', '#3D8BFF'],
    animated: true,
  },
  {
    code: 'arc-en-ciel',
    name: 'Cadre arc-en-ciel',
    style: 'rainbow',
    colors: ['#4FE3D1', '#FF4FB0'],
    animated: true,
  },
  // Boutique d'éclats liés (15/12) : jamais vendus en Octets.
  { code: 'cristal', name: 'Cadre cristal', style: 'solid', colors: ['#9FD8FF', '#120E1A'] },
  { code: 'prisme', name: 'Cadre prisme', style: 'double', colors: ['#C7A6FF', '#2E2639'] },
  { code: 'facettes', name: 'Cadre facettes', style: 'corners', colors: ['#9FD8FF', '#C7A6FF'] },
];

export const PROFILE_BACKGROUNDS: readonly ProfileBackground[] = [
  { code: 'grille', name: 'Grille rétro', pattern: 'grid', base: '#1E1828', accent: '#4FE3D1' },
  {
    code: 'nuit',
    name: 'Nuit étoilée',
    pattern: 'stars',
    base: '#120E1A',
    accent: '#EADFC8',
    animated: true,
  },
  {
    code: 'crt',
    name: 'Écran cathodique',
    pattern: 'scanlines',
    base: '#10261F',
    accent: '#39FF6A',
  },
  { code: 'arcade', name: 'Sol d’arcade', pattern: 'checker', base: '#2E2639', accent: '#A05CFF' },
  {
    code: 'vitesse',
    name: 'Bandes de vitesse',
    pattern: 'diagonal',
    base: '#2A1410',
    accent: '#FF8A3D',
  },
  {
    code: 'circuit',
    name: 'Circuit imprimé',
    pattern: 'circuit',
    base: '#0F1F24',
    accent: '#3D8BFF',
  },
  {
    code: 'aurore',
    name: 'Aurore',
    pattern: 'aurora',
    base: '#120E1A',
    accent: '#4FE3D1',
    animated: true,
  },
  // Boutique d'éclats liés (15/12).
  {
    code: 'poussiere',
    name: 'Poussière d’éclats',
    pattern: 'stars',
    base: '#141024',
    accent: '#9FD8FF',
  },
  {
    code: 'mine',
    name: 'Mine de cristal',
    pattern: 'diagonal',
    base: '#1A1420',
    accent: '#C7A6FF',
  },
];

export const ANIMATED_AVATARS: readonly AnimatedAvatar[] = [
  {
    code: 'fantome',
    name: 'Fantôme qui flotte',
    accent: '#120E1A',
    fps: 3,
    frames: [
      [
        '..####..',
        '.######.',
        '##*##*##',
        '########',
        '########',
        '########',
        '##.##.##',
        '#.#..#.#',
      ],
      [
        '........',
        '..####..',
        '.######.',
        '##*##*##',
        '########',
        '########',
        '########',
        '.#.##.#.',
      ],
    ],
  },
  {
    code: 'coeur',
    name: 'Cœur qui bat',
    accent: '#F4F1EA',
    fps: 3,
    frames: [
      [
        '........',
        '.##..##.',
        '########',
        '##*#####',
        '.######.',
        '..####..',
        '...##...',
        '........',
      ],
      [
        '.##..##.',
        '########',
        '##*#####',
        '########',
        '########',
        '.######.',
        '..####..',
        '...##...',
      ],
    ],
  },
  {
    code: 'piece',
    name: 'Pièce qui tourne',
    accent: '#120E1A',
    fps: 5,
    frames: [
      [
        '..####..',
        '.######.',
        '##*##*##',
        '##*##*##',
        '##*##*##',
        '##*##*##',
        '.######.',
        '..####..',
      ],
      [
        '...##...',
        '..####..',
        '..#**#..',
        '..#**#..',
        '..#**#..',
        '..#**#..',
        '..####..',
        '...##...',
      ],
      [
        '...##...',
        '...##...',
        '...##...',
        '...##...',
        '...##...',
        '...##...',
        '...##...',
        '...##...',
      ],
      [
        '...##...',
        '..####..',
        '..#**#..',
        '..#**#..',
        '..#**#..',
        '..#**#..',
        '..####..',
        '...##...',
      ],
    ],
  },
  {
    code: 'manette',
    name: 'Manette qui clignote',
    accent: '#E04848',
    fps: 2,
    frames: [
      [
        '........',
        '.######.',
        '########',
        '#.#*##*#',
        '###*####',
        '#.#*##*#',
        '########',
        '.##..##.',
      ],
      [
        '........',
        '.######.',
        '########',
        '#.#.##.#',
        '###.####',
        '#.#.##.#',
        '########',
        '.##..##.',
      ],
    ],
  },
  {
    code: 'flamme',
    name: 'Flamme vive',
    accent: '#F2C14E',
    fps: 4,
    frames: [
      [
        '...#....',
        '..##....',
        '..###.#.',
        '.####.#.',
        '.#####*#',
        '##*##**#',
        '#**#***#',
        '.######.',
      ],
      [
        '....#...',
        '...##...',
        '.#.###..',
        '.#.####.',
        '#*#####.',
        '#**##*##',
        '#***#**#',
        '.######.',
      ],
    ],
  },
  {
    code: 'envahisseur',
    name: 'Envahisseur',
    accent: '#120E1A',
    fps: 2,
    frames: [
      [
        '..#..#..',
        '...##...',
        '..####..',
        '.#*##*#.',
        '########',
        '#.####.#',
        '#.#..#.#',
        '...##...',
      ],
      [
        '..#..#..',
        '#..##..#',
        '#.####.#',
        '##*##*##',
        '########',
        '.######.',
        '..#..#..',
        '.#....#.',
      ],
    ],
  },
];

export const DECOR_CARD_BACKS: readonly DecorCardBack[] = [
  {
    code: 'minuit',
    name: 'Dos minuit',
    pattern: 'dots',
    colors: {
      ring: '#3D8BFF',
      base: '#101A33',
      pattern: '#3D8BFF',
      book: '#EADFC8',
      accent: '#3D8BFF',
    },
  },
  {
    code: 'braise',
    name: 'Dos braise',
    pattern: 'diagonal',
    colors: {
      ring: '#FF8A3D',
      base: '#2A1410',
      pattern: '#FF8A3D',
      book: '#EADFC8',
      accent: '#FF8A3D',
    },
  },
  {
    code: 'foret',
    name: 'Dos forêt',
    pattern: 'checker',
    colors: {
      ring: '#3FB27F',
      base: '#10261F',
      pattern: '#3FB27F',
      book: '#EADFC8',
      accent: '#39FF6A',
    },
  },
  {
    code: 'parchemin',
    name: 'Dos parchemin',
    pattern: 'grid',
    colors: {
      ring: '#EADFC8',
      base: '#3A3147',
      pattern: '#EADFC8',
      book: '#EADFC8',
      accent: '#F2C14E',
    },
  },
  {
    code: 'crt',
    name: 'Dos cathodique',
    pattern: 'scanlines',
    colors: {
      ring: '#39FF6A',
      base: '#0B1A12',
      pattern: '#39FF6A',
      book: '#39FF6A',
      accent: '#39FF6A',
    },
  },
  {
    code: 'circuit',
    name: 'Dos circuit',
    pattern: 'circuit',
    colors: {
      ring: '#A05CFF',
      base: '#1A1030',
      pattern: '#A05CFF',
      book: '#EADFC8',
      accent: '#FF4FB0',
    },
  },
  // Boutique d'éclats liés (15/12).
  {
    code: 'cristal',
    name: 'Dos cristal',
    pattern: 'dots',
    colors: {
      ring: '#9FD8FF',
      base: '#141024',
      pattern: '#9FD8FF',
      book: '#EADFC8',
      accent: '#C7A6FF',
    },
  },
];

const CATALOG = {
  avatar: ANIMATED_AVATARS,
  frame: PROFILE_FRAMES,
  background: PROFILE_BACKGROUNDS,
  card_back: DECOR_CARD_BACKS,
} as const;

/** Type de cosmétique en base (`user_cosmetics.kind`) d'un type d'objet de profil. */
export const COSMETIC_KIND_OF: Record<ProfileCosmeticKind, string> = {
  avatar: 'avatar',
  frame: 'frame',
  background: 'background',
  card_back: 'cardBack',
};

/** Référence d'un objet de profil acheté : `shop:frame:neon`. */
export function shopCosmeticRef(kind: ProfileCosmeticKind, code: string): string {
  return `shop:${COSMETIC_KIND_OF[kind]}:${code}`;
}

/** Lit une référence `shop:<type>:<code>` d'un objet du catalogue (sinon `null`). */
export function parseShopCosmetic(
  ref: string | null | undefined,
): { kind: ProfileCosmeticKind; code: string } | null {
  const m = /^shop:(avatar|frame|background|cardBack):([a-z0-9-]{2,40})$/.exec(ref ?? '');
  if (!m) return null;
  const kind = (m[1] === 'cardBack' ? 'card_back' : m[1]) as ProfileCosmeticKind;
  return CATALOG[kind].some((x) => x.code === m[2]) ? { kind, code: m[2]! } : null;
}

export const animatedAvatarOf = (ref: string | null | undefined) => {
  const p = parseShopCosmetic(ref);
  return p?.kind === 'avatar' ? ANIMATED_AVATARS.find((a) => a.code === p.code)! : null;
};
export const profileFrameOf = (ref: string | null | undefined) => {
  const p = parseShopCosmetic(ref);
  return p?.kind === 'frame' ? PROFILE_FRAMES.find((a) => a.code === p.code)! : null;
};
export const profileBackgroundOf = (ref: string | null | undefined) => {
  const p = parseShopCosmetic(ref);
  return p?.kind === 'background' ? PROFILE_BACKGROUNDS.find((a) => a.code === p.code)! : null;
};
export const decorCardBackOf = (ref: string | null | undefined) => {
  const p = parseShopCosmetic(ref);
  return p?.kind === 'card_back' ? DECOR_CARD_BACKS.find((a) => a.code === p.code)! : null;
};

/** Nom d'un objet de profil du catalogue (`null` si la référence n'en est pas un). */
export function shopCosmeticName(ref: string): string | null {
  const p = parseShopCosmetic(ref);
  return p ? CATALOG[p.kind].find((x) => x.code === p.code)!.name : null;
}

/** Visuels proposés au dashboard pour un type d'offre (code et nom). */
export function shopCatalogFor(kind: ProfileCosmeticKind) {
  return CATALOG[kind].map((x) => ({ code: x.code, name: x.name }));
}

/**
 * Contrôle d'une offre créée depuis le dashboard (12/12) : la référence doit exister dans le
 * catalogue de son type (titre : texte de 2 à 40 caractères ; tenue de Pix : vérifiée en base),
 * et la fin de vente, si elle est donnée, après le début. Renvoie un code d'erreur, ou `null`.
 */
export function shopOfferError(input: {
  kind: ShopOfferKind;
  ref: string;
  availableFrom?: Date | null;
  availableUntil?: Date | null;
}): 'offer_ref_unknown' | 'offer_dates' | null {
  const { kind, ref } = input;
  if (kind === 'title') {
    const t = ref.trim();
    if (t.length < 2 || t.length > 40) return 'offer_ref_unknown';
  } else if (kind !== 'pix' && !CATALOG[kind].some((x) => x.code === ref)) {
    return 'offer_ref_unknown';
  }
  if (input.availableFrom && input.availableUntil && input.availableUntil <= input.availableFrom) {
    return 'offer_dates';
  }
  return null;
}
