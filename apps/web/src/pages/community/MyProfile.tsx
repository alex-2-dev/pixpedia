import { Navigate } from 'react-router-dom';
import { useFeature } from '../../flags';
import { useSession } from '../../session';

/**
 * Onglet « Profil » : son profil public quand le lot Communauté est ouvert, sinon les
 * paramètres (avant le lot 5, le profil se résumait aux réglages).
 */
export function MyProfile() {
  const { me } = useSession();
  const community = useFeature('FEATURE_COMMUNITY');
  if (!me) return null;
  return (
    <Navigate to={community ? `/joueur/${encodeURIComponent(me.username)}` : '/reglages'} replace />
  );
}
