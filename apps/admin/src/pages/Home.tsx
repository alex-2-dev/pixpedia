import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import type { Alert } from '../components/Shell';

interface HomeData {
  day: string;
  activePlayers: number;
  newAccounts: number;
  packsOpened: number;
  openReports: number;
  season: { code: string; name: string; status: string; playEndsAt: string | null } | null;
  event: { code: string; name: string; status: string } | null;
  alerts: Alert[];
  todo: { label: string; count: number; to: string }[];
}

/** Accueil : le tableau de bord du jour, les alertes et les tâches à faire. */
export function Home() {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<HomeData>('/admin/home').then(setData, (e) => setError(errorMessage(e)));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Chargement…</p>;
  const tiles: [string, number | string][] = [
    ['Joueurs actifs', data.activePlayers],
    ['Nouveaux comptes', data.newAccounts],
    ['Packs ouverts', data.packsOpened],
    ['Signalements ouverts', data.openReports],
  ];
  return (
    <section className="admin-home" data-testid="admin-home">
      <h1>Aujourd’hui</h1>
      <p className="muted small">Journée du {data.day} (heure de Paris)</p>
      <div className="kpis">
        {tiles.map(([label, n]) => (
          <div key={label} className="kpi">
            <span className="px-label muted">{label}</span>
            <strong>{n}</strong>
          </div>
        ))}
        <div className="kpi">
          <span className="px-label muted">Saison</span>
          <strong>{data.season ? `${data.season.code} · ${data.season.status}` : '—'}</strong>
        </div>
        <div className="kpi">
          <span className="px-label muted">Événement</span>
          <strong>{data.event ? `${data.event.name}` : '—'}</strong>
        </div>
      </div>
      {data.alerts.length > 0 && (
        <div className="panel">
          <h2>Alertes</h2>
          <ul className="alerts">
            {data.alerts.map((a, i) => (
              <li key={i} className={`alert-${a.level}`}>
                <Link to={a.to}>{a.text}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="panel">
        <h2>À faire</h2>
        <ul className="todo">
          {data.todo.map((t) => (
            <li key={t.label}>
              <Link to={t.to}>
                {t.label} <span className="tab-count">{t.count}</span>
              </Link>
            </li>
          ))}
          {!data.todo.length && <li className="muted">Rien en attente.</li>}
        </ul>
      </div>
    </section>
  );
}
