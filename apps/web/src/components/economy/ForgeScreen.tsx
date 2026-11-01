import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { RARITIES, type Rarity } from '@pixpedia/shared';
import { api, errorMessage, type ForgeStatus } from '../../api';
import { Card } from '../../card/Card';
import type { CardData } from '../../card/types';
import { useSession } from '../../session';
import { play } from '../../sound/sfx';
import { useReducedMotionPref } from '../../useReducedMotion';

/** Étapes de l'animation (ms depuis le début) : chauffe, 3 coups, refroidissement. */
const HEAT_MS = 700;
const STRIKES = [700, 1100, 1500] as const;
const REVEAL_MS = 1900;
const DONE_MS = 2700;
/** Étincelles par coup : 12 × 3 = 36, sous le plafond de 40 particules. */
const SPARKS = 12;

type Phase = 'confirm' | 'forging' | 'done';

/** Enclume et marteau en pixel (grille de 4 px), sans image externe. */
function Anvil() {
  return (
    <svg className="fg-anvil" viewBox="0 0 32 16" aria-hidden="true" shapeRendering="crispEdges">
      <rect x="2" y="0" width="26" height="4" fill="#5B5466" />
      <rect x="0" y="0" width="4" height="2" fill="#5B5466" />
      <rect x="2" y="0" width="26" height="1" fill="#8A8197" />
      <rect x="9" y="4" width="14" height="4" fill="#4A4455" />
      <rect x="6" y="8" width="20" height="3" fill="#3A3444" />
      <rect x="4" y="11" width="24" height="5" fill="#2E2639" />
    </svg>
  );
}

function Hammer() {
  return (
    <svg className="fg-hammer" viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
      <rect x="2" y="1" width="10" height="5" fill="#8A8197" />
      <rect x="2" y="1" width="10" height="1" fill="#C9C1D3" />
      <rect x="6" y="6" width="2" height="10" fill="#7A4E2A" />
    </svg>
  );
}

/**
 * Écran de la forge (retour #17) : la carte encore « froide », le coût détaillé (doublé pour
 * une carte jamais tirée), le solde avant et après, à quoi sert la forge ; puis l'animation
 * (chauffe, 3 coups de marteau avec étincelles, refroidissement et couleurs de la rareté).
 * Le serveur fabrique d'abord : l'animation ne joue qu'après sa réponse. Mode réduit : fondu.
 * Animations en `transform` et `opacity` uniquement (lueurs à part), tout démonté à la fin.
 */
