import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useMyPix } from './useMyPix';
import { useLocation } from 'react-router-dom';
import { api } from '../api';
import { useOAuthProviders } from '../components/community/oauth';
import { Pix } from './Pix';
import { pixQuiet } from './PixDirector';
import { t } from './i18n';
import { usePixPrefs } from './usePixPrefs';

interface Hit {
  slug: string;
  title: string;
  body: string;
}

/** Mise en forme minimale d'une fiche : paragraphes, listes « - », **gras**. */
function renderBody(body: string): ReactNode {
  return body.split(/\n{2,}/).map((block, i) => {
    const lines = block.split('\n');
    const bold = (s: string) =>
      s.split(/\*\*(.+?)\*\*/g).map((part, k) => (k % 2 ? <strong key={k}>{part}</strong> : part));
    if (lines.every((l) => /^\s*-\s+/.test(l))) {
      return (
        <ul key={i}>
          {lines.map((l, k) => (
            <li key={k}>{bold(l.replace(/^\s*-\s+/, ''))}</li>
          ))}
        </ul>
      );
    }
    return <p key={i}>{bold(block)}</p>;
  });
}

/** Ouvre « Donner mon avis » (bouton du menu) pour signaler un bug. */
const openFeedback = () =>
  (document.querySelector('[data-testid="feedback"]') as HTMLButtonElement | null)?.click();

/**
 * « Demande à Pix » (25/10) : bouton flottant en bas à droite (au-dessus des onglets sur
 * mobile), panneau de recherche dans les fiches d'aide, 3 questions utiles pour la page, avis
 * 👍 / 👎. Rien trouvé : « Je ne sais pas encore… » avec signalement et Discord.
 */
export function PixHelp() {
  const { pathname } = useLocation();
  const { prefs } = usePixPrefs();
  const { discordInvite } = useOAuthProviders();
  const [open, setOpen] = useState(false);
  const mine = useMyPix();
  const [q, setQ] = useState('');
  const [context, setContext] = useState<string[]>([]);
  const [result, setResult] = useState<{ queryId: number; hits: Hit[]; q: string } | null>(null);
  const [voted, setVoted] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    void api<{ questions: string[] }>(`/help/context?page=${encodeURIComponent(pathname)}`).then(
      (r) => setContext(r.questions),
      () => setContext([]),
    );
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, pathname]);

  if (prefs.helpButton === false || pixQuiet(pathname)) return null;

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text) return;
    setQ(text);
    setBusy(true);
    setVoted(null);
    try {
      const r = await api<{ queryId: number; hits: Hit[] }>(
        `/help/search?q=${encodeURIComponent(text)}&page=${encodeURIComponent(pathname)}`,
      );
      setResult({ ...r, q: text });
    } catch {
      setResult({ queryId: 0, hits: [], q: text });
    } finally {
      setBusy(false);
    }
  };
  const vote = (helpful: boolean) => {
    if (!result?.queryId) return;
    setVoted(helpful);
    void api('/help/feedback', {
      method: 'POST',
      body: { queryId: result.queryId, helpful },
    }).catch(() => undefined);
  };
  const best = result?.hits[0];

  return (
    <>
      <button
        type="button"
        className="pix-help-fab"
        aria-label={t('pix.help.button')}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        data-testid="pix-help-button"
      >
        <Pix
          mood={open ? 'happy' : 'neutral'}
          size={3}
          outfit={mine.outfit}
          clanColor={mine.clanColor}
        />
      </button>
      {open && (
        <div
          className="pix-help panel"
          role="dialog"
          aria-label={t('pix.help.title')}
          data-testid="pix-help"
        >
          <header className="pix-help__head">
            <Pix
              mood={busy ? 'thinking' : best ? 'happy' : result ? 'sad' : 'wink'}
              size={3}
              outfit={mine.outfit}
              clanColor={mine.clanColor}
            />
            <h2>{t('pix.help.title')}</h2>
            <button
              type="button"
              className="btn-link"
              onClick={() => setOpen(false)}
              aria-label={t('pix.close')}
            >
              ✕
            </button>
          </header>
          <form
            className="pix-help__form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void ask(q);
            }}
          >
            <input
              ref={input}
              type="search"
              value={q}
              maxLength={200}
              placeholder={t('pix.help.placeholder')}
              onChange={(e) => setQ(e.target.value)}
              aria-label={t('pix.help.placeholder')}
              data-testid="pix-help-input"
            />
            <button type="submit" className="btn btn-small" disabled={busy || !q.trim()}>
              OK
            </button>
          </form>

          {!result && context.length > 0 && (
            <div className="pix-help__context">
              <p className="px-label muted">{t('pix.help.context')}</p>
              {context.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="pix-help__suggest"
                  onClick={() => void ask(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          )}

          {result && best && (
            <article className="pix-help__answer" data-testid="pix-help-answer">
              <h3>{best.title}</h3>
              {renderBody(best.body)}
              {result.hits.length > 1 && (
                <p className="small muted">
                  Voir aussi :{' '}
                  {result.hits.slice(1).map((h, i) => (
                    <span key={h.slug}>
                      {i > 0 && ' · '}
                      <button type="button" className="btn-link" onClick={() => void ask(h.title)}>
                        {h.title}
                      </button>
                    </span>
                  ))}
                </p>
              )}
              <div className="pix-help__vote">
                {voted === null ? (
                  <>
                    <span className="small">{t('pix.help.useful')}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => vote(true)}
                      aria-label="Oui, ça m’a aidé"
                      data-testid="pix-help-up"
                    >
                      👍
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => vote(false)}
                      aria-label="Non"
                      data-testid="pix-help-down"
                    >
                      👎
                    </button>
                  </>
                ) : (
                  <span className="small success">{t('pix.help.thanks')}</span>
                )}
              </div>
            </article>
          )}

          {result && !best && (
            <div className="pix-help__unknown" data-testid="pix-help-unknown">
              <p>{t('pix.help.unknown')}</p>
              <div className="pix-help__vote">
                <button type="button" className="btn btn-small" onClick={openFeedback}>
                  {t('pix.help.bug')}
                </button>
                {discordInvite && (
                  <a
                    className="btn btn-ghost btn-small"
                    href={discordInvite}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('pix.help.discord')}
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
