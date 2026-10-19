import { Link } from 'react-router-dom';

/** Pseudo d'un joueur : ouvre sa fiche dans le dashboard (recherche par pseudo). */
export function PlayerLink({ username, className }: { username: string; className?: string }) {
  return (
    <Link to={`/joueurs?recherche=${encodeURIComponent(username)}`} className={className}>
      {username}
    </Link>
  );
}
