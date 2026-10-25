import { PixLoading } from '../../pix/PixMoments';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, type QuestsView } from '../../api';
import { Progress } from '../../components/Progress';
import { useSession } from '../../session';

type Tab = 'game' | 'discord' | 'season';

/**
 * Quêtes (retours D3, D4) : niveau de compte, quêtes du jeu et de Discord (XP de compte),
 * chaîne de la saison par semaine (XP de passe et jetons). La récompense se réclame.
 */
export function Quests() {
  const { refresh } = useSession();
  const [view, setView] = useState<QuestsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('game');
  useEffect(() => {
    api<QuestsView>('/quests').then(
      (v) => {
        setView(v);
        if (v.season) setTab('season');
      },
      (err) => setError(errorMessage(err)),
    );
  }, []);

  const claim = async (kind: 'account' | 'season', code: string) => {
    setBusy(code);
    try {
      const r = await api<
        QuestsView & { reward: { accountXp?: number; passXp?: number; tokens?: number } }
      >('/quests/claim', { method: 'POST', body: { kind, code } });
      setView(r);
      setError(null);
      const g = r.reward;
      setDone(
        g.accountXp
          ? `+${g.accountXp} XP de compte`
          : [g.passXp ? `+${g.passXp} XP de passe` : '', g.tokens ? `+${g.tokens} jetons` : '']
              .filter(Boolean)
              .join(' · '),
      );
      void refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  if (!view) return error ? <p className="error">{error}</p> : <PixLoading />;
  const { level } = view;
  const tabs: { key: Tab; label: string }[] = [
    ...(view.season ? [{ key: 'season' as const, label: `Saison ${view.season.code}` }] : []),
    { key: 'game', label: 'En jeu' },
    { key: 'discord', label: 'Discord' },
  ];
  const account = view.account.filter((q) => q.category === tab);
  const allWeeks = view.season
    ? [...new Set(view.season.quests.map((q) => q.week))].sort((a, b) => a - b)
    : [];
  // Semaines débloquées et la prochaine ; les suivantes en une ligne.
  const nextLocked = allWeeks.find((w) => w > (view.season?.week ?? 0));
  const seasonWeeks = allWeeks.filter((w) => w <= (view.season?.week ?? 0) || w === nextLocked);
  const later = allWeeks.length - seasonWeeks.length;

  return (
    <section className="friends quests" data-testid="quests">
      <header className="collection-head">
        <h1>Quêtes</h1>
        <Link to="/succes" className="btn btn-ghost btn-small">
          Succès
        </Link>
      </header>
      <div className="panel quests-level" data-testid="account-level">
        <strong className="quests-level__n">Niveau {level.level}</strong>
        {level.need ? (
          <Progress owned={level.into} total={level.need} label="XP vers le niveau suivant" />
        ) : (
          <span className="success small">Niveau maximum !</span>
        )}
        <span className="small muted">
          L’XP de compte vient des missions et des quêtes ({level.xp} XP en tout).
        </span>
      </div>
      {error && <p className="error">{error}</p>}
      {done && (
        <p className="success" role="status">
          Récompense reçue : {done}
        </p>
      )}
      <div className="filters-chips" role="group" aria-label="Type de quêtes">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`ach-chip${tab === t.key ? ' is-on' : ''}`}
            aria-pressed={tab === t.key}
            onClick={() => setTab(t.key)}
            data-testid={`quests-tab-${t.key}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'discord' && account.some((q) => q.secondary) && (
        <p className="panel muted small">
          Les quêtes Discord se font sur ton compte principal (★ dans{' '}
          <Link to="/moi/comptes-lies">Mes comptes liés</Link>).
        </p>
      )}

      {tab !== 'season' && (
        <ul className="quest-list" data-testid={`quests-${tab}`}>
          {account.map((q) => (
            <QuestRow
              key={q.code}
              code={q.code}
              label={q.label}
              to={q.to}
              progress={q.progress}
              target={q.target}
              reward={`+${q.xp} XP`}
              done={q.done}
              claimed={!!q.claimedAt}
              busy={busy === q.code}
              onClaim={() => void claim('account', q.code)}
            />
          ))}
        </ul>
      )}

      {tab === 'season' && view.season && (
        <div data-testid="quests-season">
          <p className="muted small">
            {view.season.name} · semaine {view.season.week} : de nouvelles quêtes chaque semaine,
            pour l’XP du passe et des jetons de saison.
            {!view.season.playing && ' La saison est terminée : plus de récompense.'}
          </p>
          {seasonWeeks.map((w) => {
            const list = view.season!.quests.filter((q) => q.week === w);
            const locked = !list[0]!.unlocked;
            return (
              <div key={w} className={`quest-week${locked ? ' is-locked' : ''}`}>
                <p className="px-label muted">
                  Semaine {w}
                  {locked ? ' · bientôt' : ''}
                </p>
                <ul className="quest-list">
                  {list.map((q) => (
                    <QuestRow
                      key={q.code}
                      code={q.code}
                      label={locked ? '???' : q.label}
                      to={null}
                      progress={q.progress}
                      target={locked ? 0 : q.target}
                      reward={[
                        q.passXp ? `+${q.passXp} XP passe` : '',
                        q.tokens ? `+${q.tokens} jetons` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      done={q.done && view.season!.playing}
                      claimed={!!q.claimedAt}
                      busy={busy === q.code}
                      onClaim={() => void claim('season', q.code)}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
          {later > 0 && (
            <p className="muted small">
              Encore {later} semaine{later > 1 ? 's' : ''} de quêtes à venir.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function QuestRow(p: {
  code: string;
  label: string;
  to: string | null;
  progress: number;
  target: number;
  reward: string;
  done: boolean;
  claimed: boolean;
  busy: boolean;
  onClaim: () => void;
}) {
  return (
    <li
      className={`panel quest${p.claimed ? ' is-claimed' : p.done ? ' is-done' : ''}`}
      data-testid={`quest-${p.code}`}
    >
      <div className="quest__text">
        <strong>{p.to && !p.done ? <Link to={p.to}>{p.label}</Link> : p.label}</strong>
        <span className="px-label muted">{p.reward}</span>
        {p.target > 1 && !p.claimed && (
          <Progress owned={p.progress} total={p.target} label={p.label} />
        )}
      </div>
      {p.claimed ? (
        <span className="success" aria-label="Récompense reçue">
          ★
        </span>
      ) : p.done ? (
        <button
          type="button"
          className="btn btn-small"
          disabled={p.busy}
          onClick={p.onClaim}
          data-testid={`quest-claim-${p.code}`}
        >
          Récupérer
        </button>
      ) : null}
    </li>
  );
}
