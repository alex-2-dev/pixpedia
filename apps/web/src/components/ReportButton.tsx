import { useEffect, useRef, useState } from 'react';
import { REPORT_REASONS, REPORT_REASON_LABELS } from '@pixpedia/shared';
import { ApiError, api, errorMessage } from '../api';
import { useSession } from '../session';

type Reason = (typeof REPORT_REASONS)[number];

/**
 * « Signaler » (spec §4.4) : contenu inapproprié, jaquette, information fausse. Un signalement
 * par joueur et par jeu ; au 3e signalement de joueurs différents, le jeu est retiré du tirage
 * en attendant qu'un modérateur tranche.
 */
export function ReportButton({ gameId, name }: { gameId: number; name: string }) {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<Reason>('sexual');
  const [comment, setComment] = useState('');
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!me) return null;
  if (done) {
    return (
      <p className="muted small" role="status" data-testid="report-done">
        {done}
      </p>
    );
  }

  const send = async () => {
    setPending(true);
    setError(null);
    try {
      await api(`/games/${gameId}/report`, {
        method: 'POST',
        body: { reason, comment: comment.trim() || undefined },
      });
      setOpen(false);
      setDone('Merci, ton signalement a été envoyé aux modérateurs.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setOpen(false);
        setDone('Tu as déjà signalé ce jeu : les modérateurs vont le regarder.');
      } else setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <button type="button" className="btn-link" onClick={() => setOpen(true)} data-testid="report">
        Signaler ce jeu
      </button>
      {open && (
        <div className="dialog-backdrop" onClick={() => setOpen(false)}>
          <form
            className="panel dialog form"
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <h2 id="report-title">Signaler {name}</h2>
            <fieldset className="report-reasons">
              <legend className="px-label muted">Motif</legend>
              {REPORT_REASONS.map((r, i) => (
                <label key={r} className="check">
                  <input
                    ref={i === 0 ? first : undefined}
                    type="radio"
                    name="reason"
                    value={r}
                    checked={reason === r}
                    onChange={() => setReason(r)}
                  />
                  {REPORT_REASON_LABELS[r]}
                </label>
              ))}
            </fieldset>
            <label>
              Précisions (facultatif)
              <textarea
                maxLength={500}
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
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
          </form>
        </div>
      )}
    </>
  );
}
