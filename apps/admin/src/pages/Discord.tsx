import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { DataTable } from '../components/DataTable';
import { useDialogs } from '../components/Dialogs';
import { Tabs } from '../components/Tabs';
import { useSession } from '../session';
import { LinksTab } from './legacy/LinksTab';

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Europe/Paris',
      })
    : '—';

interface SetupChange {
  kind: string;
  name: string;
  action: 'create' | 'update' | 'delete' | 'keep';
  detail?: string;
}
const ACTION_LABEL: Record<SetupChange['action'], string> = {
  create: 'à créer',
  update: 'à modifier',
  delete: 'à supprimer',
  keep: 'déjà là',
};
const KIND_LABEL: Record<string, string> = {
  role: 'Rôle',
  category: 'Catégorie',
  channel: 'Salon',
  permission: 'Permission',
  message: 'Message épinglé',
  automod: 'AutoMod',
};

/** État du bot (API de contrôle) en tête de page. */
function BotState() {
  const [h, setH] = useState<{
    configured: boolean;
    online: boolean;
    latencyMs: number | null;
    guild: string | null;
    lastErrors: { at: string; message: string }[];
  } | null>(null);
  useEffect(() => {
    api<typeof h>('/admin/discord/bot').then(setH, () => undefined);
  }, []);
  if (!h) return null;
  return (
    <p className="bot-state" data-testid="bot-state">
      {!h.configured ? (
        <span className="muted">Bot pas encore branché (BOT_CONTROL_URL vide).</span>
      ) : h.online ? (
        <span className="success">
          Bot en ligne · {h.guild} · {h.latencyMs} ms
        </span>
      ) : (
        <span className="error">Bot hors ligne</span>
      )}
      {h.lastErrors.length > 0 && (
        <span className="muted small"> · dernière erreur : {h.lastErrors[0]!.message}</span>
      )}
    </p>
  );
}

