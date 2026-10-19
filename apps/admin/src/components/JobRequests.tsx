import { useEffect, useState } from 'react';
import { api } from '../api';

export interface JobRequest {
  id: number;
  kind: string;
  params: Record<string, unknown>;
  by: string | null;
  requested_at: string;
  started_at: string | null;
  finished_at: string | null;
  status: 'pending' | 'running' | 'done' | 'error';
  output: string | null;
}

const STATUS: Record<JobRequest['status'], string> = {
  pending: 'en attente du worker',
  running: 'en cours',
  done: 'terminé',
  error: 'en erreur',
};

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Europe/Paris',
      })
    : '—';

/**
 * Tâches demandées au worker (simulations, imports) : état, rafraîchi toutes les 10 s tant
 * qu'une tâche n'est pas finie, et la sortie de la commande.
 */
export function JobRequests({ path, reloadKey }: { path: string; reloadKey: number }) {
  const [list, setList] = useState<JobRequest[]>([]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api<{ requests: JobRequest[] }>(path).then(
        (r) => {
          if (!alive) return;
          setList(r.requests);
          if (r.requests.some((x) => x.status === 'pending' || x.status === 'running'))
            timer = setTimeout(load, 10_000);
        },
        () => undefined,
      );
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, reloadKey]);
  if (!list.length) return <p className="muted">Aucune demande pour l’instant.</p>;
  return (
    <ul className="job-requests" data-testid="job-requests">
      {list.map((r) => (
        <li key={r.id} className={`job-${r.status}`}>
          <p>
            <strong>#{r.id}</strong> · {STATUS[r.status]} · demandé par {r.by ?? '—'} le{' '}
            {when(r.requested_at)}
            {r.finished_at && ` · fini ${when(r.finished_at)}`}
            <span className="muted small"> · {JSON.stringify(r.params)}</span>
          </p>
          {r.output && (
            <details open={r.id === list[0]!.id}>
              <summary>Sortie</summary>
              <pre className="job-output">{r.output}</pre>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
