import { composePix, PIX_PALETTE, type PixColor, type PixMood } from '@pixpedia/shared';
import { t } from '../pix/i18n';
import type { PixKey } from '../pix/messages.fr';

/** Couleur d'un pixel ; `c` (couleur du clan, variable CSS) prend sa valeur par défaut. */
const couleur = (c: string) =>
  c === 'c' ? '#4FE3D1' : (PIX_PALETTE[c as PixColor] ?? PIX_PALETTE['#']);

/**
 * Pix immobile pour la page d'accueil : mêmes grilles et même palette que le jeu (shared `pix`),
 * sans le composant `Pix` (qui lit la session du joueur). Un pixel de la grille = `size` px,
 * toujours entier. La réplique vient de `pix/messages.fr.ts`, comme partout.
 */
export function PixFixe({
  mood,
  message,
  vars,
  size = 6,
}: {
  mood: PixMood;
  message: PixKey;
  vars?: Record<string, string | number>;
  size?: number;
}) {
  const grid = composePix(mood);
  const k = Math.max(1, Math.round(size));
  return (
    <figure className="pix">
      <svg
        className="pix__corps"
        width={12 * k}
        height={16 * k}
        viewBox="0 0 12 16"
        shapeRendering="crispEdges"
        aria-hidden="true"
      >
        {grid.flatMap((row, y) =>
          [...row].map((c, x) =>
            c === '.' ? null : (
              <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={couleur(c)} />
            ),
          ),
        )}
      </svg>
      <figcaption className="pix__bulle">
        <span className="visuellement-cache">Pix : </span>
        {t(message, vars)}
      </figcaption>
    </figure>
  );
}
