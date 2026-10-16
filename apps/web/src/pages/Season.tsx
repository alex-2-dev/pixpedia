import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatRemaining } from '@pixpedia/shared';
import { api, errorMessage, type PassReward, type SeasonCard, type SeasonView } from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { Crt, PressStart, SeasonPackArt, seasonMention } from '../card/season';
import { Silhouette } from '../card/Silhouette';
import { Progress } from '../components/Progress';
import { useCardWidth } from '../useCardWidth';
import { openPackState } from './OpenPack';

const DAY_MS = 86_400_000;
/** Packs ouverts d'un coup au plus (comme l'accueil). */
const MAX_BATCH = 10;

const COSMETIC_TEXT: Record<Extract<PassReward, { type: 'cosmetic' }>['kind'], string> = {
  avatar: 'AVATAR',
  frame: 'CADRE « CRT »',
  background: 'FOND D’ÉCRAN',
  clanEmblem: 'EMBLÈME DE CLAN',
  reaction: 'RÉACTION',
  cardBack: 'DOS DE CARTE',
  title: 'TITRE',
};

function rewardText(r: PassReward, code: string): string {
  switch (r.type) {
    case 'seasonPacks':
      return `PACK SAISON ×${r.amount}`;
    case 'tokens':
      return `${r.amount} JETONS`;
    case 'pixels':
      return `${r.amount} PIXELS`;
    case 'shards':
      return `${r.amount} ÉCLATS`;
    default:
      return r.kind === 'cardBack' ? `DOS DE CARTE ${code} ★` : COSMETIC_TEXT[r.kind];
  }
}

/** Heure qui avance chaque seconde (comptes à rebours). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const days = (ms: number) => Math.max(0, Math.ceil(ms / DAY_MS));

/**
 * Page Saison (spec §26.3, §26.8 ; maquette section 3) : packs de saison du jour, passe de
 * combat (40 paliers gratuits, jetons, Pixels), set de la saison et fabrication par jetons.
 */
