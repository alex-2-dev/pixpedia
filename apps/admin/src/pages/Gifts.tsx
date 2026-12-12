import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RARITIES, type Rarity } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { DataTable } from '../components/DataTable';
import { useDialogs } from '../components/Dialogs';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';

/**
 * Dons de cartes (12/12) : historique de tous les dons (entre joueurs et de l'équipe) avec
 * filtres, et don de l'équipe à un joueur, une liste ou tous (admins). Aperçu obligatoire avant
 * de donner ; motif au journal ; cartes liées par défaut.
 */
interface GiftCard {
  cardId: number;
  name: string;
  rarity: string;
  finish: string;
  combat: boolean;
}
interface GiftRow {
  id: number;
  createdAt: string;
  source: 'player' | 'team';
  from: string | null;
  to: string;
  admin: string | null;
  reason: string | null;
  bound: boolean;
  batch: string | null;
  cards: GiftCard[];
}
interface History {
  total: number;
  page: number;
  gifts: GiftRow[];
}
interface CardHit {
  id: number;
  name: string;
  rarity: string;
  year: number | null;
}
interface Picked {
  cardId: number;
  name: string;
  rarity: string;
  finish: 'normal' | 'holo' | 'fullart';
  count: number;
}
interface GiftReport {
  batch: string;
  bound: boolean;
  recipients: number;
  alreadyServed: number;
  notFound: string[];
  applied: boolean;
  cards: { name: string; rarity: string; finish: string; count: number }[];
}

const FINISH: Record<string, string> = { normal: 'Normale', holo: 'Holo', fullart: 'Full art' };
const rarityName = (r: string) => RARITIES[r as Rarity]?.label ?? r;
const cardsText = (cards: { name: string; rarity: string; finish: string; count?: number }[]) =>
  cards
    .map(
      (c) =>
        `${c.count && c.count > 1 ? `${c.count} × ` : ''}${c.name} (${rarityName(c.rarity)}${c.finish !== 'normal' ? `, ${FINISH[c.finish] ?? c.finish}` : ''})`,
    )
    .join(', ');

function HistoryTab() {
  const [filters, setFilters] = useState({ source: '', player: '', cardId: '', from: '', to: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const qs = new URLSearchParams({ page: String(page) });
    for (const [k, v] of Object.entries(applied)) if (v.trim()) qs.set(k, v.trim());
    api<History>(`/admin/gifts?${qs}`).then(setData, (e) => setError(errorMessage(e)));
  }, [applied, page]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setApplied(filters);
  };
  const set = (k: keyof typeof filters) => (v: string) => setFilters((f) => ({ ...f, [k]: v }));
  return (
    <section className="panel" data-testid="gifts-history">
      <form className="gifts-filters" onSubmit={submit}>
        <select
          className="input"
          value={filters.source}
          onChange={(e) => set('source')(e.target.value)}
          aria-label="Origine"
        >
          <option value="">Tous les dons</option>
          <option value="player">Entre joueurs</option>
          <option value="team">De l’équipe</option>
        </select>
        <input
          className="input"
          value={filters.player}
          onChange={(e) => set('player')(e.target.value)}
          placeholder="Pseudo (donneur ou receveur)"
          aria-label="Pseudo"
        />
        <input
          className="input"
          value={filters.cardId}
          onChange={(e) => set('cardId')(e.target.value.replace(/\D/g, ''))}
          placeholder="N° de carte"
          aria-label="Numéro de carte"
          inputMode="numeric"
        />
        <label className="check">
          Du{' '}
          <input
            className="input"
            type="date"
            value={filters.from}
            onChange={(e) => set('from')(e.target.value)}
          />
        </label>
        <label className="check">
          au{' '}
          <input
            className="input"
            type="date"
            value={filters.to}
            onChange={(e) => set('to')(e.target.value)}
          />
        </label>
        <button type="submit" className="btn btn-small">
          Filtrer
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {data && (
        <DataTable
          testId="gifts-table"
          rows={data.gifts}
          rowKey={(r) => r.id}
          csvName="dons.csv"
          server={{ page, total: data.total, onPage: setPage }}
          empty="Aucun don."
          columns={[
            {
              key: 'createdAt',
              label: 'Date',
              value: (r) => new Date(r.createdAt).toLocaleString('fr-FR'),
            },
            {
              key: 'from',
              label: 'Donneur',
              value: (r) => (r.source === 'team' ? `Équipe (${r.admin ?? 'serveur'})` : r.from),
            },
            { key: 'to', label: 'Receveur' },
            { key: 'cards', label: 'Cartes', value: (r) => cardsText(r.cards) },
            { key: 'bound', label: 'Liées', value: (r) => (r.bound ? 'oui' : '') },
            { key: 'reason', label: 'Motif', value: (r) => r.reason ?? '', wide: true },
          ]}
        />
      )}
    </section>
  );
}

