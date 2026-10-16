import { Link } from 'react-router-dom';
import { useFeature } from '../../flags';

/** Pseudo d'un joueur : lien vers son profil quand le lot Communauté est ouvert. */
export function PlayerLink({ username, className }: { username: string; className?: string }) {
  const community = useFeature('FEATURE_COMMUNITY');
  if (!community) return <strong className={className}>{username}</strong>;
  return (
    <Link
      to={`/joueur/${encodeURIComponent(username)}`}
      className={`player-link ${className ?? ''}`}
    >
      {username}
    </Link>
  );
}
