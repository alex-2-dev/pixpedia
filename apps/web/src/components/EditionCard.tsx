import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { EDITION_LABELS, bestEdition, type CopyEdition } from '@pixpedia/shared';
import { api, type OwnedCard, type OwnedEdition } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';

/** Couleur du point de chaque édition (holo, or, néon, acier, vert saison…). */
export const EDITION_DOT: Record<CopyEdition, string> = {
  normal: '#A79DB3',
  holo: 'conic-gradient(#2EE6FF, #A05CFF, #FF4FB0, #FFD23F, #2EE6FF)',
  fullart: '#EADFC8',
  season: '#39FF6A',
  combat: '#E2423F',
  arena: '#FF4FB0',
  vip: '#E8C060',
};

/** Données de la carte dans une édition donnée (finition, rareté et sceau de saison…). */
export function editionCardData(tile: OwnedCard, e: OwnedEdition) {
  return toCardData({
    ...tile,
    finish: e.finish,
    isBound: e.isBound,
    eventName: e.eventName,
    rarity: e.rarity,
    season: e.season,
    combat: e.combat,
    vip: e.vip,
    quantity: e.quantity,
  } as OwnedCard);
}

/** Détail des exemplaires par édition (infobulle du badge « ×N »). */
export function editionsTooltip(editions: readonly OwnedEdition[]) {
  return editions.map((e) => `${EDITION_LABELS[e.edition]} ×${e.quantity}`).join(' · ');
}

/** Lien vers la fiche : une édition Saison ouvre la version Saison. */
export const cardHref = (cardId: number, e: Pick<OwnedEdition, 'season'>) =>
  `/carte/${cardId}${e.season ? `?version=${e.season.code}` : ''}`;

/**
 * Vignette du mode compact : une carte, toutes ses éditions possédées. Flèches ‹ ›, points de
 * couleur, ← → au clavier et balayage horizontal font défiler les éditions sur place (fondu
 * court, pas de retournement) ; le choix est gardé par jeu côté serveur (`onPick`). Un clic (ou
 * un appui) ouvre la fiche, comme avant.
 */
export const EditionCard = memo(function EditionCard({
  tile,
  width,
  onPick,
}: {
  tile: OwnedCard;
  width: number;
  onPick: (gameId: number, copyId: number | null) => void;
}) {
  const navigate = useNavigate();
  const n = tile.editions.length;
  const shownIndex = () =>
    Math.max(
      0,
      tile.editions.findIndex((e) => e.copyId === tile.copyId),
    );
  const [index, setIndex] = useState(shownIndex);
  const [preferred, setPreferred] = useState(tile.preferred);
  // Nouvelle réponse du serveur (filtres, rechargement) : on repart de l'édition qu'il affiche.
  const [lastTile, setLastTile] = useState(tile);
  if (lastTile !== tile) {
    setLastTile(tile);
    setIndex(shownIndex());
    setPreferred(tile.preferred);
  }
  const e = tile.editions[index] ?? tile.editions[0]!;
  const data = useMemo(() => editionCardData(tile, e), [tile, e]);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);

  const go = (to: number) => {
    const next = (to + n) % n;
    if (next === index) return;
    setIndex(next);
    setPreferred(true);
    onPick(tile.gameId, tile.editions[next]!.copyId);
  };
  const reset = () => {
    const best = bestEdition(tile.editions.map((x) => x.edition));
    setIndex(tile.editions.findIndex((x) => x.edition === best));
    setPreferred(false);
    onPick(tile.gameId, null);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (n < 2) return;
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      go(index + 1);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      go(index - 1);
    }
  };
  const onDown = (ev: PointerEvent) => {
    swipe.current = { x: ev.clientX, y: ev.clientY };
    swiped.current = false;
  };
  const onUp = (ev: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || n < 2) return;
    const dx = ev.clientX - start.x;
    const dy = ev.clientY - start.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swiped.current = true;
      go(index + (dx < 0 ? 1 : -1));
    }
  };
  const prev = tile.editions[(index - 1 + n) % n]!;
  const next = tile.editions[(index + 1) % n]!;

  return (
    <div
      className="edition-card"
      data-testid="edition-card"
      data-edition={e.edition}
      onKeyDown={onKey}
      onPointerDown={onDown}
      onPointerUp={onUp}
      // Un balayage change l'édition sans ouvrir la fiche.
      onClickCapture={(ev) => {
        if (swiped.current) {
          ev.stopPropagation();
          ev.preventDefault();
          swiped.current = false;
        }
      }}
    >
      {/* Fondu rejoué à chaque changement (deux animations qui alternent), sans remonter la
          carte : le focus clavier reste dessus. */}
      <div className={`edition-fade edition-fade--${index % 2}`}>
        <Card
          data={data}
          width={width}
          specialBack
          onActivate={() => navigate(cardHref(tile.cardId, e))}
        />
      </div>
      {n > 1 && (
        <div className="edition-nav">
          <button
            type="button"
            className="edition-arrow"
            aria-label={`Édition précédente : ${EDITION_LABELS[prev.edition]}`}
            onClick={() => go(index - 1)}
          >
            ‹
          </button>
          <span className="edition-dots" role="group" aria-label="Éditions possédées">
            {tile.editions.map((x, i) => (
              <button
                key={x.edition}
                type="button"
                className="edition-dot"
                aria-label={`Afficher l’édition ${EDITION_LABELS[x.edition]}`}
                aria-pressed={i === index}
                style={{ background: EDITION_DOT[x.edition] }}
                onClick={() => go(i)}
              />
            ))}
          </span>
          <button
            type="button"
            className="edition-arrow"
            aria-label={`Édition suivante : ${EDITION_LABELS[next.edition]}`}
            onClick={() => go(index + 1)}
          >
            ›
          </button>
        </div>
      )}
      <div className="edition-meta px-label">
        <span>{EDITION_LABELS[e.edition]}</span>
        {n > 1 && <span className="edition-count">×{n} éditions</span>}
        {e.quantity > 1 && (
          <span className="qty" title={editionsTooltip(tile.editions)}>
            ×{e.quantity}
          </span>
        )}
      </div>
      {preferred && n > 1 && (
        <button type="button" className="btn-link edition-reset" onClick={reset}>
          Revenir à la meilleure édition
        </button>
      )}
    </div>
  );
});

/**
 * Enregistre l'édition affichée d'un jeu (mode compact), 400 ms après le dernier changement :
 * faire défiler plusieurs éditions d'affilée n'envoie qu'une requête.
 */
export function useEditionPicker() {
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  return useCallback((gameId: number, copyId: number | null) => {
    const all = timers.current;
    clearTimeout(all.get(gameId));
    all.set(
      gameId,
      setTimeout(() => {
        all.delete(gameId);
        void api(`/collection/display/${gameId}`, { method: 'PUT', body: { copyId } }).catch(
          () => undefined,
        );
      }, 400),
    );
  }, []);
}
