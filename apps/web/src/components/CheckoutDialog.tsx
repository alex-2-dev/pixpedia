import { useEffect, useRef, useState } from 'react';

/**
 * Paiement d'un lot d'Octets dans le site (Stripe Embedded Checkout) : le formulaire de Stripe
 * est un cadre sécurisé servi par Stripe, aucune donnée bancaire ne passe par le jeu. Stripe.js
 * n'est chargé qu'à l'ouverture (`/pure` : rien sur les autres pages). Une fois le paiement
 * fait, Stripe renvoie vers « Mes achats » ; les Octets arrivent par le webhook seulement.
 * Fermer = abandonner (la session expire seule, rien n'est débité).
 */
export function CheckoutDialog({
  title,
  clientSecret,
  publishableKey,
  onClose,
}: {
  title: string;
  clientSecret: string;
  publishableKey: string;
  onClose: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let destroyed = false;
    let checkout: { destroy(): void } | null = null;
    void (async () => {
      try {
        const { loadStripe } = await import('@stripe/stripe-js/pure');
        const stripe = await loadStripe(publishableKey);
        if (!stripe || destroyed) return;
        const instance = await stripe.createEmbeddedCheckoutPage({ clientSecret });
        // Fenêtre fermée pendant le chargement : Stripe n'accepte qu'un formulaire à la fois.
        if (destroyed) return instance.destroy();
        checkout = instance;
        instance.mount(mountRef.current!);
        setState('ready');
      } catch {
        if (!destroyed) setState('error');
      }
    })();
    return () => {
      destroyed = true;
      checkout?.destroy();
    };
  }, [clientSecret, publishableKey]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    // Pas de défilement de la page derrière la fenêtre.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return (
    <div className="dialog-backdrop checkout-backdrop">
      <div
        className="panel checkout-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-title"
        data-testid="checkout-dialog"
      >
        <header className="checkout-head">
          <h2 id="checkout-title">{title}</h2>
          <button
            ref={closeRef}
            type="button"
            className="btn btn-ghost btn-small"
            onClick={onClose}
          >
            Fermer
          </button>
        </header>
        <div className="checkout-frame">
          {state === 'loading' && <p className="muted checkout-status">Chargement du paiement…</p>}
          {state === 'error' && (
            <p className="error checkout-status" role="alert">
              Le formulaire de paiement ne s’est pas chargé. Vérifie ta connexion, puis réessaie.
            </p>
          )}
          <div ref={mountRef} />
        </div>
        <p className="muted small checkout-foot">
          Paiement par carte, traité par Stripe. Le jeu ne voit jamais ton numéro de carte.
        </p>
      </div>
    </div>
  );
}
