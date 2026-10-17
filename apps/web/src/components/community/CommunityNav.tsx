import { useFeature } from '../../flags';
import { NavLink, useLocation } from 'react-router-dom';

/** Onglets de la Communauté : fil d'activité, amis, clan. */
export function CommunityNav() {
  const { pathname } = useLocation();
  const trades = useFeature('FEATURE_TRADES');
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'is-active' : '');
  return (
    <nav className="segmented collection-nav" aria-label="Communauté">
      <NavLink to="/communaute" end className={cls}>
        Fil
      </NavLink>
      <NavLink to="/amis" className={cls}>
        Amis
      </NavLink>
      {trades && (
        <NavLink to="/echanges" className={cls}>
          Échanges
        </NavLink>
      )}
      {/* La fiche d'un clan (`/clans/:tag`) reste sous l'onglet Clan. */}
      <NavLink
        to="/clan"
        className={({ isActive }) => cls({ isActive: isActive || pathname.startsWith('/clans/') })}
      >
        Clan
      </NavLink>
    </nav>
  );
}
