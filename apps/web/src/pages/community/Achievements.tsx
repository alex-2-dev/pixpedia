import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, type AchievementsView } from '../../api';
import { Progress } from '../../components/Progress';

const date = (s: string) => new Date(s).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });

/** Succès (lot 6, §5.8) : paliers permanents, éclats à chaque palier, prochain objectif. */
export function Achievements() {
  const [view, setView] = useState<AchievementsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<AchievementsView>('/achievements').then(setView, (err) => setError(errorMessage(err)));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!view) return <p className="muted">Chargement…</p>;
  return (
    <section className="friends achievements" data-testid="achievements">
      <header className="collection-head">
        <h1>Succès</h1>
        <Link to="/moi" className="btn btn-ghost btn-small">
          Mon profil
        </Link>
      </header>
      <Progress owned={view.done} total={view.total} label="Succès débloqués" />
      <ul className="achievement-list">
        {view.metrics.map((m) => (
          <li key={m.metric} className="panel" data-testid={`achievement-${m.metric}`}>
            <header className="trade-head">
              <h2>{m.title}</h2>
              <span className="px-label muted">{m.value}</span>
            </header>
            {m.next ? (
              <>
                <span className="small">
                  Prochain : {m.next.label} · +{m.next.shards} éclats
                </span>
                <Progress
                  owned={Math.min(m.value, m.next.target)}
                  total={m.next.target}
                  label={m.next.label}
                />
              </>
            ) : (
              <span className="success small">Tous les paliers sont faits !</span>
            )}
            <ol className="achievement-tiers">
              {m.tiers.map((t) => (
                <li
                  key={t.tier}
                  className={t.done ? 'is-done' : ''}
                  title={t.achievedAt ? `Le ${date(t.achievedAt)}` : undefined}
                >
                  <span aria-hidden="true">{t.done ? '★' : '☆'}</span> {t.label}
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ul>
    </section>
  );
}
