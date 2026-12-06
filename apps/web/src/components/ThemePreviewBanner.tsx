import { useSession } from '../session';
import { setThemePreview, useThemePreview } from '../uiTheme';

/**
 * Bandeau de l'aperçu du thème d'une saison (admins, bouton du dashboard) : rappelle que le
 * thème affiché n'est pas celui des joueurs et permet d'en sortir, sur toutes les pages.
 */
export function ThemePreviewBanner() {
  const { me } = useSession();
  const code = useThemePreview();
  if (!code || me?.role !== 'admin') return null;
  return (
    <div className="theme-preview-banner" role="status" data-testid="theme-preview-banner">
      <span>
        Aperçu thème <b>{code}</b>
        <span className="theme-preview-banner__long">, visible par toi seul</span>
      </span>
      <button
        type="button"
        className="btn btn-small"
        aria-label="Quitter l’aperçu"
        onClick={() => setThemePreview(null)}
      >
        Quitter<span className="theme-preview-banner__long"> l’aperçu</span>
      </button>
    </div>
  );
}