/** `/setup-serveur` : aperçu d'abord, puis application avec confirmation. */
function ServerSetup() {
  const { can } = useSession();
  const { confirm } = useDialogs();
  const [prune, setPrune] = useState(false);
  const [preview, setPreview] = useState<{ changes: SetupChange[]; summary: string } | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (mode: 'preview' | 'apply') => {
    setPending(true);
    setError(null);
    try {
      const r = await api<{ changes: SetupChange[]; summary: string }>('/admin/discord/setup', {
        method: 'POST',
        body: { mode, prune },
      });
      if (mode === 'preview') {
        setPreview(r);
        setApplied(null);
      } else setApplied(r.summary);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  const changes = preview?.changes.filter((c) => c.action !== 'keep') ?? [];
  return (
    <section className="panel" data-testid="discord-setup">
      <h2>Création du serveur</h2>
      <p className="muted small">
        Rôles, catégories, salons, permissions, messages épinglés et AutoMod, d’après
        <code> server-layout.json</code>. Relançable sans rien dupliquer ; rien n’est supprimé sans
        l’option ci-dessous.
      </p>
      <label className="check">
        <input type="checkbox" checked={prune} onChange={(e) => setPrune(e.target.checked)} />{' '}
        Supprimer ce qui n’est plus dans la configuration (--prune)
      </label>
      <div className="row-actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={pending}
          onClick={() => void run('preview')}
        >
          Aperçu
        </button>
        {can('discord.write') && preview && (
          <button
            type="button"
            className="btn btn-small"
            data-action
            disabled={pending || !changes.length}
            onClick={async () => {
              if (
                await confirm({
                  title: 'Appliquer au serveur Discord',
                  summary: `${changes.length} changement(s)${prune ? ', suppressions comprises' : ''} : ${preview.summary}.`,
                  danger: prune,
                })
              )
                void run('apply');
            }}
          >
            Appliquer
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {applied && <p className="success">Appliqué : {applied}. Résumé publié dans #logs-bot.</p>}
      {preview && (
        <>
          <p>
            <strong>{preview.summary}</strong>
          </p>
          <DataTable
            testId="setup-changes"
            rows={preview.changes}
            rowKey={(r) => `${r.kind}-${r.name}`}
            csvName="setup-serveur.csv"
            columns={[
              {
                key: 'kind',
                label: 'Type',
                value: (r) => KIND_LABEL[r.kind] ?? r.kind,
                sortable: true,
              },
              { key: 'name', label: 'Nom', sortable: true },
              {
                key: 'action',
                label: 'Changement',
                sortable: true,
                value: (r) => ACTION_LABEL[r.action],
                render: (r) => (
                  <span className={`setup-${r.action}`}>{ACTION_LABEL[r.action]}</span>
                ),
              },
              { key: 'detail', label: 'Détail', wide: true },
            ]}
          />
        </>
      )}
    </section>
  );
}

interface Announcement {
  id: number;
  title: string;
  body: string;
  by: string;
  at: string;
  sentAt: string | null;
  error: string | null;
}

/** Annonces : rédiger, prévisualiser (style Discord), programmer ou publier, annuler. */
function Announcements() {
  const { can } = useSession();
  const [list, setList] = useState<Announcement[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [at, setAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ announcements: Announcement[] }>('/admin/discord/announcements').then(
      (r) => setList(r.announcements),
      (e) => setError(errorMessage(e)),
    );
  }, []);
  useEffect(load, [load]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/admin/discord/announcements', {
        method: 'POST',
        body: { title, body, ...(at ? { at: new Date(at).toISOString() } : {}) },
      });
      setDone(at ? 'Annonce programmée' : 'Annonce envoyée au bot');
      setTitle('');
      setBody('');
      setAt('');
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <section className="panel" data-testid="discord-announcements">
      <h2>Annonces (#annonces)</h2>
      {can('discord.write') && (
        <div className="announce-grid" data-action>
          <form className="form" onSubmit={submit}>
            <label className="field">
              Titre
              <input
                className="input"
                value={title}
                maxLength={120}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </label>
            <label className="field">
              Message
              <textarea
                className="input"
                rows={6}
                value={body}
                maxLength={1800}
                onChange={(e) => setBody(e.target.value)}
                required
              />
            </label>
            <label className="field">
              Programmer (vide = tout de suite)
              <input
                className="input"
                type="datetime-local"
                value={at}
                onChange={(e) => setAt(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-small">
              {at ? 'Programmer' : 'Publier'}
            </button>
          </form>
          <div>
            <p className="px-label muted">Aperçu</p>
            <div className="discord-preview" data-testid="announce-preview">
              <strong>{title || 'Titre de l’annonce'}</strong>
              <p>{body || 'Le message apparaîtra ici, comme dans Discord.'}</p>
            </div>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {done && <p className="success">{done}.</p>}
      <DataTable
        rows={list}
        rowKey={(r) => r.id}
        empty="Aucune annonce."
        columns={[
          {
            key: 'at',
            label: 'Heure',
            sortable: true,
            value: (r) => r.at,
            render: (r) => when(r.at),
          },
          { key: 'title', label: 'Titre' },
          { key: 'by', label: 'Par', wide: true },
          {
            key: 'state',
            label: 'État',
            value: (r) => (r.sentAt ? 'envoyée' : r.error ? 'en échec' : 'programmée'),
            render: (r) =>
              r.sentAt ? (
                `envoyée ${when(r.sentAt)}`
              ) : (
                <>
                  {r.error ? <span className="error">en échec ({r.error})</span> : 'programmée'}{' '}
                  {can('discord.write') && (
                    <button
                      type="button"
                      className="btn-link"
                      data-action
                      onClick={() =>
                        api(`/admin/discord/announcements/${r.id}/cancel`, { method: 'POST' }).then(
                          load,
                          (e) => setError(errorMessage(e)),
                        )
                      }
                    >
                      Annuler
                    </button>
                  )}
                </>
              ),
          },
        ]}
      />
    </section>
  );
}

/** Rôles : recalcul d'un joueur (Discord ID) ou de tout le serveur. */
function RolesSync() {
  const { can } = useSession();
  const [id, setId] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sync = async (discordId?: string) => {
    setError(null);
    try {
      const r = await api<{ synced: number }>('/admin/discord/roles-sync', {
        method: 'POST',
        body: discordId ? { discordId } : {},
      });
      setResult(`${r.synced} membre(s) mis à jour.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <section className="panel">
      <h2>Rôles automatiques</h2>
      <p className="muted small">
        Calculés sur le compte principal : joueur vérifié, Testeur S0, Pionnier S1, rang de duel,
        top 100, collectionneur Hall of Fame, chef de clan, faction. Recalcul complet chaque nuit.
      </p>
      {can('discord.write') ? (
        <div className="row-actions" data-action>
          <input
            className="input"
            placeholder="Discord ID"
            value={id}
            onChange={(e) => setId(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-small"
            disabled={!/^\d+$/.test(id)}
            onClick={() => void sync(id)}
          >
            Synchroniser ce joueur
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void sync()}>
            Synchroniser tout le monde
          </button>
        </div>
      ) : (
        <p className="muted">Réservé aux admins.</p>
      )}
      {error && <p className="error">{error}</p>}
      {result && <p className="success">{result}</p>}
    </section>
  );
}

export function DiscordPage() {
  return (
    <section className="admin admin-page">
      <h1>Discord et Twitch</h1>
      <BotState />
      <Tabs
        label="Discord et Twitch"
        tabs={[
          { key: 'comptes', label: 'Comptes liés et bot', render: () => <LinksTab /> },
          { key: 'serveur', label: 'Serveur', render: () => <ServerSetup /> },
          { key: 'annonces', label: 'Annonces', render: () => <Announcements /> },
          { key: 'roles', label: 'Rôles', render: () => <RolesSync /> },
        ]}
      />
    </section>
  );
}
