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
  ANNOUNCEMENT_LABELS,
  CHECK_LABELS,
  MISSIONS,
  PIXPEDIA_TOKENS,
  SEASON_QUEST_METRIC_LABELS,
  seasonQuestsSchema,
  seasonQuestsSummary,
  type SeasonQuest,
  RARITIES,
  RARITY_KEYS,
  SEASON_STATUS_LABELS,
  THEME_TOKENS,
  themeContrastIssues,
  type AnnouncementKind,
  type CardDesign,
  type CheckResult,
  type EconomySource,
  type MissionWeight,
  type Rarity,
  type SeasonExport,
  type SeasonStatus,
  type SimulationResult,
  type ThemeVars,
} from '@pixpedia/shared';
import { ApiError, api, errorMessage } from '../../api';
import { GAME_URL } from '../../api';
import { SeasonEventCard } from '@web/card/season';

interface TimelineRow {
  code: string;
  number: number;
  name: string;
  status: SeasonStatus;
  startsAt: string;
  playEndsAt: string | null;
  endsAt: string | null;
  requiresBetaReset: boolean;
  betaResetAt: string | null;
  extendedDays: number;
  cards: number;
  approvals: number;
  checksOk: number;
  checksTotal: number;
}
interface Timeline {
  seasons: TimelineRow[];
  alerts: { kind: string; text: string; critical?: boolean }[];
}
interface EconomyEntry {
  key: string;
  value: unknown;
  source: EconomySource;
}
interface SetEntry {
  cardId: number;
  number: number;
  rarity: Rarity;
  faction: string | null;
  name: string;
  year: number | null;
}
interface Detail {
  season: {
    code: string;
    number: number;
    name: string;
    status: SeasonStatus;
    description: string;
    teaser: string;
    themeSlug: string;
    rules: Record<string, unknown>;
    startsAt: string;
    playEndsAt: string | null;
    endsAt: string | null;
    cardDesign: CardDesign | null;
    simulation: SimulationResult | null;
    previewValidatedAt: string | null;
    betaOpenedAt: string | null;
    requiresBetaReset: boolean;
    betaResetAt: string | null;
    extendedDays: number;
    locked: boolean;
  };
  set: {
    entries: SetEntry[];
    counts: Partial<Record<Rarity, number>>;
    target: Record<Rarity, number>;
    issues: string[];
  };
  economy: EconomyEntry[];
  theme: {
    slug: string;
    name: string;
    vars: ThemeVars;
    builtIn: boolean;
    contrastIssues: string[];
  } | null;
  factions: { slug: string; name: string; color: string; emblem: string }[];
  fronts: { week: number; factionSlug: string }[];
  announcements: {
    kind: AnnouncementKind;
    title: string;
    body: string;
    scheduledAt: string;
    sentAt: string | null;
    saved: boolean;
  }[];
  approvals: { adminId: number; username: string; at: string }[];
  checklist: CheckResult[];
}

const DAY = 86_400_000;
const day = (s: string | null) =>
  s
    ? new Date(s).toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Europe/Paris',
      })
    : 'sans fin';
const daysBetween = (a: string, b: string | null) =>
  b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY) : null;

/** Erreur lisible, avec le détail renvoyé par l'API (contrôles manquants, contraste). */
function plannerError(err: unknown): string {
  if (err instanceof ApiError) {
    const b = err.body;
    if (err.code === 'checklist_incomplete' && Array.isArray(b.failing)) {
      return `Liste de contrôle incomplète : ${(b.failing as (keyof typeof CHECK_LABELS)[]).map((k) => CHECK_LABELS[k]).join(' · ')}.`;
    }
    if (err.code === 'theme_contrast' && Array.isArray(b.issues)) {
      return `Contraste insuffisant : ${(b.issues as string[]).join(' · ')}.`;
    }
    const labels: Record<string, string> = {
      season_locked: 'Saison lancée : le set, les taux et les dates sont verrouillés.',
      season_code_taken:
        'Ce code de saison existe déjà. Pour ses quêtes : ouvre la saison, onglet Quêtes, Importer.',
      unknown_economy_key: `Réglage inconnu de cette version du jeu${b.key ? ` : ${String(b.key)}` : ''}.`,
      season_not_draft: 'Seul un brouillon se supprime.',
      season_start_passed: 'La date de début est passée.',
      theme_built_in:
        'Thème livré avec l’appli (fichier CSS) : ses couleurs ne se changent pas ici.',
      invalid_economy_value: `Valeur refusée${b.error ? ` : ${String(b.error)}` : ''}.`,
      invalid_input: 'Saisie invalide.',
      unknown_faction: 'Faction inconnue : enregistre d’abord les factions.',
    };
    if (labels[err.code]) return labels[err.code]!;
  }
  return errorMessage(err);
}

// ---------------------------------------------------------------------------------------------
// Frise.

/**
 * Planificateur de saisons (spec §26.3 quinquies) : frise de toutes les saisons, puis l'éditeur
 * de la saison choisie (`?saison=S1`). Derrière `FEATURE_SEASON_PLANNER`.
 */
export function SeasonsTab() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('saison');
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Timeline>('/admin/seasons').then(setTimeline, (err) => setError(plannerError(err)));
  }, []);
  useEffect(load, [load]);
  const open = (code: string | null) => {
    const next = new URLSearchParams(params);
    if (code) next.set('saison', code);
    else next.delete('saison');
    setParams(next, { replace: true });
  };

  if (selected) {
    return <SeasonEditor code={selected} onBack={() => (open(null), load())} onChanged={load} />;
  }
  return (
    <div className="admin-settings planner" data-testid="season-planner">
      <section className="panel">
        <h2>Frise des saisons</h2>
        <p className="muted">
          Brouillon → prête → programmée → en cours → transition → terminée. Le jeu bascule seul à
          la date prévue ; si la suivante n’est pas programmée à J0, la saison en cours est
          prolongée d’une semaine.
        </p>
        {error && <p className="error">{error}</p>}
        {timeline?.alerts.length ? (
          <ul className="planner-alerts" data-testid="planner-alerts">
            {timeline.alerts.map((a, i) => (
              <li key={i} className={a.critical ? 'is-critical' : undefined}>
                ⚠ {a.text}
              </li>
            ))}
          </ul>
        ) : null}
        {!timeline ? (
          <p className="muted">Chargement…</p>
        ) : (
          <Frise rows={timeline.seasons} onOpen={open} />
        )}
      </section>
      <NewSeasonPanel
        onCreated={(code) => (load(), open(code))}
        last={timeline?.seasons.at(-1) ?? null}
      />
      <ImportPanel onImported={(code) => (load(), open(code))} />
    </div>
  );
}

