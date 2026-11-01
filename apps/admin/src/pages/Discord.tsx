import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { announcementHash, type Announcement as AnnouncementDraft } from '@pixpedia/shared';

/** Brouillon d'annonce enregistré (01/11). */
interface Draft extends AnnouncementDraft {
  id: number;
  flags: string[];
  updatedBy: string | null;
  updatedAt: string;
}
import { GAME_URL, api, errorMessage } from '../api';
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
  test?: boolean;
}

/**
 * Annonces : rédiger, prévisualiser (style Discord), envoyer un test dans #staff-annonces-test,
 * puis programmer ou publier (seulement la version exacte déjà testée, vérifié par le serveur).
 */
function Announcements() {
  const { can } = useSession();
  const [list, setList] = useState<Announcement[]>([]);
  const [tested, setTested] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState(`${GAME_URL}brand/pixpedia-logo-fond-sombre.png`);
  const [buttonLabel, setButtonLabel] = useState('');
  const [buttonUrl, setButtonUrl] = useState('/moi/comptes-lies');
  const [mention, setMention] = useState(false);
  const [everyone, setEveryone] = useState(false);
  const [at, setAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // Brouillons (01/11) : préparés à l'avance, chargés ici pour le test puis la publication.
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [draftId, setDraftId] = useState<number | null>(null);
  const [draftFlags, setDraftFlags] = useState<string[]>([]);
  const loadDrafts = useCallback(() => {
    api<{ drafts: Draft[] }>('/admin/discord/announcements/drafts').then(
      (r) => setDrafts(r.drafts),
      () => setDrafts([]),
    );
  }, []);
  useEffect(loadDrafts, [loadDrafts]);
  const loadInto = (d: Draft) => {
    setTitle(d.title);
    setBody(d.body);
    setImageUrl(d.imageUrl ?? '');
    setButtonLabel(d.button?.label ?? '');
    setButtonUrl(d.button?.url ?? '/');
    setMention(d.mention);
    setEveryone(d.everyone);
    setDraftId(d.id);
    setDraftFlags(d.flags);
    setDone(`Brouillon « ${d.title} » chargé`);
  };
  const load = useCallback(() => {
    api<{ announcements: Announcement[]; tests: { hash: string }[] }>(
      '/admin/discord/announcements',
    ).then(
      (r) => {
        setList(r.announcements);
        setTested(new Set(r.tests.map((t) => t.hash)));
      },
      (e) => setError(errorMessage(e)),
    );
  }, []);
  useEffect(load, [load]);
  const draft: AnnouncementDraft = {
    title: title.trim(),
    body: body.trim(),
    imageUrl: imageUrl.trim() || null,
    button: buttonLabel.trim() ? { label: buttonLabel.trim(), url: buttonUrl.trim() } : null,
    mention,
    everyone,
  };
  const isTested = tested.has(announcementHash(draft));
  const saveDraft = async () => {
    setError(null);
    try {
      const body = { ...draft, flags: draftFlags };
      if (draftId) {
        await api(`/admin/discord/announcements/drafts/${draftId}`, { method: 'PUT', body });
      } else {
        const r = await api<{ id: number }>('/admin/discord/announcements/drafts', {
          method: 'POST',
          body,
        });
        setDraftId(r.id);
      }
      setDone('Brouillon enregistré');
      loadDrafts();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const removeDraft = async (id: number) => {
    await api(`/admin/discord/announcements/drafts/${id}`, { method: 'DELETE' }).catch(
      () => undefined,
    );
    if (draftId === id) setDraftId(null);
    loadDrafts();
  };
  const sendTest = async () => {
    setError(null);
    try {
      await api('/admin/discord/announcements/test', { method: 'POST', body: draft });
      setDone('Test envoyé dans #staff-annonces-test');
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/admin/discord/announcements', {
        method: 'POST',
        body: { ...draft, ...(at ? { at: new Date(at).toISOString() } : {}) },
      });
      setDone(at ? 'Annonce programmée' : 'Annonce envoyée au bot');
      // Brouillon publié : il quitte la liste.
      if (draftId) await removeDraft(draftId);
      setDraftFlags([]);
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
      {drafts.length > 0 && (
        <div className="announce-drafts" data-testid="announce-drafts">
          <p className="px-label muted">Brouillons</p>
          <ul>
            {drafts.map((d) => (
              <li key={d.id} className={draftId === d.id ? 'is-on' : undefined}>
                <strong>{d.title}</strong>
                {d.flags.length > 0 && (
                  <span className="muted small">Lots à ouvrir avant : {d.flags.join(', ')}</span>
                )}
                {can('discord.write') && (
                  <span className="combat-actions" data-action>
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() => loadInto(d)}
                      data-testid={`draft-load-${d.id}`}
                    >
                      Charger
                    </button>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => void removeDraft(d.id)}
                    >
                      Supprimer
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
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
              Image (adresse, vide = aucune)
              <input
                className="input"
                value={imageUrl}
                maxLength={400}
                onChange={(e) => setImageUrl(e.target.value)}
              />
            </label>
            <label className="field">
              Bouton (texte, vide = aucun)
              <input
                className="input"
                value={buttonLabel}
                maxLength={60}
                onChange={(e) => setButtonLabel(e.target.value)}
              />
            </label>
            {buttonLabel && (
              <label className="field">
                Lien du bouton (chemin du site ou adresse)
                <input
                  className="input"
                  value={buttonUrl}
                  maxLength={400}
                  onChange={(e) => setButtonUrl(e.target.value)}
                />
              </label>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={mention}
                onChange={(e) => setMention(e.target.checked)}
              />
              Mentionner le rôle des annonces (simulée dans le test)
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={everyone}
                onChange={(e) => setEveryone(e.target.checked)}
              />
              Mentionner @everyone (simulée dans le test)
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
            {draftFlags.length > 0 && (
              <p className="small" data-testid="draft-flags">
                Avant de publier, ouvre ces lots aux joueurs (Lots et réglages) :{' '}
                <strong>{draftFlags.join(', ')}</strong>
              </p>
            )}
            <div className="combat-actions">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={draft.title.length < 3 || draft.body.length < 3}
                onClick={() => void saveDraft()}
                data-testid="announce-save-draft"
              >
                {draftId ? 'Mettre à jour le brouillon' : 'Enregistrer en brouillon'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={draft.title.length < 3 || draft.body.length < 3}
                onClick={() => void sendTest()}
                data-testid="announce-test"
              >
                Envoyer un test
              </button>
              <button
                type="submit"
                className="btn btn-small"
                disabled={!isTested}
                title={isTested ? undefined : 'Envoie d’abord un test de cette version'}
                data-testid="announce-publish"
              >
                {at ? 'Programmer' : 'Publier'}
              </button>
            </div>
            {!isTested && draft.title && (
              <p className="muted small">
                Test obligatoire : « Publier » s’active quand cette version exacte a été envoyée
                dans #staff-annonces-test.
              </p>
            )}
          </form>
          <div>
            <p className="px-label muted">Aperçu</p>
            <div className="discord-preview" data-testid="announce-preview">
              <p className="px-label muted">Pix</p>
              <strong>{title || 'Titre de l’annonce'}</strong>
              <p>{body || 'Le message apparaîtra ici, comme dans Discord.'}</p>
              {draft.imageUrl && <img src={draft.imageUrl} alt="" className="announce-image" />}
              {draft.button && (
                <span className="btn btn-ghost btn-small">{draft.button.label} ↗</span>
              )}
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

interface RulesView {
  current: { version: number; fr: string[]; en: string[] };
  versions: { id: number; created_at: string; by: string | null }[];
}

/**
 * Règles du serveur (25/10) : édition FR et EN (une règle par ligne), aperçu du message de
 * #règles, historique des versions ; « Appliquer sur le serveur » lance /setup-serveur.
 */
function Rules() {
  const { can } = useSession();
  const [view, setView] = useState<RulesView | null>(null);
  const [fr, setFr] = useState('');
  const [en, setEn] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const load = useCallback(() => {
    api<RulesView>('/admin/discord/rules').then(
      (r) => {
        setView(r);
        setFr(r.current.fr.join('\n'));
        setEn(r.current.en.join('\n'));
      },
      (e) => setMsg({ ok: false, text: errorMessage(e) }),
    );
  }, []);
  useEffect(load, [load]);
  if (!view) return <p className="muted">Chargement…</p>;
  const lines = (t: string) =>
    t
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  const frL = lines(fr);
  const enL = lines(en);
  const changed =
    frL.join('\n') !== view.current.fr.join('\n') || enL.join('\n') !== view.current.en.join('\n');
  const save = async () => {
    try {
      const r = await api<{ version: number }>('/admin/discord/rules', {
        method: 'PUT',
        body: { fr: frL, en: enL },
      });
      setMsg({ ok: true, text: `Version ${r.version} enregistrée.` });
      load();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };
  const apply = async () => {
    try {
      const r = await api<{ summary: string; rulesPasteText?: string }>('/admin/discord/setup', {
        method: 'POST',
        body: { mode: 'apply' },
      });
      setMsg({ ok: true, text: `Serveur mis à jour : ${r.summary}` });
      setPaste(r.rulesPasteText ?? null);
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };
  return (
    <section className="panel" data-testid="discord-rules">
      <h2>Règles du serveur (#règles)</h2>
      <p className="muted small">
        Version {view.current.version || 'du fichier server-layout.json'}. Une règle par ligne,
        autant en FR qu’en EN. Le bot les publie dans #règles (message de Pix modifié sur place) ;
        l’écran « Règles » de Discord n’a pas d’API : le texte à coller est donné après
        l’application.
      </p>
      <div className="announce-grid">
        <div className="form">
          <label className="field">
            Règles (FR)
            <textarea
              className="input"
              rows={12}
              value={fr}
              onChange={(e) => setFr(e.target.value)}
            />
          </label>
          <label className="field">
            Rules (EN)
            <textarea
              className="input"
              rows={12}
              value={en}
              onChange={(e) => setEn(e.target.value)}
            />
          </label>
          {frL.length !== enL.length && (
            <p className="error">
              {frL.length} règles en FR, {enL.length} en EN : il en faut autant.
            </p>
          )}
          {can('discord.write') && (
            <div className="combat-actions" data-action>
              <button
                type="button"
                className="btn btn-small"
                disabled={!changed || frL.length !== enL.length}
                onClick={() => void save()}
                data-testid="rules-save"
              >
                Enregistrer une nouvelle version
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void apply()}
              >
                Appliquer sur le serveur
              </button>
            </div>
          )}
          {msg && <p className={msg.ok ? 'success' : 'error'}>{msg.text}</p>}
          {paste && (
            <label className="field">
              À coller à la main dans Paramètres du serveur → Règles (une règle par ligne)
              <textarea className="input" rows={12} readOnly value={paste} />
            </label>
          )}
        </div>
        <div>
          <p className="px-label muted">Aperçu du message de #règles</p>
          <div className="discord-preview" data-testid="rules-preview">
            <p className="px-label muted">Pix</p>
            <strong>Règles du serveur · Server rules</strong>
            <p>🇫🇷</p>
            <ol>
              {frL.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ol>
            <p>🇬🇧</p>
            <ol>
              {enL.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ol>
            <p>Réagis avec ✅ pour accéder au serveur.</p>
          </div>
          <p className="px-label muted">Historique</p>
          <ul className="small">
            {view.versions.map((v) => (
              <li key={v.id}>
                Version {v.id} · {new Date(v.created_at).toLocaleString('fr-FR')} · {v.by ?? '—'}
              </li>
            ))}
            {!view.versions.length && <li className="muted">Aucune version (fichier du dépôt).</li>}
          </ul>
        </div>
      </div>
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
          { key: 'regles', label: 'Règles', render: () => <Rules /> },
          { key: 'roles', label: 'Rôles', render: () => <RolesSync /> },
        ]}
      />
    </section>
  );
}
