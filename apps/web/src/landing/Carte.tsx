import type { CardView } from '@pixpedia/shared';
import { Card, type CardProps } from '../card/Card';
import { toCardData } from '../card/adapt';

/**
 * Carte du catalogue pour la page d'accueil. Fichier à part, chargé en différé (CarteLazy) : le
 * composant Card, son CSS et ses dépendances sortent du chemin critique du premier affichage.
 */
export default function Carte({ card, ...props }: { card: CardView } & Omit<CardProps, 'data'>) {
  return <Card data={toCardData({ ...card, discovered: true })} {...props} />;
}