export function Season() {
  const navigate = useNavigate();
  const now = useNow();
  const width = useCardWidth(150, 2);
  const [view, setView] = useState<SeasonView | null>(null);
  const [cards, setCards] = useState<SeasonCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [crafting, setCrafting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const currentTier = useRef<HTMLLIElement>(null);
  const tierList = useRef<HTMLOListElement>(null);

  const load = useCallback(async () => {
    try {
      const [v, c] = await Promise.all([
        api<SeasonView>('/season'),
        api<{ cards: SeasonCard[] }>('/season/cards'),
      ]);
      setView(v);
      setCards(c.cards);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([api<SeasonView>('/season'), api<{ cards: SeasonCard[] }>('/season/cards')]).then(
      ([v, c]) => {
        if (!alive) return;
        setView(v);
        setCards(c.cards);
      },
      (err) => alive && setError(errorMessage(err)),
    );
    return () => {
      alive = false;
    };
  }, []);

  // Le prochain pack arrive : on relit le stock.
  const nextAt = view?.daily.nextAt ? Date.parse(view.daily.nextAt) : null;
  useEffect(() => {
    if (!nextAt) return;
    const t = setTimeout(() => void load(), Math.max(1000, nextAt - Date.now() + 1000));
    return () => clearTimeout(t);
  }, [nextAt, load]);

  // Palier en cours visible dans la liste, sans faire défiler la page.
  useEffect(() => {
    const list = tierList.current;
    const tier = currentTier.current;
    if (list && tier)
      list.scrollTop = Math.max(0, tier.offsetTop - list.offsetTop - 2 * tier.offsetHeight);
  }, [view?.pass.tier]);

  if (error) {
    return (
      <section className="panel center">
        <p className="error">{error}</p>
      </section>
    );
  }
  if (!view || !cards) return <p className="muted center">Chargement…</p>;

  const { season, daily, pass } = view;
  const seal = { code: season.code, number: season.number, cards: view.set.total };
  const toOpen = Math.min(MAX_BATCH, daily.available + view.bonusPacks);
  const playEnd = season.playEndsAt ? Date.parse(season.playEndsAt) : null;
  const expiresIn = Date.parse(daily.expiresAt) - now;
  // Rappel : il reste des packs du jour et ils disparaissent dans moins d'une heure.
  const lastHour = daily.available > 0 && expiresIn > 0 && expiresIn <= 3_600_000;
  const inTier = pass.tier >= pass.tiers ? pass.xpPerTier : pass.xp - pass.tier * pass.xpPerTier;
  const pixelsLeft = view.pixels.weeklyLimit - view.pixels.boughtThisWeek;
  const canBuyPixels =
    season.playing && pixelsLeft > 0 && view.pixels.balance >= view.pixels.packCost;
  const lastReward = pass.rewards[pass.tiers - 1];

  const open = () => {
    if (!view.packTypeId || toOpen < 1) return;
    navigate('/ouverture', { state: openPackState(view.packTypeId, { count: toOpen }) });
  };

  const buyPixelPack = async () => {
    setBusy(true);
    try {
      await api('/season/pixel-pack', { method: 'POST' });
      setNotice('Un pack classique a rejoint ton stock.');
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const craft = async (cardId: number) => {
    setBusy(true);
    try {
      await api('/season/craft', { method: 'POST', body: { cardId } });
      setCrafting(null);
      setNotice('Carte fabriquée : elle rejoint ton set de saison.');
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="season" data-testid="season-page">
      <header className="season-head">
        <Crt style={{ padding: '14px 16px' }}>
          <div className="season-head__inner">
            <div>
              <p className="season-kicker">{seasonMention(seal)}</p>
              <h1 className="season-title">
                <PressStart size={18} />
              </h1>
            </div>
            <div className="season-countdown">
              {playEnd === null ? (
                <span className="season-amber">SAISON EN COURS</span>
              ) : season.playing ? (
                <>
                  <span className="season-dim">FIN DES PACKS DANS</span>
                  <span className="season-amber">{days(playEnd - now)} J</span>
                </>
              ) : (
                <>
                  <span className="season-dim">TRANSITION · FIN DANS</span>
                  <span className="season-amber">
                    {days(Date.parse(season.endsAt ?? season.playEndsAt!) - now)} J
                  </span>
                </>
              )}
            </div>
          </div>
        </Crt>
      </header>

      {lastHour && (
        <p className="season-banner" role="status" data-testid="season-reminder">
          {daily.available} pack{daily.available > 1 ? 's' : ''} de saison disparai
          {daily.available > 1 ? 'ssent' : 't'} à minuit : ouvre-
          {daily.available > 1 ? 'les' : 'le'} avant {formatRemaining(expiresIn)}.
        </p>
      )}
      {notice && (
        <p className="season-notice" role="status">
          {notice}
        </p>
      )}

      <div className="season-grid">
        <div className="season-packs">
          <div className="season-packs__art">
            <SeasonPackArt season={seal} width={150} />
          </div>
          <div className="season-packs__info">
            <p className="season-big" data-testid="season-stock">
              {daily.available + view.bonusPacks} PACK
              {daily.available + view.bonusPacks > 1 ? 'S' : ''} DE SAISON
            </p>
            <p className="px-label muted">
              {daily.arrived} / {daily.perDay} arrivés aujourd’hui
              {view.bonusPacks > 0 ? ` · ${view.bonusPacks} bonus` : ''}
            </p>
            {season.playing && nextAt && (
              <p className="px-label muted">Prochain pack dans {formatRemaining(nextAt - now)}</p>
            )}
            <p className="px-label muted">
              Hall of Fame garanti dans{' '}
              {Math.max(1, view.hofGuarantee.every - view.hofGuarantee.sinceLast)} packs
            </p>
            <button
              type="button"
              className="btn season-btn"
              disabled={!season.playing || toOpen < 1}
              onClick={open}
              data-testid="season-open"
            >
              {toOpen > 1 ? `OUVRIR ${toOpen} PACKS` : 'OUVRIR LE PACK'}
            </button>
          </div>
        </div>

        <Crt style={{ borderRadius: 12 }}>
          <div className="season-pass" data-testid="season-pass">
            <div className="season-pass__head">
              <div className="season-row">
                <span className="season-glow">PASSE DE COMBAT</span>
                <span className="season-amber season-xs">{season.code} · GRATUIT</span>
              </div>
              <div className="season-row season-dim season-xs">
                <span>
                  PALIER {pass.tier} / {pass.tiers}
                </span>
                {playEnd !== null && <span>FIN DANS {days(playEnd - now)} J</span>}
              </div>
              <div
                className="season-gauge"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={pass.xpPerTier}
                aria-valuenow={inTier}
                aria-label="XP du palier"
              >
                <span style={{ width: `${Math.min(100, (inTier / pass.xpPerTier) * 100)}%` }} />
              </div>
              <div className="season-chips">
                <span className="season-chip season-chip--amber">JETONS {view.tokens}</span>
                <span className="season-chip season-chip--green">PIXELS {view.pixels.balance}</span>
                <span className="season-chip">{view.pixels.weeklyLimit} PACKS / SEM.</span>
              </div>
            </div>
            <ol className="season-tiers" ref={tierList}>
              {pass.rewards.slice(0, pass.tiers).map((r, i) => {
                const n = i + 1;
                const state = n <= pass.tier ? 'done' : n === pass.tier + 1 ? 'current' : 'next';
                return (
                  <li
                    key={n}
                    ref={state === 'current' ? currentTier : undefined}
                    className={`season-tier season-tier--${state}`}
                  >
                    <span className="season-tier__n">{n}</span>
                    <span className="season-tier__label">{rewardText(r, season.code)}</span>
                    <span className="season-tier__state">
                      {state === 'done'
                        ? '✓ RÉCUPÉRÉ'
                        : state === 'current'
                          ? `${inTier} / ${pass.xpPerTier} XP`
                          : ''}
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="season-pass__foot">
              <span className="season-dim season-xs">
                PALIER {pass.tiers} : {lastReward ? rewardText(lastReward, season.code) : 'TITRE'}
              </span>
              <button
                type="button"
                className="season-shop"
                disabled={!canBuyPixels || busy}
                onClick={buyPixelPack}
                title={`Un pack classique pour ${view.pixels.packCost} Pixels`}
              >
                BOUTIQUE PIXELS · {view.pixels.packCost} ({pixelsLeft}/{view.pixels.weeklyLimit})
              </button>
            </div>
          </div>
        </Crt>
      </div>

      <h2 className="season-h2">Set {season.name}</h2>
      <Progress
        owned={view.set.owned}
        total={view.set.total}
        label="Progression du set de saison"
      />
      {view.set.completedAt && (
        <p className="season-amber px-label">
          Set complet le {new Date(view.set.completedAt).toLocaleString('fr-FR')}
        </p>
      )}
      <ul className="card-grid season-cards" style={{ ['--card-w' as string]: `${width}px` }}>
        {cards.map((c) => (
          <li key={c.card.cardId} className="card-cell">
            {c.owned ? (
              <Card
                data={toCardData(c.card)}
                width={width}
                specialBack
                onActivate={() => navigate(`/carte/${c.card.cardId}?version=${season.code}`)}
              />
            ) : (
              <>
                <Silhouette card={c.card} width={width} />
                {crafting === c.card.cardId ? (
                  <span className="season-craft">
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy}
                      onClick={() => craft(c.card.cardId)}
                    >
                      Confirmer
                    </button>
                    <button type="button" className="btn-link" onClick={() => setCrafting(null)}>
                      Annuler
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="season-craft"
                    disabled={view.tokens < c.craftCost}
                    onClick={() => setCrafting(c.card.cardId)}
                  >
                    Fabriquer · {c.craftCost} jetons
                  </button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