export function ForgeScreen({
  cardId,
  card,
  status,
  onClose,
  onForged,
  mystery,
}: {
  cardId: number;
  card: CardData;
  status: ForgeStatus;
  onClose: () => void;
  onForged: () => void;
  /**
   * Forge mystère (Hall of Fame au hasard, 01/11) : la carte reste de dos pendant la forge ;
   * `forge` fabrique côté serveur et renvoie la carte tirée, retournée au refroidissement.
   */
  mystery?: { forge: (idempotencyKey: string) => Promise<CardData> };
}) {
  const { me, refresh } = useSession();
  const reduced = useReducedMotionPref();
  const [phase, setPhase] = useState<Phase>('confirm');
  const [error, setError] = useState<string | null>(null);
  const [strike, setStrike] = useState(0);
  const [cooled, setCooled] = useState(false);
  const [shown, setShown] = useState(card);
  const [revealed, setRevealed] = useState(!mystery);
  const key = useRef(crypto.randomUUID());
  const timers = useRef<number[]>([]);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const rarity = card.rarity as Rarity;
  const color = RARITIES[rarity].color;
  const shards = me?.shards ?? 0;

  useEffect(() => {
    cancelRef.current?.focus();
    const t = timers.current;
    return () => t.forEach((id) => window.clearTimeout(id));
  }, []);
  // La fiche se recharge seulement à la fermeture : l'animation n'est jamais coupée.
  const close = useCallback(() => {
    if (phase === 'done') onForged();
    onClose();
  }, [phase, onClose, onForged]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && phase !== 'forging' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, close]);

  const finish = () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    setCooled(true);
    setRevealed(true);
    setPhase('done');
    play('success');
  };

  const forge = async () => {
    setError(null);
    setPhase('forging');
    try {
      if (mystery) setShown(await mystery.forge(key.current));
      else {
        await api(`/forge/${cardId}`, {
          method: 'POST',
          body: { idempotencyKey: key.current },
        });
      }
    } catch (err) {
      setError(errorMessage(err));
      setPhase('confirm');
      return;
    }
    void refresh();
    if (reduced) {
      finish();
      return;
    }
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    STRIKES.forEach((ms, i) =>
      at(ms, () => {
        setStrike(i + 1);
        play('anvil');
      }),
    );
    at(REVEAL_MS, () => {
      setCooled(true);
      setRevealed(true);
    });
    at(DONE_MS, finish);
  };

  const after = shards - status.cost;
  return (
    <div
      className="dialog-backdrop fg-backdrop"
      onClick={phase === 'confirm' ? onClose : undefined}
    >
      <div
        className={`fg${phase === 'forging' ? ' is-forging' : ''}${phase === 'done' ? ' is-done' : ''}${reduced ? ' is-reduced' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fg-title"
        style={{ '--fg-rarity': color, '--fg-heat-ms': `${HEAT_MS}ms` } as CSSProperties}
        onClick={(e) => e.stopPropagation()}
        data-testid="forge-screen"
        data-phase={phase}
      >
        <h2 id="fg-title" className="fg-title">
          {phase === 'done' ? 'Carte forgée !' : mystery ? 'Forge mystère' : 'La forge'}
        </h2>

        <div className="fg-stage" aria-hidden={phase === 'forging'}>
          <span className="fg-embers" />
          <div className="fg-card" data-strike={strike}>
            <Card data={shown} width={168} tilt={false} flipped={!revealed} specialBack />
            {!cooled && <span className="fg-cold" />}
            {phase !== 'confirm' && <span className="fg-heat" />}
            {strike > 0 && !cooled && <span key={strike} className="fg-flash" />}
          </div>
          {phase === 'forging' && !reduced && (
            <>
              <Hammer />
              {strike > 0 &&
                Array.from({ length: SPARKS }, (_, i) => (
                  <span
                    key={`${strike}-${i}`}
                    className="fg-spark"
                    style={
                      {
                        '--fg-a': `${(360 / SPARKS) * i + strike * 11}deg`,
                        '--fg-d': `${48 + ((i * 37) % 40)}px`,
                      } as CSSProperties
                    }
                  />
                ))}
            </>
          )}
          {cooled && !reduced && <span className="fg-burst" />}
          <Anvil />
        </div>

        {phase === 'confirm' && (
          <>
            <dl className="fg-bill">
              <div>
                <dt>{RARITIES[rarity].label}</dt>
                <dd>◆ {status.baseCost.toLocaleString('fr-FR')}</dd>
              </div>
              {status.cost > status.baseCost && (
                <div className="fg-bill__x2">
                  <dt>Jamais tirée</dt>
                  <dd>× {String(status.cost / status.baseCost).replace('.', ',')}</dd>
                </div>
              )}
              <div className="fg-bill__total">
                <dt>Coût</dt>
                <dd>◆ {status.cost.toLocaleString('fr-FR')}</dd>
              </div>
              <div>
                <dt>Tes éclats</dt>
                <dd>
                  {shards.toLocaleString('fr-FR')} →{' '}
                  <strong className={after < 0 ? 'error' : undefined}>
                    {after.toLocaleString('fr-FR')}
                  </strong>
                </dd>
              </div>
              {status.limit !== null && (
                <div>
                  <dt>Cette saison</dt>
                  <dd>
                    {status.used} / {status.limit}
                  </dd>
                </div>
              )}
            </dl>
            <p className="fg-why small muted">
              {mystery
                ? 'Les Hall of Fame se forgent au hasard : l’enclume choisit parmi tous les Hall of Fame du jeu, tu la découvres au refroidissement. Elle est '
                : 'La forge fabrique la carte de ton choix sans attendre le hasard : pour finir un set, renforcer ton deck de combat ou t’offrir la carte de tes rêves. Elle est '}
              <strong>liée à ton compte</strong> et ne se transforme jamais en éclats.
            </p>
            {error && (
              <p className="error small" role="alert">
                {error}
              </p>
            )}
            <div className="pack-buttons">
              <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onClose}>
                Annuler
              </button>
              <button
                type="button"
                className="btn"
                disabled={!status.allowed}
                onClick={() => void forge()}
                data-testid="forge-go"
              >
                Forger · ◆ {status.cost.toLocaleString('fr-FR')}
              </button>
            </div>
          </>
        )}
        {phase === 'forging' && (
          <div className="pack-buttons">
            <p className="px-label muted" role="status">
              Le marteau frappe…
            </p>
            <button type="button" className="btn btn-ghost btn-small" onClick={finish}>
              Passer
            </button>
          </div>
        )}
        {phase === 'done' && (
          <>
            <p className="center small" role="status">
              {shown.name} rejoint ton codex, liée à ton compte.
            </p>
            <div className="pack-buttons">
              <button type="button" className="btn" onClick={close} autoFocus>
                Voir ma carte
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
