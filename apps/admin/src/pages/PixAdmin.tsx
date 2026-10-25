import { useCallback, useEffect, useState } from 'react';
import {
  PIX_MOODS,
  PIX_SLOT_LABELS,
  PIX_SOURCE_RE,
  faceMask,
  pixGridSchema,
  type PixSlot,
} from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { useSession } from '../session';
import { Pix } from '@web/pix/Pix';

interface Item {
  code: string;
  slot: PixSlot | 'mood';
  name: string;
  grid: string[];
  effect: 'holo' | 'flame' | 'cartridge' | null;
  source: string;
  active: boolean;
  owners: number;
}

const EMPTY: Item = {
  code: '',
  slot: 'head',
  name: '',
  grid: Array.from({ length: 16 }, () => '............'),
  effect: null,
  source: 'admin',
  active: false,
  owners: 0,
};

/** Une tenue ne doit jamais toucher les yeux ni la bouche (toutes expressions confondues). */
function faceIssues(grid: string[]): string[] {
  const mask = faceMask();
  const out: string[] = [];
  grid.forEach((row, y) =>
    [...row].forEach((c, x) => c !== '.' && mask[y]?.[x] && out.push(`${x},${y}`)),
  );
  return out;
}

function Editor({ item, onSaved }: { item: Item; onSaved: () => void }) {
  const { can } = useSession();
  const [f, setF] = useState({ ...item, gridText: item.grid.join('\n') });
  const [msg, setMsg] = useState<string | null>(null);
  const grid = f.gridText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const gridOk = f.slot === 'mood' || pixGridSchema.safeParse(grid).success;
  const face = gridOk && f.slot !== 'mood' ? faceIssues(grid) : [];
  const sourceOk = PIX_SOURCE_RE.test(f.source);
  const codeOk = /^[a-z0-9_]{2,40}$/.test(f.code);
  const save = async () => {
    try {
      await api(`/admin/pix/items/${f.code}`, {
        method: 'PUT',
        body: {
          slot: f.slot,
          name: f.name,
          grid: f.slot === 'mood' ? [] : grid,
          effect: f.effect,
          source: f.source,
          active: f.active,
        },
      });
      setMsg('Tenue enregistrée.');
      onSaved();
    } catch (err) {
      setMsg(errorMessage(err));
    }
  };
  return (
    <div className="admin-form pix-admin-editor" data-testid="pix-admin-editor">
      <label>
        Code
        <input
          value={f.code}
          disabled={!!item.code}
          onChange={(e) => setF({ ...f, code: e.target.value })}
          aria-invalid={!codeOk}
        />
      </label>
      <label>
        Nom
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </label>
      <label>
        Emplacement
        <select
          value={f.slot}
          onChange={(e) => setF({ ...f, slot: e.target.value as Item['slot'] })}
        >
          {Object.entries(PIX_SLOT_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
          <option value="mood">Expression</option>
        </select>
      </label>
      <label>
        Source (pass:press-start:10, hof:10, tutorial, beta:S0, clan, event:CODE, quest:code,
        secret, season_set, admin)
        <input
          value={f.source}
          onChange={(e) => setF({ ...f, source: e.target.value })}
          aria-invalid={!sourceOk}
        />
      </label>
      <label>
        Effet (aura)
        <select
          value={f.effect ?? ''}
          onChange={(e) => setF({ ...f, effect: (e.target.value || null) as Item['effect'] })}
        >
          <option value="">Aucun</option>
          <option value="holo">Holo</option>
          <option value="flame">Flammes</option>
          <option value="cartridge">Cartouche</option>
        </select>
      </label>
      {f.slot !== 'mood' && (
        <label>
          Grille (16 lignes de 12 caractères : . # o * k w r y g G b p f h c)
          <textarea
            rows={16}
            className="pix-admin-grid"
            value={f.gridText}
            spellCheck={false}
            onChange={(e) => setF({ ...f, gridText: e.target.value })}
            aria-invalid={!gridOk}
          />
        </label>
      )}
      {!gridOk && <p className="error">Grille invalide : 16 lignes de 12 caractères.</p>}
      {face.length > 0 && <p className="error">La tenue touche le visage en {face.join(' ; ')}.</p>}
      {gridOk && f.slot !== 'mood' && (
        <div className="pix-admin-preview">
          {PIX_MOODS.map((m) => (
            <Pix
              key={m}
              mood={m}
              size={4}
              outfit={{
                [f.slot]: {
                  code: f.code || 'apercu',
                  slot: f.slot as PixSlot,
                  name: f.name,
                  grid,
                  effect: f.effect ?? undefined,
                },
              }}
            />
          ))}
        </div>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={f.active}
          onChange={(e) => setF({ ...f, active: e.target.checked })}
        />
        Active (donnée aux joueurs qui remplissent la source)
      </label>
      {can('config.write') && (
        <button
          type="button"
          className="btn btn-small"
          disabled={!gridOk || !sourceOk || !codeOk || !f.name || face.length > 0}
          onClick={() => void save()}
        >
          Enregistrer
        </button>
      )}
      {msg && <p className="notice">{msg}</p>}
    </div>
  );
}

/**
 * Dashboard → Pix (25/10) : tenues et expressions de Pix. Créer une tenue, coller sa grille,
 * l'associer à une source (saison, succès, événement…), la voir avec toutes les expressions,
 * l'activer. Rien ne se vend : la source dit comment on la gagne.
 */
export function PixAdminPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ items: Item[] }>('/admin/pix/items').then(
      (r) => setItems(r.items),
      (err) => setError(errorMessage(err)),
    );
  }, []);
  useEffect(load, [load]);
  if (error) return <p className="error">{error}</p>;
  if (!items) return <p className="muted">Chargement…</p>;
  return (
    <section className="admin admin-page" data-testid="admin-pix">
      <h1 className="admin-help-title">
        <Pix mood="happy" size={3} still /> Pix : tenues et expressions
      </h1>
      <button type="button" className="btn btn-small" onClick={() => setOpen('')}>
        Nouvelle tenue
      </button>
      {open === '' && (
        <Editor
          item={EMPTY}
          onSaved={() => {
            setOpen(null);
            load();
          }}
        />
      )}
      <div className="table-scroll">
        <table className="admin-log">
          <thead>
            <tr>
              <th>Aperçu</th>
              <th>Tenue</th>
              <th>Source</th>
              <th>Joueurs</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.code} className={i.active ? '' : 'muted'}>
                <td>
                  {i.slot === 'mood' ? (
                    <Pix mood={i.code.replace('mood_', '') as never} size={2} still />
                  ) : (
                    <Pix
                      size={2}
                      still
                      outfit={{ [i.slot]: { ...i, slot: i.slot, effect: i.effect ?? undefined } }}
                    />
                  )}
                </td>
                <td>
                  {i.name} <code className="muted">{i.code}</code> ·{' '}
                  {i.slot === 'mood' ? 'Expression' : PIX_SLOT_LABELS[i.slot]}
                  {open === i.code && (
                    <Editor
                      item={i}
                      onSaved={() => {
                        setOpen(null);
                        load();
                      }}
                    />
                  )}
                </td>
                <td>
                  <code>{i.source}</code>
                </td>
                <td>{i.owners}</td>
                <td>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => setOpen(open === i.code ? null : i.code)}
                  >
                    {open === i.code ? 'Fermer' : 'Modifier'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
