import { PixLoading } from '../../pix/PixMoments';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ACHIEVEMENT_CATEGORIES, ACHIEVEMENT_CATEGORY_LABELS } from '@pixpedia/shared';
import { api, errorMessage, type AchievementsView } from '../../api';
import { AchievementIcon } from '../../components/AchievementIcon';
import { Progress } from '../../components/Progress';

const date = (s: string) => new Date(s).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
type Filter = 'all' | 'tiers' | (typeof ACHIEVEMENT_CATEGORIES)[number];
type Special = AchievementsView['specials'][number];

const rewardText = (r: Special['reward']) =>
  !r
    ? ''
    : r.kind === 'shards'
      ? `+${r.amount} éclats`
      : r.kind === 'title'
        ? `Titre « ${r.label} »`
        : 'Badge';

/**
 * Succès : paliers par compteur (éclats) et catalogue (retours D2) par catégorie, avec icône,
 * description, récompense et progression ; secrets cachés tant qu'ils ne sont pas débloqués.
 */
export function Achievements() {
  const [view, setView] = useState<AchievementsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  useEffect(() => {
    api<AchievementsView>('/achievements').then(setView, (err) => setError(errorMessage(err)));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;
  const specials = (view.specials ?? []).filter((s) => filter === 'all' || s.category === filter);
  const filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'Tous' },
    { key: 'tiers', label: 'Paliers' },
    ...ACHIEVEMENT_CATEGORIES.map((c) => ({ key: c, label: ACHIEVEMENT_CATEGORY_LABELS[c] })),
  ];
  return (
    <section className="friends achievements" data-testid="achievements">
      <header className="collection-head">
        <h1>Succès</h1>
        <Link to="/moi" className="btn btn-ghost btn-small">
          Mon profil
        </Link>
      </header>
      <Progress owned={view.done} total={view.total} label="Succès débloqués" />
      <div className="filters-chips" role="group" aria-label="Catégorie">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`ach-chip${filter === f.key ? ' is-on' : ''}`}
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
            data-testid={`achievement-filter-${f.key}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filter !== 'tiers' && specials.length > 0 && (
        <ul className="achievement-grid" data-testid="achievement-specials">
          {specials.map((s) => (
            <li
              key={s.code}
              className={`panel achievement-card${s.done ? ' is-done' : ''}${s.secret && !s.done ? ' is-secret' : ''}`}
              data-testid={`special-${s.code}`}
              title={s.achievedAt ? `Débloqué le ${date(s.achievedAt)}` : undefined}
            >
              <AchievementIcon icon={s.icon} />
              <div className="achievement-card-text">
                <strong>{s.title}</strong>
                <span className="small">{s.description}</span>
                <span className="px-label muted">
                  {ACHIEVEMENT_CATEGORY_LABELS[s.category]}
                  {s.seasonal ? ' · cette saison' : ''}
                  {s.reward ? ` · ${rewardText(s.reward)}` : ''}
                </span>
                {s.progress && !s.done && s.progress.target > 1 && (
                  <Progress owned={s.progress.value} total={s.progress.target} label={s.title} />
                )}
              </div>
              {s.done && (
                <span className="success" aria-label="Débloqué">
                  ★
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {(filter === 'all' || filter === 'tiers') && (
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
      )}
    </section>
  );
}
