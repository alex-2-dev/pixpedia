import { lazy, Suspense, type ComponentProps } from 'react';

const charger = () => import('./Carte');
// Téléchargement lancé tout de suite, en parallèle des appels à l'API, sans bloquer le premier affichage.
void charger();
const Carte = lazy(charger);

/** Carte chargée à la demande ; la pochette garde sa place pendant le chargement (pas de CLS). */
export function CarteLazy(props: ComponentProps<typeof Carte>) {
  return (
    <Suspense fallback={null}>
      <Carte {...props} />
    </Suspense>
  );
}
