import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api';
import { avatarSrc } from '../../components/community/Avatar';
import { PlayerLink } from '../../components/community/PlayerLink';

interface UploadRow {
  id: number;
  username: string;
  createdAt: string;
  url: string;
}
const STATUSES = [
  ['pending', 'À valider'],
  ['approved', 'Validées'],
  ['rejected', 'Refusées'],
] as const;

/**
 * Photos de profil importées (lot 5) : rien n'est montré aux autres joueurs avant d'être
 * validé ici. Une image validée peut encore être retirée (refus), le joueur est prévenu.
 */
export function AvatarsTab({ refresh }: { refresh: () => void }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number][0]>('pending');
  const [rows, setRows] = useState<UploadRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ avatars: UploadRow[] }>(`/admin/avatars?status=${status}`).then(
      (r) => setRows(r.avatars),
      (err) => setError(errorMessage(err)),
    );
  }, [status]);
  useEffect(load, [load]);
  const review = (id: number, approve: boolean) =>
    api(`/admin/avatars/${id}`, { method: 'POST', body: { approve } }).then(
      () => {
        load();
        refresh();
      },
      (err) => setError(errorMessage(err)),
    );
  return (
    <div className="admin-avatars" data-testid="admin-avatars">
      <div className="segmented" role="group" aria-label="Statut">
        {STATUSES.map(([s, label]) => (
          <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
            {label}
          </button>
        ))}
      </div>
      <p className="muted small">
        Refuser : nudité, violence, haine, photo d’une autre personne, informations personnelles
        (visage d’un mineur, adresse, numéro), publicité. Dans le doute, refuser.
      </p>
      {error && <p className="error">{error}</p>}
      {rows && !rows.length && <p className="muted">Rien ici.</p>}
      <ul className="admin-avatar-list">
        {rows?.map((r) => (
          <li key={r.id} className="panel">
            <img src={avatarSrc(r.url)} alt={`Image de ${r.username}`} width={128} height={128} />
            <PlayerLink username={r.username} />
            <span className="px-label muted">
              {new Date(r.createdAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}
            </span>
            <span className="friend-actions">
              {status !== 'approved' && (
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => void review(r.id, true)}
                >
                  Valider
                </button>
              )}
              {status !== 'rejected' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => void review(r.id, false)}
                >
                  {status === 'approved' ? 'Retirer' : 'Refuser'}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
