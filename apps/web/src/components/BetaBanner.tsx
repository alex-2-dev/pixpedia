import { useEffect, useState } from 'react';
import { api } from '../api';

/**
 * Bêta séparée (13/12, `docs/plan-beta-separee.md`) : bandeau permanent sur beta.pixpedia.fr, pour
 * qu'un testeur sache toujours qu'il n'est pas sur le jeu. Fixé au build (`VITE_PIXPEDIA_ENV=beta`).
 * Il porte aussi le choix de saison : celle du jeu, ou une saison ouverte en bêta.
 */
export const IS_BETA_ENV = import.meta.env.VITE_PIXPEDIA_ENV === 'beta';

interface BetaSeasons {
  game: { code: string; name: string } | null;
  options: { id: number; code: string; name: string }[];
  chosenId: number | null;
}

export function BetaBanner() {
  if (!IS_BETA_ENV) return null;
  return (
    <div className="beta-env-banner" role="status" data-testid="beta-env-banner">
      <span className="px-label">Bêta</span>
      <span>
        Version de test : ta progression ici ne compte pas dans le jeu. Le vrai jeu est sur{' '}
        <a href="https://play.pixpedia.fr/">play.pixpedia.fr</a>.
      </span>
      <BetaSeasonPicker />
    </div>
  );
}

/** Choix de la saison jouée sur la bêta ; la page se recharge pour tout reprendre dans la saison. */
function BetaSeasonPicker() {
  const [data, setData] = useState<BetaSeasons | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    api<BetaSeasons>('/beta/season', { signal: ctrl.signal })
      .then(setData)
      .catch(() => setData(null)); // pas connecté : pas de choix
    return () => ctrl.abort();
  }, []);
  // Rien à choisir tant qu'aucune saison n'est ouverte en bêta.
  if (!data || !data.options.length) return null;
  const choose = async (value: string) => {
    setBusy(true);
    try {
      await api('/beta/season', {
        method: 'PUT',
        body: { seasonId: value ? Number(value) : null },
      });
      window.location.reload();
    } catch {
      setBusy(false);
    }
  };
  return (
    <label className="beta-season-picker">
      <span>Saison jouée</span>
      <select
        value={data.chosenId ?? ''}
        disabled={busy}
        data-testid="beta-season"
        onChange={(e) => void choose(e.target.value)}
      >
        <option value="">{data.game ? `${data.game.name} (jeu)` : 'Saison du jeu'}</option>
        {data.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}
