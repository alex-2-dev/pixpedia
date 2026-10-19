import { LinksTab } from './admin/LinksTab';
import { TranslationsTab } from './admin/TranslationsTab';
import { ReferralsTab } from './admin/ReferralsTab';
import { EventsTab } from './admin/EventsTab';
import { AvatarsTab } from './admin/AvatarsTab';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import {
  FEEDBACK_KIND_LABELS,
  RARITIES,
  RARITY_KEYS,
  REPORT_REASON_LABELS,
  type FEEDBACK_KINDS,
  type Rarity,
  type SlotOdds,
  type CardView,
  type ModerationAction,
  type REPORT_REASONS,
} from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { SortField } from '../components/ListControls';
import { useSession } from '../session';
import { SettingsTab } from './admin/SettingsTab';
import { SeasonsTab } from './admin/SeasonsTab';
import { useFlagOn } from '../flags';

type Tab =
  | 'reports'
  | 'quarantine'
  | 'review'
  | 'feedback'
  | 'invites'
  | 'avatars'
  | 'referrals'
  | 'translations'
  | 'links'
  | 'stats'
  | 'seasons'
  | 'events'
  | 'settings'
  | 'log';
const ALL_TABS: [Tab, string][] = [
  ['reports', 'Signalements'],
  ['quarantine', 'Quarantaine'],
  ['review', 'Revue Boss et plus'],
  ['feedback', 'Retours'],
  ['invites', 'Invitations'],
  ['avatars', 'Photos de profil'],
  ['referrals', 'Parrainages'],
  ['translations', 'Traductions'],
  ['links', 'Discord et Twitch'],
  ['stats', 'Équilibrage'],
  ['seasons', 'Saisons'],
  ['events', 'Événements'],
  ['settings', 'Lots et réglages'],
  ['log', 'Journal'],
];
const ACTION_LABEL: Record<
  | ModerationAction
  | 'odds'
  | 'review_all'
  | 'flag'
  | 'merge_editions'
  | 'avatar_approve'
  | 'avatar_reject',
  string
> = {
  avatar_approve: 'Photo de profil validée',
  avatar_reject: 'Photo de profil refusée',
  flag: 'Lot ouvert ou coupé',
  merge_editions: 'Remakes fusionnés dans leur carte d’origine',
  odds: 'Taux de drop modifiés',
  review_all: 'Revue validée en bloc',
  approve: 'Valider',
  quarantine: 'Quarantaine',
  exclude: 'Exclure',
  hide_cover: 'Masquer la jaquette',
  show_cover: 'Remettre la jaquette',
  dismiss: 'Rejeter les signalements',
};

interface Summary {
  openReports: number;
  quarantine: number;
  review: { total: number; done: number };
  pendingAvatars: number;
}
interface ReportedGame {
  gameId: number;
  name: string;
  status: string;
  coverUrl: string | null;
  coverHidden: boolean;
  count: number;
  reports: {
    reason: (typeof REPORT_REASONS)[number];
    comment: string | null;
    username: string;
    createdAt: string;
  }[];
}
interface QuarantinedGame {
  gameId: number;
  name: string;
  reason: string | null;
  year: number | null;
  votes: number;
  coverUrl: string | null;
}
type ReviewCard = CardView & { verdict: 'ok' | 'problem' | null; discovered: boolean };
interface LogEntry {
  id: number;
  action: ModerationAction | 'odds' | 'review_all' | 'flag' | 'merge_editions';
  game: string | null;
  admin: string;
  details: {
    reason?: string | null;
    previousStatus?: string;
    key?: string;
    enabled?: boolean;
  } | null;
  createdAt: string;
}

const date = (s: string) =>
  new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

