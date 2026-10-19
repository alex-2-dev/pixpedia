import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api';
import { useDialogs } from '../../components/Dialogs';

interface Found {
  id: number;
  username: string;
  discord: { id: string; username: string | null; isPrimary: boolean | null } | null;
  twitch: { id: string; username: string | null } | null;
  banned: boolean;
}

interface Detail {
  user: { id: number; username: string; bannedAt: string | null; banReason: string | null };
  discord: {
    id: string;
    username: string;
    primaryChanges: number;
    members: {
      userId: number;
      username: string;
      isPrimary: boolean;
      linkedAt: string;
      banned: boolean;
    }[];
  } | null;
  twitch: { id: string; username: string } | null;
  cooldowns: {
    id: number;
    provider: string;
    externalId: string;
    unlinkedAt: string;
    liftedAt: string | null;
  }[];
}

interface BotStatus {
  online: boolean;
  lastCallAt: string | null;
  configured: { token: boolean; webhookUrl: boolean; renderer: boolean };
  queue: { pending: number; failed: number; sent: number };
  webhookErrors: { event: string; attempts: number; last_error: string; created_at: string }[];
  recent: {
    route: string;
    discord_id: string | null;
    status: number;
    error: string | null;
    created_at: string;
  }[];
  scheduled: {
    source: string;
    code: string;
    kind: string;
    title: string;
    body: string;
    at: string;
  }[];
}

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Europe/Paris',
      })
    : '—';

/**
 * Discord et Twitch (§25.3.1), onglet temporaire avant le dashboard admin : recherche par
 * pseudo, Discord ID ou Twitch ID, groupe de comptes liés, actions journalisées (raison
 * obligatoire), état du bot et messages Discord programmés.
 */
