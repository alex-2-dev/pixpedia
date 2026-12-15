import { lazy, Suspense, type ComponentProps } from 'react';

/** Module de la carte (Card, son CSS, ses polices) ; partagé pour savoir quand il est prêt. */
export const chargerCarte = () => import('./Carte');
// Téléchargement lancé tout de suite, en parallèle des appels à l'API, sans bloquer le premier affichage.
void chargerCarte();
const Carte = lazy(chargerCarte);

/** Carte chargée à la demande ; l'emplacement garde sa place pendant le chargement (pas de CLS). */
export function CarteLazy(props: ComponentProps<typeof Carte>) {
  return (
    <Suspense fallback={null}>
      <Carte {...props} />
    </Suspense>
  );
}