function GiveTab() {
  const { confirm } = useDialogs();
  const [all, setAll] = useState(false);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [free, setFree] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<CardHit[]>([]);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [report, setReport] = useState<GiftReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = useCallback((term: string) => {
    if (term.trim().length < 2) return setHits([]);
    api<{ cards: CardHit[] }>(`/admin/gifts/cards?q=${encodeURIComponent(term.trim())}`).then(
      (r) => setHits(r.cards),
      (e) => setError(errorMessage(e)),
    );
  }, []);
  useEffect(() => {
    const t = setTimeout(() => search(q), 250);
    return () => clearTimeout(t);
  }, [q, search]);

  const body = (dryRun: boolean) => ({
    to: all
      ? 'all'
      : to
          .split(/[,\n;]/)
          .map((s) => s.trim())
          .filter(Boolean),
    cards: picked.map(({ cardId, finish, count }) => ({ cardId, finish, count })),
    bound: !free,
    reason: reason.trim(),
    dryRun,
  });
  const ready = picked.length > 0 && reason.trim().length >= 3 && (all || to.trim().length > 0);

  const preview = async () => {
    setError(null);
    setBusy(true);
    try {
      setReport(await api<GiftReport>('/admin/gifts', { method: 'POST', body: body(true) }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const give = async () => {
    if (!report) return;
    const ok = await confirm({
      title: all ? 'Donner à tous les joueurs' : 'Donner des cartes',
      summary: (
        <>
          {cardsText(report.cards)} à <strong>{report.recipients}</strong> joueur
          {report.recipients > 1 ? 's' : ''}, cartes {free ? 'libres (échangeables)' : 'liées'}.
          Motif : {reason.trim()}
        </>
      ),
      typeToConfirm: all ? 'TOUS' : undefined,
      confirmLabel: 'Donner',
      danger: all || free,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<GiftReport>('/admin/gifts', {
        method: 'POST',
        body: { ...body(false), batch: report.batch },
      });
      setReport(r);
      setPicked([]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" data-testid="gifts-give">
      <p className="notice gifts-desktop-only">
        Comme toute action du dashboard, le don se fait depuis un écran plus large.
      </p>
      <p className="muted small">
        Compensation, récompense d’événement : les cartes sont données par l’équipe, liées par
        défaut. Le joueur reçoit une notification (et un message Discord sous 20 destinataires).
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => {
            setAll(e.target.checked);
            setReport(null);
          }}
        />{' '}
        Tous les joueurs (bannis exclus)
      </label>
      {!all && (
        <label className="field">
          Pseudos (séparés par des virgules ou un par ligne)
          <textarea
            className="input"
            rows={2}
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setReport(null);
            }}
            data-testid="gift-to"
          />
        </label>
      )}
      <label className="field">
        Chercher une carte (nom ou numéro)
        <input
          className="input"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-testid="gift-card-search"
        />
      </label>
      {hits.length > 0 && (
        <ul className="admin-list">
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={picked.some((p) => p.cardId === h.id) || picked.length >= 10}
                onClick={() => {
                  setPicked((l) => [
                    ...l,
                    { cardId: h.id, name: h.name, rarity: h.rarity, finish: 'normal', count: 1 },
                  ]);
                  setReport(null);
                }}
              >
                + {h.name}
              </button>{' '}
              <span className="muted small">
                n° {h.id} · {rarityName(h.rarity)}
                {h.year ? ` · ${h.year}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {picked.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Carte</th>
              <th>Finition</th>
              <th>Exemplaires</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {picked.map((p, i) => {
              const update = (patch: Partial<Picked>) => {
                setPicked((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                setReport(null);
              };
              return (
                <tr key={p.cardId}>
                  <td>
                    {p.name} <span className="muted small">({rarityName(p.rarity)})</span>
                  </td>
                  <td>
                    <select
                      className="input"
                      value={p.finish}
                      onChange={(e) => update({ finish: e.target.value as Picked['finish'] })}
                      aria-label={`Finition de ${p.name}`}
                    >
                      {Object.entries(FINISH).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={5}
                      value={p.count}
                      onChange={(e) =>
                        update({ count: Math.min(5, Math.max(1, Number(e.target.value) || 1)) })
                      }
                      aria-label={`Exemplaires de ${p.name}`}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => {
                        setPicked((l) => l.filter((_, j) => j !== i));
                        setReport(null);
                      }}
                    >
                      Retirer
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <label className="field">
        Motif (obligatoire, au journal et montré au joueur)
        <input
          className="input"
          value={reason}
          maxLength={200}
          onChange={(e) => {
            setReason(e.target.value);
            setReport(null);
          }}
          data-testid="gift-reason"
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={free}
          onChange={(e) => {
            setFree(e.target.checked);
            setReport(null);
          }}
        />{' '}
        Cartes libres (échangeables) au lieu de liées
      </label>
      <div className="row-actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={!ready || busy}
          onClick={() => void preview()}
        >
          Aperçu
        </button>
        <button
          type="button"
          className="btn btn-small btn-danger"
          disabled={!report || report.applied || !report.recipients || busy}
          onClick={() => void give()}
          data-testid="gift-confirm"
        >
          Donner
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {report && (
        <p className={report.applied ? 'success' : 'muted'} data-testid="gift-report">
          {report.applied ? 'Fait : ' : 'Aperçu : '}
          {cardsText(report.cards)} → {report.recipients} joueur
          {report.recipients > 1 ? 's' : ''}
          {report.alreadyServed ? `, ${report.alreadyServed} déjà servi(s)` : ''}.
          {report.notFound.length ? ` Introuvables ou bannis : ${report.notFound.join(', ')}.` : ''}
        </p>
      )}
    </section>
  );
}

export function GiftsPage() {
  const { can } = useSession();
  return (
    <section className="admin admin-page" data-testid="admin-gifts">
      <h1>Dons de cartes</h1>
      <Tabs
        label="Dons"
        tabs={[
          { key: 'historique', label: 'Historique', render: () => <HistoryTab /> },
          ...(can('players.balance')
            ? [{ key: 'donner', label: 'Donner des cartes', render: () => <GiveTab /> }]
            : []),
        ]}
      />
    </section>
  );
}
