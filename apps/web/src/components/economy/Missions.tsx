import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, type MissionView } from '../../api';
import { useSession } from '../../session';
import { RewardedAdButton, useRewardedStatus } from '../../ads/RewardedAdButton';

const PERIOD_LABEL: Record<MissionView['period'], string> = {
  discovery: 'Découverte',
  day: 'Du jour',
  week: 'De la semaine',
};

/** Missions du joueur (§26.9) : liste, rechargement, remplacement d'une mission du jour. */
export function useMissions() {
  const [missions, setMissions] = useState<MissionView[] | null>(null);
  const load = useCallback(
    () =>
      api<{ missions: MissionView[] }>('/missions').then(
        (r) => setMissions(r.missions),
        () => setMissions([]),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  return { missions, setMissions, load };
}

/**
 * Missions du jour, de la semaine et de découverte (spec §26.9), dans le menu flottant de
 * l'accueil (bouton « Missions »).
 */
export function Missions({ missions, setMissions, load }: ReturnType<typeof useMissions>) {
  const { refresh } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rewarded = useRewardedStatus();
  if (!missions?.length) return <p className="muted">Pas de mission pour l’instant.</p>;

  const reroll = async (m: MissionView) => {
    if (!window.confirm(`Remplacer « ${m.label} » ?`)) return;
    setBusy(true);
    try {
      const r = await api<{ missions: MissionView[] }>(`/missions/${m.id}/reroll`, {
        method: 'POST',
      });
      setMissions(r.missions);
      setError(null);
      void rewarded.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const groups = (['discovery', 'day', 'week'] as const)
    .map((period) => ({ period, list: missions.filter((m) => m.period === period) }))
    .filter((g) => g.list.length);

  return (
    <div className="missions" data-testid="missions">
      <div className="missions__head">
        <h2 id="missions-title">Missions</h2>
        <button
          type="button"
          className="btn-link px-label"
          onClick={() => void load().then(refresh)}
        >
          Actualiser
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {groups.map((g) => (
        <div key={g.period} className="missions__group">
          <p className="px-label muted">{PERIOD_LABEL[g.period]}</p>
          <ul>
            {g.list.map((m) => (
              <li key={m.id} className={`mission${m.completed ? ' is-done' : ''}`}>
                <div className="mission__text">
                  <span>{m.label}</span>
                  <span className="px-label mission__reward">+{m.rewardShards} ◆</span>
                </div>
                <div
                  className="mission__bar"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={m.target}
                  aria-valuenow={m.progress}
                  aria-label={m.label}
                >
                  <span style={{ width: `${(m.progress / m.target) * 100}%` }} />
                </div>
                <div className="mission__foot">
                  <span className="px-label muted">
                    {m.completed ? 'Réussie' : `${m.progress} / ${m.target}`}
                  </span>
                  {m.canReroll && (
                    <button
                      type="button"
                      className="btn-link px-label"
                      disabled={busy}
                      onClick={() => void reroll(m)}
                    >
                      Remplacer
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {/* Plus de relance gratuite : une pub en donne une de plus (27/11). */}
      {rewarded.status &&
        rewarded.status.mission_reroll.left > 0 &&
        rewarded.status.mission_reroll.useful &&
        !missions.some((m) => m.canReroll) && (
          <RewardedAdButton
            kind="mission_reroll"
            compact
            button="Pub : remplacer une mission"
            onReward={() => void load().then(() => rewarded.reload())}
          />
        )}
    </div>
  );
}
