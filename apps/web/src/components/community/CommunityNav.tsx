import { NavLink } from 'react-router-dom';

/** Onglets de la Communauté : fil d'activité, amis, clan. */
export function CommunityNav() {
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'is-active' : '');
  return (
    <nav className="segmented collection-nav" aria-label="Communauté">
      <NavLink to="/communaute" end className={cls}>
        Fil
      </NavLink>
      <NavLink to="/amis" className={cls}>
        Amis
      </NavLink>
      <NavLink to="/clan" className={cls}>
        Clan
      </NavLink>
    </nav>
  );
}