/** Décision sur un jeu, avec une raison demandée pour l'exclusion (gardée dans la liste noire). */
function useDecide(onDone: () => void) {
  const [error, setError] = useState<string | null>(null);
  const decide = async (gameId: number, action: ModerationAction) => {
    let reason: string | undefined;
    if (action === 'exclude') {
      const r = window.prompt('Raison de l’exclusion (gardée dans la liste noire) :');
      if (r === null) return;
      reason = r.trim() || undefined;
    }
    try {
      await api(`/admin/games/${gameId}/decision`, { method: 'POST', body: { action, reason } });
      setError(null);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return { decide, error };
}

/** Jaquette ; floutée tant qu'on ne la survole ou ne la touche pas (contenu à risque). */
function Cover({ url, name, blur = false }: { url: string | null; name: string; blur?: boolean }) {
  return url ? (
    <img
      className={`admin-cover${blur ? ' admin-cover-blur' : ''}`}
      src={url}
      alt={`Jaquette de ${name}`}
      loading="lazy"
      tabIndex={blur ? 0 : undefined}
    />
  ) : (
    <div className="admin-cover admin-cover-empty">Pas de jaquette</div>
  );
}

function Reports({ refresh }: { refresh: () => void }) {
  const [games, setGames] = useState<ReportedGame[] | null>(null);
  const load = useCallback(
    () => api<{ games: ReportedGame[] }>('/admin/reports').then((r) => setGames(r.games)),
    [],
  );
  useEffect(() => void load(), [load]);
  const { decide, error } = useDecide(() => {
    void load();
    refresh();
  });
  if (!games) return <p className="muted">Chargement…</p>;
  if (!games.length) return <p className="muted">Aucun signalement en attente.</p>;
  return (
    <>
      {error && <p className="error">{error}</p>}
      <ul className="admin-list">
        {games.map((g) => (
          <li key={g.gameId} className="panel admin-item" data-testid={`report-${g.gameId}`}>
            <Cover url={g.coverHidden ? null : g.coverUrl} name={g.name} blur />
            <div className="admin-body">
              <h3>
                {g.name}{' '}
                <span className="px-label muted">
                  {g.count} signalement{g.count > 1 ? 's' : ''} · {g.status}
                </span>
              </h3>
              <ul className="small">
                {g.reports.map((r, i) => (
                  <li key={i}>
                    <strong>{REPORT_REASON_LABELS[r.reason]}</strong> par {r.username} le{' '}
                    {date(r.createdAt)}
                    {r.comment ? ` : « ${r.comment} »` : ''}
                  </li>
                ))}
              </ul>
              <div className="admin-actions">
                {(['dismiss', 'hide_cover', 'quarantine', 'exclude'] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`btn btn-small${a === 'exclude' ? ' btn-danger' : a === 'dismiss' ? ' btn-ghost' : ''}`}
                    onClick={() => void decide(g.gameId, a)}
                  >
                    {ACTION_LABEL[a]}
                  </button>
                ))}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const QUARANTINE_SORTS = [
  ['votes', 'Les plus connus'],
  ['name', 'Nom'],
  ['year', 'Année de sortie'],
  ['reason', 'Raison'],
] as const;
type QuarantineSort = (typeof QUARANTINE_SORTS)[number][0];

function Quarantine({ refresh }: { refresh: () => void }) {
  const [params, setParams] = useSearchParams();
  const sort = (QUARANTINE_SORTS.find(([s]) => s === params.get('tri'))?.[0] ??
    'votes') as QuarantineSort;
  const dirParam = params.get('sens');
  const dir = dirParam === 'asc' || dirParam === 'desc' ? dirParam : undefined;
  const [page, setPage] = useState(1);
  const [lastSort, setLastSort] = useState(`${sort}|${dir}`);
  if (lastSort !== `${sort}|${dir}`) {
    setLastSort(`${sort}|${dir}`);
    setPage(1);
  }
  const query = `page=${page}&sort=${sort}${dir ? `&dir=${dir}` : ''}`;
  const [data, setData] = useState<{ total: number; games: QuarantinedGame[] } | null>(null);
  const load = useCallback(
    () =>
      api<{ total: number; games: QuarantinedGame[] }>(`/admin/quarantine?${query}`).then(setData),
    [query],
  );
  useEffect(() => void load(), [load]);
  const { decide, error } = useDecide(() => {
    void load();
    refresh();
  });
  if (!data) return <p className="muted">Chargement…</p>;
  if (!data.total) return <p className="muted">Aucun jeu en quarantaine.</p>;
  return (
    <>
      <div className="filters-chips">
        <SortField
          options={QUARANTINE_SORTS}
          sort={sort}
          dir={dir}
          onChange={(patch) => {
            const next = new URLSearchParams(params);
            if (patch.sort) next.set('tri', patch.sort);
            if (patch.dir) next.set('sens', patch.dir);
            else next.delete('sens');
            setParams(next, { replace: true });
          }}
        />
      </div>
      <p className="muted small">
        {data.total} jeux. Valider remet le jeu dans le tirage (décision gardée aux réimports) ;
        exclure l’ajoute à la liste noire.
      </p>
      {error && <p className="error">{error}</p>}
      <ul className="admin-list">
        {data.games.map((g) => (
          <li key={g.gameId} className="panel admin-item" data-testid={`quarantine-${g.gameId}`}>
            <Cover url={g.coverUrl} name={g.name} blur />
            <div className="admin-body">
              <h3>
                {g.name} <span className="px-label muted">{g.year ?? ''}</span>
              </h3>
              <p className="px-label muted">
                {g.reason ?? 'raison inconnue'} · {g.votes} votes IGDB
              </p>
              <div className="admin-actions">
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => void decide(g.gameId, 'approve')}
                >
                  Valider
                </button>
                <button
                  type="button"
                  className="btn btn-small btn-danger"
                  onClick={() => void decide(g.gameId, 'exclude')}
                >
                  Exclure
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <Pager page={page} total={data.total} size={30} onPage={setPage} />
    </>
  );
}

function Review({ summary, refresh }: { summary: Summary | null; refresh: () => void }) {
  const [cards, setCards] = useState<ReviewCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () => api<{ cards: ReviewCard[] }>('/admin/review?pageSize=24').then((r) => setCards(r.cards)),
    [],
  );
  useEffect(() => void load(), [load]);
  const verdict = async (cardId: number, v: 'ok' | 'problem') => {
    try {
      await api('/admin/review', { method: 'POST', body: { cardId, verdict: v } });
      setCards((c) => c?.filter((x) => x.cardId !== cardId) ?? null);
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <>
      {summary && (
        <p className="px-label" data-testid="review-progress">
          {summary.review.done} / {summary.review.total} cartes revues
        </p>
      )}
      <p className="muted small">
        Les cartes les plus vues avant l’ouverture (spec §4.4). « Problème » met le jeu en
        quarantaine.
      </p>
      {error && <p className="error">{error}</p>}
      {cards && cards.length === 0 && <p className="muted">Tout est revu, bravo.</p>}
      <ul className="card-grid admin-review" style={{ ['--card-w' as string]: '160px' }}>
        {cards?.map((c) => (
          <li key={c.cardId} className="card-cell admin-review-cell">
            <Card data={toCardData(c)} width={160} />
            <div className="admin-actions">
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void verdict(c.cardId, 'ok')}
              >
                OK
              </button>
              <button
                type="button"
                className="btn btn-small btn-danger"
                onClick={() => void verdict(c.cardId, 'problem')}
              >
                Problème
              </button>
            </div>
          </li>
        ))}
      </ul>
      {cards && cards.length === 0 && summary && summary.review.done < summary.review.total && (
        <button type="button" className="btn btn-ghost" onClick={() => void load()}>
          Cartes suivantes
        </button>
      )}
    </>
  );
}

function Log() {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  useEffect(() => {
    void api<{ entries: LogEntry[] }>('/admin/log').then((r) => setEntries(r.entries));
  }, []);
  if (!entries) return <p className="muted">Chargement…</p>;
  if (!entries.length) return <p className="muted">Aucune action pour l’instant.</p>;
  return (
    <div className="table-scroll">
      <table className="admin-log">
        <thead>
          <tr>
            <th>Date</th>
            <th>Par</th>
            <th>Action</th>
            <th>Jeu</th>
            <th>Raison</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id}>
              <td>{date(e.createdAt)}</td>
              <td>{e.admin}</td>
              <td>{ACTION_LABEL[e.action] ?? e.action}</td>
              <td>{e.game ?? '—'}</td>
              <td>
                {e.action === 'flag' && e.details
                  ? `${e.details.key} : ${e.details.enabled ? 'ouvert' : 'coupé'}`
                  : (e.details?.reason ?? '')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface FeedbackItem {
  id: number;
  kind: (typeof FEEDBACK_KINDS)[number];
  message: string;
  page: string | null;
  status: 'new' | 'done';
  createdAt: string;
  username: string;
}

function Feedback() {
  const [items, setItems] = useState<FeedbackItem[] | null>(null);
  const load = useCallback(
    () => api<{ feedback: FeedbackItem[] }>('/admin/feedback').then((r) => setItems(r.feedback)),
    [],
  );
  useEffect(() => void load(), [load]);
  if (!items) return <p className="muted">Chargement…</p>;
  if (!items.length) return <p className="muted">Aucun retour pour l’instant.</p>;
  return (
    <ul className="admin-list">
      {items.map((f) => (
        <li key={f.id} className={`panel admin-feedback${f.status === 'done' ? ' is-done' : ''}`}>
          <p className="px-label muted">
            {FEEDBACK_KIND_LABELS[f.kind]} · {f.username} · {date(f.createdAt)}
            {f.page ? ` · ${f.page}` : ''}
          </p>
          <p className="admin-feedback-text">{f.message}</p>
          {f.status === 'new' && (
            <button
              type="button"
              className="btn btn-small btn-ghost"
              onClick={() =>
                void api(`/admin/feedback/${f.id}/done`, { method: 'POST' }).then(() => load())
              }
            >
              Marquer comme traité
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

interface Invite {
  code: string;
  maxUses: number;
  uses: number;
  expiresAt: string | null;
  note: string | null;
  createdAt: string;
}

function Invites() {
  const [invites, setInvites] = useState<Invite[] | null>(null);
  // Heure de référence pour « expiré », prise au chargement de la liste.
  const [now, setNow] = useState(0);
  const [form, setForm] = useState({ maxUses: 1, days: 14, note: '' });
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ invites: Invite[] }>('/admin/invites').then((r) => {
        setNow(Date.now());
        setInvites(r.invites);
      }),
    [],
  );
  useEffect(() => void load(), [load]);
  const link = (code: string) =>
    `${window.location.origin}${import.meta.env.BASE_URL}inscription?invitation=${code}`;
  const create = async () => {
    try {
      await api('/admin/invites', {
        method: 'POST',
        body: { maxUses: form.maxUses, days: form.days || undefined, note: form.note || undefined },
      });
      setForm((f) => ({ ...f, note: '' }));
      setError(null);
      void load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <>
      <form
        className="panel admin-invite-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label>
          Pour qui
          <input
            placeholder="Julien, Discord…"
            maxLength={100}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </label>
        <label>
          Inscriptions
          <input
            type="number"
            min={1}
            max={500}
            value={form.maxUses}
            onChange={(e) => setForm({ ...form, maxUses: Number(e.target.value) })}
          />
        </label>
        <label>
          Valable (jours)
          <input
            type="number"
            min={1}
            max={365}
            value={form.days}
            onChange={(e) => setForm({ ...form, days: Number(e.target.value) })}
          />
        </label>
        <button type="submit" className="btn">
          Créer un code
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {invites && invites.length === 0 && <p className="muted">Aucun code pour l’instant.</p>}
      <ul className="admin-list">
        {invites?.map((i) => {
          const expired = i.expiresAt && new Date(i.expiresAt).getTime() < now;
          const full = i.uses >= i.maxUses;
          return (
            <li key={i.code} className="panel admin-invite" data-testid={`invite-${i.code}`}>
              <code className="px-label">{i.code}</code>
              <span className="muted small">
                {i.note ? `${i.note} · ` : ''}
                {i.uses}/{i.maxUses} inscription{i.maxUses > 1 ? 's' : ''}
                {i.expiresAt
                  ? ` · jusqu’au ${new Date(i.expiresAt).toLocaleDateString('fr-FR')}`
                  : ''}
                {expired ? ' · expiré' : full ? ' · épuisé' : ''}
              </span>
              <button
                type="button"
                className="btn btn-small btn-ghost"
                onClick={() => void navigator.clipboard?.writeText(link(i.code))}
              >
                Copier le lien
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

interface Stats {
  players: { total: number; active7: number; active1: number };
  packsPerDay: { day: string; packs: number }[];
  rarities: { rarity: Rarity; drawn: number; observed: number; expected: number }[];
  cardsDrawn30: number;
  economy: { shards: number; bound: number; recycled30: number; spent30: number };
  topShop: { name: string; n: number }[];
  odds: SlotOdds[];
  richAccounts: { username: string; shards: number; boundShards: number }[];
  richThreshold: number;
}
const pct = (x: number) => `${(x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;

function Stats() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [odds, setOdds] = useState<SlotOdds[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<Stats>('/admin/stats').then((r) => {
        setStats(r);
        setOdds(r.odds);
      }),
    [],
  );
  useEffect(() => void load(), [load]);
  if (!stats || !odds) return <p className="muted">Chargement…</p>;
  const max = Math.max(1, ...stats.packsPerDay.map((d) => d.packs));
  const sums = odds.map((slot) => RARITY_KEYS.reduce((a, r) => a + (slot[r] ?? 0), 0));
  const valid = sums.every((x) => Math.abs(x - 100) < 1e-9);
  const save = async () => {
    try {
      await api('/admin/odds', { method: 'PUT', body: odds });
      setMessage('Taux enregistrés : appliqués tout de suite au pack standard et à la boutique.');
      void load();
    } catch (err) {
      setMessage(errorMessage(err));
    }
  };
  return (
    <div className="admin-stats">
      <div className="admin-kpis">
        <div className="panel">
          <span className="px-label muted">Joueurs</span>
          <strong>{stats.players.total}</strong>
        </div>
        <div className="panel">
          <span className="px-label muted">Actifs 7 jours</span>
          <strong>{stats.players.active7}</strong>
        </div>
        <div className="panel">
          <span className="px-label muted">Actifs 24 h</span>
          <strong>{stats.players.active1}</strong>
        </div>
        <div className="panel">
          <span className="px-label muted">Éclats en circulation</span>
          <strong>{stats.economy.shards.toLocaleString('fr-FR')}</strong>
          <span className="muted small">
            +{stats.economy.recycled30} recyclés, −{stats.economy.spent30} dépensés (30 j)
          </span>
        </div>
      </div>

      <h2>Packs ouverts par jour</h2>
      <div className="admin-bars" role="img" aria-label="Packs ouverts par jour, 14 derniers jours">
        {stats.packsPerDay.map((d) => (
          <div key={d.day} className="admin-bar" title={`${d.day} : ${d.packs} packs`}>
            <span style={{ height: `${(d.packs / max) * 100}%` }} />
            <small>{d.day.slice(8)}</small>
          </div>
        ))}
      </div>

      <h2>Raretés tirées (pack standard, 30 jours)</h2>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Rareté</th>
              <th>Tirées</th>
              <th>Observé</th>
              <th>Attendu</th>
            </tr>
          </thead>
          <tbody>
            {stats.rarities.map((r) => (
              <tr key={r.rarity}>
                <td>{RARITIES[r.rarity].label}</td>
                <td>{r.drawn}</td>
                <td>{pct(r.observed)}</td>
                <td>{pct(r.expected)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Sur {stats.cardsDrawn30} cartes. Les écarts ne veulent rien dire tant qu’il y a peu de
        tirages.
      </p>

      {stats.topShop.length > 0 && (
        <>
          <h2>Boutique : packs les plus ouverts (30 jours)</h2>
          <ul className="small">
            {stats.topShop.map((p) => (
              <li key={p.name}>
                {p.name} : {p.n}
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>Soldes à surveiller</h2>
      {stats.richAccounts.length === 0 ? (
        <p className="muted small" data-testid="rich-accounts">
          Aucun compte au-dessus de {stats.richThreshold.toLocaleString('fr-FR')} éclats.
        </p>
      ) : (
        <ul className="small" data-testid="rich-accounts">
          {stats.richAccounts.map((a) => (
            <li key={a.username}>
              {a.username} : {a.shards.toLocaleString('fr-FR')} éclats
              {a.boundShards > 0 ? ` · ${a.boundShards.toLocaleString('fr-FR')} éclats liés` : ''}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">
        Au passage au nouveau barème, les soldes sont conservés ; au-delà de{' '}
        {stats.richThreshold.toLocaleString('fr-FR')} éclats, c’est un compte de test ou un abus.
      </p>

      <h2>Taux de drop par emplacement (%)</h2>
      <p className="muted small">
        Pack standard et boutique. Chaque emplacement doit faire 100 %. Publié tout de suite dans le
        jeu, et noté dans le journal.
      </p>
      <div className="table-scroll">
        <table className="admin-odds">
          <thead>
            <tr>
              <th>Carte</th>
              {RARITY_KEYS.map((r) => (
                <th key={r}>{RARITIES[r].label}</th>
              ))}
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {odds.map((slot, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                {RARITY_KEYS.map((r) => (
                  <td key={r}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      aria-label={`Carte ${i + 1}, ${RARITIES[r].label}`}
                      value={slot[r] ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setOdds(odds.map((s, j) => (j === i ? { ...s, [r]: v } : s)));
                      }}
                    />
                  </td>
                ))}
                <td className={Math.abs(sums[i]! - 100) < 1e-9 ? '' : 'error'}>{sums[i]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {message && <p role="status">{message}</p>}
      <button type="button" className="btn" disabled={!valid} onClick={() => void save()}>
        Enregistrer les taux
      </button>
    </div>
  );
}

function Pager({
  page,
  total,
  size,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  onPage: (p: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pack-buttons">
      <button
        type="button"
        className="btn btn-ghost"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        ← Précédents
      </button>
      <span className="px-label muted">
        {page} / {last}
      </span>
      <button
        type="button"
        className="btn btn-ghost"
        disabled={page >= last}
        onClick={() => onPage(page + 1)}
      >
        Suivants →
      </button>
    </div>
  );
}

/** Back-office de modération (spec §4.4, phase 6) : admins seulement. */
export function Admin() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  // Planificateur de saisons : onglet visible une fois le lot 3c ouvert (l'API le coupe sinon).
  const planner = useFlagOn('FEATURE_SEASON_PLANNER');
  const TABS = ALL_TABS.filter(([t]) => t !== 'seasons' || planner);
  const tab = (TABS.find(([t]) => t === params.get('onglet'))?.[0] ?? 'reports') as Tab;
  const [summary, setSummary] = useState<Summary | null>(null);
  const refresh = useCallback(() => {
    void api<Summary>('/admin/summary').then(setSummary, () => undefined);
  }, []);
  useEffect(() => {
    if (me?.role === 'admin') refresh();
  }, [me, refresh]);

  if (me === undefined) return <p className="muted center">Chargement…</p>;
  if (!me || me.role !== 'admin') return <Navigate to="/" replace />;

  const badge: Record<Tab, number | null> = {
    reports: summary?.openReports ?? null,
    quarantine: summary?.quarantine ?? null,
    review: summary ? summary.review.total - summary.review.done : null,
    feedback: null,
    invites: null,
    avatars: summary?.pendingAvatars ?? null,
    referrals: null,
    translations: null,
    links: null,
    stats: null,
    seasons: null,
    events: null,
    settings: null,
    log: null,
  };
  return (
    <section className="admin">
      <h1>Modération</h1>
      <nav className="tabs" aria-label="Back-office">
        {TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            className={t === tab ? 'is-active' : ''}
            aria-pressed={t === tab}
            onClick={() => setParams({ onglet: t }, { replace: true })}
          >
            {label}
            {badge[t] ? <span className="tab-count">{badge[t]}</span> : null}
          </button>
        ))}
      </nav>
      {tab === 'reports' && <Reports refresh={refresh} />}
      {tab === 'quarantine' && <Quarantine refresh={refresh} />}
      {tab === 'review' && <Review summary={summary} refresh={refresh} />}
      {tab === 'feedback' && <Feedback />}
      {tab === 'invites' && <Invites />}
      {tab === 'avatars' && <AvatarsTab refresh={refresh} />}
      {tab === 'referrals' && <ReferralsTab />}
      {tab === 'translations' && <TranslationsTab />}
      {tab === 'links' && <LinksTab />}
      {tab === 'stats' && <Stats />}
      {tab === 'seasons' && <SeasonsTab />}
      {tab === 'events' && <EventsTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'log' && <Log />}
    </section>
  );
}
