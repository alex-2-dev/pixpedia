import { useCallback, useEffect, useMemo, useState } from 'react';
import { FAMILY_LABELS, type Family } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { DataTable } from '../components/DataTable';
import { useDialogs } from '../components/Dialogs';
import { JobRequests } from '../components/JobRequests';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';
import { Stats } from './legacy/Backoffice';
import { DropRates } from './DropRates';

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Europe/Paris',
      })
    : '—';
const pretty = (v: unknown) =>
  v === null || v === undefined ? '(hérité)' : JSON.stringify(v, null, 2);

/** Diff ligne à ligne de deux JSON mis en forme (« − » retiré, « + » ajouté). */
export function JsonDiff({ before, after }: { before: unknown; after: unknown }) {
  const a = pretty(before).split('\n');
  const b = pretty(after).split('\n');
  const inA = new Set(a);
  const inB = new Set(b);
  return (
    <pre className="json-diff">
      {a
        .filter((l) => !inB.has(l))
        .map((l, i) => (
          <span key={`a${i}`} className="diff-del">
            − {l}
            {'\n'}
          </span>
        ))}
      {b.map((l, i) => (
        <span key={`b${i}`} className={inA.has(l) ? 'diff-same' : 'diff-add'}>
          {inA.has(l) ? '  ' : '+ '}
          {l}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

interface Entry {
  key: string;
  value: unknown;
  source: 'default' | 'global' | 'season';
}
const SOURCE: Record<Entry['source'], string> = {
  default: 'défaut',
  global: 'global',
  season: 'saison',
};

/** Réglages par saison : édition en JSON, diff avant enregistrement, raison obligatoire. */
function Settings() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [season, setSeason] = useState('');
  const [data, setData] = useState<{
    seasons: { code: string; name: string; status: string }[];
    entries: Entry[];
  } | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => {
    api<typeof data>(`/admin/economy/overview${season ? `?season=${season}` : ''}`).then(
      setData,
      (e) => setError(errorMessage(e)),
    );
  }, [season]);
  useEffect(load, [load]);
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(text) as unknown };
    } catch {
      return { ok: false as const };
    }
  }, [text]);

  const save = async (value: unknown) => {
    if (!editing) return;
    if (reason.trim().length < 3) return setError('Indique une raison (3 caractères au moins).');
    const ok = await confirm({
      title: `Changer ${editing.key}`,
      summary: (
        <>
          <p>
            {season ? `Saison ${season}` : 'Réglage global'} · raison : « {reason.trim()} »
          </p>
          <JsonDiff before={editing.value} after={value} />
        </>
      ),
    });
    if (!ok) return;
    try {
      await api(`/admin/economy/${encodeURIComponent(editing.key)}`, {
        method: 'PUT',
        body: { season: season || null, value, reason: reason.trim() },
      });
      setDone(`${editing.key} enregistré`);
      setEditing(null);
      setReason('');
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="panel" data-testid="economy-settings">
      <div className="row-actions">
        <label className="field">
          Portée
          <select className="input" value={season} onChange={(e) => setSeason(e.target.value)}>
            <option value="">Global (toutes les saisons)</option>
            {data?.seasons.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} · {s.name} ({s.status})
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted small">
        Les réglages changent entre deux saisons, pas pendant (sauf bug ou abus). Une saison lancée
        refuse les changements. Lancer une simulation avant tout changement (onglet Simulation).
      </p>
      {error && <p className="error">{error}</p>}
      {done && <p className="success">{done}.</p>}
      {editing && (
        <div className="panel" data-testid="economy-editor">
          <h2>{editing.key}</h2>
          <textarea
            className="input code"
            rows={14}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {!parsed.ok && <p className="error">JSON invalide.</p>}
          <label className="field">
            Raison (au journal)
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="row-actions" data-action>
            <button
              type="button"
              className="btn btn-small"
              disabled={!parsed.ok}
              onClick={() => parsed.ok && void save(parsed.value)}
            >
              Voir le diff et enregistrer
            </button>
            {editing.source !== 'default' && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void save(null)}
              >
                Revenir au réglage hérité
              </button>
            )}
            <button type="button" className="btn-link" onClick={() => setEditing(null)}>
              Fermer
            </button>
          </div>
        </div>
      )}
      {data && (
        <DataTable
          rows={data.entries}
          rowKey={(r) => r.key}
          pageSize={100}
          filterPlaceholder="Filtrer les réglages"
          columns={[
            {
              key: 'key',
              label: 'Réglage',
              sortable: true,
              render: (r) =>
                can('economy.write') ? (
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setEditing(r);
                      setText(JSON.stringify(r.value, null, 2));
                      setDone(null);
                    }}
                  >
                    {r.key}
                  </button>
                ) : (
                  r.key
                ),
            },
            { key: 'source', label: 'Provenance', value: (r) => SOURCE[r.source], sortable: true },
            {
              key: 'value',
              label: 'Valeur',
              wide: true,
              value: (r) => JSON.stringify(r.value).slice(0, 140),
            },
          ]}
        />
      )}
    </section>
  );
}

