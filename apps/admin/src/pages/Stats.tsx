import { useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../api';

interface StatsData {
  days: number;
  metrics: Record<string, string>;
  targets: Record<string, [number | null, number | null]>;
  points: { day: string; metric: string; value: number | null }[];
}

const fmt = (v: number | null | undefined) =>
  v === null || v === undefined
    ? '—'
    : Math.abs(v) >= 100
      ? String(Math.round(v))
      : String(Math.round(v * 10) / 10);

/** Courbe d'un indicateur, en SVG : bande verte = cible §26.12. */
function Chart({
  label,
  points,
  target,
}: {
  label: string;
  points: { day: string; value: number | null }[];
  target?: [number | null, number | null];
}) {
  const W = 320;
  const H = 120;
  const pad = 8;
  const values = points.map((p) => p.value).filter((v): v is number => v !== null);
  const last = [...points].reverse().find((p) => p.value !== null)?.value ?? null;
  const lo = Math.min(...values, target?.[0] ?? Infinity, 0);
  const hi = Math.max(...values, target?.[1] ?? -Infinity, 1);
  const x = (i: number) => pad + (i / Math.max(1, points.length - 1)) * (W - pad * 2);
  const y = (v: number) => H - pad - ((v - lo) / (hi - lo || 1)) * (H - pad * 2);
  const path = points
    .map((p, i) => (p.value === null ? null : `${x(i)},${y(p.value)}`))
    .filter(Boolean)
    .join(' ');
  const ok =
    last === null || !target
      ? null
      : (target[0] === null || last >= target[0]) && (target[1] === null || last <= target[1]);
  return (
    <figure className="stat-chart">
      <figcaption>
        <span>{label}</span>
        <strong className={ok === false ? 'error' : ok ? 'success' : undefined}>{fmt(last)}</strong>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} : ${fmt(last)}`}>
        {target && (
          <rect
            className="stat-target"
            x={pad}
            width={W - pad * 2}
            y={y(Math.min(hi, target[1] ?? hi))}
            height={Math.max(
              0,
              y(Math.max(lo, target[0] ?? lo)) - y(Math.min(hi, target[1] ?? hi)),
            )}
          />
        )}
        <polyline className="stat-line" points={path} />
        {points.map((p, i) =>
          p.value === null ? null : (
            <circle key={p.day} className="stat-dot" cx={x(i)} cy={y(p.value)} r={2}>
              <title>{`${p.day} : ${fmt(p.value)}`}</title>
            </circle>
          ),
        )}
      </svg>
      {target && (
        <p className="muted small">
          Cible : {target[0] !== null ? `≥ ${target[0]}` : ''}
          {target[0] !== null && target[1] !== null ? ' et ' : ''}
          {target[1] !== null ? `≤ ${target[1]}` : ''}
        </p>
      )}
    </figure>
  );
}

/** Indicateurs de pilotage (§26.12) sur 7, 30 ou 90 jours. */
export function StatsPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<StatsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<StatsData>(`/admin/stats/daily?days=${days}`).then(setData, (e) =>
      setError(errorMessage(e)),
    );
  }, [days]);
  const series = useMemo(() => {
    if (!data) return [];
    const daysList: string[] = [];
    const start = new Date();
    for (let i = data.days; i >= 1; i--) {
      const d = new Date(start.getTime() - i * 86_400_000);
      daysList.push(d.toISOString().slice(0, 10));
    }
    return Object.entries(data.metrics).map(([metric, label]) => ({
      metric,
      label,
      target: data.targets[metric],
      points: daysList.map((day) => ({
        day,
        value: data.points.find((p) => p.metric === metric && p.day === day)?.value ?? null,
      })),
    }));
  }, [data]);
  return (
    <section className="admin admin-page" data-testid="stats-page">
      <h1>Statistiques</h1>
      <div className="row-actions">
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            type="button"
            className={`btn btn-small${d === days ? '' : ' btn-ghost'}`}
            onClick={() => setDays(d)}
          >
            {d} jours
          </button>
        ))}
        <span className="muted small">
          Calculés chaque nuit (job daily-stats). Recalcul : page Configuration.
        </span>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="stat-grid">
        {series.map((s) => (
          <Chart key={s.metric} label={s.label} points={s.points} target={s.target} />
        ))}
      </div>
    </section>
  );
}
