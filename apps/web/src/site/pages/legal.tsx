import { LegalNotice, Privacy, Sales, Terms } from '../../pages/Legal';
import { Partners } from '../../pages/Partners';
import type { SitePage } from '../types';

/** Mêmes composants que dans le jeu : un seul texte à tenir à jour. */
const UPDATED = '2026-12-20';

export const LEGAL_PAGES: SitePage[] = [
  {
    path: '/partenaires',
    title: 'Les partenaires de Pixpedia',
    description: 'IGDB, Twitch et les partenaires qui rendent Pixpedia possible.',
    updated: UPDATED,
    body: () => <Partners />,
  },
  {
    path: '/mentions-legales',
    title: 'Mentions légales de Pixpedia',
    description: 'Éditeurs, hébergement, marques et données des jeux.',
    updated: UPDATED,
    body: () => <LegalNotice />,
  },
  {
    path: '/confidentialite',
    title: 'Politique de confidentialité de Pixpedia',
    description: 'Données collectées, cookies, publicité, durées de conservation et droits.',
    updated: UPDATED,
    body: () => <Privacy />,
  },
  {
    path: '/cgu',
    title: 'Conditions générales d’utilisation de Pixpedia',
    description: 'Les règles du service : compte, cartes, comportement, contenu.',
    updated: UPDATED,
    body: () => <Terms />,
  },
  {
    path: '/cgv',
    title: 'Conditions générales de vente de Pixpedia',
    description: 'Conditions applicables aux Octets et à l’abonnement Pixpedia+.',
    updated: UPDATED,
    body: () => <Sales />,
  },
];
