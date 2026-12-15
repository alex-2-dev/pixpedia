import { PixLoading } from '../pix/PixMoments';
import { useFeature } from '../flags';
import { PlayerLink } from '../components/community/PlayerLink';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatRemaining, kindLabel, overflowStatus } from '@pixpedia/shared';
import {
  api,
  errorMessage,
  type PassReward,
  type SeasonCard,
  type SeasonLeaderboard,
  type SeasonRewards,
  type SeasonView,
} from '../api';
import { toCardData } from '../card/adapt';
import { Card } from '../card/Card';
import { Crt, PressStart, SeasonEventCard, SeasonPackArt, seasonMention } from '../card/season';
import { Silhouette } from '../card/Silhouette';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Progress } from '../components/Progress';
import { useGridCardWidth } from '../useCardWidth';
import { openPackState } from './openPackState';
import { applyUiTheme, effectiveTheme, type ThemesView } from '../uiTheme';
import { AdSlot } from '../ads/AdSlot';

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
  const pixelSeason = useFeature('FEATURE_PIXEL_SEASON_PACKS');
  const navigate = useNavigate();
  // Aperçu « jour J » d'une saison du planificateur (admins) : lecture seule.
  const [search] = useSearchParams();
  const apercu = search.get('apercu');
  const q = apercu ? `?apercu=${encodeURIComponent(apercu)}` : '';
  usePreviewTheme(q);
  const realNow = useNow();
  const width = useGridCardWidth(150);
  const [view, setView] = useState<SeasonView | null>(null);
  const [cards, setCards] = useState<SeasonCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [crafting, setCrafting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const currentTier = useRef<HTMLLIElement>(null);
  const tierList = useRef<HTMLOListElement>(null);
  // Retour #10 : un pack bonus arrive (passe, Pixels) → le bloc des packs s'allume.
  const bonusSeen = useRef<number | null>(null);
  const [packsNew, setPacksNew] = useState(false);
  const bonusPacks = view?.bonusPacks ?? null;
  useEffect(() => {
    if (bonusPacks === null) return;
    const before = bonusSeen.current;
    bonusSeen.current = bonusPacks;
    if (before === null || bonusPacks <= before) return;
    setPacksNew(true);
    const t = window.setTimeout(() => setPacksNew(false), 4000);
    return () => window.clearTimeout(t);
  }, [bonusPacks]);

  const load = useCallback(async () => {
    try {
      const [v, c] = await Promise.all([
        api<SeasonView>(`/season${q}`),
        api<{ cards: SeasonCard[] }>(`/season/cards${q}`),
      ]);
      setView(v);
      setCards(c.cards);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [q]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api<SeasonView>(`/season${q}`),
      api<{ cards: SeasonCard[] }>(`/season/cards${q}`),
    ]).then(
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
  }, [q]);

  // Le prochain pack arrive : on relit le stock.
  // Aperçu : rien ne bouge, pas de relecture. Délai plafonné : au-delà de 2^31 ms (~24 jours),
  // setTimeout se déclencherait tout de suite et relirait la page en boucle.
  const nextAt = view?.daily.nextAt && !view.preview ? Date.parse(view.daily.nextAt) : null;
  useEffect(() => {
    if (!nextAt) return;
    const delay = Math.min(2_147_483_647, Math.max(1000, nextAt - Date.now() + 1000));
    const t = setTimeout(() => void load(), delay);
    return () => clearTimeout(t);
  }, [nextAt, load]);

  const passDone = !!view && view.pass.tier >= view.pass.tiers;
  // Palier en cours visible dans la liste, sans faire défiler la page.
  useEffect(() => {
    const list = tierList.current;
    const tier = currentTier.current;
    if (list && tier)
      list.scrollTop = Math.max(0, tier.offsetTop - list.offsetTop - 2 * tier.offsetHeight);
    // Passe terminé (plus de palier en cours) : la liste s'arrête sur les derniers paliers.
    else if (list && passDone) list.scrollTop = list.scrollHeight;
  }, [view?.pass.tier, passDone]);

  if (error) {
    return (
      <section className="panel center">
        <p className="error">{error}</p>
      </section>
    );
  }
  if (!view || !cards) return <PixLoading />;

  const { season, daily, pass } = view;
  // Aperçu : les décomptes partent du jour J (une minute après l'ouverture), pas d'aujourd'hui.
  const now = view.preview ? Date.parse(season.startsAt) + 60_000 : realNow;
  const seal = {
    code: season.code,
    number: season.number,
    cards: view.set.total,
    theme: season.themeSlug,
  };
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
  // Retour #20 : après le dernier palier, packs bonus comptés et plafonnés à l'écran.
  const bonusRun = overflowStatus(pass.xp, {
    'pass.tiers': pass.tiers,
    'pass.xpPerTier': pass.xpPerTier,
    'pass.overflow': pass.overflow,
  });

  const open = () => {
    if (!view.packTypeId || toOpen < 1) return;
    navigate('/ouverture', { state: openPackState(view.packTypeId, { count: toOpen }) });
  };

  const buyPixelPack = async () => {
    setBusy(true);
    try {
      const r = await api<{ seasonPack: boolean }>('/season/pixel-pack', { method: 'POST' });
      setNotice(
        r.seasonPack
          ? '+1 pack de saison : il t’attend juste au-dessus.'
          : 'Un pack classique a rejoint ton stock.',
      );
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

  const readOnly = view.preview;
  return (
    <section className="season" data-testid="season-page" data-season-theme={season.themeSlug}>
      {readOnly && (
        <p className="panel season-preview" role="status" data-testid="season-preview">
          Aperçu de {season.code} « {season.name} » tel qu’il sera le jour J. Rien n’est enregistré,
          les boutons sont désactivés.
        </p>
      )}
      <header className="season-head">
        <Crt style={{ padding: '14px 16px' }} theme={season.themeSlug}>
          <div className="season-head__inner">
            <div>
              <p className="season-kicker">{seasonMention(seal)}</p>
              <h1 className="season-title">
                <PressStart size={18} text={season.name.toUpperCase()} theme={season.themeSlug} />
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
        <div className={`season-packs${packsNew ? ' is-new' : ''}`} data-testid="season-packs">
          <div className="season-packs__art">
            <SeasonPackArt season={{ ...seal, name: season.name }} width={150} />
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
            {season.playing && view.daily.nextAt && (
              <p className="px-label muted">
                Prochain pack dans {formatRemaining(Date.parse(view.daily.nextAt) - now)}
              </p>
            )}
            <p className="px-label muted">
              Hall of Fame garanti dans{' '}
              {Math.max(1, view.hofGuarantee.every - view.hofGuarantee.sinceLast)} packs
            </p>
            <button
              type="button"
              className="btn season-btn"
              disabled={readOnly || !season.playing || toOpen < 1}
              onClick={open}
              data-testid="season-open"
            >
              {toOpen > 1 ? `OUVRIR ${toOpen} PACKS` : 'OUVRIR LE PACK'}
            </button>
          </div>
        </div>

        <Crt style={{ borderRadius: 12 }} theme={season.themeSlug}>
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
              <p className="season-dim season-xs season-pass__last">
                PALIER {pass.tiers} : {lastReward ? rewardText(lastReward, season.code) : 'TITRE'}
              </p>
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
            {bonusRun && (
              <p className="season-pass__bonus season-xs" data-testid="season-pass-bonus">
                <span className="season-amber">
                  PACKS BONUS {bonusRun.earned} / {bonusRun.max}
                </span>{' '}
                <span className="season-dim">
                  {bonusRun.nextIn === null
                    ? '· TOUS GAGNÉS POUR CETTE SAISON'
                    : `· 1 PACK TOUS LES ${pass.overflow.xpPerPack} XP · PROCHAIN DANS ${bonusRun.nextIn} XP`}
                </span>
              </p>
            )}
            {/* Retour #23 : les Pixels à côté de ce qu'ils achètent. */}
            <div className="season-pass__foot" data-testid="season-pixels">
              <span className="season-chips">
                <span className="season-chip season-chip--green">PIXELS {view.pixels.balance}</span>
                <span className="season-chip">{view.pixels.weeklyLimit} PACKS / SEM.</span>
              </span>
              <button
                type="button"
                className="season-shop"
                disabled={readOnly || !canBuyPixels || busy}
                onClick={buyPixelPack}
                title={`Un pack ${pixelSeason ? 'de saison' : 'classique'} pour ${view.pixels.packCost} Pixels`}
              >
                BOUTIQUE PIXELS · {view.pixels.packCost} ({pixelsLeft}/{view.pixels.weeklyLimit})
              </button>
            </div>
            <p className="px-label muted" data-testid="season-pixels-end">
              Les Pixels non dépensés sont perdus à la fin de la saison.
            </p>
          </div>
        </Crt>
      </div>

      {view.rewards && <SeasonRewardsPanel view={view} rewards={view.rewards} seal={seal} q={q} />}
      <FactionPanel q={q} />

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
      {/* Retour #23 : les jetons juste avant les cartes qu'ils fabriquent. */}
      <p className="season-tokens" data-testid="season-tokens">
        <span className="season-chip season-chip--amber">JETONS {view.tokens}</span>
        <span className="px-label muted">
          Un doublon de saison donne des jetons : fabrique avec eux les cartes qui te manquent. À la
          fin de la saison, ceux qui restent deviennent des éclats ({view.endConversion.tokens}{' '}
          jetons = {view.endConversion.shards} éclats
          {view.endConversion.max === null ? '' : `, ${view.endConversion.max} au plus`}).
        </span>
      </p>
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
                    disabled={readOnly || view.tokens < c.craftCost}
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

/**
 * Récompenses de la saison (lot 3b, spec §26.3 bis) : paliers du set, packs collection,
 * participation et carte de saison numérotée, classement des plus rapides à finir le set.
 */
function SeasonRewardsPanel({
  view,
  rewards,
  seal,
  q,
}: {
  q: string;
  view: SeasonView;
  rewards: SeasonRewards;
  seal: { code: string; number: number; cards: number; theme?: string };
}) {
  const navigate = useNavigate();
  const goldStock = useFeature('FEATURE_GOLD_STOCK');
  const [board, setBoard] = useState<SeasonLeaderboard | null>(null);
  useEffect(() => {
    api<SeasonLeaderboard>(`/season/leaderboard${q}`).then(setBoard, () => setBoard(null));
  }, [q]);
  const pct = view.set.total ? (view.set.owned / view.set.total) * 100 : 0;
  const p = rewards.participation;
  const openCollection = () => {
    if (!rewards.collectionPackTypeId || rewards.collectionPacks < 1) return;
    navigate('/ouverture', {
      state: openPackState(rewards.collectionPackTypeId, {
        count: Math.min(10, rewards.collectionPacks),
      }),
    });
  };
  return (
    <section className="season-rewards" data-testid="season-rewards">
      <h2 className="season-h2">Paliers du set</h2>
      <div className="season-tiers-bar" role="img" aria-label={`Set à ${Math.floor(pct)} %`}>
        <span className="season-tiers-bar__fill" style={{ width: `${Math.min(100, pct)}%` }} />
        {rewards.tiers
          .filter((t) => t.beforeWeek === null)
          .map((t) => (
            <span
              key={t.key}
              className={`season-tiers-bar__mark${t.claimed ? ' is-claimed' : ''}`}
              style={{ left: `${t.percent}%` }}
            />
          ))}
      </div>
      {/* Retour #19 : le nom de chaque palier sous son trait, pour le relier à sa case. */}
      <div className="season-tiers-scale" aria-hidden="true" data-testid="season-tiers-scale">
        {rewards.tiers
          .filter((t) => t.beforeWeek === null)
          .map((t) => (
            <span
              key={t.key}
              className={`season-tiers-scale__label season-xs${t.claimed ? ' is-claimed' : ''}${
                t.percent >= 100 ? ' is-end' : t.percent <= 0 ? ' is-start' : ''
              }`}
              style={{ left: `${t.percent}%` }}
            >
              {t.label}
            </span>
          ))}
      </div>
      <ul className="season-tier-list">
        {rewards.tiers.map((t) => (
          <li key={t.key} className={t.claimed ? 'is-claimed' : undefined} data-tier={t.key}>
            <span className="season-glow season-xs">{t.label}</span>
            <span className="season-dim season-xs">
              {t.beforeWeek
                ? `100 % avant la fin de la semaine ${t.beforeWeek}`
                : `${t.percent} % du set`}
            </span>
            <span className="season-xs season-tier-rewards">
              {[
                t.collectionPacks
                  ? `${t.collectionPacks} pack${t.collectionPacks > 1 ? 's' : ''} collection`
                  : null,
                ...(t.cosmetics ?? []).map((c) => kindLabel(c)),
                t.title ? `titre « ${t.title} »` : null,
                goldStock && t.key === 'gold' ? '+1 pack de stock la saison suivante' : null,
                goldStock && t.key === 'goldFast' ? '+2 packs de stock la saison suivante' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <span className="season-amber season-xs">{t.claimed ? '✓ OBTENU' : ''}</span>
          </li>
        ))}
      </ul>

      <div className="season-reward-grid">
        <div className="season-box">
          <h3 className="season-glow">PACKS COLLECTION</h3>
          <p className="muted small">
            5 cartes liées hors du set de saison, au moins une Combo. Gagnés avec les paliers et le
            classement.
          </p>
          <p className="season-big" data-testid="collection-packs">
            {rewards.collectionPacks} À OUVRIR
          </p>
          <button
            type="button"
            className="btn season-btn"
            disabled={view.preview || rewards.collectionPacks < 1 || !rewards.collectionPackTypeId}
            onClick={openCollection}
          >
            Ouvrir
          </button>
        </div>

        <div className="season-box">
          <h3 className="season-glow">CARTE DE SAISON</h3>
          {p.number !== null ? (
            <>
              <SeasonEventCard
                season={seal}
                participant={p.number}
                width={180}
                design={view.season.cardDesign}
              />
              <p className="muted small">
                Participant n° {p.number}. Touche la carte pour la retourner.
              </p>
            </>
          ) : (
            <>
              <p className="muted small">
                Donnée à chaque participant, numérotée dans l’ordre d’arrivée, avec le thème
                d’interface de la saison gardé pour toujours.
              </p>
              <p className="season-xs">
                Packs de saison {Math.min(p.packsOpened, p.rule.seasonPacks)} / {p.rule.seasonPacks}
              </p>
              <Progress
                owned={Math.min(p.packsOpened, p.rule.seasonPacks)}
                total={p.rule.seasonPacks}
              />
              <p className="season-xs">
                Palier du passe {Math.min(p.passTier, p.rule.passTier)} / {p.rule.passTier}
              </p>
              <Progress owned={Math.min(p.passTier, p.rule.passTier)} total={p.rule.passTier} />
            </>
          )}
        </div>
      </div>

      <h2 className="season-h2">Classement des plus rapides</h2>
      <p className="muted small">
        Classé à la seconde près sur la dernière carte du set ; égalité départagée par le passe,
        puis l’ancienneté du compte. Comptes créés avant la saison et email vérifié.
      </p>
      {board?.me && (
        <p className="season-amber px-label" data-testid="my-rank">
          Ton rang : {board.me.rank}
          {board.me.rank === 1 ? 'er' : 'e'} sur {board.finishers}
        </p>
      )}
      {board && board.top.length ? (
        <ol className="season-board" data-testid="season-board">
          {board.top.map((e) => (
            <li key={e.rank}>
              <span className="season-board__rank">{e.rank}</span>
              <PlayerLink username={e.username} className="season-board__name" />
              <span className="season-dim season-xs">
                {new Date(e.completedAt).toLocaleString('fr-FR', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted small">Personne n’a encore fini le set.</p>
      )}
      <AdSlot place="leaderboard" />
    </section>
  );
}

interface FactionsView {
  factions: {
    slug: string;
    name: string;
    color: string;
    emblem: string;
    points: number;
    activePlayers: number;
    average: number;
    rank: number;
  }[];
  mine: string | null;
  front: string | null;
  week: number;
  canChoose: boolean;
  /** Changement de camp : une fois par saison, jamais les `lockDays` derniers jours. */
  switch: {
    allowed: boolean;
    refusal: 'faction_switch_used' | 'faction_switch_closed' | 'faction_not_chosen' | null;
    lockDays: number;
  } | null;
}

const SWITCH_REFUSAL: Record<string, string> = {
  faction_switch_used: 'Tu as déjà changé de camp cette saison.',
  faction_switch_closed: 'Plus de changement de camp pendant les derniers jours de la saison.',
};

/**
 * Guerre des factions (CONSOLE WARS, §26.3 quater) : choix du camp une fois, verrouillé jusqu'à
 * la fin, puis classement en moyenne par joueur actif et front de la semaine. Rien pour une
 * saison sans faction.
 */
function FactionPanel({ q }: { q: string }) {
  const [view, setView] = useState<FactionsView | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Changement de camp : camp visé, en attente de confirmation.
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const load = useCallback(() => {
    api<FactionsView>(`/season/factions${q}`).then(setView, () => undefined);
  }, [q]);
  useEffect(load, [load]);
  if (!view || !view.factions.length) return null;
  const front = view.factions.find((f) => f.slug === view.front);
  const choose = async () => {
    if (!picked) return;
    try {
      await api('/season/faction', { method: 'POST', body: { slug: picked } });
      setError(null);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const doSwitch = async () => {
    if (!switchTo) return;
    try {
      await api('/season/faction/switch', { method: 'POST', body: { slug: switchTo } });
      setError(null);
      setSwitchTo(null);
      load();
    } catch (err) {
      setSwitchTo(null);
      setError(errorMessage(err));
    }
  };
  const mine = view.factions.find((f) => f.slug === view.mine);
  const target = view.factions.find((f) => f.slug === switchTo);
  return (
    <section className="season-factions" data-testid="season-factions">
      <h2 className="season-h2">Guerre des factions</h2>
      {front && (
        <p className="px-label season-amber">
          Semaine {view.week} : front {front.name}, ses points comptent double.
        </p>
      )}
      {!view.mine && view.canChoose ? (
        <>
          <p className="muted">
            Choisis ton camp : il est verrouillé jusqu’à la fin de la saison. Taux, packs et passe
            sont les mêmes pour tous.
          </p>
          <div className="faction-pick" role="radiogroup" aria-label="Camp">
            {view.factions.map((f) => (
              <button
                key={f.slug}
                type="button"
                role="radio"
                aria-checked={picked === f.slug}
                className="faction-option"
                style={{ '--faction': f.color } as CSSProperties}
                onClick={() => setPicked(f.slug)}
              >
                <span className="faction-swatch" aria-hidden="true" />
                {f.name}
              </button>
            ))}
          </div>
          {error && <p className="error">{error}</p>}
          <button type="button" className="btn" disabled={!picked} onClick={() => void choose()}>
            Rejoindre {view.factions.find((f) => f.slug === picked)?.name ?? 'ce camp'}
          </button>
        </>
      ) : null}
      {view.mine && view.switch && (
        <div className="faction-switch" data-testid="faction-switch">
          {view.switch.allowed ? (
            <>
              <p className="muted small">
                Tu peux changer de camp une fois cette saison (pas pendant les{' '}
                {view.switch.lockDays} derniers jours). Tes points déjà gagnés restent à{' '}
                {mine?.name}.
              </p>
              <div className="faction-pick">
                {view.factions
                  .filter((f) => f.slug !== view.mine)
                  .map((f) => (
                    <button
                      key={f.slug}
                      type="button"
                      className="faction-option btn-ghost"
                      style={{ '--faction': f.color } as CSSProperties}
                      onClick={() => setSwitchTo(f.slug)}
                    >
                      <span className="faction-swatch" aria-hidden="true" />
                      Passer chez {f.name}
                    </button>
                  ))}
              </div>
            </>
          ) : (
            view.switch.refusal &&
            SWITCH_REFUSAL[view.switch.refusal] && (
              <p className="muted small">{SWITCH_REFUSAL[view.switch.refusal]}</p>
            )
          )}
        </div>
      )}
      {error && view.mine && <p className="error">{error}</p>}
      {switchTo && target && (
        <ConfirmDialog
          title={`Passer chez ${target.name} ?`}
          confirmLabel="Changer de camp"
          onCancel={() => setSwitchTo(null)}
          onConfirm={() => void doSwitch()}
        >
          <p>
            C’est possible <strong>une seule fois</strong> cette saison. Tes points déjà gagnés
            restent à {mine?.name}. Si tu as des comptes liés, ils changent de camp avec toi.
          </p>
        </ConfirmDialog>
      )}
      <ol className="faction-board" aria-label="Classement des factions">
        {view.factions.map((f) => (
          <li
            key={f.slug}
            data-mine={f.slug === view.mine}
            style={{ '--faction': f.color } as CSSProperties}
          >
            <span className="px-label">#{f.rank}</span>
            <span className="faction-swatch" aria-hidden="true" />
            <strong>
              {f.name}
              {f.slug === view.mine && ' · ton camp'}
            </strong>
            <span className="muted">
              {f.average.toLocaleString('fr-FR')} pts / joueur · {f.activePlayers} actifs
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Aperçu : le thème de la saison prévisualisée s'applique le temps de la page, puis le thème
 * habituel du joueur revient en la quittant.
 */
let previewSeq = 0;
function usePreviewTheme(q: string) {
  useEffect(() => {
    if (!q) return;
    // Seule la dernière demande compte : une réponse plus ancienne arrivée après est ignorée
    // (sinon le thème habituel pouvait écraser celui de l'aperçu, ou l'inverse).
    const apply = (path: string) => {
      const seq = ++previewSeq;
      return api<ThemesView>(path).then(
        (v) => {
          if (seq !== previewSeq) return;
          const slug = effectiveTheme(v);
          applyUiTheme(slug, v.themes.find((t) => t.slug === slug)?.vars ?? {});
        },
        () => undefined,
      );
    };
    void apply(`/themes${q}`);
    return () => void apply('/themes');
  }, [q]);
}
