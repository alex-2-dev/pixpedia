import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, errorMessage, setReauthHandler } from '../api';
import { CodeField } from '../pages/Login';

/**
 * Fenêtres du dashboard : confirmation avec récapitulatif (et nom de la cible à recopier pour
 * les actions irréversibles), et code de double authentification pour les actions sensibles.
 */
interface ConfirmOptions {
  title: string;
  /** Récapitulatif de ce qui va se passer. */
  summary: ReactNode;
  /** Action irréversible : il faut taper ce texte (nom de la cible) pour confirmer. */
  typeToConfirm?: string;
  confirmLabel?: string;
  danger?: boolean;
}

interface Dialogs {
  confirm: (o: ConfirmOptions) => Promise<boolean>;
}
const DialogsContext = createContext<Dialogs | null>(null);

export function useDialogs(): Dialogs {
  const ctx = useContext(DialogsContext);
  if (!ctx) throw new Error('useDialogs hors de DialogsProvider');
  return ctx;
}

function Modal({
  children,
  onClose,
  label,
}: {
  children: ReactNode;
  onClose: () => void;
  label: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="admin-dialog" aria-label={label} onCancel={onClose}>
      {children}
    </dialog>
  );
}

export function DialogsProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<
    (ConfirmOptions & { resolve: (ok: boolean) => void }) | null
  >(null);
  const [typed, setTyped] = useState('');
  const [reauth, setReauth] = useState<((ok: boolean) => void) | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const confirm = useCallback(
    (o: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setTyped('');
        setPending({ ...o, resolve });
      }),
    [],
  );

  useEffect(() => {
    setReauthHandler(
      () =>
        new Promise<boolean>((resolve) => {
          setCode('');
          setError(null);
          setReauth(() => resolve);
        }),
    );
    return () => setReauthHandler(null);
  }, []);

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };
  const submitReauth = async () => {
    try {
      await api('/admin/auth/reauth', { method: 'POST', body: { code: code.trim() } });
      reauth?.(true);
      setReauth(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <DialogsContext.Provider value={{ confirm }}>
      {children}
      {pending && (
        <Modal label={pending.title} onClose={() => close(false)}>
          <form
            method="dialog"
            className="form"
            data-testid="confirm-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              close(true);
            }}
          >
            <h2>{pending.title}</h2>
            <div className="confirm-summary">{pending.summary}</div>
            {pending.typeToConfirm && (
              <label className="field">
                Tape « {pending.typeToConfirm} » pour confirmer
                <input
                  className="input"
                  autoFocus
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  data-testid="confirm-type"
                />
              </label>
            )}
            <div className="row-actions">
              <button type="button" className="btn btn-ghost" onClick={() => close(false)}>
                Annuler
              </button>
              <button
                type="submit"
                className={`btn${pending.danger ? ' btn-danger' : ''}`}
                disabled={!!pending.typeToConfirm && typed !== pending.typeToConfirm}
                data-testid="confirm-ok"
              >
                {pending.confirmLabel ?? 'Confirmer'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {reauth && (
        <Modal
          label="Code de double authentification"
          onClose={() => {
            reauth(false);
            setReauth(null);
          }}
        >
          <form
            className="form"
            data-testid="reauth-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              void submitReauth();
            }}
          >
            <h2>Action sensible</h2>
            <p>Saisis un nouveau code de ton application (valable 5 minutes).</p>
            {error && <p className="error">{error}</p>}
            <CodeField code={code} setCode={setCode} recovery />
            <div className="row-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  reauth(false);
                  setReauth(null);
                }}
              >
                Annuler
              </button>
              <button type="submit" className="btn">
                Valider
              </button>
            </div>
          </form>
        </Modal>
      )}
    </DialogsContext.Provider>
  );
}
