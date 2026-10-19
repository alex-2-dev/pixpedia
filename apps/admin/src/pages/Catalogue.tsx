import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RARITIES, RARITY_KEYS, type Rarity } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { DataTable } from '../components/DataTable';
import { JobRequests } from '../components/JobRequests';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';
import { TranslationsTab } from './legacy/TranslationsTab';

interface GameRow {
  id: number;
  name: string;
  year: number | null;
  status: string;
  is_known: boolean;
  merge_override: boolean;
  edition_kind: string | null;
  parent: string | null;
  votes: number;
  prestige_score: number | null;
  rarity: Rarity | null;
  card_id: number | null;
  min_rarity: Rarity | null;
  translation: string | null;
  needs_review: boolean | null;
}

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Europe/Paris',
      })
    : '—';

/** Jeux : rareté, jeu connu, éditions, traduction ; carte à part et rareté minimale. */
function Games() {
  const { can } = useSession();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<GameRow[] | null>(null);
  const [selected, setSelected] = useState<GameRow | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback((query: string) => {
    api<{ games: GameRow[] }>(`/admin/catalogue/games?${query}`).then(
      (r) => {
        setRows(r.games);
        if (r.games.length === 1) setSelected(r.games[0]!);
      },
      (e) => setError(errorMessage(e)),
    );
  }, []);
  useEffect(() => {
    const id = params.get('jeu');
    load(id ? `id=${id}` : '');
  }, [load, params]);
  const search = (e: FormEvent) => {
    e.preventDefault();
    setSelected(null);
    load(`q=${encodeURIComponent(q.trim())}`);
  };
  const act = async (label: string, path: string, body: object) => {
    if (reason.trim().length < 3) return setError('Indique une raison (3 caractères au moins).');
    setError(null);
    try {
      await api(path, { method: 'PUT', body: { ...body, reason: reason.trim() } });
      setDone(`${label} : pris en compte au prochain calcul de série`);
      setReason('');
      if (selected) load(`id=${selected.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="panel">
      <form className="row-actions" onSubmit={search}>
        <input
          className="input"
          placeholder="Nom du jeu"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Chercher un jeu"
        />
        <button type="submit" className="btn btn-small">
          Chercher
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {done && <p className="success">{done}.</p>}
      {selected && (
        <div className="panel" data-testid="catalogue-game">
          <h2>
            {selected.name} <span className="muted small">#{selected.id}</span>
          </h2>
          <p>
            {selected.rarity ? RARITIES[selected.rarity].label : 'Pas de carte'} ·{' '}
            {selected.is_known ? 'jeu connu' : 'jeu inconnu'} · {selected.votes} votes
            {selected.parent && ` · ${selected.edition_kind} de ${selected.parent}`}
            {selected.min_rarity && ` · rareté minimale ${RARITIES[selected.min_rarity].label}`}
          </p>
          {can('catalogue.write') && (
            <div className="actions-grid" data-action>
              <label className="field">
                Raison (au journal)
                <input
                  className="input"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() =>
                    void act(
                      selected.merge_override ? 'Regroupé sous l’original' : 'Carte à part',
                      `/admin/catalogue/games/${selected.id}/merge`,
                      {
                        separate: !selected.merge_override,
                      },
                    )
                  }
                >
                  {selected.merge_override
                    ? 'Regrouper sous l’original'
                    : 'En faire une carte à part'}
                </button>
                <select
                  className="input"
                  aria-label="Rareté minimale"
                  value={selected.min_rarity ?? ''}
                  onChange={(e) =>
                    void act('Rareté minimale', `/admin/catalogue/games/${selected.id}/rarity`, {
                      minRarity: e.target.value || null,
                    })
                  }
                >
                  <option value="">Pas de rareté minimale</option>
                  {RARITY_KEYS.map((r) => (
                    <option key={r} value={r}>
                      Au moins {RARITIES[r].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      )}
      {rows && (
        <DataTable
          testId="catalogue-games"
          rows={rows}
          rowKey={(r) => r.id}
          csvName="catalogue.csv"
          columns={[
            {
              key: 'name',
              label: 'Jeu',
              sortable: true,
              render: (r) => (
                <button type="button" className="btn-link" onClick={() => setSelected(r)}>
                  {r.name}
                </button>
              ),
            },
            { key: 'year', label: 'Année', sortable: true },
            {
              key: 'rarity',
              label: 'Rareté',
              sortable: true,
              value: (r) => (r.rarity ? RARITIES[r.rarity].label : ''),
            },
            { key: 'is_known', label: 'Connu', value: (r) => (r.is_known ? 'oui' : '') },
            { key: 'status', label: 'Statut', wide: true },
            {
              key: 'edition',
              label: 'Édition',
              wide: true,
              value: (r) =>
                r.parent ? `${r.edition_kind} de ${r.parent}` : r.merge_override ? 'à part' : '',
            },
            {
              key: 'translation',
              label: 'Français',
              value: (r) => (r.translation ? (r.needs_review ? 'à revoir' : r.translation) : ''),
            },
            { key: 'votes', label: 'Votes', sortable: true, wide: true },
          ]}
        />
      )}
    </section>
  );
}

interface Run {
  id: number;
  kind: string;
  started_at: string;
  finished_at: string | null;
  added: number;
  updated: number;
  excluded: number;
  quarantined: number;
  error: string | null;
}

/** Imports IGDB : historique et lancement (exécuté par le worker). */
function Imports() {
  const { can } = useSession();
  const [runs, setRuns] = useState<Run[]>([]);
  const [key, setKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ runs: Run[] }>('/admin/catalogue/imports').then(
      (r) => setRuns(r.runs),
      (e) => setError(errorMessage(e)),
    );
  }, [key]);
  return (
    <section className="panel">
      <h2>Imports IGDB</h2>
      {can('catalogue.write') && (
        <p data-action>
          <button
            type="button"
            className="btn btn-small"
            onClick={() =>
              api('/admin/catalogue/import', { method: 'POST' }).then(
                () => setKey((k) => k + 1),
                (e) => setError(errorMessage(e)),
              )
            }
          >
            Lancer une synchronisation
          </button>{' '}
          <span className="muted small">
            Incrémentale, puis recalcul de la série (le worker la prend dans la minute).
          </span>
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <JobRequests path="/admin/catalogue/imports" reloadKey={key} />
      <DataTable
        rows={runs}
        rowKey={(r) => r.id}
        csvName="imports.csv"
        columns={[
          {
            key: 'started_at',
            label: 'Début',
            value: (r) => r.started_at,
            render: (r) => when(r.started_at),
          },
          { key: 'kind', label: 'Type' },
          { key: 'added', label: 'Ajoutés' },
          { key: 'updated', label: 'Mis à jour' },
          { key: 'excluded', label: 'Exclus', wide: true },
          { key: 'quarantined', label: 'Quarantaine', wide: true },
          {
            key: 'error',
            label: 'Erreur',
            render: (r) => (r.error ? <span className="error">{r.error}</span> : ''),
          },
        ]}
      />
    </section>
  );
}

export function CataloguePage() {
  return (
    <section className="admin admin-page">
      <h1>Catalogue</h1>
      <Tabs
        label="Catalogue"
        tabs={[
          { key: 'jeux', label: 'Jeux', render: () => <Games /> },
          { key: 'traductions', label: 'Traductions', render: () => <TranslationsTab /> },
          { key: 'imports', label: 'Imports IGDB', render: () => <Imports /> },
        ]}
      />
    </section>
  );
}
