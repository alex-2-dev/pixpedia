import { PixLoading } from '../../pix/PixMoments';
import { useMyPix } from '../../pix/useMyPix';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  RARITIES,
  destroyedThisTurn,
  type DestroyedUnit,
  type DuelEvent,
  type DuelUnit,
  type FieldRef,
  type Position,
} from '@pixpedia/shared';
import { api, errorMessage } from '../../api';
import { CombatPackArt, ShieldIcon, SwordsIcon } from '../../card/combat';
import { toCardData } from '../../card/adapt';
import { Card } from '../../card/Card';
import { useReducedMotionPref } from '../../useReducedMotion';
import { openPackState } from '../OpenPack';
import { DuelTile } from './DuelTile';
import type { DuelCardView, DuelGame, DuelHub } from './types';
import { Pix } from '../../pix/Pix';
import { PixBubble } from '../../pix/PixBubble';
import { t } from '../../pix/i18n';
import type { PixKey } from '../../pix/messages.fr';

/** Phrases du résultat d'un tour, du point de vue du joueur (`me`). */
export function describeEvents(
  events: DuelEvent[],
  me: 0 | 1,
  /** Nom (et rareté) d'une carte détruite, pour « Tu as détruit Halo 3 (Boss) ». */
  named: (uid: number) => string | null = () => null,
): string[] {
  const who = (s: 0 | 1) => (s === me ? 'Toi' : 'L’adversaire');
  const whose = (s: 0 | 1) => (s === me ? 'Ta carte' : 'Sa carte');
  const lines: string[] = [];
  for (const e of events) {
    if (e.type === 'pass') lines.push(`${who(e.side)} : pas assez d’énergie, pas de carte posée.`);
    if (e.type === 'hit') {
      lines.push(
        `${whose(e.from)} ${e.riposte ? 'riposte' : 'frappe'} : −${e.damage} PV${e.familyBonus ? ' (+20 % de famille)' : ''}.`,
      );
    }
    if (e.type === 'destroyed') {
      const name = named(e.uid);
      lines.push(
        name
          ? e.side === me
            ? `Ta carte ${name} est détruite.`
            : `Tu as détruit ${name}.`
          : `${whose(e.side)} est détruite.`,
      );
    }
    if (e.type === 'discard') {
      lines.push(
        e.reason === 'fatigue'
          ? `${who(e.side)} : fatigue, une carte du deck défaussée.`
          : `${who(e.side)} : pas de carte pour se défendre, une carte du deck défaussée.`,
      );
    }
  }
  const positions = events.filter((e) => e.type === 'position');
  if (
    positions.length === 2 &&
    positions.every((p) => p.type === 'position' && p.position === 'defense')
  ) {
    lines.push('Deux défenses : rien ne se passe.');
  }
  return lines;
}

/** Astuce des premiers duels contre un bot (§23.0 bis). */
function tipFor(game: DuelGame): string | null {
  const mine = game.view.me.field;
  const theirs = game.view.opponent.field;
  if (!mine && game.view.me.playable.length) return 'Choisis une carte de ta main à poser.';
  if (mine && !theirs)
    return 'L’adversaire n’a pas de carte en jeu : attaque, il défausse une carte.';
  if (mine && theirs) {
    if (theirs.position === 'defense')
      return 'Sa carte se défend : attaque, elle ne ripostera pas.';
    if (mine.unit.card.spd > theirs.unit.card.spd) return 'Ta carte est plus rapide : attaque !';
    if (mine.unit.hp < theirs.unit.card.atk)
      return 'Sa carte peut détruire la tienne : la défense limite les dégâts.';
  }
  return null;
}

const REASON: Record<string, string> = {
  out_of_cards: 'plus de cartes',
  turn_limit: 'limite de tours atteinte',
  forfeit: 'abandon ou déconnexion',
};

const MIN_FIELD_W = 72;
const baseFieldWidth = () => Math.min(150, Math.round(window.innerWidth * 0.28));

