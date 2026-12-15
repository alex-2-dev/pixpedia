import { useEffect, useState } from 'react';
import type { CardView } from '@pixpedia/shared';
import { Card, type CardProps } from '../card/Card';
import { toCardData } from '../card/adapt';

/**
 * Carte du catalogue pour la page d'accueil. Fichier à part, chargé en différé (CarteLazy) : le
 * composant Card, son CSS et ses dépendances sortent du chemin critique du premier affichage.
 * Jaquette introuvable (lien mort) : la carte prend l'illustration de secours du composant,
 * comme une carte sans jaquette, plutôt qu'une image cassée.
 */
export default function Carte({ card, ...props }: { card: CardView } & Omit<CardProps, 'data'>) {
  const [cassee, setCassee] = useState<string | null>(null);
  useEffect(() => {
    const url = card.coverUrl;
    if (!url) return;
    const img = new Image();
    img.onerror = () => setCassee(url);
    img.src = url;
    return () => {
      img.onerror = null;
    };
  }, [card.coverUrl]);
  const view = cassee === card.coverUrl ? { ...card, coverUrl: null } : card;
  return <Card data={toCardData({ ...view, discovered: true })} {...props} />;
}
