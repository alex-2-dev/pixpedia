import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, type ForgeStatus } from '../../api';
import type { CardData } from '../../card/types';
import { useSession } from '../../session';
import { ForgeScreen } from './ForgeScreen';

const REASON: Record<NonNullable<ForgeStatus['reason']>, string> = {
  not_discovered: 'Tire-la au moins une fois pour pouvoir la fabriquer.',
  hof_random: 'Les Hall of Fame se forgent au hasard, dans la Forge.',
  season_limit: 'Limite de la saison atteinte pour cette rareté.',
  not_enough_shards: 'Pas encore assez d’éclats.',
  not_eligible: 'Cette carte ne peut pas être fabriquée.',
};

/**
 * Forge (spec §26.7) sur la fiche d'une carte : coût (doublé si jamais tirée, retour #17),
 * limite de la saison, écran de fabrication animé (carte liée au compte, jamais recyclable),
 * et liste de souhaits (toute carte).
 */
export function ForgePanel({
  cardId,
  card,
  onForged,
}: {
  cardId: number;
  card: CardData;
  onForged: () => void;
}) {
  const { me } = useSession();
  const [status, setStatus] = useState<ForgeStatus | null>(null);
  const [wished, setWished] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    api<ForgeStatus>(`/forge/${cardId}`).then(setStatus, () => setStatus(null));
    api<{ cards: { cardId: number }[] }>('/wishlist').then(
      (r) => setWished(r.cards.some((c) => c.cardId === cardId)),
      () => undefined,
    );
  }, [cardId]);
  useEffect(load, [load]);
  if (!status || !me || status.reason === 'not_eligible') return null;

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
        ◆{' '}
        {(status.reason === 'not_discovered' ? status.baseCost : status.cost).toLocaleString(
          'fr-FR',
        )}{' '}
        éclats
        {status.cost > status.baseCost && status.reason !== 'not_discovered' && (
          <span className="muted">
            {' '}
            (jamais tirée : × {String(status.cost / status.baseCost).replace('.', ',')})
          </span>
        )}
        {status.limit !== null && ` · ${status.used}/${status.limit} cette saison`}
        {' · '}tu en as {me.shards.toLocaleString('fr-FR')}
      </p>
      <div className="forge__actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={
            status.reason === 'season_limit' ||
            status.reason === 'not_discovered' ||
            status.reason === 'hof_random'
          }
          onClick={() => setOpen(true)}
          data-testid="forge-open"
        >
          Forger…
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
      {status.reason && (
        <p className="muted small">
          {REASON[status.reason]}{' '}
          {status.reason === 'hof_random' && <Link to="/forge">Aller à la Forge</Link>}
        </p>
      )}
      {message && (
        <p className="small" role="status">
          {message}
        </p>
      )}
      {open && (
        <ForgeScreen
          cardId={cardId}
          card={card}
          status={status}
          onClose={() => {
            setOpen(false);
            load();
          }}
          onForged={onForged}
        />
      )}
    </div>
  );
}
