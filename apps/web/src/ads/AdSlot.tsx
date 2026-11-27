import { useEffect, useId, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { AD_PLACES, adsForbiddenAt, servesAds, type AdPlace } from '@pixpedia/shared';
import { useAds } from './AdsProvider';

/**
 * Emplacement publicitaire (chantier C1) : liste blanche (`AD_PLACES`), jamais sur un écran
 * interdit (`adsForbiddenAt`). Sa place est réservée dès que le lot est ouvert, avant même le
 * choix du joueur, pour que l'arrivée d'une pub ne fasse pas sauter la page. La pub elle-même
 * n'est demandée qu'une fois GPT chargé, donc après le consentement.
 */
export function AdSlot({ place }: { place: AdPlace }) {
  const { config, mode, ready } = useAds();
  const { pathname } = useLocation();
  const rawId = useId();
  const id = `px-ad-${place}-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const slotRef = useRef<unknown>(null);
  const spec = AD_PLACES[place];
  const allowed = !!config?.enabled && !config.adsFree && !!spec && !adsForbiddenAt(pathname);
  const serve = allowed && ready && servesAds(mode);

  useEffect(() => {
    if (!serve || !config) return;
    const gt = window.googletag;
    if (!gt) return;
    gt.cmd.push(() => {
      const slot = gt.defineSlot(
        config.units[place],
        spec.sizes.map((s) => [...s]),
        id,
      );
      if (!slot) return;
      slot.addService(gt.pubads());
      slotRef.current = slot;
      gt.display(id);
    });
    return () => {
      const slot = slotRef.current;
      slotRef.current = null;
      if (slot) gt.cmd.push(() => gt.destroySlots([slot]));
    };
  }, [serve, config, place, spec, id]);

  if (!allowed) return null;
  return (
    <aside
      className={`ad-slot ad-slot--${place}`}
      aria-label="Publicité"
      data-testid={`ad-slot-${place}`}
      data-ad-state={serve ? 'served' : mode === 'none' ? 'refused' : 'waiting'}
      style={{
        ['--ad-h-mobile' as string]: `${spec.minHeight.mobile}px`,
        ['--ad-h-desktop' as string]: `${spec.minHeight.desktop}px`,
      }}
    >
      <span className="ad-slot__label">
        {config?.preview ? 'Pub de test (admins)' : 'Publicité'}
      </span>
      <div id={id} className="ad-slot__box" />
    </aside>
  );
}
