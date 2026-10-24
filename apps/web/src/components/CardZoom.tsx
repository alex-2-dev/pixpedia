import { useEffect } from 'react';
import { RARITIES } from '@pixpedia/shared';
import { Card } from '../card/Card';
import { toCardData } from '../card/adapt';
import type { TradeCard } from '../api';

const FINISH_LABEL: Record<string, string> = {
  normal: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
  full_art: 'Full art',
  arena: 'Édition Arène',
};

/**
 * Carte en grand (retours B5) : édition, rareté et exemplaires possédés. Fermée au clic dehors
 * ou avec Échap.
 */
export function CardZoom({ card, onClose }: { card: TradeCard; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const width = Math.min(320, window.innerWidth - 64);
  const edition = card.combat ? 'Édition Combat' : (FINISH_LABEL[card.finish] ?? card.finish);
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="panel dialog card-zoom"
        role="dialog"
        aria-modal="true"
        aria-label={card.name}
        data-testid="card-zoom"
        onClick={(e) => e.stopPropagation()}
      >
        <Card data={toCardData(card)} width={width} />
        <dl className="card-zoom-facts">
          <div>
            <dt>Rareté</dt>
            <dd style={{ color: RARITIES[card.rarity].color ?? '#FFD23F' }}>
              {RARITIES[card.rarity].label}
            </dd>
          </div>
          <div>
            <dt>Édition</dt>
            <dd>{edition}</dd>
          </div>
          {card.owned !== undefined && (
            <div>
              <dt>Dans ton classeur</dt>
              <dd>
                {card.owned ? `${card.owned} exemplaire${card.owned > 1 ? 's' : ''}` : 'Pas encore'}
              </dd>
            </div>
          )}
        </dl>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Fermer
        </button>
      </div>
    </div>
  );
}
