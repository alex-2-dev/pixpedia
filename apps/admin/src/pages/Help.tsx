import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { useSession } from '../session';
import { Pix } from '@web/pix/Pix';

interface Article {
  slug: string;
  title: string;
  questions: string[];
  keywords: string[];
  pages: string[];
  body: string;
  active: boolean;
  asked: number;
  up: number;
  down: number;
}
interface HelpData {
  articles: Article[];
  top: { query: string; n: number; slug: string | null }[];
  totals: { asked: number; unanswered: number; up: number; down: number };
}

const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
const rate = (up: number, down: number) =>
  up + down ? `${Math.round((up / (up + down)) * 100)} % 👍` : '—';

/** Une fiche : édition (titre, questions, mots-clés, pages, réponse), active ou non. */
function ArticleEditor({ a, onSaved }: { a: Article; onSaved: () => void }) {
  const { can } = useSession();
  const [form, setForm] = useState({
    title: a.title,
    questions: a.questions.join('\n'),
    keywords: a.keywords.join('\n'),
    pages: a.pages.join('\n'),
    body: a.body,
    active: a.active,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    try {
      await api(`/admin/help/${a.slug}`, {
        method: 'PUT',
        body: {
          title: form.title,
          questions: lines(form.questions),
          keywords: lines(form.keywords),
          pages: lines(form.pages),
          body: form.body,
          active: form.active,
        },
      });
      setMsg('Fiche enregistrée.');
      onSaved();
    } catch (err) {
      setMsg(errorMessage(err));
    }
  };
  const field = (key: 'questions' | 'keywords' | 'pages', label: string) => (
    <label>
      {label} (une par ligne)
      <textarea
        rows={3}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <div className="admin-form" data-testid={`help-edit-${a.slug}`}>
      <label>
        Titre
        <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
      </label>
      {field('questions', 'Questions types')}
      {field('keywords', 'Mots-clés et synonymes')}
      {field('pages', 'Pages (ex. /combat/deck)')}
      <label>
        Réponse (paragraphes séparés par une ligne vide, listes « - », **gras**)
        <textarea
          rows={8}
          value={form.body}
          onChange={(e) => setForm({ ...form, body: e.target.value })}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={form.active}
          onChange={(e) => setForm({ ...form, active: e.target.checked })}
        />
        Active
      </label>
      {can('beta.write') && (
        <button type="button" className="btn btn-small" onClick={() => void save()}>
          Enregistrer
        </button>
      )}
      {msg && <p className="notice">{msg}</p>}
    </div>
  );
}

/**
 * Dashboard → Aide (« Demande à Pix », 25/10) : fiches éditables (amorcées depuis docs/aide,
 * jamais écrasées ensuite), questions fréquentes, taux de 👍 par fiche.
 */
export function HelpPage() {
  const [data, setData] = useState<HelpData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    api<HelpData>('/admin/help').then(setData, (err) => setError(errorMessage(err)));
  }, []);
  useEffect(load, [load]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Chargement…</p>;
  const { totals } = data;
  return (
    <section className="admin admin-page" data-testid="admin-help">
      <h1 className="admin-help-title">
        <Pix mood="thinking" size={3} still /> Aide · Demande à Pix
      </h1>
      <p className="muted">
        {totals.asked} questions ces 30 derniers jours, {totals.unanswered} sans réponse,{' '}
        {rate(totals.up, totals.down)}. Les questions sans réponse sont dans Bêta → Questions sans
        réponse.
      </p>
      <h2>Fiches</h2>
      <div className="table-scroll">
        <table className="admin-log">
          <thead>
            <tr>
              <th>Fiche</th>
              <th>Pages</th>
              <th>Proposée</th>
              <th>Avis</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.articles.map((a) => (
              <tr key={a.slug} className={a.active ? '' : 'muted'}>
                <td>
                  {a.title} <code className="muted">{a.slug}</code>
                  {open === a.slug && (
                    <ArticleEditor
                      a={a}
                      onSaved={() => {
                        setOpen(null);
                        load();
                      }}
                    />
                  )}
                </td>
                <td>{a.pages.join(', ')}</td>
                <td>{a.asked}</td>
                <td>{rate(a.up, a.down)}</td>
                <td>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => setOpen(open === a.slug ? null : a.slug)}
                  >
                    {open === a.slug ? 'Fermer' : 'Modifier'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>Questions fréquentes</h2>
      <ol>
        {data.top.map((q) => (
          <li key={q.query}>
            « {q.query} » × {q.n}{' '}
            <span className="muted">{q.slug ? `→ ${q.slug}` : '(sans réponse)'}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Bêta → Questions sans réponse : à transformer en fiches ou en questions types. */
export function HelpUnanswered() {
  const [rows, setRows] = useState<
    { query: string; n: number; last: string; pages: string[] | null }[] | null
  >(null);
  useEffect(() => {
    api<{ questions: NonNullable<typeof rows> }>('/admin/beta/help-unanswered').then(
      (r) => setRows(r.questions),
      () => setRows([]),
    );
  }, []);
  if (!rows) return <p className="muted">Chargement…</p>;
  if (!rows.length) return <p className="muted">Aucune question sans réponse. Bravo Pix !</p>;
  return (
    <div className="table-scroll" data-testid="help-unanswered">
      <table className="admin-log">
        <thead>
          <tr>
            <th>Question</th>
            <th>Fois</th>
            <th>Pages</th>
            <th>Dernière</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.query}>
              <td>{r.query}</td>
              <td>{r.n}</td>
              <td>{r.pages?.join(', ')}</td>
              <td>{new Date(r.last).toLocaleString('fr-FR')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
