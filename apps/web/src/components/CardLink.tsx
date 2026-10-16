import { memo, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CardView } from '@pixpedia/shared';
import { toCardData, type CopyInfo } from '../card/adapt';
import { Card } from '../card/Card';

/**
 * Carte d'une grille (classeur, sets, catalogue) qui ouvre sa fiche. Mémorisée : « Afficher
 * plus » ajoute des cartes sans recalculer celles déjà affichées (la vue reçue de l'API garde
 * la même référence d'une page à l'autre).
 */
export const CardLink = memo(function CardLink({
  view,
  width,
}: {
  view: CardView & CopyInfo;
  width: number;
}) {
  const navigate = useNavigate();
  const data = useMemo(() => toCardData(view), [view]);
  return (
    <Card
      data={data}
      width={width}
      specialBack
      // Une carte de saison ouvre directement sa version Saison.
      onActivate={() =>
        navigate(`/carte/${view.cardId}${view.season ? `?version=${view.season.code}` : ''}`)
      }
    />
  );
});