interface HistoryRow {
  id: number;
  key: string;
  season: string | null;
  before: unknown;
  after: unknown;
  by: string | null;
  reason: string | null;
  created_at: string;
}

function History() {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  useEffect(() => {
    api<{ history: HistoryRow[] }>('/admin/economy/history').then(
      (r) => setRows(r.history),
      () => undefined,
    );
  }, []);
  return (
    <section className="panel" data-testid="economy-history">
      {!rows.length && <p className="muted">Aucun changement depuis le dashboard.</p>}
      {rows.map((r) => (
        <details key={r.id} className="history-entry">
          <summary>
            {when(r.created_at)} · <strong>{r.key}</strong> · {r.season ?? 'global'} · {r.by ?? '—'}{' '}
            : {r.reason}
          </summary>
          <JsonDiff before={r.before} after={r.after} />
        </details>
      ))}
    </section>
  );
}

function Simulation() {
  const { can } = useSession();
  const [players, setPlayers] = useState(200);
  const [days, setDays] = useState(364);
  const [config, setConfig] = useState('');
  const [key, setKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const launch = async () => {
    setError(null);
    let parsed: Record<string, unknown> | undefined;
    if (config.trim()) {
      try {
        parsed = JSON.parse(config) as Record<string, unknown>;
      } catch {
        return setError('Réglages à essayer : JSON invalide.');
      }
    }
    try {
      await api('/admin/economy/simulate', {
        method: 'POST',
        body: { players, days, ...(parsed ? { config: parsed } : {}) },
      });
      setKey((k) => k + 1);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <section className="panel">
      <h2>Simulation de l’économie (sim:economy)</h2>
      {can('economy.write') && (
        <div className="form" data-action>
          <div className="row-actions">
            <label className="field">
              Joueurs
              <input
                className="input"
                type="number"
                min={10}
                max={2000}
                value={players}
                onChange={(e) => setPlayers(Number(e.target.value))}
              />
            </label>
            <label className="field">
              Jours
              <input
                className="input"
                type="number"
                min={7}
                max={728}
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              />
            </label>
          </div>
          <label className="field">
            Réglages à essayer, sans rien enregistrer (JSON, facultatif)
            <textarea
              className="input code"
              rows={4}
              placeholder='{ "recycle.weeklyCap": 800 }'
              value={config}
              onChange={(e) => setConfig(e.target.value)}
            />
          </label>
          <button type="button" className="btn btn-small" onClick={() => void launch()}>
            Lancer la simulation
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <JobRequests path="/admin/economy/simulations" reloadKey={key} />
    </section>
  );
}

export function EconomyPage() {
  return (
    <section className="admin admin-page">
      <h1>Économie</h1>
      <Tabs
        label="Économie"
        tabs={[
          { key: 'reglages', label: 'Réglages', render: () => <Settings /> },
          { key: 'historique', label: 'Historique', render: () => <History /> },
          { key: 'simulation', label: 'Simulation', render: () => <Simulation /> },
          { key: 'taux', label: 'Taux de drop', render: () => <DropRates /> },
          { key: 'equilibrage', label: 'Packs et taux publiés', render: () => <Stats /> },
        ]}
      />
    </section>
  );
}

interface DuelStats {
  days: number;
  totals: { games: number; draws: number; avg_seconds: number | null; avg_turns: number | null };
  families: { family: Family; played: number; won: number }[];
  costs: { cost: number; played: number; won: number }[];
  cards: { card_id: number; name: string; rarity: string; played: number; won: number }[];
  costOverrides: Record<string, number>;
}
const pct = (won: number, played: number) => (played ? Math.round((won / played) * 1000) / 10 : 0);

/** Duel (§23.5) : taux de victoire par famille, coût et carte ; durée ; simulation sim:duel. */
export function DuelPage() {
  const { can } = useSession();
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<DuelStats | null>(null);
  const [games, setGames] = useState(20000);
  const [key, setKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<DuelStats>(`/admin/duel/stats?days=${days}`).then(setStats, (e) =>
      setError(errorMessage(e)),
    );
  }, [days]);
  return (
    <section className="admin admin-page" data-testid="duel-page">
      <h1>Duel</h1>
      <div className="row-actions">
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            type="button"
            className={`btn btn-small${d === days ? '' : ' btn-ghost'}`}
            onClick={() => setDays(d)}
          >
            {d} jours
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {stats && (
        <>
          <div className="kpis">
            <div className="kpi">
              <span className="px-label muted">Parties</span>
              <strong>{stats.totals.games}</strong>
            </div>
            <div className="kpi">
              <span className="px-label muted">Nuls</span>
              <strong>{stats.totals.draws}</strong>
            </div>
            <div className="kpi">
              <span className="px-label muted">Durée moyenne</span>
              <strong>
                {stats.totals.avg_seconds
                  ? `${Math.round(stats.totals.avg_seconds / 6) / 10} min`
                  : '—'}
              </strong>
            </div>
            <div className="kpi">
              <span className="px-label muted">Tours moyens</span>
              <strong>
                {stats.totals.avg_turns ? Math.round(stats.totals.avg_turns * 10) / 10 : '—'}
              </strong>
            </div>
          </div>
          <div className="sheet-grid">
            <div className="panel">
              <h2>Par famille</h2>
              <p className="muted small">Cible : aucune au-dessus de 53 %.</p>
              <DataTable
                rows={stats.families}
                rowKey={(r) => r.family}
                columns={[
                  {
                    key: 'family',
                    label: 'Famille',
                    value: (r) => FAMILY_LABELS[r.family] ?? r.family,
                  },
                  { key: 'played', label: 'Cartes jouées', sortable: true },
                  {
                    key: 'rate',
                    label: 'Victoires',
                    sortable: true,
                    value: (r) => pct(r.won, r.played),
                    render: (r) => (
                      <span className={pct(r.won, r.played) > 53 ? 'error' : undefined}>
                        {pct(r.won, r.played)} %
                      </span>
                    ),
                  },
                ]}
              />
            </div>
            <div className="panel">
              <h2>Par coût</h2>
              <DataTable
                rows={stats.costs}
                rowKey={(r) => r.cost}
                columns={[
                  { key: 'cost', label: 'Coût', sortable: true },
                  { key: 'played', label: 'Cartes jouées', sortable: true },
                  {
                    key: 'rate',
                    label: 'Victoires',
                    sortable: true,
                    value: (r) => pct(r.won, r.played),
                    render: (r) => `${pct(r.won, r.played)} %`,
                  },
                ]}
              />
            </div>
          </div>
          <div className="panel">
            <h2>Par carte (10 parties au moins)</h2>
            <DataTable
              rows={stats.cards}
              rowKey={(r) => r.card_id}
              csvName={`duel-cartes-${days}j.csv`}
              columns={[
                { key: 'name', label: 'Carte', sortable: true },
                { key: 'rarity', label: 'Rareté', sortable: true },
                { key: 'played', label: 'Parties', sortable: true },
                {
                  key: 'rate',
                  label: 'Victoires',
                  sortable: true,
                  value: (r) => pct(r.won, r.played),
                  render: (r) => `${pct(r.won, r.played)} %`,
                },
                {
                  key: 'cost',
                  label: 'Coût corrigé',
                  value: (r) => stats.costOverrides[String(r.card_id)] ?? '',
                },
              ]}
            />
            <p className="muted small">
              On équilibre par le coût (réglage duel.costOverrides, page Économie), jamais par les
              stats.
            </p>
          </div>
        </>
      )}
      <div className="panel">
        <h2>Simulation (sim:duel)</h2>
        {can('duel.write') && (
          <div className="row-actions" data-action>
            <label className="field">
              Parties
              <input
                className="input"
                type="number"
                min={1000}
                max={200000}
                step={1000}
                value={games}
                onChange={(e) => setGames(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              className="btn btn-small"
              onClick={() =>
                api('/admin/duel/simulate', {
                  method: 'POST',
                  body: { games, suggestCosts: true },
                }).then(
                  () => setKey((k) => k + 1),
                  (e) => setError(errorMessage(e)),
                )
              }
            >
              Lancer la simulation
            </button>
          </div>
        )}
        <JobRequests path="/admin/duel/simulations" reloadKey={key} />
      </div>
    </section>
  );
}
