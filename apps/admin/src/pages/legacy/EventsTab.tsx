import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  EVENT_ANNOUNCEMENT_KINDS,
  EVENT_ANNOUNCEMENT_LABELS,
  EVENT_CHECK_LABELS,
  EVENT_STATUS_LABELS,
  EVENT_TYPE_LABELS,
  EVENT_TYPES,
  eventAlertText,
  type EventAlert,
  type EventAnnouncementKind,
  type EventCheckKey,
  type EventConfig,
  type EventStatus,
  type EventType,
} from '@pixpedia/shared';
import { ApiError, api, errorMessage } from '../../api';
import { artSrc } from '@web/components/eventArt';

const DAY = 86_400_000;
const day = (s: string | null) =>
  s ? new Date(s).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : '…';
/** Valeur d'un champ `datetime-local` (heure de Paris approximée par l'heure du navigateur). */
const local = (s: string | null) => {
  if (!s) return '';
  const d = new Date(s);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const iso = (v: string) => new Date(v).toISOString();

interface Check {
  key: EventCheckKey;
  ok: boolean;
  detail?: string;
}
interface TimelineEvent {
  code: string;
  name: string;
  type: EventType;
  status: EventStatus;
  startsAt: string;
  endsAt: string;
  ready: boolean;
  checklist: Check[];
}
interface Timeline {
  seasons: { code: string; startsAt: string; playEndsAt: string | null; endsAt: string | null }[];
  alerts: EventAlert[];
  events: TimelineEvent[];
}
interface Match {
  id?: number;
  phase: string;
  startsAt: string;
  teamA: string;
  teamB: string;
  outsider: 'a' | 'b' | null;
  status?: string;
  winner?: string | null;
  confirmedBy?: number | null;
}
interface Collection {
  name: string;
  cards: { name: string; artworkRef: string | null }[];
}
interface Detail {
  event: {
    code: string;
    name: string;
    type: EventType;
    status: EventStatus;
    description: string;
    startsAt: string;
    endsAt: string;
    rewardsAt: string | null;
    config: EventConfig;
  };
  locked: boolean;
  checklist: Check[];
  matches: Match[];
  collections: Collection[];
  announcements: { kind: EventAnnouncementKind; at: string; text: string; sentAt: string | null }[];
  approvedBy: string[];
}

const fail = (err: unknown) => {
  if (err instanceof ApiError && err.code === 'event_not_ready') {
    const missing = ((err.body as { missing?: EventCheckKey[] }).missing ?? [])
      .map((k) => EVENT_CHECK_LABELS[k])
      .join(', ');
    return `Pas encore prêt : ${missing}.`;
  }
  if (err instanceof ApiError && err.code === 'event_locked') {
    return 'Événement lancé : seuls le nom, le texte, les visuels et les annonces changent.';
  }
  return errorMessage(err);
};

/** Frise commune : saisons en bandes, événements par-dessus (§18.10). */
function Frise({ tl, onOpen }: { tl: Timeline; onOpen: (code: string) => void }) {
  const span = useMemo(() => {
    const times = [
      ...tl.seasons.flatMap((s) => [
        new Date(s.startsAt).getTime(),
        s.endsAt ? new Date(s.endsAt).getTime() : 0,
      ]),
      ...tl.events.flatMap((e) => [new Date(e.startsAt).getTime(), new Date(e.endsAt).getTime()]),
    ].filter(Boolean);
    if (!times.length) return null;
    const start = Math.min(...times);
    return { start, len: Math.max(DAY, Math.max(...times) - start) };
  }, [tl]);
  if (!span) return <p className="muted">Aucune saison ni événement.</p>;
  const bar = (a: string, b: string | null) =>
    ({
      '--from': `${((new Date(a).getTime() - span.start) / span.len) * 100}%`,
      '--width': `${Math.max(1.5, (((b ? new Date(b).getTime() : new Date(a).getTime() + 42 * DAY) - new Date(a).getTime()) / span.len) * 100)}%`,
    }) as CSSProperties;
  return (
    <ol className="frise" data-testid="event-frise">
      {tl.seasons.map((s) => (
        <li key={s.code} className="frise-row frise-season">
          <span className="px-label muted">Saison {s.code}</span>
          <span className="frise-track" aria-hidden="true">
            <span className="frise-bar" style={bar(s.startsAt, s.endsAt)} />
          </span>
        </li>
      ))}
      {tl.events.map((e) => (
        <li
          key={e.code}
          className="frise-row"
          data-status={e.status}
          data-testid={`event-row-${e.code}`}
        >
          <button type="button" className="frise-card" onClick={() => onOpen(e.code)}>
            <span className="frise-head">
              <strong>
                {e.code} · {e.name}
              </strong>
              <span className={`px-label season-status status-${e.status}`}>
                {EVENT_STATUS_LABELS[e.status]}
              </span>
            </span>
            <span className="muted">
              {EVENT_TYPE_LABELS[e.type]} · {day(e.startsAt)} → {day(e.endsAt)}
            </span>
            <span className="frise-track" aria-hidden="true">
              <span className="frise-bar frise-event" style={bar(e.startsAt, e.endsAt)} />
            </span>
            <span className="px-label muted">
              contrôle {e.checklist.filter((c) => c.ok).length}/{e.checklist.length}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function NewEvent({ onCreated }: { onCreated: (code: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const code = String(f.get('code')).toUpperCase();
    try {
      await api('/admin/events', {
        method: 'POST',
        body: {
          code,
          name: String(f.get('name')),
          type: String(f.get('type')),
          startsAt: iso(String(f.get('startsAt'))),
          endsAt: iso(String(f.get('endsAt'))),
        },
      });
      onCreated(code);
    } catch (err) {
      setError(fail(err));
    }
  };
  return (
    <section className="panel">
      <h2>Nouvel événement</h2>
      <p className="muted small">Les réglages sont copiés du dernier événement du même type.</p>
      <form className="planner-form" onSubmit={(e) => void submit(e)} data-testid="event-new">
        <label>
          Code
          <input name="code" required pattern="[A-Za-z0-9-]{2,24}" placeholder="WORLDS26" />
        </label>
        <label>
          Nom (sans marque)
          <input name="name" required maxLength={80} placeholder="Worlds 2026" />
        </label>
        <label>
          Type
          <select name="type" defaultValue="esport">
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {EVENT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ouverture
          <input name="startsAt" type="datetime-local" required />
        </label>
        <label>
          Fermeture
          <input name="endsAt" type="datetime-local" required />
        </label>
        <button type="submit" className="btn">
          Créer le brouillon
        </button>
        {error && <p className="error">{error}</p>}
      </form>
    </section>
  );
}

function ImportEvent({ onImported }: { onImported: (code: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const data = JSON.parse(String(f.get('json')));
      const r = await api<{ code: string }>('/admin/events/import', {
        method: 'POST',
        body: {
          data,
          ...(f.get('code') ? { code: String(f.get('code')).toUpperCase() } : {}),
          ...(f.get('startsAt') ? { startsAt: iso(String(f.get('startsAt'))) } : {}),
        },
      });
      onImported(r.code);
    } catch (err) {
      setError(err instanceof SyntaxError ? 'JSON illisible.' : fail(err));
    }
  };
  return (
    <section className="panel">
      <h2>Importer un événement</h2>
      <form className="planner-form" onSubmit={(e) => void submit(e)}>
        <label>
          Export JSON
          <textarea name="json" className="planner-json" rows={4} required />
        </label>
        <label>
          Nouveau code (facultatif)
          <input name="code" pattern="[A-Za-z0-9-]{2,24}" />
        </label>
        <label>
          Nouvelle ouverture (décale matchs et annonces)
          <input name="startsAt" type="datetime-local" />
        </label>
        <button type="submit" className="btn btn-ghost">
          Importer en brouillon
        </button>
        {error && <p className="error">{error}</p>}
      </form>
    </section>
  );
}

type Tab = 'general' | 'competition' | 'results' | 'cards' | 'pool' | 'goal' | 'rewards' | 'comms';
const TAB_LABEL: Record<Tab, string> = {
  general: 'Général',
  competition: 'Compétition',
  results: 'Résultats',
  cards: 'Cartes d’équipe',
  pool: 'Pool et missions',
  goal: 'Objectif',
  rewards: 'Récompenses et économie',
  comms: 'Communication',
};
/** Un thématique peut aussi porter un objectif collectif (gros événement, retours D5). */
const tabsFor = (t: EventType, hasGoal: boolean): Tab[] =>
  t === 'esport'
    ? ['general', 'competition', 'results', 'cards', 'rewards', 'comms']
    : t === 'thematic'
      ? hasGoal
        ? ['general', 'pool', 'goal', 'rewards', 'comms']
        : ['general', 'pool', 'rewards', 'comms']
      : ['general', 'goal', 'rewards', 'comms'];

const list = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function Editor({
  code,
  onClose,
  onChange,
}: {
  code: string;
  onClose: () => void;
  onChange: () => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [tab, setTab] = useState<Tab>('general');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Detail>(`/admin/events/${code}`).then(setD, (err) => setError(fail(err)));
  }, [code]);
  useEffect(load, [load]);
  const save = (
    path: string,
    method: 'PATCH' | 'PUT' | 'POST',
    body: unknown,
    ok = 'Enregistré.',
  ) =>
    api(`/admin/events/${code}${path}`, { method, body }).then(
      () => {
        setMsg(ok);
        setError(null);
        load();
        onChange();
      },
      (err) => {
        setMsg(null);
        setError(fail(err));
      },
    );
  if (!d) return error ? <p className="error">{error}</p> : <p className="muted">Chargement…</p>;
  const e = d.event;
  const cfg = e.config;

  const general = (
    <form
      className="planner-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        void save('', 'PATCH', {
          name: String(f.get('name')),
          description: String(f.get('description')),
          ...(d.locked
            ? {}
            : {
                startsAt: iso(String(f.get('startsAt'))),
                endsAt: iso(String(f.get('endsAt'))),
                rewardsAt: iso(String(f.get('rewardsAt'))),
              }),
        });
      }}
    >
      <label>
        Nom
        <input name="name" defaultValue={e.name} maxLength={80} />
      </label>
      <label>
        Présentation (page de l’événement)
        <textarea name="description" defaultValue={e.description} maxLength={600} rows={3} />
      </label>
      <label>
        Ouverture
        <input
          name="startsAt"
          type="datetime-local"
          defaultValue={local(e.startsAt)}
          disabled={d.locked}
        />
      </label>
      <label>
        Fermeture
        <input
          name="endsAt"
          type="datetime-local"
          defaultValue={local(e.endsAt)}
          disabled={d.locked}
        />
      </label>
      <label>
        Distribution des récompenses
        <input
          name="rewardsAt"
          type="datetime-local"
          defaultValue={local(e.rewardsAt)}
          disabled={d.locked}
        />
      </label>
      <button type="submit" className="btn">
        Enregistrer
      </button>
    </form>
  );

  const competition = <Matches d={d} onSave={(matches) => save('/matches', 'PUT', { matches })} />;
  const cards = (
    <Cards d={d} onSave={(collections) => save('/collections', 'PUT', { collections })} />
  );

  const pool = cfg.pool && (
    <form
      className="planner-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        void save('', 'PATCH', {
          config: {
            ...cfg,
            pool: {
              genres: list(String(f.get('genres'))),
              themes: list(String(f.get('themes'))),
              franchises: list(String(f.get('franchises'))),
              platforms: list(String(f.get('platforms'))),
              dailyPacks: Number(f.get('dailyPacks')),
            },
          },
        });
      }}
    >
      <p className="muted small">
        Slugs IGDB séparés par des virgules (ex. genres : fighting ; thèmes : horror).
      </p>
      {(['genres', 'themes', 'franchises', 'platforms'] as const).map((k) => (
        <label key={k}>
          {
            {
              genres: 'Genres',
              themes: 'Thèmes',
              franchises: 'Franchises',
              platforms: 'Plateformes',
            }[k]
          }
          <input name={k} defaultValue={cfg.pool![k].join(', ')} disabled={d.locked} />
        </label>
      ))}
      <label>
        Packs thématiques gratuits par jour
        <input
          name="dailyPacks"
          type="number"
          min={0}
          max={10}
          defaultValue={cfg.pool.dailyPacks}
          disabled={d.locked}
        />
      </label>
      <button type="submit" className="btn" disabled={d.locked}>
        Enregistrer
      </button>
    </form>
  );

  const goal = cfg.goal && (
    <form
      className="planner-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        void save('', 'PATCH', {
          config: {
            ...cfg,
            goal: {
              metric: String(f.get('metric')),
              target: Number(f.get('target')),
              label: String(f.get('label')),
            },
          },
        });
      }}
    >
      <label>
        Ce qui compte
        <select name="metric" defaultValue={cfg.goal.metric} disabled={d.locked}>
          <option value="packs_opened">Packs ouverts</option>
          <option value="cards_revealed">Cartes révélées</option>
          <option value="duel_wins">Duels gagnés</option>
        </select>
      </label>
      <label>
        Objectif collectif
        <input
          name="target"
          type="number"
          min={1}
          defaultValue={cfg.goal.target}
          disabled={d.locked}
        />
      </label>
      <label>
        Libellé
        <input name="label" defaultValue={cfg.goal.label} maxLength={80} disabled={d.locked} />
      </label>
      <button type="submit" className="btn" disabled={d.locked}>
        Enregistrer
      </button>
    </form>
  );

  const rewards = (
    <form
      className="planner-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        try {
          const tiers = JSON.parse(String(f.get('tiers')));
          void save('', 'PATCH', {
            config: {
              ...cfg,
              rewards: {
                participation: f.get('participation') ? String(f.get('participation')) : null,
                tiers,
              },
              economy: {
                xpPerCorrect: Number(f.get('xp')),
                outsiderCoins: Number(f.get('outsiderCoins')),
                outsiderCap: Number(f.get('outsiderCap')),
                accountAgeDays: Number(f.get('age')),
                packSize: Number(f.get('packSize')),
              },
            },
          });
        } catch {
          setError('Paliers : JSON illisible.');
        }
      }}
    >
      <label>
        Cosmétique de participation
        <select
          name="participation"
          defaultValue={cfg.rewards.participation ?? ''}
          disabled={d.locked}
        >
          <option value="">Aucun</option>
          {['badge', 'frame', 'background', 'avatar', 'cardBack'].map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </label>
      <label>
        Paliers ({e.type === 'esport' ? 'collections complétées' : 'objectif atteint = 1'})
        <textarea
          name="tiers"
          className="planner-json"
          rows={4}
          defaultValue={JSON.stringify(cfg.rewards.tiers, null, 1)}
          disabled={d.locked}
        />
      </label>
      {e.type === 'esport' && (
        <>
          <label>
            Cartes par pack d’événement
            <input
              name="packSize"
              type="number"
              min={1}
              max={10}
              defaultValue={cfg.economy.packSize}
              disabled={d.locked}
            />
          </label>
          <label>
            XP de passe par pronostic juste
            <input
              name="xp"
              type="number"
              min={0}
              defaultValue={cfg.economy.xpPerCorrect}
              disabled={d.locked}
            />
          </label>
          <label>
            Bonus outsider (coins par bon pronostic)
            <input
              name="outsiderCoins"
              type="number"
              min={0}
              defaultValue={cfg.economy.outsiderCoins}
              disabled={d.locked}
            />
          </label>
          <label>
            Plafond du bonus outsider par événement
            <input
              name="outsiderCap"
              type="number"
              min={0}
              defaultValue={cfg.economy.outsiderCap}
              disabled={d.locked}
            />
          </label>
        </>
      )}
      {e.type !== 'esport' && (
        <>
          <input type="hidden" name="packSize" value={cfg.economy.packSize} />
          <input type="hidden" name="xp" value={cfg.economy.xpPerCorrect} />
          <input type="hidden" name="outsiderCoins" value={cfg.economy.outsiderCoins} />
          <input type="hidden" name="outsiderCap" value={cfg.economy.outsiderCap} />
        </>
      )}
      <label>
        Ancienneté minimale du compte (jours)
        <input
          name="age"
          type="number"
          min={0}
          defaultValue={cfg.economy.accountAgeDays}
          disabled={d.locked}
        />
      </label>
      <button type="submit" className="btn" disabled={d.locked}>
        Enregistrer
      </button>
    </form>
  );

  const comms = (
    <Comms d={d} onSave={(announcements) => save('/announcements', 'PUT', { announcements })} />
  );

  return (
    <div className="admin-settings planner" data-testid="event-editor">
      <section className="panel">
        <div className="planner-top">
          <h2>
            {e.code} · {e.name}{' '}
            <span className={`px-label season-status status-${e.status}`}>
              {EVENT_STATUS_LABELS[e.status]}
            </span>
          </h2>
          <button type="button" className="btn btn-ghost btn-small" onClick={onClose}>
            ← Frise
          </button>
        </div>
        <ul className="planner-checks" data-testid="event-checks">
          {d.checklist.map((c) => (
            <li key={c.key} data-ok={c.ok}>
              <span>{c.ok ? '✓' : '✗'}</span> {EVENT_CHECK_LABELS[c.key]}
              {c.detail ? <span className="muted"> · {c.detail}</span> : null}
            </li>
          ))}
        </ul>
        <div className="friend-actions">
          {(e.status === 'draft' || e.status === 'ready') && (
            <button
              type="button"
              className="btn btn-small"
              onClick={() => void save('/approve', 'POST', undefined, 'Validé.')}
            >
              Valider ({d.approvedBy.length}/2)
            </button>
          )}
          {e.status === 'ready' && (
            <button
              type="button"
              className="btn btn-small"
              onClick={() =>
                void save(
                  '/status',
                  'POST',
                  { to: 'scheduled' },
                  'Programmé : ouverture automatique.',
                )
              }
              data-testid="event-schedule"
            >
              Programmer
            </button>
          )}
          {(e.status === 'ready' || e.status === 'scheduled') && (
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => void save('/status', 'POST', { to: 'draft' })}
            >
              Repasser en brouillon
            </button>
          )}
          {(e.status === 'draft' || e.status === 'ready') && (
            <button
              type="button"
              className="btn-link danger"
              data-testid="event-delete"
              onClick={() => {
                if (!window.confirm(`Supprimer l’événement ${e.code} ?`)) return;
                void api(`/admin/events/${e.code}`, { method: 'DELETE' }).then(
                  () => {
                    onChange();
                    onClose();
                  },
                  (err) => setError(fail(err)),
                );
              }}
            >
              Supprimer
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() =>
              void api(`/admin/events/${code}/export`).then((data) =>
                navigator.clipboard
                  ?.writeText(JSON.stringify(data, null, 1))
                  .then(() => setMsg('Export copié.')),
              )
            }
          >
            Copier l’export JSON
          </button>
        </div>
        {d.approvedBy.length > 0 && (
          <p className="muted small">Validé par : {d.approvedBy.join(', ')}</p>
        )}
        {msg && <p className="success small">{msg}</p>}
        {error && <p className="error">{error}</p>}
      </section>
      <nav className="tabs planner-tabs" aria-label="Éditeur">
        {tabsFor(e.type, !!cfg.goal).map((t) => (
          <button
            key={t}
            type="button"
            className={t === tab ? 'is-active' : ''}
            aria-pressed={t === tab}
            onClick={() => setTab(t)}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>
      <section className="panel">
        {tab === 'general' && general}
        {tab === 'competition' && competition}
        {tab === 'results' && <Results code={code} onChange={load} />}
        {tab === 'cards' && cards}
        {tab === 'pool' && pool}
        {tab === 'goal' && goal}
        {tab === 'rewards' && rewards}
        {tab === 'comms' && comms}
      </section>
    </div>
  );
}

interface Dashboard {
  participants: number;
  cardsGiven: number;
  packsGiven: number;
  matches: {
    id: number;
    phase: string;
    teamA: string;
    teamB: string;
    startsAt: string;
    status: string;
    winner: 'a' | 'b' | null;
    enteredBy: string | null;
    confirmedBy: string | null;
    picks: { a: number; b: number };
    correctRate: number | null;
    rewarded: number;
  }[];
}

/**
 * Résultats (§18.10) : un admin saisit, un deuxième confirme (les packs partent alors),
 * correction journalisée, annulation (pronostics annulés), ajout d'un match en cours de tournoi.
 * Tableau de bord en direct.
 */
function Results({ code, onChange }: { code: string; onChange: () => void }) {
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Dashboard>(`/admin/events/${code}/dashboard`).then(setDash, (err) => setError(fail(err)));
  }, [code]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);
  const act = (path: string, body?: unknown, ok = 'Enregistré.') =>
    api<{ rewarded?: number }>(`/admin/events/${code}/matches${path}`, {
      method: 'POST',
      body,
    }).then(
      (r) => {
        setMsg(r?.rewarded !== undefined ? `${ok} ${r.rewarded} joueur(s) récompensé(s).` : ok);
        setError(null);
        load();
        onChange();
      },
      (err) => {
        setMsg(null);
        setError(fail(err));
      },
    );
  if (!dash) return error ? <p className="error">{error}</p> : <p className="muted">Chargement…</p>;
  return (
    <div className="event-results" data-testid="event-results">
      <p className="px-label muted">
        {dash.participants} participants · {dash.packsGiven} packs distribués ({dash.cardsGiven}{' '}
        cartes)
      </p>
      {msg && <p className="success small">{msg}</p>}
      {error && <p className="error small">{error}</p>}
      <ul className="planner-comms">
        {dash.matches.map((m) => (
          <li key={m.id} data-testid={`result-${m.id}`}>
            <strong>
              {m.phase} · {m.teamA} – {m.teamB}
            </strong>
            <span className="muted small">
              {day(m.startsAt)} · pronostics {m.picks.a} / {m.picks.b}
              {m.correctRate !== null && ` · ${Math.round(m.correctRate * 100)} % de bons`}
              {m.status === 'cancelled' && ' · annulé'}
            </span>
            {m.status !== 'cancelled' && (
              <span className="friend-actions">
                {!m.confirmedBy && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() =>
                        void act(`/${m.id}/result`, { winner: 'a' }, 'Saisi, à confirmer.')
                      }
                    >
                      {m.teamA} gagne
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() =>
                        void act(`/${m.id}/result`, { winner: 'b' }, 'Saisi, à confirmer.')
                      }
                    >
                      {m.teamB} gagne
                    </button>
                  </>
                )}
                {m.winner && !m.confirmedBy && (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => void act(`/${m.id}/confirm`, undefined, 'Confirmé.')}
                    data-testid={`confirm-${m.id}`}
                  >
                    Confirmer « {m.winner === 'a' ? m.teamA : m.teamB} » (saisi par {m.enteredBy})
                  </button>
                )}
                {m.confirmedBy && (
                  <>
                    <span className="px-label success">
                      {m.winner === 'a' ? m.teamA : m.teamB} · confirmé par {m.confirmedBy} ·{' '}
                      {m.rewarded} récompensés
                    </span>
                    <button
                      type="button"
                      className="btn-link small"
                      onClick={() =>
                        void act(
                          `/${m.id}/correct`,
                          { winner: m.winner === 'a' ? 'b' : 'a' },
                          'Corrigé.',
                        )
                      }
                    >
                      Corriger (inverser)
                    </button>
                  </>
                )}
                {!m.confirmedBy && (
                  <button
                    type="button"
                    className="btn-link small danger"
                    onClick={() => void act(`/${m.id}/cancel`, undefined, 'Match annulé.')}
                  >
                    Annuler le match
                  </button>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      <form
        className="planner-form"
        onSubmit={(ev) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          void api(`/admin/events/${code}/matches`, {
            method: 'POST',
            body: {
              phase: String(f.get('phase')),
              startsAt: iso(String(f.get('startsAt'))),
              teamA: String(f.get('teamA')),
              teamB: String(f.get('teamB')),
              outsider: f.get('outsider') ? String(f.get('outsider')) : null,
            },
          }).then(
            () => {
              setMsg('Match ajouté.');
              load();
              onChange();
            },
            (err) => setError(fail(err)),
          );
        }}
      >
        <h3>Ajouter un match (phase suivante)</h3>
        <label>
          Phase
          <input name="phase" required maxLength={40} />
        </label>
        <label>
          Début
          <input name="startsAt" type="datetime-local" required />
        </label>
        <label>
          Équipe A
          <input name="teamA" required maxLength={60} />
        </label>
        <label>
          Équipe B
          <input name="teamB" required maxLength={60} />
        </label>
        <label>
          Outsider
          <select name="outsider" defaultValue="">
            <option value="">—</option>
            <option value="a">A</option>
            <option value="b">B</option>
          </select>
        </label>
        <button type="submit" className="btn btn-ghost btn-small">
          Ajouter
        </button>
      </form>
    </div>
  );
}

/** Matchs : tableau, et import CSV « phase;date;équipe A;équipe B;outsider ». */
function Matches({ d, onSave }: { d: Detail; onSave: (m: Match[]) => void }) {
  const [rows, setRows] = useState<Match[]>(d.matches);
  const [csv, setCsv] = useState('');
  const [csvError, setCsvError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<Match>) =>
    setRows((r) => r.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const importCsv = () => {
    try {
      const parsed = csv
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l, n) => {
          const [phase, date, teamA, teamB, outsider] = l
            .split(/[;\t]/)
            .map((x) => x?.trim() ?? '');
          if (!phase || !date || !teamA || !teamB || Number.isNaN(Date.parse(date))) {
            throw new Error(`Ligne ${n + 1} incomplète.`);
          }
          return {
            phase,
            startsAt: new Date(date).toISOString(),
            teamA,
            teamB,
            outsider: outsider === 'a' || outsider === 'b' ? outsider : null,
          } as Match;
        });
      setRows((r) => [...r, ...parsed]);
      setCsv('');
      setCsvError(null);
    } catch (err) {
      setCsvError((err as Error).message);
    }
  };
  return (
    <div className="event-matches" data-testid="event-matches">
      {d.locked && (
        <p className="muted small">
          Événement lancé : les matchs se gèrent depuis le tableau des résultats (ajout de match,
          équipes des phases suivantes).
        </p>
      )}
      <table className="planner-set">
        <thead>
          <tr>
            <th>Phase</th>
            <th>Début (verrouillage)</th>
            <th>Équipe A</th>
            <th>Équipe B</th>
            <th>Outsider</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((m, i) => (
            <tr key={i}>
              <td>
                <input
                  value={m.phase}
                  onChange={(e) => set(i, { phase: e.target.value })}
                  disabled={d.locked}
                />
              </td>
              <td>
                <input
                  type="datetime-local"
                  value={local(m.startsAt)}
                  onChange={(e) => set(i, { startsAt: iso(e.target.value) })}
                  disabled={d.locked}
                />
              </td>
              <td>
                <input
                  value={m.teamA}
                  onChange={(e) => set(i, { teamA: e.target.value })}
                  disabled={d.locked}
                />
              </td>
              <td>
                <input
                  value={m.teamB}
                  onChange={(e) => set(i, { teamB: e.target.value })}
                  disabled={d.locked}
                />
              </td>
              <td>
                <select
                  value={m.outsider ?? ''}
                  onChange={(e) =>
                    set(i, { outsider: (e.target.value || null) as Match['outsider'] })
                  }
                  disabled={d.locked}
                >
                  <option value="">—</option>
                  <option value="a">A</option>
                  <option value="b">B</option>
                </select>
              </td>
              <td>
                {!d.locked && (
                  <button
                    type="button"
                    className="btn-link small"
                    onClick={() => setRows((r) => r.filter((_, j) => j !== i))}
                  >
                    Retirer
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!d.locked && (
        <>
          <div className="friend-actions">
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() =>
                setRows((r) => [
                  ...r,
                  {
                    phase: r.at(-1)?.phase ?? 'Groupes',
                    startsAt: d.event.startsAt,
                    teamA: '',
                    teamB: '',
                    outsider: null,
                  },
                ])
              }
            >
              + Match
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() =>
                onSave(
                  rows.map(({ phase, startsAt, teamA, teamB, outsider }) => ({
                    phase,
                    startsAt,
                    teamA,
                    teamB,
                    outsider,
                  })),
                )
              }
              data-testid="event-matches-save"
            >
              Enregistrer les matchs
            </button>
          </div>
          <label className="planner-form">
            Import CSV (phase;date ISO;équipe A;équipe B;outsider a/b)
            <textarea
              className="planner-json"
              rows={3}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              data-testid="event-csv"
            />
          </label>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={importCsv}
            data-testid="event-csv-import"
          >
            Ajouter les lignes
          </button>
          {csvError && <p className="error small">{csvError}</p>}
        </>
      )}
    </div>
  );
}

async function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('lecture'));
    r.readAsDataURL(file);
  });
}

