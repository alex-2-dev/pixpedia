import dark from './logo-dark.svg?raw';
import light from './logo-light.svg?raw';
import { BookMark } from '../card/pixel';

/** Grille du logo complet : 7 unités SVG par pixel, 52,7 × 13 pixels une fois recadré. */
const FULL_W = 369 / 7;
const FULL_H = 13;

/**
 * Logo officiel (« Livre de cartes », décision du 25/10) : `full` = livre + PIX + PEDIA
 * (texte vectorisé, aucune police à charger), `icon` = livre seul 16×13. `size` = taille d'un
 * pixel de la grille, toujours un entier (rendu net, `crispEdges`). `theme` : fond sombre ou clair.
 */
export function Logo({
  variant = 'full',
  theme = 'dark',
  size = 2,
  label = 'Pixpedia',
}: {
  variant?: 'full' | 'icon';
  theme?: 'dark' | 'light';
  size?: number;
  label?: string;
}) {
  const k = Math.max(1, Math.round(size));
  if (variant === 'icon') {
    return (
      <span className="brand-logo brand-logo-icon" role="img" aria-label={label}>
        <BookMark
          size={13 * k}
          col={theme === 'dark' ? '#EADFC8' : '#120E1A'}
          page={theme === 'dark' ? '#2E2639' : '#D8CDB5'}
        />
      </span>
    );
  }
  return (
    <span
      className="brand-logo"
      role="img"
      aria-label={label}
      style={{ width: Math.round(FULL_W * k), height: FULL_H * k }}
      // SVG du dépôt (apps/web/src/brand), jamais une donnée venue de l'extérieur.
      dangerouslySetInnerHTML={{ __html: theme === 'dark' ? dark : light }}
    />
  );
}