/** Partie en cours (§23.0) : pose face cachée, révélation, résolution, tour suivant. */
export function Duel() {
  const { id } = useParams();
  const duelId = Number(id);
  const navigate = useNavigate();
  const [game, setGame] = useState<DuelGame | null>(null);
  const [hub, setHub] = useState<DuelHub | null>(null);
  // Pix du joueur (sa tenue) dans les bulles du tutoriel et à la fin du duel.
  const myPix = useMyPix();
  const [error, setError] = useState<string | null>(null);
  const [play, setPlay] = useState<number | null>(null);
  const [position, setPosition] = useState<Position>('attack');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    turn: number;
    lines: string[];
    events: DuelEvent[];
    destroyed: (DestroyedUnit & { view: DuelCardView | undefined })[];
  } | null>(null);
  // Journal des tours (le plus récent en haut), à rouvrir après coup.
  const [history, setHistory] = useState<{ turn: number; lines: string[] }[]>([]);
  const [logOpen, setLogOpen] = useState(false);
  // Cartes en jeu : plus petites sur mobile, et réduites tant que l'écran déborde en hauteur
  // (retours B2 : le duel tient sans défilement).
  const [fieldW, setFieldW] = useState(baseFieldWidth);
  const reduced = useReducedMotionPref();
  // État d'avant la résolution et cartes déjà vues : une carte détruite reste montrable.
  const before = useRef<DuelGame | null>(null);
  const known = useRef<Record<string, DuelCardView>>({});
  const [now, setNow] = useState(() => Date.now());
  const [rulesOpen, setRulesOpen] = useState(false);
  // Étape du tutoriel dans le tour en cours (repart à 0 à chaque tour).
  const [stepAt, setStepAt] = useState({ turn: 0, idx: 0 });
  const shownTurn = useRef(0);

  const load = useCallback(
    () =>
      api<DuelGame>(`/duels/${duelId}`).then(
        (g) => {
          known.current = { ...known.current, ...g.cards };
          setGame(g);
          // Nouveau tour résolu : on montre son résultat pendant l'animation.
          if (g.last && g.last.turn > shownTurn.current) {
            const prev = before.current;
            const ref = (f: DuelGame['view']['me']['field'] | undefined): FieldRef | null =>
              f ? { uid: f.unit.uid, cardId: f.unit.card.cardId } : null;
            const fields: [FieldRef | null, FieldRef | null] = [null, null];
            if (prev) {
              fields[prev.side] = ref(prev.view.me.field);
              fields[prev.side === 0 ? 1 : 0] = ref(prev.view.opponent.field);
            }
            const destroyed = destroyedThisTurn(g.last.events, fields);
            const named = (uid: number) => {
              const d = destroyed.find((x) => x.uid === uid);
              const v = d && known.current[String(d.cardId)];
              return v ? `${v.name} (${RARITIES[v.rarity].label})` : null;
            };
            const lines = describeEvents(g.last.events, g.side, named);
            if (shownTurn.current > 0 || g.view.turn > 1) {
              setResult({
                turn: g.last.turn,
                lines,
                events: g.last.events,
                destroyed: destroyed.map((d) => ({ ...d, view: known.current[String(d.cardId)] })),
              });
            }
            if (lines.length) {
              setHistory((h) => [{ turn: g.last!.turn, lines }, ...h].slice(0, 30));
            }
            shownTurn.current = g.last.turn;
            setPlay(null);
          }
          before.current = g;
        },
        (err: unknown) => setError(errorMessage(err)),
      ),
    [duelId],
  );

  useEffect(() => {
    load();
    api<DuelHub>('/duel').then(setHub, () => undefined);
  }, [load]);

  // Temps réel : le WebSocket prévient d'un changement ; relecture de secours toutes les 3 s.
  useEffect(() => {
    if (game?.status === 'over') return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(
        `${proto}://${location.host}${import.meta.env.BASE_URL}api/duels/${duelId}/ws`,
      );
      ws.onmessage = () => void load();
    } catch {
      ws = null;
    }
    const ping = window.setInterval(() => ws?.readyState === 1 && ws.send('ping'), 10_000);
    const poll = window.setInterval(() => void load(), 3000);
    return () => {
      window.clearInterval(ping);
      window.clearInterval(poll);
      ws?.close();
    };
  }, [duelId, load, game?.status]);

  useEffect(() => {
    // Seulement si la largeur change : sur iPhone, la barre d'adresse qui apparaît et disparaît
    // change la hauteur à chaque défilement et relançait la mise à l'échelle en boucle (retour #3).
    let width = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      setFieldW(baseFieldWidth());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // L'écran change de taille (tour, résultat, journal) : on retire juste ce qui dépasse.
  const duelRef = useRef<HTMLElement>(null);
  const loaded = game !== null;
  useEffect(() => {
    const el = duelRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const over = document.documentElement.scrollHeight - window.innerHeight;
      // Deux cartes empilées (1,4 de haut pour 1 de large).
      if (over > 2) setFieldW((w) => Math.max(MIN_FIELD_W, w - Math.ceil(over / 2.8)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (!result) return;
    const t = window.setTimeout(() => setResult(null), 3500);
    return () => window.clearTimeout(t);
  }, [result]);

  const card = (u: DuelUnit): DuelCardView | undefined => game?.cards[String(u.card.cardId)];
  const steps = (game?.tutorialSteps ?? []).filter((st) => st.turn === game?.view.turn);
  // Tutoriel rejoué : Pix salue d'abord (« Content de te revoir ! »).
  if (hub?.tutorial.done && game?.view.turn === 1 && steps.length) {
    steps.unshift({
      turn: 1,
      title: 'Pix',
      text: '',
      highlight: 'deck',
      mood: 'happy',
      key: 'pix.tuto.again',
    });
  }

  if (error) {
    return (
      <section className="panel center">
        <p className="error">{error}</p>
        <Link to="/combat" className="btn">
          Combat
        </Link>
      </section>
    );
  }
  if (!game) return <PixLoading />;

  const { view } = game;
  const me = view.me;
  const them = view.opponent;
  const tutorial = game.mode === 'tutorial';
  const left = game.deadline
    ? Math.max(0, Math.ceil((Date.parse(game.deadline) - now) / 1000))
    : null;
  const mustPose = !me.field;
  const canSubmit =
    !game.myChoiceLocked &&
    game.status === 'active' &&
    (!mustPose || play !== null || !me.playable.length);
  const stepIdx = stepAt.turn === view.turn ? stepAt.idx : 0;
  const setStepIdx = (idx: number) => setStepAt({ turn: view.turn, idx });
  const step = steps[stepIdx];
  const tip = !tutorial && hub?.tips && game.status === 'active' ? tipFor(game) : null;

  const submit = async () => {
    setBusy(true);
    try {
      await api(`/duels/${duelId}/choice`, {
        method: 'POST',
        body: { turn: view.turn, play: mustPose ? play : null, position },
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const quitTutorial = async () => {
    const done = (game.tutorialSteps ?? []).filter((s) => s.turn < view.turn).length + stepIdx;
    await api('/duel/tutorial', { method: 'PUT', body: { step: done } }).catch(() => undefined);
    navigate('/combat');
  };
  const forfeit = async () => {
    if (!window.confirm('Abandonner le duel ?')) return;
    await api(`/duels/${duelId}/forfeit`, { method: 'POST' });
    await load();
  };

  if (game.status === 'over') {
    const won = game.winner === game.side;
    const draw = game.winner === null;
    return (
      <section className="duel duel-end" data-testid="duel-end">
        <h1 className={won ? 'duel-win' : draw ? '' : 'duel-loss'}>
          {tutorial && won
            ? 'Tutoriel terminé !'
            : won
              ? 'Victoire !'
              : draw
                ? 'Match nul'
                : 'Défaite'}
        </h1>
        <p className="muted">
          Fin : {REASON[game.reason ?? ''] ?? game.reason} · tour {view.turn}
        </p>
        {game.ratingDelta !== null && game.ratingDelta !== 0 && (
          <p className="px-label">
            Classement : {game.ratingDelta > 0 ? `+${game.ratingDelta}` : game.ratingDelta}
          </p>
        )}
        {game.rewarded && (
          <div className="panel combat-packs">
            <CombatPackArt width={48} />
            <strong>+1 pack de combat</strong>
            {hub?.combatPackTypeId && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  navigate('/ouverture', { state: openPackState(hub.combatPackTypeId!) })
                }
              >
                Ouvrir
              </button>
            )}
          </div>
        )}
        {!tutorial && (
          <div className="tuto-end-pix" data-testid="duel-end-pix">
            <Pix
              mood={won ? 'happy' : draw ? 'thinking' : 'sad'}
              outfit={myPix.outfit}
              clanColor={myPix.clanColor}
              size={6}
            />
          </div>
        )}
        {tutorial && (
          <div className="tuto-end-pix" data-testid="tuto-end-pix">
            <PixBubble
              outfit={myPix.outfit}
              text={t(
                won
                  ? hub?.tutorial.done
                    ? 'pix.tuto.win_again'
                    : 'pix.tuto.win'
                  : 'pix.tuto.lose',
              )}
              mood={won ? 'happy' : 'sad'}
              size={4}
            />
          </div>
        )}
        <div className="combat-actions">
          {tutorial && !won && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                void api<{ duelId?: number }>('/duels', {
                  method: 'POST',
                  body: { mode: 'tutorial' },
                }).then((r) => r.duelId && navigate(`/combat/duel/${r.duelId}`))
              }
              data-testid="tuto-retry"
            >
              Rejouer
            </button>
          )}
          <Link to="/combat" className="btn">
            Retour au combat
          </Link>
        </div>
      </section>
    );
  }

  // Retour des coups pendant l'animation du résultat : dégâts reçus par côté, cartes détruites.
  const other = (side: 0 | 1): 0 | 1 => (side === 0 ? 1 : 0);
  const taken = (side: 0 | 1) =>
    result?.events.reduce(
      (n, e) => (e.type === 'hit' && other(e.from) === side ? n + e.damage : n),
      0,
    ) ?? 0;
  // Tutoriel : Pix commente la carte adverse détruite pendant qu'elle reste visible.
  const theirGone = result?.destroyed.find((d) => d.side !== game.side)?.view?.name ?? null;
  const fieldCard = (f: DuelGame['view']['me']['field'], side: 0 | 1, mine: boolean) => {
    const hit = taken(side);
    // Carte détruite ce tour : retournée et lisible au moins 1,2 s, puis elle se brise.
    const gone = result?.destroyed.find((d) => d.side === side);
    const goneView = gone?.view;
    if (gone && goneView && (!f || f.unit.uid !== gone.uid)) {
      return (
        <div
          className={`duel-slot is-destroyed${reduced ? ' is-reduced' : ''}`}
          data-testid={mine ? 'my-destroyed' : 'their-destroyed'}
          key={`gone-${gone.uid}-${result!.turn}`}
        >
          <Card
            data={toCardData({ ...goneView, isNew: false })}
            width={fieldW}
            tilt={false}
            onActivate={() => undefined}
          />
          <span className="duel-destroyed-label px-label">
            {goneView.name} · détruite · −{gone.damage} PV
          </span>
        </div>
      );
    }
    return f ? (
      <div
        className={`duel-slot is-${f.position}${hit ? ' is-hit' : ''}`}
        data-testid={mine ? 'my-field' : 'their-field'}
        key={`${f.unit.uid}-${result?.turn ?? 0}`}
      >
        <Card
          data={toCardData({ ...card(f.unit)!, isNew: false })}
          width={fieldW}
          tilt={false}
          onActivate={() => undefined}
        />
        <span className="duel-hp" title={`PV ${f.unit.hp} / ${f.unit.card.hp}`}>
          <span
            className="duel-hp-bar"
            style={{ width: `${Math.max(0, (f.unit.hp / f.unit.card.hp) * 100)}%` }}
          />
          <span className="px-label">
            PV {f.unit.hp} / {f.unit.card.hp}
          </span>
        </span>
        <span className={`duel-pos-chip is-${f.position}`}>
          {f.position === 'attack' ? (
            <SwordsIcon size={12} color="currentColor" />
          ) : (
            <ShieldIcon size={12} color="currentColor" />
          )}
          <span className="px-label">{f.position === 'attack' ? 'Attaque' : 'Défense'}</span>
        </span>
        {hit > 0 && (
          <span className="duel-dmg" aria-hidden="true">
            −{hit}
          </span>
        )}
      </div>
    ) : (
      <div
        className={`duel-slot is-empty${hit ? ' is-hit' : ''}`}
        data-testid={mine ? 'my-field' : 'their-field'}
        style={{ width: fieldW, height: Math.round(fieldW * 1.4) }}
      >
        <span className="px-label muted">{mine ? 'Pose une carte' : 'Pas de carte'}</span>
      </div>
    );
  };
  const pips = (energy: number) => (
    <span className="duel-pips" aria-label={`${energy} énergie`}>
      {Array.from({ length: hub?.rules.energyMax ?? 10 }, (_, i) => (
        <span key={i} className={i < energy ? 'is-on' : undefined} />
      ))}
    </span>
  );

  return (
    <section className="duel" data-testid="duel" ref={duelRef}>
      <header className="duel-bar">
        <span className="px-label duel-mode">
          {tutorial
            ? 'Tutoriel'
            : game.mode === 'ranked'
              ? 'Duel classé'
              : game.mode === 'friendly'
                ? 'Duel amical'
                : 'Entraînement'}
          <span className="duel-turn">Tour {view.turn}</span>
        </span>
        <span className="duel-bar-actions">
          <button
            type="button"
            className="btn-icon"
            aria-label="Règles"
            onClick={() => setRulesOpen(true)}
          >
            ?
          </button>
          <button
            type="button"
            className="btn-link"
            aria-expanded={logOpen}
            onClick={() => setLogOpen((o) => !o)}
            data-testid="duel-log-toggle"
          >
            Journal
          </button>
          {tutorial ? (
            <button type="button" className="btn-link" onClick={() => void quitTutorial()}>
              Quitter
            </button>
          ) : (
            <button type="button" className="btn-link" onClick={() => void forfeit()}>
              Abandonner
            </button>
          )}
        </span>
      </header>

      <div className="duel-arena">
        <div className="duel-side duel-them" data-testid="their-side">
          <div className="duel-plate">
            <span className="duel-avatar" aria-hidden="true">
              {(game.opponent ?? 'B').slice(0, 1).toUpperCase()}
            </span>
            <span className="duel-plate-text">
              <strong>{game.opponent ?? 'Bot'}</strong>
              <span className="px-label muted">
                {them.left} cartes · {them.hand} en main
              </span>
            </span>
            {pips(them.energy)}
            {game.opponentLocked && <span className="px-label duel-ready">Prêt</span>}
          </div>
          {fieldCard(them.field, other(game.side), false)}
        </div>

        {logOpen && (
          <div className="duel-log panel" data-testid="duel-log" role="log">
            <h2 className="px-label">Journal des tours</h2>
            {history.length ? (
              <ol>
                {history.map((h) => (
                  <li key={h.turn}>
                    <strong className="px-label">Tour {h.turn}</strong>
                    <ul>
                      {h.lines.map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted small">Rien pour l’instant.</p>
            )}
          </div>
        )}
        <div className="duel-center" data-tuto={step?.highlight === 'result' ? 'hl' : undefined}>
          <span className="duel-vs" aria-hidden="true">
            VS
          </span>
          {result ? (
            <ul className="duel-result" data-testid="duel-result" aria-live="polite">
              {result.lines.length ? (
                result.lines.map((l, i) => <li key={i}>{l}</li>)
              ) : (
                <li>Les cartes sont posées.</li>
              )}
            </ul>
          ) : left !== null ? (
            <div className="duel-timer" role="timer" aria-label={`${left} secondes`}>
              <span className="duel-timer-segs" aria-hidden="true">
                {Array.from({ length: hub?.rules.poseSeconds ?? 10 }, (_, i) => (
                  <span
                    key={i}
                    className={i < left ? (left <= 3 ? 'is-on is-low' : 'is-on') : undefined}
                  />
                ))}
              </span>
              <span className="px-label">
                {game.myChoiceLocked ? 'En attente de l’adversaire…' : `${left} s pour choisir`}
              </span>
            </div>
          ) : (
            <span className="px-label muted">Prends ton temps.</span>
          )}
          {tip && <p className="duel-tip px-label">{tip}</p>}
        </div>

        <div className="duel-side duel-me" data-testid="my-side">
          <div
            data-tuto={
              step?.highlight === 'field' ||
              step?.highlight === 'speed' ||
              step?.highlight === 'family' ||
              (step?.highlight === 'stats' && me.field)
                ? 'hl'
                : undefined
            }
          >
            {fieldCard(me.field, game.side, true)}
          </div>
          <div
            className="duel-position"
            role="radiogroup"
            aria-label="Position"
            data-tuto={step?.highlight === 'position' ? 'hl' : undefined}
          >
            {(['attack', 'defense'] as const).map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={position === p}
                className={`duel-pos-btn is-${p}${position === p ? ' is-on' : ''}`}
                disabled={game.myChoiceLocked}
                onClick={() => setPosition(p)}
                data-testid={`pos-${p}`}
              >
                {p === 'attack' ? (
                  <SwordsIcon size={14} color="currentColor" />
                ) : (
                  <ShieldIcon size={14} color="currentColor" />
                )}
                {p === 'attack' ? 'Attaque' : 'Défense'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="duel-dock">
        <div className="duel-me-info">
          <span
            className="duel-energy"
            data-tuto={
              step?.highlight === 'energy' || step?.highlight === 'budget' ? 'hl' : undefined
            }
          >
            <span className="px-label">Énergie {me.energy}</span>
            {pips(me.energy)}
          </span>
          <span
            className="px-label duel-deckinfo"
            data-tuto={step?.highlight === 'deck' ? 'hl' : undefined}
          >
            {me.left} cartes restantes · {me.deck} dans le deck
          </span>
        </div>
        <ul
          className="duel-hand"
          data-testid="my-hand"
          data-tuto={
            step?.highlight === 'hand' || (step?.highlight === 'stats' && !me.field)
              ? 'hl'
              : undefined
          }
        >
          {me.hand.map((u) => {
            const can = mustPose && me.playable.includes(u.uid) && !game.myChoiceLocked;
            return (
              <li key={u.uid}>
                <DuelTile
                  card={u.card}
                  name={card(u)?.name ?? '?'}
                  cover={card(u)?.coverUrl}
                  size="hand"
                  selected={play === u.uid}
                  disabled={!can}
                  onSelect={() => setPlay(play === u.uid ? null : u.uid)}
                  testId={`hand-${u.uid}`}
                />
              </li>
            );
          })}
        </ul>
        {mustPose && !me.playable.length && !game.myChoiceLocked && (
          <p className="px-label muted">Pas assez d’énergie : tu passes ton tour de pose.</p>
        )}
        <button
          type="button"
          className="btn duel-submit"
          disabled={!canSubmit || busy}
          onClick={() => void submit()}
          data-testid="duel-submit"
        >
          {game.myChoiceLocked
            ? 'Choix verrouillé'
            : mustPose && play === null && me.playable.length
              ? 'Choisis une carte'
              : 'Valider'}
        </button>
      </div>

      {tutorial && theirGone && (
        <div className="tuto-pix is-comment" data-testid="tuto-destroyed">
          <PixBubble
            key={`gone-${result!.turn}`}
            text={t('pix.tuto.destroyed', { carte: theirGone })}
            mood="happy"
            outfit={myPix.outfit}
            size={3}
          />
        </div>
      )}
      {tutorial && step && !theirGone && (
        <div className="tuto-pix" role="dialog" aria-label={step.title} data-testid="tuto-bubble">
          <PixBubble
            key={`${view.turn}-${stepIdx}`}
            text={t(step.key as PixKey)}
            mood={step.mood}
            outfit={myPix.outfit}
            size={3}
            onNext={() => setStepIdx(stepIdx + 1)}
            nextLabel={stepIdx + 1 < steps.length ? 'Suivant' : 'Compris'}
            onSkip={() => setStepIdx(steps.length)}
            skipLabel="Passer l’étape"
          />
        </div>
      )}

      {rulesOpen && (
        <div
          className="duel-rules panel"
          role="dialog"
          aria-label="Règles du duel"
          data-testid="duel-rules"
        >
          <h2>Règles du duel</h2>
          <ul>
            <li>Ton deck, c’est ta vie : celui qui n’a plus de cartes perd.</li>
            <li>Chaque tour, les deux joueurs choisissent en même temps, face cachée.</li>
            <li>+2 d’énergie par tour (10 au plus) ; poser une carte coûte son coût.</li>
            <li>
              Attaque contre attaque : la plus rapide (VIT) frappe d’abord, l’autre riposte si elle
              survit. Dégâts : ATK − DEF ÷ 2, 5 au moins.
            </li>
            <li>
              Attaque contre défense : ATK − DEF, pas de riposte. Défense contre défense : rien.
            </li>
            <li>
              Familles en roue : Action → Stratégie → Réflexion → Tir → Course & Sport → RPG &
              Aventure → Action, +20 % de dégâts à la suivante.
            </li>
            <li>
              À partir du tour {hub?.rules.fatigueFromTurn ?? 6}, chacun défausse une carte par
              tour. Après {hub?.rules.maxTurns ?? 24} tours, le plus de cartes restantes gagne.
            </li>
          </ul>
          <button type="button" className="btn btn-small" onClick={() => setRulesOpen(false)}>
            Fermer
          </button>
        </div>
      )}
    </section>
  );
}
