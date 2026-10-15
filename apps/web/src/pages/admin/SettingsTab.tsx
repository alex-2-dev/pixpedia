import { useCallback, useEffect, useState } from 'react';
import type { EconomySource, FeatureFlag } from '@pixpedia/shared';
import { api, errorMessage } from '../../api';

interface FlagRow {
  key: FeatureFlag;
  label: string;
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}
interface JobRun {
  id: number;
  job: string;
  status: 'running' | 'ok' | 'error' | 'skipped';
  dryRun: boolean;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}
const STATUS_LABEL: Record<JobRun['status'], string> = {
  running: 'En cours',
  ok: 'OK',
  error: 'Erreur',
  skipped: 'Sauté',
};
interface EconomyEntry {
  key: string;
  value: unknown;
  source: EconomySource;
}

const SOURCE_LABEL: Record<EconomySource, string> = {
  default: 'Spec',
  global: 'Global',
  season: 'Saison',
};

const date = (s: string) =>
  new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

/** Valeur lisible : nombre, liste ou « clé valeur » d'un objet. */
function formatValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((v) => (typeof v === 'object' ? formatValue(v) : String(v))).join(' · ');
  }
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .map(([k, v]) => `${k} ${String(v)}`)
      .join(' · ');
  }
  return String(value);
}

/**
 * Lots et réglages : feature flags de chaque lot (effet immédiat, sans redéployer) et réglages
 * d'équilibrage effectifs. Les réglages se modifient dans le planificateur de saisons (lot 3).
 */
export function SettingsTab() {
  const [flags, setFlags] = useState<FlagRow[] | null>(null);
  const [economy, setEconomy] = useState<EconomyEntry[] | null>(null);
  const [runs, setRuns] = useState<JobRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<FeatureFlag | null>(null);

  const load = useCallback(() => {
    void api<{ flags: FlagRow[] }>('/admin/flags').then((r) => setFlags(r.flags));
    void api<{ entries: EconomyEntry[] }>('/admin/economy').then((r) => setEconomy(r.entries));
    void api<{ runs: JobRun[] }>('/admin/jobs').then((r) => setRuns(r.runs));
  }, []);
  useEffect(load, [load]);

  const toggle = async (flag: FlagRow) => {
    const verb = flag.enabled ? 'Couper' : 'Ouvrir';
    if (!window.confirm(`${verb} « ${flag.label} » pour tous les joueurs ?`)) return;
    setBusy(flag.key);
    try {
      await api(`/admin/flags/${flag.key}`, { method: 'PUT', body: { enabled: !flag.enabled } });
      setError(null);
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="admin-settings">
      <section className="panel">
        <h2>Lots</h2>
        <p className="muted">
          Un lot coupé reste invisible pour les joueurs ; les admins le voient pour le tester.
          Chaque changement est inscrit au journal.
        </p>
        {error && <p className="error">{error}</p>}
        {!flags ? (
          <p className="muted">Chargement…</p>
        ) : (
          <ul className="flag-list">
            {flags.map((f) => (
              <li key={f.key} className="flag-row" data-testid={`flag-${f.key}`}>
                <div className="flag-text">
                  <span>{f.label}</span>
                  <span className="px-label muted">
                    {f.key}
                    {f.updatedAt && ` · ${date(f.updatedAt)} par ${f.updatedBy ?? '—'}`}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={f.enabled}
                  aria-label={f.label}
                  className={`switch${f.enabled ? ' is-on' : ''}`}
                  disabled={busy !== null}
                  onClick={() => void toggle(f)}
                >
                  <span className="px-label">{f.enabled ? 'Ouvert' : 'Coupé'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <h2>Réglages d’équilibrage</h2>
        <p className="muted">
          Valeurs appliquées hors saison. Source : la spec (valeur de départ), un réglage global ou
          celui de la saison.
        </p>
        {!economy ? (
          <p className="muted">Chargement…</p>
        ) : (
          <div className="table-scroll">
            <table className="admin-log economy-table">
              <thead>
                <tr>
                  <th>Réglage</th>
                  <th>Valeur</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {economy.map((e) => (
                  <tr key={e.key}>
                    <td>
                      <code>{e.key}</code>
                    </td>
                    <td>{formatValue(e.value)}</td>
                    <td>
                      <span className={`px-label source-${e.source}`}>
                        {SOURCE_LABEL[e.source]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>Planificateur</h2>
        <p className="muted">Les 30 dernières exécutions des jobs du worker.</p>
        {!runs ? (
          <p className="muted">Chargement…</p>
        ) : !runs.length ? (
          <p className="muted">Aucune exécution pour l’instant.</p>
        ) : (
          <div className="table-scroll">
            <table className="admin-log">
              <thead>
                <tr>
                  <th>Début</th>
                  <th>Job</th>
                  <th>État</th>
                  <th>Détail</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td>{date(r.startedAt)}</td>
                    <td>
                      <code>{r.job}</code>
                      {r.dryRun && <span className="px-label muted"> · à sec</span>}
                    </td>
                    <td>
                      <span className={`px-label job-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                    </td>
                    <td>{r.error ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