/** Collections et cartes d'équipe : nom en texte, visuel maison envoyé ici (jamais un logo). */
function Cards({ d, onSave }: { d: Detail; onSave: (c: Collection[]) => void }) {
  const [cols, setCols] = useState<Collection[]>(
    d.collections.map((c) => ({
      name: c.name,
      cards: c.cards.map((k) => ({ name: k.name, artworkRef: k.artworkRef })),
    })),
  );
  const [error, setError] = useState<string | null>(null);
  const upload = async (ci: number, ki: number, file: File | undefined) => {
    if (!file) return;
    try {
      const r = await api<{ ref: string }>('/admin/events/artworks', {
        method: 'POST',
        body: { image: await fileToDataUrl(file) },
      });
      setCols((c) =>
        c.map((col, i) =>
          i !== ci
            ? col
            : {
                ...col,
                cards: col.cards.map((k, j) => (j === ki ? { ...k, artworkRef: r.ref } : k)),
              },
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <div className="event-cards" data-testid="event-cards">
      <p className="muted small">
        Nom de l’équipe en texte et visuel maison : jamais de logo officiel ni de joueur
        professionnel (§18.5). Lancé : on change les noms et les visuels, pas le nombre de cartes.
      </p>
      {cols.map((col, ci) => (
        <fieldset key={ci} className="event-collection">
          <legend>
            <input
              value={col.name}
              onChange={(e) =>
                setCols((c) => c.map((x, i) => (i === ci ? { ...x, name: e.target.value } : x)))
              }
              aria-label="Nom de la collection"
            />
          </legend>
          <ul className="event-card-list">
            {col.cards.map((k, ki) => (
              <li key={ki}>
                {k.artworkRef ? (
                  <img src={artSrc(k.artworkRef)} alt="" width={60} height={84} />
                ) : (
                  <span className="event-art-empty">?</span>
                )}
                <input
                  value={k.name}
                  onChange={(e) =>
                    setCols((c) =>
                      c.map((x, i) =>
                        i !== ci
                          ? x
                          : {
                              ...x,
                              cards: x.cards.map((y, j) =>
                                j === ki ? { ...y, name: e.target.value } : y,
                              ),
                            },
                      ),
                    )
                  }
                  aria-label="Équipe"
                />
                <label className="btn btn-ghost btn-small">
                  Visuel
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => void upload(ci, ki, e.target.files?.[0])}
                  />
                </label>
                {!d.locked && (
                  <button
                    type="button"
                    className="btn-link small"
                    onClick={() =>
                      setCols((c) =>
                        c.map((x, i) =>
                          i !== ci ? x : { ...x, cards: x.cards.filter((_, j) => j !== ki) },
                        ),
                      )
                    }
                  >
                    Retirer
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!d.locked && (
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() =>
                setCols((c) =>
                  c.map((x, i) =>
                    i !== ci ? x : { ...x, cards: [...x.cards, { name: '', artworkRef: null }] },
                  ),
                )
              }
            >
              + Équipe
            </button>
          )}
        </fieldset>
      ))}
      <div className="friend-actions">
        {!d.locked && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() =>
              setCols((c) => [...c, { name: `Collection ${c.length + 1}`, cards: [] }])
            }
          >
            + Collection
          </button>
        )}
        <button
          type="button"
          className="btn btn-small"
          onClick={() => onSave(cols)}
          data-testid="event-cards-save"
        >
          Enregistrer les cartes
        </button>
      </div>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

function Comms({
  d,
  onSave,
}: {
  d: Detail;
  onSave: (a: { kind: EventAnnouncementKind; at: string; text: string }[]) => void;
}) {
  const pending = d.announcements.filter((a) => !a.sentAt);
  const [rows, setRows] = useState(pending.map(({ kind, at, text }) => ({ kind, at, text })));
  const sent = d.announcements.filter((a) => a.sentAt);
  return (
    <div className="planner-comms" data-testid="event-comms">
      <p className="muted small">Envoyées au salon Discord des annonces à l’heure prévue.</p>
      {sent.length > 0 && (
        <p className="muted small">
          Déjà envoyées : {sent.map((a) => EVENT_ANNOUNCEMENT_LABELS[a.kind]).join(', ')}
        </p>
      )}
      {rows.map((a, i) => (
        <div key={i} className="planner-form event-ann">
          <select
            value={a.kind}
            onChange={(e) =>
              setRows((r) =>
                r.map((x, j) =>
                  j === i ? { ...x, kind: e.target.value as EventAnnouncementKind } : x,
                ),
              )
            }
          >
            {EVENT_ANNOUNCEMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {EVENT_ANNOUNCEMENT_LABELS[k]}
              </option>
            ))}
          </select>
          <input
            type="datetime-local"
            value={local(a.at)}
            onChange={(e) =>
              setRows((r) => r.map((x, j) => (j === i ? { ...x, at: iso(e.target.value) } : x)))
            }
          />
          <textarea
            value={a.text}
            maxLength={500}
            rows={2}
            onChange={(e) =>
              setRows((r) => r.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))
            }
          />
          <button
            type="button"
            className="btn-link small"
            onClick={() => setRows((r) => r.filter((_, j) => j !== i))}
          >
            Retirer
          </button>
        </div>
      ))}
      <div className="friend-actions">
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => setRows((r) => [...r, { kind: 'teaser', at: d.event.startsAt, text: '' }])}
        >
          + Annonce
        </button>
        <button
          type="button"
          className="btn btn-small"
          onClick={() => onSave(rows.filter((r) => r.text.trim()))}
        >
          Enregistrer les annonces
        </button>
      </div>
    </div>
  );
}

/**
 * Planificateur d'événements (lot 7, §18.10) : frise commune avec les saisons, création,
 * import, éditeur. Utilisable lot fermé.
 */
export function EventsTab() {
  const [params, setParams] = useSearchParams();
  const open = params.get('evenement');
  const [tl, setTl] = useState<Timeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Timeline>('/admin/events').then(setTl, (err) => setError(fail(err)));
  }, []);
  useEffect(load, [load]);
  const go = (code: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (code) n.set('evenement', code);
        else n.delete('evenement');
        return n;
      },
      { replace: true },
    );
  if (open) return <Editor code={open} onClose={() => go(null)} onChange={load} />;
  return (
    <div className="admin-settings planner" data-testid="event-planner">
      <section className="panel">
        <h2>Frise des événements</h2>
        <p className="muted">
          Brouillon → prêt → programmé → en cours → résultats → terminé. Le jeu ouvre et ferme seul
          aux dates prévues, puis distribue les récompenses.
        </p>
        {error && <p className="error">{error}</p>}
        {tl?.alerts.length ? (
          <ul className="planner-alerts" data-testid="event-alerts">
            {tl.alerts.map((a, i) => (
              <li key={i} className={a.kind === 'not_ready' ? 'is-critical' : undefined}>
                ⚠ {eventAlertText(a)}
              </li>
            ))}
          </ul>
        ) : null}
        {!tl ? <p className="muted">Chargement…</p> : <Frise tl={tl} onOpen={go} />}
      </section>
      <NewEvent onCreated={(code) => (load(), go(code))} />
      <ImportEvent onImported={(code) => (load(), go(code))} />
    </div>
  );
}
