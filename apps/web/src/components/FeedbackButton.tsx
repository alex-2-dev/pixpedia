import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FEEDBACK_KINDS, FEEDBACK_KIND_LABELS } from '@pixpedia/shared';
import { api, errorMessage } from '../api';
import { useSession } from '../session';

type Kind = (typeof FEEDBACK_KINDS)[number];

/** « Donner mon avis » (bêta fermée) : bug, idée ou équilibrage, avec la page en cours. */
export function FeedbackButton({ compact }: { compact: boolean }) {
  const { me } = useSession();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('bug');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    area.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!me) return null;
  const send = async () => {
    setPending(true);
    setError(null);
    try {
      await api('/feedback', {
        method: 'POST',
        body: { kind, message: message.trim(), page: location.pathname },
      });
      setSent(true);
      setMessage('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="sb-feedback"
        title="Donner mon avis"
        onClick={() => {
          setSent(false);
          setOpen(true);
        }}
        data-testid="feedback"
      >
        {compact ? '✎' : '✎ Donner mon avis'}
      </button>
      {open && (
        <div className="dialog-backdrop" onClick={() => setOpen(false)}>
          <form
            className="panel dialog form"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <h2 id="feedback-title">Donner mon avis</h2>
            {sent ? (
              <>
                <p role="status">Merci ! Ton avis est arrivé chez nous.</p>
                <button type="button" className="btn" onClick={() => setOpen(false)}>
                  Fermer
                </button>
              </>
            ) : (
              <>
                <label>
                  À propos de
                  <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                    {FEEDBACK_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {FEEDBACK_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Ton message
                  <textarea
                    ref={area}
                    required
                    minLength={3}
                    maxLength={2000}
                    rows={5}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
                <p className="muted small">On joint la page où tu es ({location.pathname}).</p>
                {error && (
                  <p className="error" role="alert">
                    {error}
                  </p>
                )}
                <div className="pack-buttons">
                  <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
                    Annuler
                  </button>
                  <button type="submit" className="btn" disabled={pending}>
                    Envoyer
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
