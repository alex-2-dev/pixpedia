import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, type Rarity } from '@pixpedia/shared';
import { api, errorMessage, type DuplicatesResponse, type RecycleResult } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { shardsLabel } from '../components/CopyActions';
import { ChipFilter } from '../components/ListControls';
import { useSession } from '../session';

const FINISH_LABEL: Record<string, string> = {
  normal: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
};

/**
 * Tous les doublons transformables, avec le total d'éclats possibles, et l'action groupée
 * « Garder 1 exemplaire de chaque, transformer le reste » (filtrable par rareté), toujours
 * confirmée avec un récapitulatif (spec §5.6).
 */
export function Duplicates() {
  const { refresh } = useSession();
  const [rarities, setRarities] = useState<Rarity[]>([]);
  const [data, setData] = useState<DuplicatesResponse | null>(null);
  const [version, setVersion] = useState(0);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = rarities.length ? `?rarity=${rarities.join(',')}` : '';

  useEffect(() => {
    let cancelled = false;
    api<DuplicatesResponse>(`/collection/duplicates${query}`).then(
      (r) => {
        if (!cancelled) {
          setData(r);
          setError(null);
        }
      },
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [query, version]);

  const recycleAll = async (key: string) => {
    setPending(true);
    // L'avancement s'affiche dans la fenêtre de confirmation (un seul message à la fois).
    setMessage(null);
    setError(null);
    try {
      const r = await api<RecycleResult>('/cards/recycle-duplicates', {
        method: 'POST',
        body: { idempotencyKey: key, rarities: rarities.length ? rarities : undefined },
      });
      setConfirm(null);
      const gains = [
        r.shardsGained ? shardsLabel(r.shardsGained, false) : null,
        r.boundShardsGained ? shardsLabel(r.boundShardsGained, true) : null,
      ].filter(Boolean);
      setMessage(
        `${r.copies} doublon${r.copies > 1 ? 's' : ''} transformé${r.copies > 1 ? 's' : ''} : +${gains.join(' et +')}.` +
          (r.capped
            ? ' Plafond de la semaine atteint : les autres doublons restent dans ton codex jusqu’à lundi.'
            : ''),
      );
      try {
        await refresh();
      } catch (err) {
        setError(
          `Recyclage terminé, mais le profil n’a pas pu être actualisé : ${errorMessage(err)}`,
        );
      }
      setVersion((v) => v + 1);
    } catch (err) {
      setMessage(null);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const byRarity = RARITY_KEYS.map((r) => ({
    rarity: r,
    copies: data?.items.filter((i) => i.rarity === r).reduce((a, i) => a + i.quantity, 0) ?? 0,
  })).filter((r) => r.copies > 0);

  return (
    <section className="collection">
      <header className="collection-head">
        <h1>Doublons</h1>
        <Link to="/codex" className="btn-link">
          ← Codex
        </Link>
      </header>
      <p className="muted">
        Un exemplaire de chaque carte est toujours gardé. Les doublons gardés pour l’échange et les
        Éditions Arène ne sont jamais transformés. Les cartes liées donnent des éclats liés, qui ne
        servent jamais à acheter des packs.
      </p>
      {data?.weekly?.cap != null && (
        <div className="panel recycle-gauge" data-testid="recycle-gauge">
          <span className="px-label">Recyclage cette semaine</span>
          <div
            className={`mission__bar${data.weekly.earned >= data.weekly.cap ? ' is-ready' : ''}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={data.weekly.cap}
            aria-valuenow={data.weekly.earned}
            aria-label="Éclats gagnés au recyclage cette semaine"
          >
            <span
              style={{ width: `${Math.min(100, (data.weekly.earned / data.weekly.cap) * 100)}%` }}
            />
          </div>
          <span className="px-label muted">
            {data.weekly.earned} / {data.weekly.cap} éclats
            {data.weekly.earned >= data.weekly.cap ? ' · plafond atteint, rien n’est perdu' : ''}
          </span>
        </div>
      )}

      <div className="filters-chips">
        <ChipFilter
          label="Rareté"
          options={[...RARITY_KEYS].reverse().map((r) => ({
            value: r,
            label: RARITIES[r].label,
            color: RARITIES[r].color ?? '#FFD23F',
          }))}
          selected={rarities}
          onChange={setRarities}
        />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="panel" role="status">
          {message}
        </p>
      )}

      {data && (
        <div className="panel duplicates" data-testid="duplicates-total">
          <p>
            <strong>{data.copies}</strong> doublon{data.copies > 1 ? 's' : ''} ·{' '}
            <strong>{data.shards}</strong> éclats possibles
            {data.boundShards > 0 ? ` · ${shardsLabel(data.boundShards, true)}` : ''}
          </p>
          <button
            type="button"
            className="btn btn-small"
            disabled={!data.copies}
            onClick={() => {
              setError(null);
              setConfirm(crypto.randomUUID());
            }}
          >
            Garder 1 exemplaire de chaque, transformer le reste
          </button>
        </div>
      )}

      {data && data.items.length > 0 && (
        <ul className="dup-list">
          {data.items.map((i) => (
            <li key={`${i.cardId}-${i.finish}-${i.isBound}-${i.combat}`}>
              <Link to={`/carte/${i.cardId}`}>{i.name}</Link>
              <span className="px-label" style={{ color: RARITIES[i.rarity].color ?? '#FFD23F' }}>
                {RARITIES[i.rarity].label}
              </span>
              <span className="muted small">
                {FINISH_LABEL[i.finish] ?? i.finish}
                {i.isBound ? ' · liée' : ''}
                {i.combat ? ' · Combat' : ''}
              </span>
              <span className="px-label">×{i.quantity}</span>
              <span className="small">+{shardsLabel(i.value, i.currency === 'bound_shards')}</span>
            </li>
          ))}
        </ul>
      )}
      {data && data.items.length === 0 && <p className="muted">Aucun doublon à transformer.</p>}

      {confirm && data && (
        <ConfirmDialog
          title={'Transformer les doublons\u00a0?'}
          confirmLabel={error ? 'Réessayer' : 'Transformer'}
          pending={pending}
          // Pas de fermeture pendant le traitement : le résultat doit rester visible.
          onCancel={() => !pending && setConfirm(null)}
          // Même clé pour réessayer : si le serveur avait fini, rien n'est recyclé deux fois.
          onConfirm={() => void recycleAll(confirm)}
        >
          <p>Un exemplaire de chaque carte est gardé. Seront transformés :</p>
          {pending && (
            <p role="status" aria-live="polite">
              Recyclage de {data.copies} doublon{data.copies > 1 ? 's' : ''} en cours…
            </p>
          )}
          {error && !pending && (
            <p className="error" role="alert" data-testid="recycle-error">
              Le recyclage n’a pas abouti : {error} Tu peux réessayer, rien ne sera transformé deux
              fois.
            </p>
          )}
          <ul className="small">
            {byRarity.map((r) => (
              <li key={r.rarity}>
                {RARITIES[r.rarity].label} : {r.copies} doublon{r.copies > 1 ? 's' : ''}
              </li>
            ))}
          </ul>
          <p>
            Gain : <strong>{shardsLabel(data.shards, false)}</strong>
            {data.boundShards > 0 && (
              <>
                {' '}
                et <strong>{shardsLabel(data.boundShards, true)}</strong>
              </>
            )}
            .
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
