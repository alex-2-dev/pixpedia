import { useState } from 'react';
import { api, errorMessage, type FriendStatus } from '../../api';

/** Actions d'amitié sur un joueur (profil, page Amis, notifications). */
export function useFriendActions(onDone: () => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (path: string, method: 'POST' | 'DELETE') => {
    setPending(true);
    setError(null);
    api(path, { method })
      .then(onDone, (err) => setError(errorMessage(err)))
      .finally(() => setPending(false));
  };
  const name = (u: string) => encodeURIComponent(u);
  return {
    pending,
    error,
    add: (u: string) => run(`/friends/${name(u)}`, 'POST'),
    accept: (u: string) => run(`/friends/${name(u)}/accept`, 'POST'),
    remove: (u: string) => run(`/friends/${name(u)}`, 'DELETE'),
    block: (u: string) => run(`/blocks/${name(u)}`, 'POST'),
    unblock: (u: string) => run(`/blocks/${name(u)}`, 'DELETE'),
  };
}

export const FRIEND_LABEL: Record<FriendStatus, string> = {
  none: 'Ajouter en ami',
  outgoing: 'Demande envoyée',
  incoming: 'Accepter la demande',
  friend: 'Ami',
};
