/**
 * Bêta séparée (13/12, `docs/plan-beta-separee.md`) : bandeau permanent sur beta.pixpedia.fr, pour
 * qu'un testeur sache toujours qu'il n'est pas sur le jeu. Fixé au build (`VITE_PIXPEDIA_ENV=beta`).
 */
export const IS_BETA_ENV = import.meta.env.VITE_PIXPEDIA_ENV === 'beta';

export function BetaBanner() {
  if (!IS_BETA_ENV) return null;
  return (
    <div className="beta-env-banner" role="status" data-testid="beta-env-banner">
      <span className="px-label">Bêta</span>
      <span>
        Version de test : ta progression ici ne compte pas dans le jeu. Le vrai jeu est sur{' '}
        <a href="https://play.pixpedia.fr/">play.pixpedia.fr</a>.
      </span>
    </div>
  );
}
