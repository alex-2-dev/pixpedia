import { useCallback, useEffect, useState } from 'react';
import { RARITIES, RARITY_KEYS, type DropRatesRow, type Rarity } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { DataTable, type Column } from '../components/DataTable';

interface DropRatesView {
  days: number;
  withStaff: boolean;
  rule: { gapPoints: number; maxP: number; minCards: number };
  generatedAt: string;
  lastDrawAt: string | null;
  rows: DropRatesRow[];
  alerts: number;
}

const PERIODS = [
  { days: 1, label: '24 h' },
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' },
  { days: 0, label: 'Tout' },
];
const CATEGORY_LABEL: Record<string, string> = {
  classique: 'Classique',
  boutique: 'Boutique (sets)',
  saison: 'Saison',
  combat: 'Combat',
  collection: 'Collection',
  clan: 'Clan',
  parrainage: 'Parrainage',
  abonné: 'Pack abonné Pixpedia+',
  événement: 'Événement',
};
const REFRESH_MS = 30_000;

const pct = (x: number) => `${x.toFixed(x < 1 ? 3 : 2)} %`;
const gap = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)} pt`;
const fmtP = (p: number) => (p < 0.0001 ? p.toExponential(1) : p.toFixed(4));

/**
 * Économie → Taux de drop (audit A3) : taux observés contre taux attendus, lus dans
 * `pack_draw_log` (l'attendu de chaque ouverture y est calculé avec les garanties et le repli).
 * Rafraîchi toutes les 30 secondes ; alerte selon le réglage `drops.alert`.
 */
export function DropRates() {
  const [days, setDays] = useState(7);
  const [staff, setStaff] = useState(false);
  const [view, setView] = useState<DropRatesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<DropRatesView>(`/admin/economy/drop-rates?days=${days}&staff=${staff ? 1 : 0}`).then(
        (r) => {
          setView(r);
          setError(null);
        },
        (e) => setError(errorMessage(e)),
      ),
    [days, staff],
  );
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const rarityColumn = (r: Rarity): Column<DropRatesRow> => ({
    key: r,
    label: RARITIES[r].label,
    value: (row) => row.rarities.find((x) => x.rarity === r)?.gapPoints.toFixed(3),
    render: (row) => {
      const x = row.rarities.find((y) => y.rarity === r)!;
      // Rouge seulement quand le volume permet de conclure (sinon c'est du bruit).
      const off =
        row.cards >= (view?.rule.minCards ?? Infinity) &&
        Math.abs(x.gapPoints) > (view?.rule.gapPoints ?? Infinity);
      return (
        <span title={`${x.observed} cartes observées, ${x.expected.toFixed(1)} attendues`}>
          {pct(x.observedPct)}
          <br />
          <small className="muted">att. {pct(x.expectedPct)}</small>
          <br />
          <small className={off ? 'error' : 'muted'}>{gap(x.gapPoints)}</small>
        </span>
      );
    },
  });
  const columns: Column<DropRatesRow>[] = [
    {
      key: 'category',
      label: 'Type',
      value: (r) => CATEGORY_LABEL[r.category] ?? r.category,
      sortable: true,
    },
    { key: 'packs', label: 'Packs', sortable: true },
    { key: 'cards', label: 'Cartes', sortable: true, wide: true },
    ...RARITY_KEYS.map(rarityColumn),
    {
      key: 'p',
      label: 'χ² p',
      value: (r) => r.chi2.p,
      render: (r) => (
        <span className={r.chi2.p < (view?.rule.maxP ?? 0) ? 'error' : ''}>{fmtP(r.chi2.p)}</span>
      ),
      sortable: true,
    },
    {
      key: 'alert',
      label: 'État',
      value: (r) => (r.alert ? 'alerte' : 'conforme'),
      render: (r) =>
        r.alert ? (
          <strong className="error">⚠ Alerte</strong>
        ) : r.cards < (view?.rule.minCards ?? 0) ? (
          <span className="muted">trop peu de cartes</span>
        ) : (
          <span>conforme</span>
        ),
    },
    {
      key: 'ruled',
      label: 'Hors calcul',
      value: (r) => r.ruled,
      render: (r) => (r.ruled ? <span className="muted">{r.ruled} à règle</span> : '—'),
      wide: true,
    },
  ];

  return (
    <section className="admin-drop-rates" data-testid="drop-rates">
      <div className="drop-rates-filters">
        <div className="drop-rates-periods" role="group" aria-label="Période">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              type="button"
              className={`btn btn-small${p.days === days ? '' : ' btn-ghost'}`}
              aria-pressed={p.days === days}
              onClick={() => setDays(p.days)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <label className="small">
          <input type="checkbox" checked={staff} onChange={(e) => setStaff(e.target.checked)} />{' '}
          Inclure les comptes de l’équipe
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {view && view.alerts > 0 && (
        <p className="panel error" role="alert" data-testid="drop-rates-alert">
          ⚠ {view.alerts} type{view.alerts > 1 ? 's' : ''} de pack hors des taux attendus : écart de
          plus de {view.rule.gapPoints} point et χ² p &lt; {view.rule.maxP}. Vérifier les taux
          publiés et le pool avant toute vente.
        </p>
      )}
      {view ? (
        <>
          <DataTable
            columns={columns}
            rows={view.rows}
            rowKey={(r) => r.category}
            csvName={`taux-de-drop-${days || 'tout'}.csv`}
            empty="Aucun tirage journalisé sur la période."
            testId="drop-rates-table"
          />
          <p className="muted small">
            Attendu = taux publiés de chaque ouverture, garanties et repli compris (journal{' '}
            <code>pack_draw_log</code>). Les ouvertures à règle spéciale (premier pack, anti-doublon
            de saison) sont hors calcul. Alerte : écart &gt; {view.rule.gapPoints} pt, χ² p &lt;{' '}
            {view.rule.maxP} et au moins {view.rule.minCards.toLocaleString('fr-FR')} cartes
            (réglage <code>drops.alert</code>). Dernier tirage :{' '}
            {view.lastDrawAt ? new Date(view.lastDrawAt).toLocaleString('fr-FR') : '—'} · mis à jour
            à {new Date(view.generatedAt).toLocaleTimeString('fr-FR')}, toutes les 30 s.
          </p>
        </>
      ) : (
        !error && <p className="muted">Chargement…</p>
      )}
    </section>
  );
}
