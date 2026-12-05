import { useState } from 'react';
import {
  normalizeFinish,
  recycleCurrency,
  recycleValue,
  recyclableCopies,
  tradeableCopies,
  type Rarity,
} from '@pixpedia/shared';
import { api, errorMessage, type CardDetail, type RecycleResult } from '../api';
import { ConfirmDialog } from './ConfirmDialog';

type Copy = CardDetail['owned'][number];

/** « 3 éclats » ou « 3 éclats liés ». */
export const shardsLabel = (n: number, bound: boolean) =>
  `${n} éclat${n > 1 ? 's' : ''}${bound ? ` lié${n > 1 ? 's' : ''}` : ''}`;

/**
 * Doublons d'une ligne de collection (spec §5.6) : les garder pour l'échange, ou les transformer
 * en éclats (choix de la quantité, confirmation avec le gain). Jamais le dernier exemplaire.
 */
export function CopyActions({
  cardId,
  name,
  rarity,
  copy,
  onChanged,
}: {
  cardId: number;
  name: string;
  rarity: Rarity;
  copy: Copy;
  onChanged: (result?: RecycleResult) => void;
}) {
  const finish = normalizeFinish(copy.finish);
  const row = { ...copy, finish };
  const recyclable = recyclableCopies(row);
  const tradeable = tradeableCopies(row);
  const [count, setCount] = useState(recyclable);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (copy.quantity < 2) return null;
  if (finish === 'arena') {
    return <p className="muted small">Édition Arène : ne se transforme pas en éclats.</p>;
  }
  const bound = recycleCurrency(copy) === 'bound_shards';
  const quantity = Math.min(Math.max(1, count), recyclable);
  const gain = recycleValue(rarity, quantity);

  const recycle = async (key: string) => {
    setPending(true);
    try {
      const result = await api<RecycleResult>('/cards/recycle', {
        method: 'POST',
        body: {
          cardId,
          finish,
          isBound: copy.isBound,
          combat: copy.combat,
          copyId: copy.copyId,
          quantity,
          idempotencyKey: key,
        },
      });
      setConfirm(null);
      onChanged(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  const markForTrade = async (n: number) => {
    try {
      await api('/cards/trade-mark', {
        method: 'POST',
        body: { cardId, finish, combat: copy.combat, copyId: copy.copyId, quantity: n },
      });
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="copy-actions" data-testid={`copy-actions-${copy.copyId}`}>
      {recyclable > 0 && (
        <>
          <label className="px-label muted">
            Doublons
            <select
              aria-label="Nombre de doublons à transformer"
              value={quantity}
              onChange={(e) => setCount(Number(e.target.value))}
            >
              {Array.from({ length: recyclable }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => setConfirm(crypto.randomUUID())}
          >
            Transformer en éclats
          </button>
        </>
      )}
      {!copy.isBound && tradeable > 0 && (
        <button
          type="button"
          className="btn btn-small btn-ghost"
          aria-pressed={copy.forTrade > 0}
          onClick={() => void markForTrade(copy.forTrade > 0 ? 0 : tradeable)}
        >
          {copy.forTrade > 0
            ? `${copy.forTrade} gardé${copy.forTrade > 1 ? 's' : ''} pour échange · retirer`
            : 'Garder pour échange'}
        </button>
      )}
      {copy.isBound && (
        <span className="muted small">
          Carte liée : ni échange ni vente, éclats liés seulement.
        </span>
      )}
      {error && (
        <span className="error small" role="alert">
          {error}
        </span>
      )}
      {confirm && (
        <ConfirmDialog
          title={'Transformer en éclats\u00a0?'}
          confirmLabel={`Transformer (+${shardsLabel(gain, bound)})`}
          pending={pending}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void recycle(confirm)}
        >
          <p>
            {quantity} exemplaire{quantity > 1 ? 's' : ''} de <strong>{name}</strong> deviendr
            {quantity > 1 ? 'ont' : 'a'} <strong>{shardsLabel(gain, bound)}</strong>. Tu gardes{' '}
            {copy.quantity - quantity} exemplaire{copy.quantity - quantity > 1 ? 's' : ''}.
          </p>
          {bound && (
            <p className="muted small">
              Carte liée : les éclats liés servent au cosmétique, jamais à acheter des packs.
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
