import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, type ForgeStatus } from '../../api';
import { useSession } from '../../session';

const REASON: Record<NonNullable<ForgeStatus['reason']>, string> = {
  not_discovered: 'Tire-la au moins une fois pour pouvoir la fabriquer.',
  season_limit: 'Limite de la saison atteinte pour cette rareté.',
  not_enough_shards: 'Pas encore assez d’éclats.',
  not_eligible: 'Cette carte ne peut pas être fabriquée.',
};

/**
 * Forge (spec §26.7) sur la fiche d'une carte : coût, limite de la saison, fabrication (carte
 * liée au compte, jamais recyclable), et ajout à la liste de souhaits.
 */
export function ForgePanel({
  cardId,
  name,
  onForged,
}: {
  cardId: number;
  name: string;
  onForged: () => void;
}) {
  const { me, refresh } = useSession();
  const [status, setStatus] = useState<ForgeStatus | null>(null);
  const [wished, setWished] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api<ForgeStatus>(`/forge/${cardId}`).then(setStatus, () => setStatus(null));
    api<{ cards: { cardId: number }[] }>('/wishlist').then(
      (r) => setWished(r.cards.some((c) => c.cardId === cardId)),
      () => undefined,
    );
  }, [cardId]);
  useEffect(load, [load]);
  if (!status || !me || status.reason === 'not_eligible') return null;

  const forge = async () => {
    const limit = status.limit === null ? '' : ` (${status.used + 1}/${status.limit} cette saison)`;
    if (
      !window.confirm(
        `Fabriquer « ${name} » pour ${status.cost.toLocaleString('fr-FR')} éclats${limit} ? La carte sera liée à ton compte et ne pourra pas être transformée en éclats.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await api(`/forge/${cardId}`, {
        method: 'POST',
        body: { idempotencyKey: crypto.randomUUID() },
      });
      setMessage('Carte fabriquée : elle est dans ton codex.');
      await refresh();
      load();
      onForged();
    } catch (err) {
      setMessage(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleWish = async () => {
    try {
      await api(`/wishlist/${cardId}`, { method: wished ? 'DELETE' : 'PUT' });
      setWished(!wished);
      setMessage(null);
    } catch (err) {
      setMessage(errorMessage(err));
    }
  };

  return (
    <div className="forge" data-testid="forge">
      <span className="px-label muted">Forge</span>
      <p className="small">
        {status.cost.toLocaleString('fr-FR')} éclats
        {status.limit !== null && ` · ${status.used}/${status.limit} cette saison`}
        {' · '}tu en as {me.shards.toLocaleString('fr-FR')}
      </p>
      <div className="forge__actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={!status.allowed || busy}
          onClick={() => void forge()}
        >
          Fabriquer
        </button>
        {status.reason !== 'not_discovered' && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => void toggleWish()}
          >
            {wished ? 'Retirer des souhaits' : 'Ajouter aux souhaits'}
          </button>
        )}
      </div>
      {status.reason && <p className="muted small">{REASON[status.reason]}</p>}
      {message && (
        <p className="small" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