export function LinksTab() {
  const { confirm } = useDialogs();
  // Recherche venue d'une autre page (fiche joueur : `?recherche=<Discord ID>`).
  const [q, setQ] = useState(
    () => new URLSearchParams(window.location.search).get('recherche') ?? '',
  );
  const [found, setFound] = useState<Found[] | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [bot, setBot] = useState<BotStatus | null>(null);

  useEffect(() => {
    api<BotStatus>('/admin/bot/status').then(setBot, (e) => setError(errorMessage(e)));
  }, []);
  const open = useCallback((id: number) => {
    api<Detail>(`/admin/links/user/${id}`).then(setDetail, (e) => setError(errorMessage(e)));
  }, []);
  const runSearch = useCallback((term: string) => {
    if (!term.trim()) return;
    api<{ users: Found[] }>(`/admin/links/search?q=${encodeURIComponent(term.trim())}`).then(
      (r) => setFound(r.users),
      (err) => setError(errorMessage(err)),
    );
  }, []);
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('recherche');
    if (initial) runSearch(initial);
  }, [runSearch]);
  const search = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(q);
  };
  const act = async (label: string, path: string, body: object, confirmText?: string) => {
    if (reason.trim().length < 3) {
      setError('Indique une raison (3 caractères au moins) : elle va au journal.');
      return;
    }
    if (confirmText && !(await confirm({ title: 'Confirmer', summary: confirmText }))) return;
    setError(null);
    api(path, { method: 'POST', body: { ...body, reason: reason.trim() } }).then(
      () => {
        setDone(label);
        setReason('');
        if (detail) open(detail.user.id);
      },
      (e) => setError(errorMessage(e)),
    );
  };

  return (
    <section className="panel admin-links" data-testid="admin-links">
      <h2>Discord et Twitch</h2>
      {bot && (
        <div className="admin-bot" data-testid="admin-bot">
          <p>
            <strong>Bot : {bot.online ? 'en ligne' : 'hors ligne'}</strong>
            <span className="muted"> · dernier appel {when(bot.lastCallAt)}</span>
          </p>
          <p className="muted small">
            Jeton {bot.configured.token ? 'configuré' : 'absent'} · webhooks{' '}
            {bot.configured.webhookUrl ? 'branchés' : 'en attente (pas d’adresse)'} · rendu des
            images {bot.configured.renderer ? 'branché' : 'absent'}
          </p>
          <p className="small">
            Webhooks : {bot.queue.pending} en attente · {bot.queue.failed} en échec ·{' '}
            {bot.queue.sent} envoyés sur 24 h
          </p>
          {bot.webhookErrors.length > 0 && (
            <ul className="small">
              {bot.webhookErrors.map((w, i) => (
                <li key={i}>
                  {w.event} · {w.attempts} essais · {w.last_error} · {when(w.created_at)}
                </li>
              ))}
            </ul>
          )}
          <details>
            <summary>Derniers appels du bot ({bot.recent.length})</summary>
            <ul className="small">
              {bot.recent.map((r, i) => (
                <li key={i} className={r.status >= 400 ? 'error' : undefined}>
                  {when(r.created_at)} · {r.route} · {r.status}
                  {r.discord_id && ` · ${r.discord_id}`}
                  {r.error && ` · ${r.error}`}
                </li>
              ))}
            </ul>
          </details>
          <details>
            <summary>Messages Discord programmés ({bot.scheduled.length})</summary>
            <ul className="admin-scheduled">
              {bot.scheduled.map((m, i) => (
                <li key={i}>
                  <p className="px-label muted">
                    {m.source === 'season' ? 'Saison' : 'Événement'} {m.code} · {m.kind} ·{' '}
                    {when(m.at)}
                  </p>
                  <div className="discord-preview">
                    <strong>{m.title}</strong>
                    <p>{m.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}

      <form className="row" onSubmit={search}>
        <input
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Pseudo, Discord ID ou Twitch ID"
          aria-label="Rechercher un joueur"
        />
        <button type="submit" className="btn btn-small">
          Chercher
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {done && <p className="success">{done} : fait et journalisé.</p>}
      {found && !found.length && <p className="muted">Personne.</p>}
      {found && found.length > 0 && (
        <ul className="friend-list">
          {found.map((u) => (
            <li key={u.id}>
              <button type="button" className="btn-link" onClick={() => open(u.id)}>
                {u.username}
              </button>
              <span className="muted small">
                {u.discord
                  ? ` · Discord ${u.discord.username ?? u.discord.id}${u.discord.isPrimary ? ' ★' : ''}`
                  : ''}
                {u.twitch ? ` · Twitch ${u.twitch.username}` : ''}
                {u.banned ? ' · banni' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}

      {detail && (
        <div className="panel" data-testid="admin-links-detail">
          <h3>{detail.user.username}</h3>
          {detail.user.bannedAt && (
            <p className="error">
              Banni le {when(detail.user.bannedAt)} : {detail.user.banReason}
            </p>
          )}
          <label className="field">
            Raison (obligatoire, au journal)
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {detail.discord ? (
            <>
              <p>
                Discord <strong>{detail.discord.username}</strong>{' '}
                <span className="muted">({detail.discord.id})</span>
              </p>
              <ul className="linked-group">
                {detail.discord.members.map((m) => (
                  <li key={m.userId}>
                    <span>
                      {m.isPrimary && <span className="account-star">★ </span>}
                      {m.username}
                      {m.banned && <span className="error"> · banni</span>}
                      <span className="muted small"> · lié le {when(m.linkedAt)}</span>
                    </span>
                    <span className="row-actions">
                      {!m.isPrimary && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() =>
                            act('Compte principal changé', '/admin/links/primary', {
                              userId: m.userId,
                            })
                          }
                        >
                          Rendre principal
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() =>
                          act(
                            'Compte délié',
                            '/admin/links/unlink',
                            { userId: m.userId, provider: 'discord' },
                            `Délier ${m.username} de ce Discord ?`,
                          )
                        }
                      >
                        Délier
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted">Pas de Discord lié.</p>
          )}
          {detail.twitch ? (
            <p>
              Twitch <strong>{detail.twitch.username}</strong>{' '}
              <span className="muted">({detail.twitch.id})</span>{' '}
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() =>
                  act(
                    'Twitch délié',
                    '/admin/links/unlink',
                    { userId: detail.user.id, provider: 'twitch' },
                    'Délier ce Twitch ?',
                  )
                }
              >
                Délier
              </button>
            </p>
          ) : (
            <p className="muted">Pas de Twitch lié.</p>
          )}
          {detail.cooldowns.length > 0 && (
            <>
              <h4>Délais de 30 jours</h4>
              <ul className="small">
                {detail.cooldowns.map((c) => (
                  <li key={c.id}>
                    {c.provider} {c.externalId} · délié le {when(c.unlinkedAt)}
                    {c.liftedAt ? (
                      <span className="muted"> · levé le {when(c.liftedAt)}</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => act('Délai levé', `/admin/links/cooldowns/${c.id}/lift`, {})}
                      >
                        Lever le délai
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="row-actions">
            {detail.user.bannedAt ? (
              <button
                type="button"
                className="btn btn-small"
                onClick={() =>
                  act(
                    'Sanction levée',
                    '/admin/links/sanction',
                    { userId: detail.user.id, lift: true },
                    'Lever la sanction de tout le groupe ?',
                  )
                }
              >
                Lever la sanction du groupe
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger btn-small"
                data-testid="sanction-group"
                onClick={async () => {
                  if (reason.trim().length < 3) {
                    setError('Indique une raison (3 caractères au moins) : elle va au journal.');
                    return;
                  }
                  const members = detail.discord?.members.map((m) => m.username) ?? [
                    detail.user.username,
                  ];
                  const ok = await confirm({
                    title: 'Sanctionner tout le groupe',
                    summary: `Bannissement de ${members.join(', ')} : connexion refusée, sessions coupées, retrait des classements. Raison : « ${reason.trim()} ».`,
                    typeToConfirm: detail.user.username,
                    confirmLabel: 'Bannir le groupe',
                    danger: true,
                  });
                  if (ok)
                    void act('Groupe sanctionné', '/admin/links/sanction', {
                      userId: detail.user.id,
                    });
                }}
              >
                Sanctionner tout le groupe
              </button>
            )}
          </p>
        </div>
      )}
    </section>
  );
}
