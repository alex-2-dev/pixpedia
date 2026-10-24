import type { CSSProperties, ReactNode } from 'react';

/**
 * Grille de cartes commune (classeur, sets, catalogue, albums, saison, profil, échanges) : 2 cartes
 * par ligne sous 400 px, 3 de 400 à 640 px (`useGridCardWidth` donne la largeur des cartes).
 */
export function CardGrid({
  width,
  className,
  testId,
  children,
}: {
  width: number;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <ul
      className={`card-grid${className ? ` ${className}` : ''}`}
      data-testid={testId}
      style={{ '--card-w': `${width}px` } as CSSProperties}
    >
      {children}
    </ul>
  );
}
