import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { RARITIES, ROLE_LABELS, USER_ROLES, type DropStats, type UserRole } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { DataTable } from '../components/DataTable';
import { useDialogs } from '../components/Dialogs';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';
import { ReferralsTab } from './legacy/ReferralsTab';

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Europe/Paris',
      })
    : '—';

/** Familles de packs des taux de drop (fiche joueur). */
const PACK_FAMILY: Record<string, string> = {
  standard: 'Pack classique',
  season: 'Pack de saison',
  shop: 'Packs de la boutique',
  combat: 'Pack de combat',
  collection: 'Pack collection',
  event: 'Pack d’événement',
  referral: 'Pack de parrainage',
  subscriber: 'Pack abonné Pixpedia+',
  welcome: 'Pack de bienvenue',
  clan: 'Pack de clan',
};

const pct = (x: number) =>
  `${x.toLocaleString('fr-FR', { maximumFractionDigits: x < 1 ? 2 : 1 })} %`;

interface Row {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  created_at: string;
  last_active_at: string | null;
  banned: boolean;
  discord: boolean;
  cards: number;
}

/** Recherche de joueurs : pseudo, email, Discord ID ou Twitch ID ; filtres rôle et bannis. */
function PlayerSearch() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('recherche') ?? '');
  const [role, setRole] = useState<string>('');
  const [banned, setBanned] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; players: Row[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const load = useCallback(
    (term: string, p: number) => {
      const qs = new URLSearchParams({ q: term, page: String(p) });
      if (role) qs.set('role', role);
      if (banned) qs.set('banned', 'true');
      api<{ total: number; players: Row[] }>(`/admin/players?${qs}`).then(setData, (e) =>
        setError(errorMessage(e)),
      );
    },
    [role, banned],
  );
  useEffect(() => load(params.get('recherche') ?? '', page), [load, params, page]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setParams({ recherche: q.trim() }, { replace: true });
  };

  return (
    <section className="panel" data-testid="admin-players">
      <form className="row-actions" onSubmit={submit}>
        <input
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Pseudo, email, Discord ID, Twitch ID"
          aria-label="Rechercher un joueur"
        />
        <select
          className="input"
          value={role}
          onChange={(e) => setRole(e.target.value)}
          aria-label="Rôle"
        >
          <option value="">Tous les rôles</option>
          {USER_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={banned} onChange={(e) => setBanned(e.target.checked)} />{' '}
          Bannis
        </label>
        <button type="submit" className="btn btn-small">
          Chercher
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {data && (
        <DataTable
          testId="players-table"
          rows={data.players}
          rowKey={(r) => r.id}
          csvName="joueurs.csv"
          server={{ page, total: data.total, onPage: setPage }}
          columns={[
            {
              key: 'username',
              label: 'Pseudo',
              sortable: true,
              render: (r) => <Link to={`/joueurs/${r.id}`}>{r.username}</Link>,
            },
            { key: 'email', label: 'Email', wide: true },
            { key: 'role', label: 'Rôle', value: (r) => ROLE_LABELS[r.role] },
            { key: 'cards', label: 'Cartes', sortable: true },
            { key: 'discord', label: 'Discord', value: (r) => (r.discord ? 'oui' : '') },
            {
              key: 'created_at',
              label: 'Inscrit',
              sortable: true,
              wide: true,
              value: (r) => r.created_at,
              render: (r) => when(r.created_at),
            },
            {
              key: 'last_active_at',
              label: 'Vu',
              sortable: true,
              value: (r) => r.last_active_at,
              render: (r) => when(r.last_active_at),
            },
            {
              key: 'banned',
              label: 'État',
              value: (r) => (r.banned ? 'banni' : ''),
              render: (r) => (r.banned ? <span className="error">banni</span> : ''),
            },
          ]}
        />
      )}
      {data?.players.length === 1 && params.get('recherche') && (
        <p>
          <button
            type="button"
            className="btn-link"
            onClick={() => navigate(`/joueurs/${data.players[0]!.id}`)}
          >
            Ouvrir la fiche de {data.players[0]!.username}
          </button>
        </p>
      )}
    </section>
  );
}

export function PlayersPage() {
  return (
    <section className="admin admin-page">
      <h1>Joueurs</h1>
      <Tabs
        label="Joueurs"
        tabs={[
          { key: 'recherche', label: 'Recherche', render: () => <PlayerSearch /> },
          { key: 'parrainages', label: 'Parrainages à vérifier', render: () => <ReferralsTab /> },
        ]}
      />
    </section>
  );
}

interface Sheet {
  user: {
    id: number;
    username: string;
    email: string;
    role: UserRole;
    country_code: string;
    created_at: string;
    last_active_at: string | null;
    email_verified_at: string | null;
    banned_at: string | null;
    ban_reason: string | null;
    sanctioned_at: string | null;
    beta_tester: boolean;
    shards: number;
    bound_shards: number;
    coins: number;
    packs_available: number;
    invite_code: string | null;
  };
  discord: {
    id: string;
    username: string;
    members: { userId: number; username: string; isPrimary: boolean; banned: boolean }[];
  } | null;
  twitch: { twitch_id: string; username: string } | null;
  collection: { rarity: string; cards: number; copies: number }[];
  drops: DropStats[];
  openings: { id: number; pack: string; openedAt: string; rarities: string[] }[];
  trades: { id: number; status: string; other: string; outgoing: boolean; created_at: string }[];
  sanctions: {
    action: string;
    admin: string | null;
    details: Record<string, unknown> | null;
    created_at: string;
  }[];
  logins: {
    method: string;
    ip_hash: string | null;
    user_agent: string | null;
    created_at: string;
  }[];
}

interface LedgerRow {
  id: number;
  currency: string;
  delta: number;
  reason: string;
  created_at: string;
}

const RARITY_ORDER = ['hof', 'final', 'boss', 'combo', 'bonus', 'starter'];

/** Fiche complète d'un joueur, avec les actions selon le rôle. */
export function PlayerSheet() {
  const { id } = useParams();
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [ledger, setLedger] = useState<{
    page: number;
    total: number;
    entries: LedgerRow[];
  } | null>(null);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [rename, setRename] = useState('');
  const [balance, setBalance] = useState<{ currency: string; delta: string }>({
    currency: 'shards',
    delta: '',
  });

  const load = useCallback(() => {
    api<Sheet>(`/admin/players/${id}`).then(setSheet, (e) => setError(errorMessage(e)));
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => {
    api<typeof ledger>(`/admin/players/${id}/ledger?page=${ledgerPage}`).then(
      setLedger,
      () => undefined,
    );
  }, [id, ledgerPage, sheet]);

  if (error && !sheet) return <p className="error">{error}</p>;
  if (!sheet) return <p className="muted">Chargement…</p>;
  const u = sheet.user;

  const act = async (label: string, method: 'POST' | 'PUT', path: string, body: object) => {
    if (reason.trim().length < 3) {
      setError('Indique une raison (3 caractères au moins) : elle va au journal.');
      return;
    }
    setError(null);
    try {
      await api(path, { method, body: { ...body, reason: reason.trim() } });
      setDone(label);
      setReason('');
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <section className="admin admin-page player-sheet" data-testid="player-sheet">
      <p className="muted small">
        <Link to="/joueurs">← Joueurs</Link>
      </p>
      <h1>
        {u.username} <span className="px-label muted">{ROLE_LABELS[u.role]}</span>
        {u.banned_at && <span className="px-label error"> · banni</span>}
      </h1>
      {u.banned_at && (
        <p className="error">
          Banni le {when(u.banned_at)} : {u.ban_reason}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {done && <p className="success">{done} : fait et journalisé.</p>}

      <div className="sheet-grid">
        <div className="panel">
          <h2>Identité</h2>
          <dl className="facts">
            <dt>Email</dt>
            <dd>
              {u.email} {u.email_verified_at ? '✓' : <span className="muted">(non vérifié)</span>}
            </dd>
            <dt>Pays</dt>
            <dd>{u.country_code}</dd>
            <dt>Inscrit</dt>
            <dd>{when(u.created_at)}</dd>
            <dt>Vu</dt>
            <dd>{when(u.last_active_at)}</dd>
            <dt>Invitation</dt>
            <dd>{u.invite_code ?? '—'}</dd>
          </dl>
        </div>
        <div className="panel">
          <h2>Monnaies</h2>
          <dl className="facts">
            <dt>Éclats</dt>
            <dd>{u.shards}</dd>
            <dt>Éclats liés</dt>
            <dd>{u.bound_shards}</dd>
            <dt>Coins</dt>
            <dd>{u.coins}</dd>
            <dt>Packs</dt>
            <dd>{u.packs_available}</dd>
          </dl>
        </div>
        <div className="panel">
          <h2>Comptes liés</h2>
          {sheet.discord ? (
            <>
              <p>
                Discord <strong>{sheet.discord.username}</strong>{' '}
                <span className="muted small">({sheet.discord.id})</span>
              </p>
              <ul className="plain">
                {sheet.discord.members.map((m) => (
                  <li key={m.userId}>
                    {m.isPrimary && <span className="account-star">★ </span>}
                    {m.userId === u.id ? (
                      <strong>{m.username}</strong>
                    ) : (
                      <Link to={`/joueurs/${m.userId}`}>{m.username}</Link>
                    )}
                    {m.banned && <span className="error"> · banni</span>}
                  </li>
                ))}
              </ul>
              <Link to={`/discord?recherche=${sheet.discord.id}`} className="small">
                Actions sur le groupe (délier, principal, sanction)
              </Link>
            </>
          ) : (
            <p className="muted">Pas de Discord.</p>
          )}
          <p>
            {sheet.twitch ? (
              <>
                Twitch <strong>{sheet.twitch.username}</strong>
              </>
            ) : (
              <span className="muted">Pas de Twitch.</span>
            )}
          </p>
        </div>
        <div className="panel">
          <h2>Collection</h2>
          <dl className="facts">
            {[...sheet.collection]
              .sort((a, b) => RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity))
              .map((c) => (
                <div key={c.rarity} className="fact-row">
                  <dt>{c.rarity}</dt>
                  <dd>
                    {c.cards} cartes · {c.copies} ex.
                  </dd>
                </div>
              ))}
          </dl>
        </div>
      </div>

      <div className="panel" data-testid="player-drops">
        <h2>Taux de drop</h2>
        <p className="muted small">
          Cartes tirées par rareté sur toutes ses ouvertures, comparées au taux attendu. La pitié et
          les garanties écartent un peu le réel ; sur peu de cartes, l’écart ne veut rien dire.
        </p>
        {sheet.drops.length === 0 && <p className="muted">Aucun pack ouvert.</p>}
        <div className="drops-grid">
          {sheet.drops.map((d) => (
            <table key={d.category} className="drops-table">
              <caption>
                {PACK_FAMILY[d.category] ?? d.category} · {d.total.toLocaleString('fr-FR')} cartes
              </caption>
              <thead>
                <tr>
                  <th>Rareté</th>
                  <th>Tirées</th>
                  <th>Réel</th>
                  <th>Attendu</th>
                </tr>
              </thead>
              <tbody>
                {d.rarities.map((r) => {
                  // Écart notable : au moins 30 cartes, et 1,5 fois l'attendu (ou plus d'1 point au-dessus).
                  const high =
                    d.total >= 30 &&
                    r.expected !== null &&
                    r.pct > Math.max(r.expected * 1.5, r.expected + 1);
                  return (
                    <tr key={r.rarity} className={high ? 'is-high' : undefined}>
                      <td>
                        <span
                          className="rarity-dot"
                          style={{ background: RARITIES[r.rarity].color ?? '#4FE3D1' }}
                        />{' '}
                        {RARITIES[r.rarity].label}
                      </td>
                      <td>{r.n.toLocaleString('fr-FR')}</td>
                      <td>{pct(r.pct)}</td>
                      <td>{r.expected === null ? '—' : pct(r.expected)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}
        </div>
      </div>

      {(can('players.write') ||
        can('players.sanction') ||
        can('players.balance') ||
        can('staff.roles')) && (
        <div className="panel actions-panel" data-action>
          <h2>Actions</h2>
          <label className="field">
            Raison (obligatoire, au journal)
            <input
              className="input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="player-reason"
            />
          </label>
          <div className="actions-grid">
            {can('players.write') && (
              <form
                className="row-actions"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act('Pseudo changé', 'POST', `/admin/players/${u.id}/rename`, {
                    username: rename.trim(),
                  });
                }}
              >
                <input
                  className="input"
                  placeholder="Nouveau pseudo"
                  value={rename}
                  onChange={(e) => setRename(e.target.value)}
                />
                <button type="submit" className="btn btn-small">
                  Renommer
                </button>
              </form>
            )}
            {can('players.balance') && (
              <form
                className="row-actions"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const delta = Number(balance.delta);
                  if (!Number.isInteger(delta) || delta === 0)
                    return setError('Montant entier non nul.');
                  if (
                    await confirm({
                      title: 'Corriger un solde',
                      summary: `${delta > 0 ? '+' : ''}${delta} ${balance.currency} pour ${u.username}. Une ligne « admin_correction » va au journal des monnaies.`,
                    })
                  ) {
                    void act('Solde corrigé', 'POST', `/admin/players/${u.id}/balance`, {
                      currency: balance.currency,
                      delta,
                    });
                  }
                }}
              >
                <select
                  className="input"
                  value={balance.currency}
                  onChange={(e) => setBalance({ ...balance, currency: e.target.value })}
                  aria-label="Monnaie"
                >
                  <option value="shards">Éclats</option>
                  <option value="bound_shards">Éclats liés</option>
                  <option value="coins">Coins</option>
                </select>
                <input
                  className="input"
                  inputMode="numeric"
                  placeholder="+100 ou -50"
                  value={balance.delta}
                  onChange={(e) => setBalance({ ...balance, delta: e.target.value })}
                  aria-label="Montant"
                />
                <button type="submit" className="btn btn-small">
                  Corriger le solde
                </button>
              </form>
            )}
            {can('staff.roles') && (
              <div className="row-actions">
                <select
                  className="input"
                  aria-label="Rôle"
                  value={u.role}
                  onChange={async (e) => {
                    const role = e.target.value as UserRole;
                    if (
                      await confirm({
                        title: 'Changer le rôle',
                        summary: `${u.username} : ${ROLE_LABELS[u.role]} → ${ROLE_LABELS[role]}. Ses sessions du dashboard seront fermées.`,
                      })
                    ) {
                      void act('Rôle changé', 'PUT', `/admin/players/${u.id}/role`, { role });
                    }
                  }}
                >
                  {USER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {can('players.write') && (
              <label className="check" title="Accès à beta.pixpedia.fr (copié chaque nuit)">
                <input
                  type="checkbox"
                  checked={u.beta_tester}
                  data-testid="beta-tester"
                  onChange={(e) =>
                    void act(
                      e.target.checked ? 'Ajouté aux testeurs' : 'Retiré des testeurs',
                      'PUT',
                      `/admin/players/${u.id}/beta-tester`,
                      { betaTester: e.target.checked },
                    )
                  }
                />
                Bêta-testeur
              </label>
            )}
            {can('players.sanction') && (
              <div className="row-actions">
                {u.banned_at ? (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() =>
                      void act('Compte débanni', 'POST', `/admin/players/${u.id}/unban`, {})
                    }
                  >
                    Débannir
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger btn-small"
                    data-testid="player-ban"
                    onClick={async () => {
                      if (
                        await confirm({
                          title: `Bannir ${u.username}`,
                          summary:
                            'Connexion refusée, sessions coupées, retrait des classements. Ses comptes liés ne sont pas touchés (sanction de groupe : page Discord et Twitch).',
                          typeToConfirm: u.username,
                          confirmLabel: 'Bannir',
                          danger: true,
                        })
                      ) {
                        void act('Compte banni', 'POST', `/admin/players/${u.id}/ban`, {});
                      }
                    }}
                  >
                    Bannir ce compte
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="panel">
        <h2>Journal des monnaies</h2>
        {ledger && (
          <DataTable
            rows={ledger.entries}
            rowKey={(r) => r.id}
            csvName={`monnaies-${u.username}.csv`}
            server={{ page: ledgerPage, total: ledger.total, onPage: setLedgerPage }}
            columns={[
              {
                key: 'created_at',
                label: 'Date',
                render: (r) => when(r.created_at),
                value: (r) => r.created_at,
              },
              { key: 'currency', label: 'Monnaie' },
              {
                key: 'delta',
                label: 'Mouvement',
                render: (r) => (r.delta > 0 ? `+${r.delta}` : String(r.delta)),
              },
              { key: 'reason', label: 'Raison' },
            ]}
          />
        )}
      </div>
      <div className="panel">
        <h2>Ouvertures de packs</h2>
        <DataTable
          rows={sheet.openings}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 'openedAt',
              label: 'Date',
              render: (r) => when(r.openedAt),
              value: (r) => r.openedAt,
            },
            { key: 'pack', label: 'Pack' },
            { key: 'rarities', label: 'Raretés', value: (r) => r.rarities.join(', ') },
          ]}
        />
      </div>
      <div className="panel">
        <h2>Échanges</h2>
        <DataTable
          rows={sheet.trades}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 'created_at',
              label: 'Date',
              render: (r) => when(r.created_at),
              value: (r) => r.created_at,
            },
            { key: 'other', label: 'Avec', render: (r) => `${r.outgoing ? '→' : '←'} ${r.other}` },
            { key: 'status', label: 'État' },
          ]}
        />
      </div>
      <div className="panel">
        <h2>Sanctions et actions</h2>
        <DataTable
          rows={sheet.sanctions}
          rowKey={(r) => `${r.action}-${r.created_at}`}
          columns={[
            {
              key: 'created_at',
              label: 'Date',
              render: (r) => when(r.created_at),
              value: (r) => r.created_at,
            },
            { key: 'action', label: 'Action' },
            { key: 'admin', label: 'Par', value: (r) => r.admin ?? 'automatique' },
            { key: 'details', label: 'Détails', value: (r) => String(r.details?.reason ?? '') },
          ]}
        />
      </div>
      <div className="panel">
        <h2>Connexions (30 jours)</h2>
        <DataTable
          rows={sheet.logins}
          rowKey={(r) => r.created_at}
          columns={[
            {
              key: 'created_at',
              label: 'Date',
              render: (r) => when(r.created_at),
              value: (r) => r.created_at,
            },
            { key: 'method', label: 'Moyen' },
            { key: 'user_agent', label: 'Navigateur' },
            { key: 'ip_hash', label: 'Adresse (empreinte)', wide: true },
          ]}
        />
      </div>
    </section>
  );
}
