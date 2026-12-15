/**
 * Partenaires de Pixpedia (page `/partenaires`, 15/12). Pour en ajouter un : une entrée dans
 * `PARTNERS`, rien d'autre à toucher. `main` = partenaire principal (en grand, en haut).
 * Jamais de logo d'une marque sans son accord écrit : nom et texte seulement.
 */
export type PartnerCategory = 'main' | 'tcg' | 'video-games' | 'other';

export interface Partner {
  name: string;
  category: PartnerCategory;
  /** Une ou deux phrases : ce que le partenaire apporte au jeu. */
  description: string;
  url: string;
  /** Ville, pour une boutique physique. */
  city?: string;
}

export const PARTNER_SECTIONS: { category: Exclude<PartnerCategory, 'main'>; title: string }[] = [
  { category: 'tcg', title: 'Boutiques TCG' },
  { category: 'video-games', title: 'Boutiques de jeux vidéo' },
  { category: 'other', title: 'Autres partenaires' },
];

export const PARTNERS: Partner[] = [
  {
    name: 'IGDB',
    category: 'main',
    description:
      'La base de données des jeux vidéo. Chaque carte Pixpedia vient d’une fiche IGDB : nom, jaquette, date de sortie, genres et notes.',
    url: 'https://www.igdb.com',
  },
  {
    name: 'Twitch',
    category: 'main',
    description:
      'IGDB est un service de Twitch. Lie ton compte Twitch à Pixpedia pour te connecter et suivre les drops.',
    url: 'https://www.twitch.tv',
  },
];