function Frise({ rows, onOpen }: { rows: TimelineRow[]; onOpen: (code: string) => void }) {
  // Échelle commune : du début de la première saison à la fin de la dernière (une saison sans
  // fin compte 6 semaines pour l'affichage).
  const span = useMemo(() => {
    if (!rows.length) return null;
    const start = Math.min(...rows.map((r) => new Date(r.startsAt).getTime()));
    const end = Math.max(
      ...rows.map((r) =>
        r.endsAt ? new Date(r.endsAt).getTime() : new Date(r.startsAt).getTime() + 42 * DAY,
      ),
    );
    return { start, len: Math.max(DAY, end - start) };
  }, [rows]);
  if (!rows.length) return <p className="muted">Aucune saison.</p>;
  return (
    <ol className="frise">
      {rows.map((r) => {
        const start = new Date(r.startsAt).getTime();
        const end = r.endsAt ? new Date(r.endsAt).getTime() : start + 42 * DAY;
        const bar = {
          '--from': `${((start - span!.start) / span!.len) * 100}%`,
          '--width': `${Math.max(2, ((end - start) / span!.len) * 100)}%`,
        } as CSSProperties;
        return (
          <li
            key={r.code}
            className="frise-row"
            data-status={r.status}
            data-testid={`frise-${r.code}`}
          >
            <button type="button" className="frise-card" onClick={() => onOpen(r.code)}>
              <span className="frise-head">
                <strong>
                  {r.code} · {r.name}
                </strong>
                <span className={`px-label season-status status-${r.status}`}>
                  {SEASON_STATUS_LABELS[r.status]}
                </span>
              </span>
              <span className="muted">
                {day(r.startsAt)} → {day(r.endsAt)}
                {r.extendedDays ? ` · prolongée de ${r.extendedDays} j` : ''}
              </span>
              <span className="frise-track" aria-hidden="true">
                <span className="frise-bar" style={bar} />
              </span>
              <span className="px-label muted">
                {r.cards} cartes · contrôle {r.checksOk}/{r.checksTotal} · {r.approvals}/2 admins
                {r.requiresBetaReset &&
                  (r.betaResetAt ? ' · remise à zéro faite' : ' · remise à zéro bêta à faire')}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function NewSeasonPanel({
  onCreated,
  last,
}: {
  onCreated: (code: string) => void;
  last: TimelineRow | null;
}) {
  const nextNumber = last ? last.number + 1 : 0;
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const code = String(f.get('code'));
    try {
      await api('/admin/seasons', {
        method: 'POST',
        body: {
          code,
          number: Number(f.get('number')),
          name: String(f.get('name')),
          startsAt: new Date(String(f.get('startsAt'))).toISOString(),
          playDays: Number(f.get('weeks')) * 7,
          transitionDays: Number(f.get('transition')),
          ...(f.get('copyFrom') ? { copyFrom: String(f.get('copyFrom')) } : {}),
        },
      });
      onCreated(code);
    } catch (err) {
      setError(plannerError(err));
    }
  };
  return (
    <section className="panel">
      <details>
        <summary>
          <h2 className="inline">Nouvelle saison</h2>
        </summary>
        <p className="muted">
          Réglages, thème, carte de saison et factions sont copiés de la saison précédente, puis se
          modifient dans l’éditeur.
        </p>
        <form className="planner-form" onSubmit={(e) => void submit(e)}>
          <label>
            Code
            <input name="code" required pattern="S\d{1,3}" defaultValue={`S${nextNumber}`} />
          </label>
          <label>
            Numéro
            <input name="number" type="number" min={0} required defaultValue={nextNumber} />
          </label>
          <label className="wide">
            Nom
            <input name="name" required maxLength={60} />
          </label>
          <label>
            Début (heure de Paris)
            <input name="startsAt" type="datetime-local" required />
          </label>
          <label>
            Semaines de jeu
            <input name="weeks" type="number" min={1} max={52} defaultValue={12} required />
          </label>
          <label>
            Jours de transition
            <input name="transition" type="number" min={0} max={60} defaultValue={7} required />
          </label>
          <label>
            Copier de
            <input name="copyFrom" placeholder={last?.code ?? ''} pattern="S\d{1,3}" />
          </label>
          {error && <p className="error wide">{error}</p>}
          <button type="submit" className="btn wide">
            Créer le brouillon
          </button>
        </form>
      </details>
    </section>
  );
}

function ImportPanel({ onImported }: { onImported: (code: string) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<number[] | null>(null);
  const submit = async () => {
    try {
      const data = JSON.parse(text) as SeasonExport;
      const r = await api<{ code: string; missing: number[] }>('/admin/seasons/import', {
        method: 'POST',
        body: data,
      });
      setMissing(r.missing);
      if (!r.missing.length) onImported(r.code);
    } catch (err) {
      setError(err instanceof SyntaxError ? 'JSON illisible.' : plannerError(err));
    }
  };
  return (
    <section className="panel">
      <details>
        <summary>
          <h2 className="inline">Importer une saison (JSON)</h2>
        </summary>
        <p className="muted">
          Fichier exporté depuis l’éditeur (ou préparé en local). La saison arrive en brouillon ; le
          set est retrouvé par jeu dans la série en cours.
        </p>
        <input
          type="file"
          accept="application/json,.json"
          aria-label="Fichier JSON"
          onChange={(e) => void e.target.files?.[0]?.text().then(setText)}
        />
        <textarea
          className="planner-json"
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Saison au format JSON"
          spellCheck={false}
        />
        {error && <p className="error">{error}</p>}
        {missing && missing.length > 0 && (
          <p className="error">
            {missing.length} jeux du set absents de la série en cours : {missing.join(', ')}.
          </p>
        )}
        <button type="button" className="btn" disabled={!text} onClick={() => void submit()}>
          Importer
        </button>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Éditeur.

type EditorTab =
  | 'general'
  | 'set'
  | 'economy'
  | 'pass'
  | 'missions'
  | 'rewards'
  | 'quests'
  | 'theme'
  | 'factions'
  | 'comms'
  | 'checks';
const EDITOR_TABS: [EditorTab, string][] = [
  ['general', 'Général'],
  ['set', 'Set'],
  ['economy', 'Économie'],
  ['pass', 'Passe'],
  ['missions', 'Missions'],
  ['rewards', 'Récompenses'],
  ['quests', 'Quêtes'],
  ['theme', 'Thème'],
  ['factions', 'Factions'],
  ['comms', 'Annonces'],
  ['checks', 'Contrôle'],
];
const ECONOMY_GROUPS: Record<
  'economy' | 'pass' | 'missions' | 'rewards',
  (key: string) => boolean
> = {
  economy: (k) =>
    /^(seasonPack|seasonTokens|forge|shards|recycle|shop|classicPack|seasonSet\.distribution|planner)\b/.test(
      k,
    ),
  pass: (k) => /^(pass|pixels)\./.test(k),
  missions: (k) => k.startsWith('missions.'),
  rewards: (k) => /^(seasonSet\.tiers|collectionPack|season\.|factions\.)/.test(k),
};

function SeasonEditor({
  code,
  onBack,
  onChanged,
}: {
  code: string;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const tab = (EDITOR_TABS.find(([t]) => t === params.get('vue'))?.[0] ?? 'general') as EditorTab;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Detail>(`/admin/seasons/${code}`).then(setDetail, (err) => setError(plannerError(err)));
  }, [code]);
  useEffect(load, [load]);
  /** Appel d'écriture : message, puis rechargement de l'éditeur et de la frise. */
  const run = useCallback(
    async (path: string, method: string, body?: unknown, done?: string) => {
      try {
        await api(`/admin/seasons/${code}${path}`, { method, body });
        setError(null);
        setNotice(done ?? 'Enregistré.');
        load();
        onChanged();
        return true;
      } catch (err) {
        setError(plannerError(err));
        setNotice(null);
        return false;
      }
    },
    [code, load, onChanged],
  );
  const setTab = (t: EditorTab) => {
    const next = new URLSearchParams(params);
    next.set('vue', t);
    setParams(next, { replace: true });
  };

  if (!detail) {
    return (
      <div className="admin-settings">
        <button type="button" className="btn-link" onClick={onBack}>
          ← Frise
        </button>
        {error ? <p className="error">{error}</p> : <p className="muted">Chargement…</p>}
      </div>
    );
  }
  const s = detail.season;
  const ok = detail.checklist.filter((c) => c.ok).length;
  return (
    <div className="admin-settings planner" data-testid="season-editor">
      <div className="planner-top">
        <button type="button" className="btn-link" onClick={onBack}>
          ← Frise
        </button>
        <h2>
          {s.code} · {s.name}{' '}
          <span className={`px-label season-status status-${s.status}`}>
            {SEASON_STATUS_LABELS[s.status]}
          </span>
        </h2>
        <a
          className="btn btn-small"
          href={`${GAME_URL}saison?apercu=${s.code}`}
          target="_blank"
          rel="noreferrer"
          data-testid="season-preview-link"
        >
          Aperçu jour J (dans le jeu)
        </a>
        <a
          className="btn btn-small"
          href={`${GAME_URL}?apercu-theme=${s.code}`}
          target="_blank"
          rel="noreferrer"
          data-testid="theme-preview-link"
          title="Le thème de la saison sur toutes les pages du jeu, pour toi seul, jusqu’à « Quitter l’aperçu »"
        >
          Aperçu du thème partout
        </a>
        <p className="muted">
          {day(s.startsAt)} → {day(s.endsAt)} · contrôle {ok}/{detail.checklist.length}
          {s.locked && ' · lancée : set, taux et dates verrouillés, textes et visuels corrigeables'}
        </p>
      </div>
      <nav className="tabs planner-tabs" aria-label="Éditeur de saison">
        {EDITOR_TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            className={t === tab ? 'is-active' : ''}
            aria-pressed={t === tab}
            onClick={() => setTab(t)}
          >
            {label}
            {t === 'checks' && (
              <span className="tab-count">
                {ok}/{detail.checklist.length}
              </span>
            )}
          </button>
        ))}
      </nav>
      {(error || notice) && (
        <p className={error ? 'error' : 'notice'} role="status">
          {error ?? notice}
        </p>
      )}
      {tab === 'general' && <GeneralTab detail={detail} run={run} />}
      {tab === 'set' && <SetTab detail={detail} run={run} />}
      {(tab === 'economy' || tab === 'pass' || tab === 'missions' || tab === 'rewards') && (
        <EconomyTab
          detail={detail}
          run={run}
          filter={ECONOMY_GROUPS[tab]}
          rewards={tab === 'rewards'}
        />
      )}
      {tab === 'quests' && (
        <QuestsPanel
          key={JSON.stringify(detail.economy.find((e) => e.key === 'quests.season')?.value)}
          detail={detail}
          run={run}
        />
      )}
      {tab === 'theme' && <ThemeTab detail={detail} run={run} />}
      {tab === 'factions' && <FactionsTab detail={detail} run={run} />}
      {tab === 'comms' && <CommsTab detail={detail} run={run} />}
      {tab === 'checks' && <ChecksTab detail={detail} run={run} onDeleted={onBack} />}
    </div>
  );
}

type Run = (path: string, method: string, body?: unknown, done?: string) => Promise<boolean>;

function GeneralTab({ detail, run }: { detail: Detail; run: Run }) {
  const s = detail.season;
  const playDays = daysBetween(s.startsAt, s.playEndsAt);
  const transition = s.playEndsAt ? daysBetween(s.playEndsAt, s.endsAt) : 7;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {
      name: String(f.get('name')),
      description: String(f.get('description')),
      teaser: String(f.get('teaser')),
    };
    if (!s.locked) {
      body.number = Number(f.get('number'));
      body.startsAt = new Date(String(f.get('startsAt'))).toISOString();
      body.playDays = f.get('openEnded') ? null : Number(f.get('playDays'));
      body.transitionDays = Number(f.get('transition'));
      body.requiresBetaReset = !!f.get('betaReset');
    }
    void run('', 'PATCH', body);
  };
  const local = new Date(
    new Date(s.startsAt).getTime() - new Date(s.startsAt).getTimezoneOffset() * 60_000,
  )
    .toISOString()
    .slice(0, 16);
  return (
    <section className="panel">
      <form className="planner-form" onSubmit={submit} key={s.startsAt + s.name}>
        <label className="wide">
          Nom
          <input name="name" defaultValue={s.name} required maxLength={60} />
        </label>
        <label>
          Numéro
          <input name="number" type="number" min={0} defaultValue={s.number} disabled={s.locked} />
        </label>
        <label>
          Début (heure de Paris)
          <input name="startsAt" type="datetime-local" defaultValue={local} disabled={s.locked} />
        </label>
        <label>
          Jours de jeu
          <input
            name="playDays"
            type="number"
            min={1}
            defaultValue={playDays ?? 42}
            disabled={s.locked}
          />
        </label>
        <label>
          Jours de transition
          <input
            name="transition"
            type="number"
            min={0}
            defaultValue={transition ?? 7}
            disabled={s.locked}
          />
        </label>
        <label className="check">
          <input
            name="openEnded"
            type="checkbox"
            defaultChecked={!s.playEndsAt}
            disabled={s.locked}
          />
          Sans date de fin
        </label>
        <label className="check">
          <input
            name="betaReset"
            type="checkbox"
            defaultChecked={s.requiresBetaReset}
            disabled={s.locked}
          />
          Attendre la remise à zéro de la bêta avant de démarrer
        </label>
        <p className="muted wide">
          Durée :{' '}
          {playDays
            ? `${playDays} jours de jeu (${Math.round((playDays / 7) * 10) / 10} semaines)`
            : 'sans fin'}
          {s.extendedDays ? ` · prolongée de ${s.extendedDays} jours` : ''}
          {s.requiresBetaReset &&
            (s.betaResetAt
              ? ` · remise à zéro faite le ${day(s.betaResetAt)}`
              : ' · remise à zéro pas encore faite')}
        </p>
        <label className="wide">
          Description
          <textarea name="description" rows={4} defaultValue={s.description} maxLength={2000} />
        </label>
        <label className="wide">
          Texte du teaser
          <textarea name="teaser" rows={2} defaultValue={s.teaser} maxLength={500} />
        </label>
        <button type="submit" className="btn wide">
          Enregistrer
        </button>
      </form>
    </section>
  );
}

function SetTab({ detail, run }: { detail: Detail; run: Run }) {
  const { set, season: s } = detail;
  const [filter, setFilter] = useState<Rarity | 'all'>('all');
  const [generator, setGenerator] = useState<'best-of' | 'factions' | 'copy'>(
    (s.rules.generator as 'best-of' | 'factions' | 'copy') ?? 'best-of',
  );
  const [rules, setRules] = useState(() =>
    JSON.stringify(
      s.rules.generator === generator
        ? s.rules
        : generator === 'factions'
          ? {
              generator,
              quotas: { nintendo: 60, playstation: 60, xbox: 50, sega: 40, pc: 50, multi: 68 },
            }
          : generator === 'copy'
            ? { generator, from: 'S0' }
            : {
                generator,
                eras: [
                  { label: 'avant 1990', from: null, to: 1989, count: 30 },
                  { label: 'années 90', from: 1990, to: 1999, count: 70 },
                  { label: 'années 2000', from: 2000, to: 2009, count: 80 },
                  { label: 'années 2010', from: 2010, to: 2019, count: 100 },
                  { label: 'années 2020', from: 2020, to: null, count: 48 },
                ],
                franchiseCap: 2,
              },
      null,
      2,
    ),
  );
  const [addId, setAddId] = useState('');
  const [badRules, setBadRules] = useState(false);
  const total = set.entries.length;
  const target = RARITY_KEYS.reduce((a, r) => a + set.target[r], 0);
  const shown = filter === 'all' ? set.entries : set.entries.filter((e) => e.rarity === filter);
  const generate = () => {
    let body: unknown;
    try {
      body = JSON.parse(rules);
      setBadRules(false);
    } catch {
      return setBadRules(true);
    }
    if (window.confirm('Remplacer tout le set par le résultat du générateur ?')) {
      void run('/set/generate', 'POST', body, 'Set généré.');
    }
  };
  return (
    <>
      <section className="panel">
        <h3>Répartition</h3>
        <p className={set.issues.length ? 'error' : 'muted'}>
          {total} cartes sur {target}
          {set.issues.length ? ` · ${set.issues.join(' · ')}` : ' · conforme'}
        </p>
        <ul className="planner-rarity" aria-label="Cartes par rareté">
          {[...RARITY_KEYS].reverse().map((r) => (
            <li key={r} data-rarity={r}>
              <span className="px-label">{RARITIES[r].label}</span>
              <strong>
                {set.counts[r] ?? 0}/{set.target[r]}
              </strong>
            </li>
          ))}
        </ul>
      </section>
      {!s.locked && (
        <section className="panel">
          <h3>Générateur automatique</h3>
          <p className="muted">
            À partir des jeux connus de la série en cours. Best-of : quotas par époque et plafond
            par franchise. Factions : quotas par constructeur (famille de plateformes), le reste en
            multiplateforme. Copie : le set d’une autre saison (S1 reprend celui de S0).
          </p>
          <div className="planner-generators" role="radiogroup" aria-label="Générateur">
            {(['best-of', 'factions', 'copy'] as const).map((g) => (
              <label key={g} className="check">
                <input type="radio" checked={generator === g} onChange={() => setGenerator(g)} />
                {g === 'best-of' ? 'Best-of' : g === 'factions' ? 'Par faction' : 'Copie'}
              </label>
            ))}
          </div>
          <textarea
            className="planner-json"
            rows={8}
            value={rules}
            onChange={(e) => setRules(e.target.value)}
            spellCheck={false}
            aria-label="Critères du générateur"
          />
          {badRules && <p className="error">JSON illisible.</p>}
          <button type="button" className="btn" onClick={generate}>
            Générer le set
          </button>
        </section>
      )}
      <section className="panel">
        <h3>Cartes du set</h3>
        <div className="planner-set-tools">
          <label>
            Rareté
            <select value={filter} onChange={(e) => setFilter(e.target.value as Rarity | 'all')}>
              <option value="all">Toutes</option>
              {[...RARITY_KEYS].reverse().map((r) => (
                <option key={r} value={r}>
                  {RARITIES[r].label}
                </option>
              ))}
            </select>
          </label>
          {!s.locked && (
            <form
              className="planner-add"
              onSubmit={(e) => {
                e.preventDefault();
                if (addId)
                  void run(
                    `/set/${Number(addId)}`,
                    'PUT',
                    { rarity: filter === 'all' ? 'starter' : filter },
                    'Carte ajoutée.',
                  );
              }}
            >
              <label>
                Ajouter la carte n°
                <input
                  value={addId}
                  onChange={(e) => setAddId(e.target.value)}
                  inputMode="numeric"
                  pattern="\d+"
                />
              </label>
              <button type="submit" className="btn btn-small">
                Ajouter
              </button>
            </form>
          )}
        </div>
        <div className="table-scroll">
          <table className="admin-log planner-set">
            <thead>
              <tr>
                <th>N°</th>
                <th>Jeu</th>
                <th>Rareté</th>
                {detail.factions.length > 0 && <th>Camp</th>}
                {!s.locked && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.cardId}>
                  <td>{e.number}</td>
                  <td>
                    {e.name}
                    {e.year && <span className="muted"> · {e.year}</span>}
                  </td>
                  <td>
                    {s.locked ? (
                      RARITIES[e.rarity].label
                    ) : (
                      <select
                        aria-label={`Rareté de ${e.name}`}
                        value={e.rarity}
                        onChange={(ev) =>
                          void run(`/set/${e.cardId}`, 'PUT', { rarity: ev.target.value })
                        }
                      >
                        {[...RARITY_KEYS].reverse().map((r) => (
                          <option key={r} value={r}>
                            {RARITIES[r].label}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  {detail.factions.length > 0 && <td>{e.faction ?? '—'}</td>}
                  {!s.locked && (
                    <td>
                      <button
                        type="button"
                        className="btn-link"
                        aria-label={`Retirer ${e.name}`}
                        onClick={() =>
                          void run(`/set/${e.cardId}`, 'DELETE', undefined, 'Carte retirée.')
                        }
                      >
                        Retirer
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

const SOURCE_LABEL: Record<EconomySource, string> = {
  default: 'Spec',
  global: 'Global',
  season: 'Saison',
};

function EconomyTab({
  detail,
  run,
  filter,
  rewards,
}: {
  detail: Detail;
  run: Run;
  filter: (key: string) => boolean;
  rewards: boolean;
}) {
  const entries = detail.economy.filter((e) => filter(e.key));
  const listed = entries.filter((e) => e.key !== 'missions.pool');
  const locked = detail.season.locked;
  return (
    <>
      {rewards && <CardDesignPanel detail={detail} run={run} />}
      {entries.some((e) => e.key === 'missions.pool') && (
        <MissionPoolPanel
          entry={entries.find((e) => e.key === 'missions.pool')!}
          run={run}
          locked={locked}
        />
      )}
      <section className="panel">
        <h3>Réglages de la saison</h3>
        <p className="muted">
          Valeur de la saison, sinon la valeur globale ou celle de la spec. Copiés de la saison
          précédente à la création. Tout changement remet la simulation et les validations à
          refaire.
        </p>
        <ul className="planner-economy">
          {listed.map((e) => (
            <EconomyRow key={e.key + JSON.stringify(e.value)} entry={e} run={run} locked={locked} />
          ))}
        </ul>
      </section>
    </>
  );
}

/**
 * Missions de la saison : une ligne par mission (jour et semaine), avec son poids. 0 la retire ;
 * 3 la fait sortir environ trois fois plus souvent qu'une mission de poids 1.
 */
function MissionPoolPanel({
  entry,
  run,
  locked,
}: {
  entry: EconomyEntry;
  run: Run;
  locked: boolean;
}) {
  const initial = new Map((entry.value as MissionWeight[]).map((m) => [m.code, m.weight]));
  const [weights, setWeights] = useState(initial);
  const changed = MISSIONS.some((m) => (weights.get(m.code) ?? 0) !== (initial.get(m.code) ?? 0));
  const rows = MISSIONS.filter((m) => m.period !== 'discovery');
  return (
    <section className="panel" data-testid="mission-pool">
      <h3>Missions proposées</h3>
      <p className="muted">
        Poids de chaque mission dans le tirage du jour et de la semaine. 0 = jamais proposée. Les
        missions d’un lot pas encore ouvert ne sont pas tirées.
      </p>
      <div className="table-scroll">
        <table className="admin-log planner-missions">
          <thead>
            <tr>
              <th>Mission</th>
              <th>Période</th>
              <th>Poids</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.code}>
                <td>
                  {m.label}
                  {m.requires && <span className="px-label muted"> · {m.requires}</span>}
                </td>
                <td>{m.period === 'day' ? 'Jour' : 'Semaine'}</td>
                <td>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    aria-label={`Poids de « ${m.label} »`}
                    value={weights.get(m.code) ?? 0}
                    disabled={locked}
                    onChange={(e) =>
                      setWeights(new Map(weights).set(m.code, Number(e.target.value) || 0))
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!locked && (
        <div className="planner-row-actions">
          <button
            type="button"
            className="btn btn-small"
            disabled={!changed}
            onClick={() =>
              void run(
                '/economy/missions.pool',
                'PUT',
                {
                  value: rows
                    .filter((m) => (weights.get(m.code) ?? 0) > 0)
                    .map((m) => ({ code: m.code, weight: weights.get(m.code)! })),
                },
                'Missions enregistrées.',
              )
            }
          >
            Enregistrer les missions
          </button>
          {entry.source === 'season' && (
            <button
              type="button"
              className="btn-link"
              onClick={() => void run('/economy/missions.pool', 'PUT', { value: null })}
            >
              Revenir à la liste globale
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Quêtes de saison (retours D4) : chaîne par semaine, en tableau, éditable en JSON, export et
 * import d'un fichier. Corrigeable même saison lancée (les quêtes réclamées restent acquises).
 */
function QuestsPanel({ detail, run }: { detail: Detail; run: Run }) {
  const entry = detail.economy.find((e) => e.key === 'quests.season');
  const initial = JSON.stringify(entry?.value ?? [], null, 2);
  const [text, setText] = useState(initial);
  const parsed = useMemo(() => {
    try {
      const r = seasonQuestsSchema.safeParse(JSON.parse(text));
      return r.success
        ? { ok: true as const, list: r.data }
        : {
            ok: false as const,
            error: r.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`).join(' ; '),
          };
    } catch {
      return { ok: false as const, error: 'JSON illisible.' };
    }
  }, [text]);
  const list: SeasonQuest[] = parsed.ok ? parsed.list : [];
  const sum = seasonQuestsSummary(list);
  const exportFile = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `quetes-${detail.season.code}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    try {
      const data = JSON.parse(raw) as unknown;
      // Fichier d'export de saison accepté aussi : on y prend `economy["quests.season"]`.
      const quests =
        data && typeof data === 'object' && !Array.isArray(data) && 'economy' in data
          ? (data as { economy: Record<string, unknown> }).economy['quests.season']
          : data;
      setText(JSON.stringify(quests ?? [], null, 2));
    } catch {
      setText(raw);
    }
  };
  return (
    <section className="panel" data-testid="season-quests">
      <h3>Quêtes de saison</h3>
      <p className="muted">
        Débloquées chaque semaine (semaine 1 = lancement), progression comptée depuis le début de la
        saison, récompense réclamée une fois : XP de passe et jetons. {sum.count} quêtes,{' '}
        {sum.passXp} XP et {sum.tokens} jetons en tout ;{' '}
        {sum.weeks.map((w) => `S${w.week} : ${w.n}`).join(', ') || 'aucune semaine'}.
        {entry && (
          <span className={`px-label source-${entry.source}`}> {SOURCE_LABEL[entry.source]}</span>
        )}
      </p>
      <div className="table-scroll">
        <table className="admin-log">
          <thead>
            <tr>
              <th>Sem.</th>
              <th>Quête</th>
              <th>Mesure</th>
              <th>Objectif</th>
              <th>XP passe</th>
              <th>Jetons</th>
            </tr>
          </thead>
          <tbody>
            {list.map((q) => (
              <tr key={q.code}>
                <td>{q.week}</td>
                <td>
                  {q.label} <code className="muted">{q.code}</code>
                </td>
                <td>
                  {SEASON_QUEST_METRIC_LABELS[q.metric]}
                  {q.family ? ` (${q.family})` : ''}
                  {q.from !== undefined ? ` (${q.from}-${q.to})` : ''}
                </td>
                <td>{q.target}</td>
                <td>{q.passXp}</td>
                <td>{q.tokens}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>Modifier en JSON</summary>
        <p className="muted small">
          Mesures : {Object.keys(SEASON_QUEST_METRIC_LABELS).join(', ')}. <code>own_years</code> et{' '}
          <code>duel_wins_years</code> demandent <code>from</code> et <code>to</code> (années),{' '}
          <code>own_family</code> une <code>family</code>.
        </p>
        <textarea
          value={text}
          rows={16}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          aria-label="Quêtes de saison (JSON)"
          aria-invalid={!parsed.ok}
          data-testid="season-quests-json"
        />
      </details>
      {!parsed.ok && <p className="error">{parsed.error}</p>}
      <div className="planner-row-actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={!parsed.ok || text === initial}
          onClick={() =>
            void run('/economy/quests.season', 'PUT', { value: list }, 'Quêtes enregistrées.')
          }
          data-testid="season-quests-save"
        >
          Enregistrer les quêtes
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={exportFile}>
          Exporter (JSON)
        </button>
        <label className="btn btn-ghost btn-small">
          Importer (JSON)
          <input
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => void importFile(e.target.files?.[0])}
            data-testid="season-quests-import"
          />
        </label>
        {entry?.source === 'season' && (
          <button
            type="button"
            className="btn-link"
            onClick={() => void run('/economy/quests.season', 'PUT', { value: null })}
          >
            Revenir à la chaîne globale
          </button>
        )}
      </div>
    </section>
  );
}

function EconomyRow({ entry, run, locked }: { entry: EconomyEntry; run: Run; locked: boolean }) {
  const initial = JSON.stringify(entry.value, null, typeof entry.value === 'object' ? 2 : 0);
  const [text, setText] = useState(initial);
  const [bad, setBad] = useState(false);
  const save = () => {
    try {
      const value = JSON.parse(text);
      setBad(false);
      void run(`/economy/${entry.key}`, 'PUT', { value });
    } catch {
      setBad(true);
    }
  };
  return (
    <li className="planner-economy-row">
      <div className="planner-economy-head">
        <code>{entry.key}</code>
        <span className={`px-label source-${entry.source}`}>{SOURCE_LABEL[entry.source]}</span>
      </div>
      <textarea
        value={text}
        rows={Math.min(12, text.split('\n').length)}
        onChange={(e) => setText(e.target.value)}
        disabled={locked}
        spellCheck={false}
        aria-label={entry.key}
        aria-invalid={bad}
      />
      {!locked && (
        <div className="planner-row-actions">
          <button
            type="button"
            className="btn btn-small"
            disabled={text === initial}
            onClick={save}
          >
            Enregistrer
          </button>
          {entry.source === 'season' && (
            <button
              type="button"
              className="btn-link"
              onClick={() => void run(`/economy/${entry.key}`, 'PUT', { value: null })}
            >
              Revenir à la valeur globale
            </button>
          )}
          {bad && <span className="error">JSON illisible.</span>}
        </div>
      )}
    </li>
  );
}

function CardDesignPanel({ detail, run }: { detail: Detail; run: Run }) {
  const s = detail.season;
  const [design, setDesign] = useState<CardDesign>(
    s.cardDesign ?? {
      line1: 'PIONNIER',
      line2: s.name.toUpperCase().slice(0, 30),
      terminal: 'PLAYER_1 READY',
      accent: '#39ff6a',
    },
  );
  const field = (k: keyof CardDesign, label: string, max: number) => (
    <label>
      {label}
      <input
        value={design[k]}
        maxLength={max}
        type={k === 'accent' ? 'color' : 'text'}
        onChange={(e) => setDesign({ ...design, [k]: e.target.value })}
      />
    </label>
  );
  return (
    <section className="panel planner-card-design">
      <h3>Carte de saison</h3>
      <p className="muted">
        Donnée aux participants (20 packs de saison et palier 5), numérotée, liée, jamais
        fabricable. Clic sur la carte pour voir le dos.
      </p>
      <div className="planner-card-grid">
        <SeasonEventCard
          season={{ code: s.code, number: s.number, theme: s.themeSlug }}
          participant={7}
          width={200}
          design={design}
        />
        <div className="planner-form">
          {field('line1', 'Titre, ligne 1', 30)}
          {field('line2', 'Titre, ligne 2', 30)}
          {field('terminal', 'Ligne du terminal', 40)}
          {field('accent', 'Accent', 7)}
          <button
            type="button"
            className="btn wide"
            onClick={() =>
              void run('', 'PATCH', { cardDesign: design }, 'Carte de saison enregistrée.')
            }
          >
            Enregistrer la carte
          </button>
        </div>
      </div>
    </section>
  );
}

function ThemeTab({ detail, run }: { detail: Detail; run: Run }) {
  const s = detail.season;
  const t = detail.theme;
  const [slug, setSlug] = useState(t?.slug ?? s.themeSlug);
  const [name, setName] = useState(t?.name ?? s.name);
  const [vars, setVars] = useState<ThemeVars>(t?.vars ?? {});
  const issues = themeContrastIssues(vars);
  const preview = Object.fromEntries(
    THEME_TOKENS.map((k) => [`--${k}`, vars[k] ?? PIXPEDIA_TOKENS[k]]),
  ) as CSSProperties;
  const builtIn = !!t?.builtIn && t.slug === slug;
  return (
    <>
      <section className="panel">
        <h3>Thème d’interface</h3>
        <p className="muted">
          Activé pour tous pendant la saison, gardé pour toujours par les participants. Il ne change
          jamais les cartes ni l’ouverture des packs. Contraste AA (4,5:1) contrôlé avant
          d’enregistrer.
          {builtIn &&
            ' Ce thème est livré avec l’appli (fichier CSS) : ses couleurs ne se changent pas ici.'}
        </p>
        <div className="planner-form">
          <label>
            Identifiant
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              pattern="[a-z0-9-]{1,40}"
            />
          </label>
          <label>
            Nom
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          </label>
          {!builtIn &&
            THEME_TOKENS.map((k) => (
              <label key={k}>
                --{k}
                <input
                  type="color"
                  value={vars[k] ?? PIXPEDIA_TOKENS[k]}
                  onChange={(e) => setVars({ ...vars, [k]: e.target.value })}
                />
              </label>
            ))}
        </div>
        {issues.length > 0 && <p className="error">Contraste insuffisant : {issues.join(' · ')}</p>}
        <button
          type="button"
          className="btn"
          disabled={issues.length > 0}
          onClick={() =>
            void run(
              '/theme',
              'PUT',
              { slug, name, vars: builtIn ? {} : vars },
              'Thème enregistré.',
            )
          }
        >
          Enregistrer le thème
        </button>
      </section>
      <section className="panel">
        <h3>Aperçu</h3>
        <div
          className="theme-preview"
          style={preview}
          data-ui-theme={builtIn ? slug : undefined}
          data-testid="theme-preview"
        >
          <div className="theme-preview-bar">
            <span className="px-label">PIXPEDIA</span>
            <span className="px-label">Accueil · Classeur · Saison</span>
          </div>
          <div className="theme-preview-body">
            <h4>{name}</h4>
            <p>Texte courant sur le fond de l’interface.</p>
            <p className="muted">Texte secondaire.</p>
            <button type="button" className="btn btn-small" tabIndex={-1}>
              Ouvrir un pack
            </button>
          </div>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => void run('/preview-validated', 'POST', undefined, 'Aperçu validé.')}
        >
          {s.previewValidatedAt
            ? `Aperçu validé le ${day(s.previewValidatedAt)} · revalider`
            : 'Valider la carte et le thème en aperçu'}
        </button>
      </section>
      <section className="panel">
        <h3>Bêta</h3>
        <p className="muted">
          {s.betaOpenedAt
            ? `Ouverte en bêta depuis le ${day(s.betaOpenedAt)}. Les testeurs la jouent sur beta.pixpedia.fr, avec une progression à part.`
            : 'Jouable tout de suite sur beta.pixpedia.fr (après la synchro de la nuit), sans changer sa date sur le jeu.'}
        </p>
        <button
          type="button"
          className="btn"
          data-testid="season-beta"
          onClick={() =>
            void run(
              '/beta',
              'PUT',
              { open: !s.betaOpenedAt },
              s.betaOpenedAt ? 'Saison retirée de la bêta.' : 'Saison ouverte en bêta.',
            )
          }
        >
          {s.betaOpenedAt ? 'Retirer de la bêta' : 'Ouvrir en bêta'}
        </button>
      </section>
    </>
  );
}

function FactionsTab({ detail, run }: { detail: Detail; run: Run }) {
  const [rows, setRows] = useState(detail.factions);
  const [fronts, setFronts] = useState(
    detail.fronts.map((f) => ({ week: f.week, faction: f.factionSlug })),
  );
  const locked = detail.season.locked;
  const weeks = Math.max(
    1,
    Math.ceil((daysBetween(detail.season.startsAt, detail.season.playEndsAt) ?? 42) / 7),
  );
  const preset = () =>
    setRows([
      { slug: 'nintendo', name: 'Nintendo', color: '#e60012', emblem: 'champignon' },
      { slug: 'playstation', name: 'PlayStation', color: '#0070d1', emblem: 'manette' },
      { slug: 'xbox', name: 'Xbox', color: '#107c10', emblem: 'sphère' },
      { slug: 'sega', name: 'Sega', color: '#1b3f8b', emblem: 'anneau' },
      { slug: 'pc', name: 'PC', color: '#9b5de5', emblem: 'clavier' },
    ]);
  return (
    <>
      <section className="panel">
        <h3>Factions</h3>
        <p className="muted">
          Facultatif. Chaque joueur choisit son camp une fois, verrouillé jusqu’à la fin. Mêmes
          taux, packs et passe pour tous. Points : réglage <code>factions.points</code> ; camp
          gagnant (meilleure moyenne par joueur actif) : <code>factions.winnerRewards</code>, versé
          à la fin de la saison (onglet Récompenses). Le thème prend la couleur du camp de chaque
          joueur, éclaircie si besoin pour rester lisible.
        </p>
        <ul className="planner-factions">
          {rows.map((f, i) => (
            <li key={i}>
              <input
                aria-label="Identifiant"
                value={f.slug}
                disabled={locked}
                onChange={(e) =>
                  setRows(rows.map((r, j) => (j === i ? { ...r, slug: e.target.value } : r)))
                }
              />
              <input
                aria-label="Nom"
                value={f.name}
                disabled={locked}
                onChange={(e) =>
                  setRows(rows.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))
                }
              />
              <input
                aria-label="Couleur"
                type="color"
                value={f.color}
                disabled={locked}
                onChange={(e) =>
                  setRows(rows.map((r, j) => (j === i ? { ...r, color: e.target.value } : r)))
                }
              />
              <input
                aria-label="Emblème"
                value={f.emblem}
                disabled={locked}
                onChange={(e) =>
                  setRows(rows.map((r, j) => (j === i ? { ...r, emblem: e.target.value } : r)))
                }
              />
              {!locked && (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setRows(rows.filter((_, j) => j !== i))}
                >
                  Retirer
                </button>
              )}
            </li>
          ))}
        </ul>
        {!locked && (
          <div className="planner-row-actions">
            <button
              type="button"
              className="btn-link"
              onClick={() =>
                setRows([...rows, { slug: '', name: '', color: '#888888', emblem: '' }])
              }
            >
              + Faction
            </button>
            {!rows.length && (
              <button type="button" className="btn-link" onClick={preset}>
                CONSOLE WARS (5 constructeurs)
              </button>
            )}
            <button
              type="button"
              className="btn btn-small"
              onClick={() => void run('/factions', 'PUT', rows, 'Factions enregistrées.')}
            >
              Enregistrer les factions
            </button>
          </div>
        )}
      </section>
      {detail.factions.length > 0 && (
        <section className="panel">
          <h3>Fronts de la semaine</h3>
          <p className="muted">
            Une faction mise en avant : ses points comptent double cette semaine-là.
          </p>
          <ul className="planner-fronts">
            {Array.from({ length: weeks }, (_, i) => i + 1).map((w) => (
              <li key={w}>
                <span className="px-label">Semaine {w}</span>
                <select
                  aria-label={`Front de la semaine ${w}`}
                  value={fronts.find((f) => f.week === w)?.faction ?? ''}
                  onChange={(e) =>
                    setFronts([
                      ...fronts.filter((f) => f.week !== w),
                      ...(e.target.value ? [{ week: w, faction: e.target.value }] : []),
                    ])
                  }
                >
                  <option value="">—</option>
                  {detail.factions.map((f) => (
                    <option key={f.slug} value={f.slug}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => void run('/fronts', 'PUT', fronts, 'Fronts enregistrés.')}
          >
            Enregistrer les fronts
          </button>
        </section>
      )}
    </>
  );
}

function CommsTab({ detail, run }: { detail: Detail; run: Run }) {
  return (
    <section className="panel">
      <h3>Annonces programmées</h3>
      <p className="muted">
        Envoyées toutes seules à la date prévue (salon Discord des annonces, une fois le webhook
        configuré), si la saison est au moins prête.
      </p>
      <ul className="planner-comms">
        {detail.announcements.map((a) => (
          <li key={a.kind}>
            <form
              className="planner-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(
                  `/announcements/${a.kind}`,
                  'PUT',
                  {
                    title: String(f.get('title')),
                    body: String(f.get('body')),
                    scheduledAt: new Date(String(f.get('at'))).toISOString(),
                  },
                  'Annonce enregistrée.',
                );
              }}
            >
              <h4 className="wide">
                {ANNOUNCEMENT_LABELS[a.kind]}
                <span className="px-label muted">
                  {' '}
                  · {a.sentAt ? `envoyée le ${day(a.sentAt)}` : a.saved ? 'rédigée' : 'à rédiger'}
                </span>
              </h4>
              <label className="wide">
                Titre
                <input name="title" defaultValue={a.title} required maxLength={120} />
              </label>
              <label>
                Date
                <input
                  name="at"
                  type="datetime-local"
                  defaultValue={new Date(
                    new Date(a.scheduledAt).getTime() -
                      new Date(a.scheduledAt).getTimezoneOffset() * 60_000,
                  )
                    .toISOString()
                    .slice(0, 16)}
                />
              </label>
              <label className="wide">
                Texte
                <textarea name="body" rows={3} defaultValue={a.body} required maxLength={2000} />
              </label>
              <button type="submit" className="btn btn-small">
                Enregistrer
              </button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChecksTab({
  detail,
  run,
  onDeleted,
}: {
  detail: Detail;
  run: Run;
  onDeleted: () => void;
}) {
  const s = detail.season;
  const ready = detail.checklist.every((c) => c.ok);
  const [busy, setBusy] = useState(false);
  const simulate = async () => {
    setBusy(true);
    await run('/simulate', 'POST', undefined, 'Simulation terminée.');
    setBusy(false);
  };
  const download = async () => {
    const data = await api<SeasonExport>(`/admin/seasons/${s.code}/export`);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `saison-${s.code}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <section className="panel">
        <h3>Liste de contrôle</h3>
        <ul className="planner-checks" data-testid="planner-checks">
          {detail.checklist.map((c) => (
            <li key={c.key} data-ok={c.ok}>
              <span aria-hidden="true">{c.ok ? '☑' : '☐'}</span>
              <span>
                <strong>{CHECK_LABELS[c.key]}</strong>
                <span className="muted"> · {c.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        {!s.locked && (
          <div className="planner-row-actions">
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => void simulate()}
            >
              {busy ? 'Simulation…' : 'Lancer la simulation'}
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() =>
                void run('/approve', 'POST', { approve: true }, 'Validation enregistrée.')
              }
            >
              Valider la saison
            </button>
            <button
              type="button"
              className="btn-link"
              onClick={() =>
                void run('/approve', 'POST', { approve: false }, 'Validation retirée.')
              }
            >
              Retirer ma validation
            </button>
          </div>
        )}
        {detail.approvals.length > 0 && (
          <p className="muted">
            Validée par {detail.approvals.map((a) => a.username).join(' et ')}.
          </p>
        )}
      </section>
      <section className="panel">
        <h3>Statut</h3>
        <p className="muted">
          Prête : liste entièrement cochée. Programmée : le jeu la lance seul à sa date
          {s.requiresBetaReset ? ', une fois la remise à zéro de la bêta faite' : ''}.
        </p>
        {!s.locked && (
          <div className="planner-row-actions">
            {s.status === 'draft' && (
              <button
                type="button"
                className="btn"
                disabled={!ready}
                onClick={() => void run('/status', 'POST', { to: 'ready' }, 'Saison prête.')}
              >
                Passer « prête »
              </button>
            )}
            {s.status === 'ready' && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void run('/status', 'POST', { to: 'scheduled' }, 'Saison programmée.')
                }
              >
                Programmer
              </button>
            )}
            {(s.status === 'ready' || s.status === 'scheduled') && (
              <button
                type="button"
                className="btn-link"
                onClick={() =>
                  void run('/status', 'POST', { to: 'draft' }, 'Repassée en brouillon.')
                }
              >
                Repasser en brouillon
              </button>
            )}
            {s.status === 'draft' && (
              <button
                type="button"
                className="btn-link danger"
                onClick={() => {
                  if (!window.confirm(`Supprimer le brouillon ${s.code} ?`)) return;
                  void api(`/admin/seasons/${s.code}`, { method: 'DELETE' }).then(
                    onDeleted,
                    () => undefined,
                  );
                }}
              >
                Supprimer le brouillon
              </button>
            )}
          </div>
        )}
        <button type="button" className="btn-link" onClick={() => void download()}>
          Exporter en JSON
        </button>
      </section>
    </>
  );
}
