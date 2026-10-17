import { useEffect, useState } from 'react';
import { useSession } from '../../session';
import { drawShareImage, type ShareCard } from './drawImage';

/** Adresse publique du jeu (même origine que la page). */
const gameUrl = () => new URL(import.meta.env.BASE_URL, window.location.origin).href;

/**
 * « Partager mon tirage » (lot 6, §10.2) : image du tirage générée dans le navigateur. Sur
 * téléphone, menu de partage du système (Instagram, Discord, messages…) ; sinon un aperçu avec
 * « Télécharger ». Rien n'est envoyé au serveur.
 */
export function ShareDraw({
  cards,
  packCount,
  className,
}: {
  cards: readonly ShareCard[];
  packCount: number;
  className?: string;
}) {
  const { me } = useSession();
  const [preview, setPreview] = useState<{ url: string; file: File } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = await drawShareImage({
        cards,
        username: me?.username ?? null,
        packCount,
        url: gameUrl(),
      });
      const file = new File([blob], 'pixpedia-tirage.png', { type: 'image/png' });
      const data = { files: [file], text: `Mon tirage sur Pixpedia ! ${gameUrl()}` };
      if (navigator.canShare?.(data)) {
        try {
          await navigator.share(data);
          return;
        } catch (err) {
          // Partage annulé par le joueur : rien à afficher.
          if (err instanceof DOMException && err.name === 'AbortError') return;
        }
      }
      setPreview({ url: URL.createObjectURL(blob), file });
    } catch {
      setError('Impossible de créer l’image. Réessaie.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={className ?? 'op-btn-ghost'}
        disabled={busy}
        onClick={() => void make()}
        data-testid="share-draw"
      >
        {busy ? 'IMAGE…' : 'PARTAGER MON TIRAGE'}
      </button>
      {error && <p className="error small">{error}</p>}
      {preview && (
        <div
          className="share-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Image du tirage"
          data-testid="share-preview"
          onClick={(e) => e.target === e.currentTarget && setPreview(null)}
        >
          <div className="share-box panel">
            <img src={preview.url} alt="Image de ton tirage" />
            <div className="friend-actions">
              <a className="btn" href={preview.url} download={preview.file.name}>
                Télécharger
              </a>
              <button type="button" className="btn btn-ghost" onClick={() => setPreview(null)}>
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
