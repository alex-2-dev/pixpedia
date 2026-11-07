import { useCallback, useEffect, useState } from 'react';
import { api, download, errorMessage, GAME_URL } from '../api';
import { DataTable, type Column } from '../components/DataTable';
import { useDialogs } from '../components/Dialogs';
import { PlayerLink } from '../components/PlayerLink';
import { useSession } from '../session';

const date = (v: unknown) => (v ? new Date(String(v)).toLocaleString('fr-FR') : '—');
const day = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString('fr-FR') : '—');

/* ---------- Bêta ---------- */

interface InviteRow {
  code: string;
  max_uses: number;
  uses: number;
  expires_at: string | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
  used_by: string[];
}
interface WaitRow {
  id: number;
  email: string;
  created_at: string;
  invite_code: string | null;
  invited_at: string | null;
}
interface BetaOverview {
  invites: InviteRow[];
  waitlist: WaitRow[];
  accounts: number;
  maxAccounts: number | null;
}

const inviteLink = (code: string) =>
  new URL(`${GAME_URL}inscription?invitation=${code}`, window.location.origin).href;

function useBeta() {
  const [data, setData] = useState<BetaOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () => api<BetaOverview>('/admin/beta/overview').then(setData, (e) => setError(errorMessage(e))),
    [],
  );
  useEffect(() => void load(), [load]);
  return { data, error, setError, load };
}

/** Codes d'invitation : création, comptes créés avec chaque code, désactivation. */
export function BetaCodes() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const { data, error, setError, load } = useBeta();
  const [form, setForm] = useState({ maxUses: 1, days: 14, note: '' });
  const [cap, setCap] = useState('');
  useEffect(() => setCap(data?.maxAccounts ? String(data.maxAccounts) : ''), [data?.maxAccounts]);
  const write = can('beta.write');
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
      void load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const now = Date.now();
  const columns: Column<InviteRow>[] = [
    {
      key: 'code',
      label: 'Code',
      sortable: true,
      render: (r) => <code className="px-label">{r.code}</code>,
    },
    { key: 'note', label: 'Pour qui', sortable: true },
    {
      key: 'uses',
      label: 'Inscriptions',
      sortable: true,
      value: (r) => r.uses,
      render: (r) => `${r.uses}/${r.max_uses}`,
    },
    {
      key: 'used_by',
      label: 'Comptes',
      value: (r) => r.used_by.join(', '),
      render: (r) =>
        r.used_by.length
          ? r.used_by.map((u) => <PlayerLink key={u} username={u} className="tag" />)
          : '—',
    },
    {
      key: 'expires_at',
      label: 'État',
      sortable: true,
      value: (r) => r.expires_at,
      render: (r) =>
        r.expires_at && new Date(r.expires_at).getTime() < now
          ? 'désactivé ou expiré'
          : r.uses >= r.max_uses
            ? 'épuisé'
            : r.expires_at
              ? `jusqu’au ${day(r.expires_at)}`
              : 'actif',
    },
    { key: 'created_by', label: 'Créé par', wide: true, value: (r) => r.created_by },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <span className="row-actions">
          <button
            type="button"
            className="btn btn-small btn-ghost"
            onClick={() =>
              void navigator.clipboard?.writeText(inviteLink(r.code)).catch(() => undefined)
            }
          >
            Copier le lien
          </button>
          {write && !(r.expires_at && new Date(r.expires_at).getTime() < now) && (
            <button
              type="button"
              className="btn btn-small btn-ghost admin-action"
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Désactiver le code',
                    summary: `Le code ${r.code} ne servira plus. Les ${r.uses} compte(s) déjà créés le gardent.`,
                    danger: true,
                  })
                ) {
                  void run(() => api(`/admin/beta/invites/${r.code}/disable`, { method: 'POST' }));
                }
              }}
            >
              Désactiver
            </button>
          )}
        </span>
      ),
    },
  ];
  return (
    <>
      <div className="panel row-actions" data-testid="beta-cap">
        <span>
          <strong>{data?.accounts ?? '…'}</strong> compte(s)
          {data?.maxAccounts ? ` sur ${data.maxAccounts} au plus` : ', pas de plafond'}
        </span>
        {write && (
          <form
            className="row-actions admin-action"
            onSubmit={(e) => {
              e.preventDefault();
              const n = cap.trim() ? Number(cap) : null;
              void run(() =>
                api('/admin/beta/max-accounts', { method: 'PUT', body: { maxAccounts: n } }),
              );
            }}
          >
            <label>
              Plafond de comptes
              <input
                className="input"
                type="number"
                min={1}
                placeholder="aucun"
                value={cap}
                onChange={(e) => setCap(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-small">
              Enregistrer
            </button>
          </form>
        )}
      </div>
      {write && (
        <form
          className="panel admin-invite-form admin-action"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api('/admin/invites', {
                method: 'POST',
                body: {
                  maxUses: form.maxUses,
                  days: form.days || undefined,
                  note: form.note || undefined,
                },
              });
              setForm((f) => ({ ...f, note: '' }));
            });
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
      )}
      {error && <p className="error">{error}</p>}
      <DataTable
        testId="beta-codes"
        columns={columns}
        rows={data?.invites ?? []}
        rowKey={(r) => r.code}
        csvName="codes-beta.csv"
        empty="Aucun code pour l’instant."
      />
    </>
  );
}

