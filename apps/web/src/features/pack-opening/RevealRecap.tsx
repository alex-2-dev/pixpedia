import { useFeature } from '../../flags';
import { ShareDraw } from '../share/ShareDraw';
import { useEffect, useState } from 'react';
import { FINISHES, RARITY_KEYS, rarityRank, type Finish, type Rarity } from '@pixpedia/shared';
import { Card } from '../../card/Card';
import { RARITY_STYLE } from '../../card/types';
import { RECAP_GAP as GAP, RECAP_RATIO as RATIO, recapCardWidth, type OpeningCard } from './types';

const HOLO = 'conic-gradient(from 200deg,#2EE6FF,#A05CFF,#FF4FB0,#FFD23F,#2EE6FF)';
const color = (r: Rarity) => (r === 'hof' ? HOLO : RARITY_STYLE[r].color);
const FINISH_LABEL: Record<Finish, string> = {
  normal: 'Normale',
  holo: 'Holo',
  fullart: 'Full art',
  arena: 'Arène',
};
const FINISH_COLOR: Record<Finish, string> = {
  normal: '#8A93A6',
  holo: HOLO,
  fullart: '#F5E3B0',
  arena: '#FF4FB0',
};

function useViewport() {
  const read = () => ({
    w: window.innerWidth,
    h: window.visualViewport?.height ?? window.innerHeight,
  });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const onResize = () => setSize(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

export interface RevealRecapProps {
  cards: readonly OpeningCard[];
  packCount: number;
  onAddToCodex: () => void;
  onReplay: () => void;
  replayLabel: string;
  /** Ouvre la fiche d'une carte ; le bouton retour ramène ici (reprise gardée dans l’historique). */
  onOpenCard?: (cardId: number, version?: string) => void;
}

/**
 * Récap plein écran : compteurs par rareté et finition, toutes les cartes du tirage de la plus
 * rare à la plus commune (nouvelles marquées NEW), « Ajouter au codex » et « Rejouer ».
 */
export function RevealRecap({
  cards,
  packCount,
  onAddToCodex,
  onReplay,
  replayLabel,
  onOpenCard,
}: RevealRecapProps) {
  const viewport = useViewport();
  const share = useFeature('FEATURE_TRADES');
  const counts = new Map<Rarity, number>();
  const finishCounts = new Map<Finish, number>();
  for (const c of cards) {
    counts.set(c.rarity, (counts.get(c.rarity) ?? 0) + 1);
    const finish = c.card.finish ?? 'normal';
    finishCounts.set(finish, (finishCounts.get(finish) ?? 0) + 1);
  }
  const sorted = [...cards].sort(
    (a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || Number(b.isNew) - Number(a.isNew),
  );
  const nNew = cards.filter((c) => c.isNew).length;
  // Zone de la grille : écran moins l'en-tête (~170 px) et les boutons (~150 px).
  // Marges de l'écran (2 × 16 px) et de la grille (2 × 12 px, pour le halo des cartes rares).
  const gridWidth = Math.min(viewport.w - 32, 1100) - 24;
  const gridHeight = Math.max(200, viewport.h - (share ? 372 : 320));
  const width = recapCardWidth(sorted.length, gridWidth, gridHeight);

  return (
    <div className="op-recap" data-testid="recap">
      <header className="op-recap-head op-rc">
        <div className="op-kicker">
          {packCount} PACK{packCount > 1 ? 'S' : ''} · {cards.length} CARTES
        </div>
        <div className="op-headline">RÉCAP</div>
        <div className="op-chips-flow">
          {RARITY_KEYS.filter((r) => counts.get(r)).map((r) => (
            <div key={r} className="op-chip">
              <span className="op-chip-dot" style={{ background: color(r) }} />
              <span>{RARITY_STYLE[r].label.toUpperCase()}</span>
              <span style={{ fontSize: 10 }}>×{counts.get(r)}</span>
            </div>
          ))}
        </div>
        <div className="op-chips-flow" data-testid="finish-counts">
          {FINISHES.filter((finish) => finishCounts.has(finish)).map((finish) => (
            <div key={finish} className="op-chip">
              <span className="op-chip-dot" style={{ background: FINISH_COLOR[finish] }} />
              <span>{FINISH_LABEL[finish].toUpperCase()}</span>
              <span style={{ fontSize: 10 }}>×{finishCounts.get(finish)}</span>
            </div>
          ))}
        </div>
      </header>
      <div className="op-recap-grid" data-testid="recap-grid" style={{ gap: GAP }}>
        {sorted.map((c, i) => (
          <div
            key={i}
            className="op-best-card op-rc"
            style={{
              width,
              height: width * RATIO,
              animationDelay: `${Math.min(i * 0.04, 0.6).toFixed(2)}s`,
            }}
          >
            {rarityRank(c.rarity) >= rarityRank('combo') && (
              <div className="op-best-glow" style={{ background: color(c.rarity) }} />
            )}
            <Card
              data={{ ...c.card, isNew: c.isNew }}
              width={width}
              tilt={false}
              onActivate={onOpenCard ? () => onOpenCard(c.card.id, c.card.season?.code) : () => {}}
            />
          </div>
        ))}
      </div>
      <footer className="op-recap-foot op-rc" style={{ animationDelay: '0.4s' }}>
        <div className="op-news">
          {nNew} NOUVELLE{nNew > 1 ? 'S' : ''} CARTE{nNew > 1 ? 'S' : ''}
        </div>
        <button type="button" className="op-btn" onClick={onAddToCodex}>
          AJOUTER AU CODEX
        </button>
        <button type="button" className="op-btn-ghost" onClick={onReplay}>
          {replayLabel}
        </button>
        {share && (
          <ShareDraw
            packCount={packCount}
            cards={cards.map((c) => ({
              name: c.card.name,
              rarity: c.rarity,
              cover: c.card.cover,
              isNew: c.isNew,
              finish: c.card.finish,
            }))}
          />
        )}
      </footer>
    </div>
  );
}