/** Liste d'attente : un code à usage unique par personne, à lui transmettre. */
export function BetaWaitlist() {
  const { can } = useSession();
  const { data, error, setError, load } = useBeta();
  const columns: Column<WaitRow>[] = [
    { key: 'email', label: 'Email', sortable: true },
    {
      key: 'created_at',
      label: 'Inscrit le',
      sortable: true,
      value: (r) => r.created_at,
      render: (r) => date(r.created_at),
    },
    {
      key: 'invite_code',
      label: 'Code',
      value: (r) => r.invite_code,
      render: (r) =>
        r.invite_code ? (
          <span className="row-actions">
            <code className="px-label">{r.invite_code}</code>
            <button
              type="button"
              className="btn btn-small btn-ghost"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(inviteLink(r.invite_code!))
                  .catch(() => undefined)
              }
            >
              Copier le lien
            </button>
          </span>
        ) : can('beta.write') ? (
          <button
            type="button"
            className="btn btn-small admin-action"
            onClick={async () => {
              try {
                await api(`/admin/beta/waitlist/${r.id}/invite`, { method: 'POST' });
                setError(null);
                void load();
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          >
            Inviter
          </button>
        ) : (
          '—'
        ),
    },
  ];
  return (
    <>
      <p className="muted small">
        Inscriptions depuis la page d’inscription du jeu, sans code. « Inviter » crée un code à
        usage unique : envoie le lien à la personne.
      </p>
      {error && <p className="error">{error}</p>}
      <DataTable
        testId="beta-waitlist"
        columns={columns}
        rows={data?.waitlist ?? []}
        rowKey={(r) => r.id}
        csvName="liste-attente.csv"
        empty="Personne en liste d’attente."
      />
    </>
  );
}

/* ---------- Configuration ---------- */

interface SiteConfig {
  maintenance: { enabled: boolean; message: string; until?: string | null };
  version: { app: string; node: string; startedAt: string };
}

/** Date ISO → valeur d'un champ `datetime-local` (heure locale du navigateur). */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Message de maintenance (bandeau du jeu), version en ligne, recalcul des statistiques. */
export function SiteConfigPanel() {
  const { can } = useSession();
  const [cfg, setCfg] = useState<SiteConfig | null>(null);
  const [form, setForm] = useState<{ enabled: boolean; message: string; until?: string | null }>({
    enabled: false,
    message: '',
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<SiteConfig>('/admin/config/site').then(
        (c) => {
          setCfg(c);
          setForm({ until: null, ...c.maintenance });
        },
        (e) => setError(errorMessage(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const run = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
      setMsg(label);
      void load();
    } catch (e) {
      setMsg(null);
      setError(errorMessage(e));
    }
  };
  const write = can('config.write');
  return (
    <div className="admin-grid" data-testid="site-config">
      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          void run('Message de maintenance enregistré.', () =>
            api('/admin/config/maintenance', { method: 'PUT', body: form }),
          );
        }}
      >
        <h2>Message de maintenance</h2>
        <p className="muted small">
          Affiché en bandeau en haut du jeu tant qu’il est activé, et jusqu’à la date de fin si elle
          est remplie.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={form.enabled}
            disabled={!write}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          Afficher le bandeau
        </label>
        <textarea
          className="input"
          maxLength={300}
          rows={3}
          aria-label="Message de maintenance"
          placeholder="Maintenance ce soir de 22 h à 23 h, les packs restent disponibles."
          value={form.message}
          disabled={!write}
          onChange={(e) => setForm({ ...form, message: e.target.value })}
        />
        <label className="small">
          Jusqu’au (facultatif)
          <input
            type="datetime-local"
            className="input"
            aria-label="Fin du bandeau"
            disabled={!write}
            value={form.until ? toLocalInput(form.until) : ''}
            onChange={(e) =>
              setForm({
                ...form,
                until: e.target.value ? new Date(e.target.value).toISOString() : null,
              })
            }
          />
        </label>
        {write && (
          <button type="submit" className="btn btn-small admin-action">
            Enregistrer
          </button>
        )}
      </form>
      <div className="panel">
        <h2>Version en ligne</h2>
        {cfg && (
          <dl className="admin-dl">
            <dt>Application</dt>
            <dd>{cfg.version.app}</dd>
            <dt>Node.js</dt>
            <dd>{cfg.version.node}</dd>
            <dt>API démarrée</dt>
            <dd>{date(cfg.version.startedAt)}</dd>
          </dl>
        )}
        {write && (
          <>
            <h2>Statistiques</h2>
            <p className="muted small">
              Recalcule les indicateurs des 30 derniers jours (après un correctif).
            </p>
            <button
              type="button"
              className="btn btn-small btn-ghost admin-action"
              onClick={() =>
                void run('Statistiques recalculées.', () =>
                  api('/admin/config/stats-recompute', { method: 'POST', body: { days: 30 } }),
                )
              }
            >
              Recalculer
            </button>
          </>
        )}
      </div>
      {msg && <p className="success">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/* ---------- Journal ---------- */

interface LogRow {
  id: number;
  created_at: string;
  actor: string | null;
  actor_role: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  game: string | null;
  details: unknown;
}

/** Journal complet : filtres auteur, action, cible et dates ; export CSV (code récent exigé). */
export function JournalSearch() {
  const [filters, setFilters] = useState({ actor: '', action: '', target: '', from: '', to: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; entries: LogRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = (p?: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(applied)) if (v.trim()) q.set(k, v.trim());
    if (p) q.set('page', String(p));
    return q.toString();
  };
  useEffect(() => {
    api<{ total: number; entries: LogRow[] }>(`/admin/log/search?${query(page)}`).then(
      (r) => {
        setData(r);
        setError(null);
      },
      (e) => setError(errorMessage(e)),
    );
  }, [applied, page]);
  const columns: Column<LogRow>[] = [
    {
      key: 'created_at',
      label: 'Date',
      value: (r) => r.created_at,
      render: (r) => date(r.created_at),
    },
    {
      key: 'actor',
      label: 'Auteur',
      value: (r) => r.actor,
      render: (r) =>
        r.actor ? <PlayerLink username={r.actor} /> : <span className="muted">automatique</span>,
    },
    { key: 'actor_role', label: 'Rôle', wide: true },
    { key: 'action', label: 'Action' },
    {
      key: 'target',
      label: 'Cible',
      value: (r) => (r.target_type ? `${r.target_type}:${r.target_id}` : (r.game ?? '')),
    },
    {
      key: 'details',
      label: 'Détails',
      wide: true,
      value: (r) => (r.details ? JSON.stringify(r.details) : ''),
      render: (r) => (
        <code className="small admin-json">{r.details ? JSON.stringify(r.details) : ''}</code>
      ),
    },
  ];
  const field = (key: keyof typeof filters, label: string, type = 'text', placeholder = '') => (
    <label>
      {label}
      <input
        className="input"
        type={type}
        placeholder={placeholder}
        value={filters[key]}
        onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <>
      <form
        className="panel row-actions admin-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setApplied(filters);
        }}
      >
        {field('actor', 'Auteur', 'text', 'pseudo')}
        {field('action', 'Action', 'text', 'admin_request, ban…')}
        {field('target', 'Cible', 'text', 'id ou texte')}
        {field('from', 'Du', 'date')}
        {field('to', 'Au', 'date')}
        <button type="submit" className="btn btn-small">
          Filtrer
        </button>
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onClick={() =>
            void download(`/admin/log/export.csv?${query()}`, 'journal.csv').catch((e) =>
              setError(errorMessage(e)),
            )
          }
        >
          Export CSV
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <DataTable
        testId="journal"
        columns={columns}
        rows={data?.entries ?? []}
        rowKey={(r) => r.id}
        pageSize={100}
        server={{ page, total: data?.total ?? 0, onPage: setPage }}
        empty="Aucune entrée pour ces filtres."
      />
    </>
  );
}

/* ---------- Modération : liste noire et jaquettes neutres ---------- */

interface BlockRow {
  game_id: number;
  name: string;
  reason: string | null;
  created_at?: string;
  decided_at?: string;
  created_by?: string | null;
  decided_by?: string | null;
}

export function Blocklist() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [data, setData] = useState<{ blocked: BlockRow[]; covers: BlockRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ blocked: BlockRow[]; covers: BlockRow[] }>('/admin/moderation/blocklist').then(
        setData,
        (e) => setError(errorMessage(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const decide = async (
    r: BlockRow,
    action: 'unblock' | 'show_cover',
    title: string,
    summary: string,
  ) => {
    if (!(await confirm({ title, summary }))) return;
    try {
      await api(`/admin/games/${r.game_id}/decision`, { method: 'POST', body: { action } });
      void load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const write = can('moderation.write');
  const cols = (kind: 'blocked' | 'covers'): Column<BlockRow>[] => [
    { key: 'name', label: 'Jeu', sortable: true },
    { key: 'reason', label: 'Raison' },
    {
      key: 'by',
      label: 'Par',
      wide: true,
      value: (r) => (kind === 'blocked' ? r.created_by : r.decided_by) ?? 'automatique',
    },
    {
      key: 'at',
      label: 'Le',
      value: (r) => (kind === 'blocked' ? r.created_at : r.decided_at),
      render: (r) => day(kind === 'blocked' ? r.created_at : r.decided_at),
    },
    {
      key: 'actions',
      label: '',
      render: (r) =>
        write ? (
          <button
            type="button"
            className="btn btn-small btn-ghost admin-action"
            onClick={() =>
              void (kind === 'blocked'
                ? decide(
                    r,
                    'unblock',
                    'Retirer de la liste noire',
                    `${r.name} repasse en quarantaine : il ne sera tiré qu’après validation.`,
                  )
                : decide(
                    r,
                    'show_cover',
                    'Remettre la jaquette',
                    `La vraie jaquette de ${r.name} réapparaît partout.`,
                  ))
            }
          >
            {kind === 'blocked' ? 'Retirer' : 'Remettre la jaquette'}
          </button>
        ) : null,
    },
  ];
  return (
    <>
      {error && <p className="error">{error}</p>}
      <h2>Liste noire</h2>
      <p className="muted small">Jeux exclus pour toujours, même après un réimport IGDB.</p>
      <DataTable
        testId="blocklist"
        columns={cols('blocked')}
        rows={data?.blocked ?? []}
        rowKey={(r) => r.game_id}
        csvName="liste-noire.csv"
        empty="Aucun jeu exclu."
      />
      <h2>Jaquettes neutres</h2>
      <DataTable
        testId="hidden-covers"
        columns={cols('covers')}
        rows={data?.covers ?? []}
        rowKey={(r) => r.game_id}
        csvName="jaquettes-neutres.csv"
        empty="Aucune jaquette masquée."
      />
    </>
  );
}

/* ---------- Saisons : remise à zéro de la bêta (§26.13) ---------- */

interface ResetPreview {
  season: string;
  keepS0Cosmetics: boolean;
  totals: Record<string, number>;
  accounts: { userId: number; username: string; copies: number; shards: number; packs: number }[];
}

/**
 * Étape « Remise à zéro bêta » entre S0 et S1 : aperçu compte par compte, puis remise à zéro
 * (admins, code récent, phrase à recopier). S1 ne démarre pas tant qu'elle n'est pas faite.
 */
export function BetaResetPanel() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [code, setCode] = useState<string | null>(null);
  const [preview, setPreview] = useState<ResetPreview | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ seasons: { code: string; requiresBetaReset: boolean; betaResetAt: string | null }[] }>(
      '/admin/seasons',
    ).then(
      (t) => setCode(t.seasons.find((s) => s.requiresBetaReset && !s.betaResetAt)?.code ?? null),
      () => undefined,
    );
  }, []);
  if (!code || !can('seasons.write')) return null;
  const look = () =>
    api<ResetPreview>(`/admin/seasons/${code}/beta-reset`).then(setPreview, (e) =>
      setError(errorMessage(e)),
    );
  const run = async () => {
    if (!preview) return;
    const t = preview.totals;
    if (
      !(await confirm({
        title: 'Remise à zéro de la bêta',
        summary: `${t.accounts} comptes : ${t.copies} exemplaires, ${t.shards} éclats, ${t.packs} packs, ${t.achievements} succès effacés. Le jeu passe en maintenance pendant l’opération. Sauvegarde de la base faite ?`,
        typeToConfirm: 'REMISE A ZERO',
        confirmLabel: 'Tout remettre à zéro',
        danger: true,
      }))
    )
      return;
    try {
      await api(`/admin/seasons/${code}/beta-reset`, {
        method: 'POST',
        body: { confirm: 'REMISE A ZERO' },
      });
      setMsg(`Remise à zéro faite : ${code} peut démarrer.`);
      setCode(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="panel admin-action" data-testid="beta-reset">
      <h2>Remise à zéro de la bêta avant {code}</h2>
      <p className="muted small">
        Une seule fois, entre la fin de S0 et le début de {code} : collection, monnaies, packs,
        passe, missions, succès, Elo et decks repartent de zéro. Comptes, amis, Discord, clans et
        sanctions restent
        {preview?.keepS0Cosmetics === false
          ? '.'
          : ', ainsi que la carte, le titre et le thème de testeur.'}{' '}
        Fais une sauvegarde de la base avant.
      </p>
      {!preview ? (
        <button type="button" className="btn btn-small btn-ghost" onClick={() => void look()}>
          Voir ce qui sera remis à zéro
        </button>
      ) : (
        <>
          <DataTable
            testId="beta-reset-accounts"
            columns={[
              { key: 'username', label: 'Compte', sortable: true },
              { key: 'copies', label: 'Exemplaires', sortable: true },
              { key: 'shards', label: 'Éclats', sortable: true },
              { key: 'packs', label: 'Packs', sortable: true },
            ]}
            rows={preview.accounts}
            rowKey={(r) => r.userId}
            pageSize={20}
          />
          <button type="button" className="btn btn-small btn-danger" onClick={() => void run()}>
            Remettre à zéro…
          </button>
        </>
      )}
      {msg && <p className="success">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/* ---------- Bêta : pré-inscriptions (retours D1) ---------- */

interface PreregRow {
  id: number;
  email: string;
  username: string;
  source: string;
  created_at: string;
  confirmed_at: string | null;
  discord_username: string | null;
  invite_code: string | null;
  invited_at: string | null;
  account: string | null;
}
interface PreregOverview {
  count: number;
  tiers: { count: number; label: string; reached: boolean }[];
  sources: { source: string; total: number; confirmed: number }[];
  list: PreregRow[];
}
const SOURCE_LABEL: Record<string, string> = {
  direct: 'Direct',
  discord: 'Discord',
  twitch: 'Twitch',
  referral: 'Parrainage',
};

/** Liste, statistiques par source, export CSV et invitations par vague. */
export function Preregistrations() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [data, setData] = useState<PreregOverview | null>(null);
  const [wave, setWave] = useState('50');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<PreregOverview>('/admin/beta/preregistrations').then(setData, (e) =>
        setError(errorMessage(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const columns: Column<PreregRow>[] = [
    { key: 'username', label: 'Pseudo', sortable: true },
    { key: 'email', label: 'Email', sortable: true, wide: true },
    {
      key: 'source',
      label: 'Source',
      sortable: true,
      value: (r) => SOURCE_LABEL[r.source] ?? r.source,
    },
    {
      key: 'confirmed_at',
      label: 'Confirmé',
      sortable: true,
      value: (r) => r.confirmed_at,
      render: (r) => (r.confirmed_at ? day(r.confirmed_at) : '—'),
    },
    { key: 'discord_username', label: 'Discord', wide: true },
    {
      key: 'invited_at',
      label: 'Invité',
      value: (r) => r.invited_at,
      render: (r) => (r.invited_at ? `${day(r.invited_at)} · ${r.invite_code}` : '—'),
    },
    { key: 'account', label: 'Compte', render: (r) => r.account ?? '—' },
  ];
  return (
    <div data-testid="preregistrations">
      {data && (
        <div className="admin-grid">
          <div className="panel">
            <h2>{data.count.toLocaleString('fr-FR')} pré-inscrits confirmés</h2>
            <ul className="admin-list">
              {data.tiers.map((t) => (
                <li key={t.count}>
                  {t.count.toLocaleString('fr-FR')} : {t.label} {t.reached ? '· débloqué' : ''}
                </li>
              ))}
            </ul>
          </div>
          <div className="panel">
            <h2>Par source</h2>
            <dl className="admin-dl">
              {data.sources.map((s) => (
                // Un groupe dt/dd par source (div permis dans un dl), sans casser la grille.
                <div key={s.source} style={{ display: 'contents' }}>
                  <dt>{SOURCE_LABEL[s.source] ?? s.source}</dt>
                  <dd>
                    {s.confirmed} confirmés sur {s.total}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
      <div className="row-actions">
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onClick={() =>
            void download('/admin/beta/preregistrations/export.csv', 'preinscriptions.csv').catch(
              (e) => setError(errorMessage(e)),
            )
          }
        >
          Export CSV
        </button>
        {can('beta.write') && (
          <form
            className="row-actions admin-action"
            onSubmit={async (e) => {
              e.preventDefault();
              const n = Number(wave);
              if (
                !(await confirm({
                  title: 'Envoyer une vague d’invitations',
                  summary: `Les ${n} plus anciens pré-inscrits confirmés (pas encore invités) reçoivent un code à usage unique par email.`,
                }))
              )
                return;
              try {
                const r = await api<{ invited: number; sent: number }>(
                  '/admin/beta/preregistrations/invite-wave',
                  { method: 'POST', body: { count: n } },
                );
                setMsg(`${r.invited} invités, ${r.sent} emails partis.`);
                setError(null);
                void load();
              } catch (err) {
                setError(errorMessage(err));
              }
            }}
          >
            <label>
              Vague de
              <input
                className="input"
                type="number"
                min={1}
                max={500}
                value={wave}
                onChange={(e) => setWave(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-small">
              Inviter
            </button>
          </form>
        )}
      </div>
      {msg && <p className="success">{msg}</p>}
      {error && <p className="error">{error}</p>}
      <DataTable
        testId="prereg-list"
        columns={columns}
        rows={data?.list ?? []}
        rowKey={(r) => r.id}
        empty="Aucune pré-inscription pour l’instant."
      />
    </div>
  );
}
