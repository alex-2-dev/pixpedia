import { PixLoading } from '../../pix/PixMoments';
import { useMyPix } from '../../pix/useMyPix';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  DUEL_RULES_DEFAULTS,
  POSITIONS,
  RARITIES,
  destroyedThisTurn,
  momentumFactor,
  normalizePosition,
  previewClash,
  type DestroyedUnit,
  type DuelEvent,
  type DuelUnit,
  type FieldRef,
  type Position,
} from '@pixpedia/shared';
import { api, errorMessage } from '../../api';
import { ChargeIcon, CombatPackArt, ShieldIcon, SwordsIcon } from '../../card/combat';
import { toCardData } from '../../card/adapt';
import { Card } from '../../card/Card';
import { useReducedMotionPref } from '../../useReducedMotion';
import { openPackState } from '../openPackState';
import { DuelTile } from './DuelTile';
import type { DuelCardView, DuelGame, DuelHub } from './types';
import { Pix } from '../../pix/Pix';
import { PixBubble } from '../../pix/PixBubble';
import { t } from '../../pix/i18n';
import type { PixKey } from '../../pix/messages.fr';
import { AdSlot } from '../../ads/AdSlot';
import { duelEndShowsAd } from '@pixpedia/shared';

/** Noms des postures (combat v2) ; une ancienne « défense » se lit comme une parade. */
export const POSITION_LABEL: Record<Position, string> = {
  attack: 'Attaque',
  parry: 'Parade',
  charge: 'Charge',
};

export function PositionIcon({ position, size = 14 }: { position: Position; size?: number }) {
  if (position === 'attack') return <SwordsIcon size={size} color="currentColor" />;
  if (position === 'charge') return <ChargeIcon size={size} color="currentColor" />;
  return <ShieldIcon size={size} color="currentColor" />;
}

/** Phrases du résultat d'un tour, du point de vue du joueur (`me`). */
export function describeEvents(
  events: DuelEvent[],
  me: 0 | 1,
  /** Nom (et rareté) d'une carte détruite, pour « Tu as détruit Halo 3 (Boss) ». */
  named: (uid: number) => string | null = () => null,
  familyPct = Math.round(DUEL_RULES_DEFAULTS.familyBonus * 100),
): string[] {
  const who = (s: 0 | 1) => (s === me ? 'Toi' : 'L’adversaire');
  const whose = (s: 0 | 1) => (s === me ? 'Ta carte' : 'Sa carte');
  const lines: string[] = [];
  const HIT: Record<string, string> = {
    attack: 'frappe',
    riposte: 'riposte',
    charge: 'charge',
    interrupt: 'coupe la charge',
  };
  for (const e of events) {
    if (e.type === 'pass') lines.push(`${who(e.side)} : pas assez d’énergie, pas de carte posée.`);
    if (e.type === 'retreat')
      lines.push(
        e.side === me ? 'Relève : ta carte revient en main.' : 'L’adversaire fait la relève.',
      );
    if (e.type === 'clash') {
      const mine = normalizePosition(e.positions[me]);
      const theirs = normalizePosition(e.positions[me === 0 ? 1 : 0]);
      lines.push(
        e.winner === null
          ? `${POSITION_LABEL[mine]} contre ${POSITION_LABEL[theirs]}.`
          : e.winner === me
            ? `Ta ${POSITION_LABEL[mine]} bat sa ${POSITION_LABEL[theirs]} !`
            : `Sa ${POSITION_LABEL[theirs]} bat ta ${POSITION_LABEL[mine]}.`,
      );
    }
    if (e.type === 'hit') {
      const verb = HIT[e.kind ?? (e.riposte ? 'riposte' : 'attack')] ?? 'frappe';
      lines.push(
        `${whose(e.from)} ${verb} : −${e.damage} PV${e.familyBonus ? ` (+${familyPct} % de famille)` : ''}.`,
      );
    }
    if (e.type === 'energy' && e.side === me) lines.push(`Deux parades : +${e.amount} d’énergie.`);
    if (e.type === 'destroyed') {
      const name = named(e.uid);
      lines.push(
        name
          ? e.side === me
            ? `Ta carte ${name} est KO.`
            : `KO ! Tu as battu ${name}.`
          : e.side === me
            ? 'Ta carte est KO.'
            : 'KO ! Sa carte est battue.',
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
  // Anciens duels (v1, sans « clash ») : deux défenses.
  const positions = events.filter((e) => e.type === 'position');
  if (
    !events.some((e) => e.type === 'clash') &&
    positions.length === 2 &&
    positions.every((p) => p.type === 'position' && normalizePosition(p.position) === 'parry')
  ) {
    lines.push('Deux défenses : rien ne se passe.');
  }
  return lines;
}

/** Astuce des premiers duels contre un bot (§23.0 bis, combat v2). */
function tipFor(game: DuelGame): string | null {
  const mine = game.view.me.field;
  const theirs = game.view.opponent.field;
  const last = game.view.opponent.history.at(-1);
  if (!mine && game.view.me.playable.length) return 'Choisis une carte de ta main à poser.';
  if (mine && !theirs)
    return 'Pas de carte en face : attaque (1 carte défaussée) ou charge (2 cartes).';
  if (mine && theirs) {
    if (last === 'parry') return 'Il a paré au dernier tour : une charge brise sa garde.';
    if (last === 'charge') return 'Il a chargé : une attaque coupe la charge.';
    if (last === 'attack') return 'Il a attaqué : la parade bloque et riposte.';
    if (mine.unit.hp / mine.unit.card.hp < 0.3 && game.view.me.retreatable.length)
      return 'Ta carte est presque KO : la relève la ramène en main.';
  }
  return null;
}

const REASON: Record<string, string> = {
  ko: 'KO',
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
  // Relève (combat v2) : la carte en jeu revient en main, `play` la remplace.
  const [retreat, setRetreat] = useState(false);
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
  const familyPct = useRef(Math.round(DUEL_RULES_DEFAULTS.familyBonus * 100));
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
            const lines = describeEvents(g.last.events, g.side, named, familyPct.current);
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
            setRetreat(false);
          }
          before.current = g;
        },
        (err: unknown) => setError(errorMessage(err)),
      ),
    [duelId],
  );

  useEffect(() => {
    load();
    api<DuelHub>('/duel').then(
      (h) => {
        familyPct.current = Math.round(h.rules.familyBonus * 100);
        setHub(h);
      },
      () => undefined,
    );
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
      if (over > 0) setFieldW((w) => Math.max(MIN_FIELD_W, w - Math.ceil(over / 2.8)));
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
  const rules = hub?.rules ?? DUEL_RULES_DEFAULTS;
  const retreating = retreat && !mustPose && play !== null;
  const canSubmit =
    !game.myChoiceLocked &&
    game.status === 'active' &&
    (!mustPose || play !== null || !me.playable.length) &&
    (!retreat || mustPose || play !== null);
  // Énergie qui restera pour charger, après la pose ou la relève.
  const pickedCost = me.hand.find((u) => u.uid === play)?.card.cost ?? 0;
  const energyLeft =
    me.energy - (mustPose ? pickedCost : retreating ? pickedCost + rules.retreatCost : 0);
  const canCharge = energyLeft >= rules.chargeCost;
  const chosen: Position = position === 'charge' && !canCharge ? 'attack' : position;
  const myHistory = me.history.map(normalizePosition);
  const streak = (p: Position) => {
    let n = 1;
    for (let i = myHistory.length - 1; i >= 0 && myHistory[i] === p; i--) n++;
    return n;
  };
  const posing = mustPose || retreating ? (me.hand.find((u) => u.uid === play) ?? null) : null;
  const preview = previewClash(view, chosen, rules, posing);
  const theirLast = them.history.map(normalizePosition).slice(-3);
  const stepIdx = stepAt.turn === view.turn ? stepAt.idx : 0;
  const setStepIdx = (idx: number) => setStepAt({ turn: view.turn, idx });
  const step = steps[stepIdx];
  const tip = !tutorial && hub?.tips && game.status === 'active' ? tipFor(game) : null;

  const submit = async () => {
    setBusy(true);
    try {
      await api(`/duels/${duelId}/choice`, {
        method: 'POST',
        body: {
          turn: view.turn,
          play: mustPose || retreating ? play : null,
          position: chosen,
          ...(retreating ? { retreat: true } : {}),
        },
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
        {duelEndShowsAd(game.mode, true) && <AdSlot place="duel_end" />}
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
        className={`duel-slot is-${normalizePosition(f.position)}${hit ? ' is-hit' : ''}`}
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
        <span className={`duel-pos-chip is-${normalizePosition(f.position)}`}>
          <PositionIcon position={normalizePosition(f.position)} size={12} />
          <span className="px-label">{POSITION_LABEL[normalizePosition(f.position)]}</span>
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

  /** KO infligés (●) sur le nombre à atteindre. */
  const koPips = (ko: number, label: string, testId: string) => (
    <span
      className="duel-ko"
      aria-label={`${label} : ${ko} KO sur ${view.koToWin}`}
      data-testid={testId}
    >
      {Array.from({ length: view.koToWin }, (_, i) => (
        <span key={i} className={i < ko ? 'is-on' : undefined} />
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
          {view.suddenDeath > 1 && (
            <span className="duel-sudden" data-testid="duel-sudden">
              Mort subite ×{view.suddenDeath.toFixed(1).replace('.', ',')}
            </span>
          )}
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
              <strong>
                {game.opponent ?? 'Bot'} {koPips(them.ko, 'Ses KO', 'their-ko')}
              </strong>
              <span className="px-label muted">
                {them.left} cartes · {them.hand} en main
                {theirLast.length > 0 && (
                  <span
                    className="duel-last"
                    data-testid="their-last"
                    title="Ses dernières postures"
                  >
                    {theirLast.map((p, i) => (
                      <PositionIcon key={i} position={p} size={10} />
                    ))}
                  </span>
                )}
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
          {!result && !(preview && !game.myChoiceLocked) && (
            <span className="duel-vs" aria-hidden="true">
              VS
            </span>
          )}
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
          {/* Aperçu des dégâts (combat v2) : dans la zone centrale, hors résultat du tour. */}
          {!result && preview && !game.myChoiceLocked && (
            <ul className="duel-preview" data-testid="duel-preview" aria-label="Dégâts prévus">
              {preview.map((x) => (
                <li
                  key={x.theirs}
                  className={`is-${x.outcome}`}
                  title={`S’il ${x.theirs === 'attack' ? 'attaque' : x.theirs === 'parry' ? 'pare' : 'charge'}`}
                >
                  <span
                    className="duel-preview-vs"
                    aria-label={`Contre ${POSITION_LABEL[x.theirs]}`}
                  >
                    <PositionIcon position={x.theirs} size={11} />
                  </span>
                  {x.dealt > 0 && (
                    <span className="duel-preview-dealt">
                      +{x.dealt}
                      {x.koThem && <b> KO</b>}
                    </span>
                  )}
                  {x.taken > 0 && (
                    <span className="duel-preview-taken">
                      −{x.taken}
                      {x.koMe && <b> tombe</b>}
                    </span>
                  )}
                  {!x.dealt && !x.taken && (
                    <span className="muted">{x.energy ? `+${x.energy} ⚡` : 'rien'}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!result && !preview && me.field && !them.field && !game.myChoiceLocked && (
            <p className="duel-preview-note px-label muted">
              {them.hand > 0 && them.energy > 0
                ? 'Il va poser une carte, tu ne sais pas laquelle : choisis ta posture.'
                : 'Pas de carte en face : l’attaque fait défausser 1 carte, la charge 2.'}
            </p>
          )}
          {!result && !preview && tip && <p className="duel-tip px-label">{tip}</p>}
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
            aria-label="Posture"
            data-tuto={step?.highlight === 'position' ? 'hl' : undefined}
          >
            {POSITIONS.map((p) => {
              const loss = Math.round((1 - momentumFactor(streak(p), rules)) * 100);
              const off = p === 'charge' && !canCharge;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={chosen === p}
                  className={`duel-pos-btn is-${p}${chosen === p ? ' is-on' : ''}`}
                  disabled={game.myChoiceLocked || off}
                  onClick={() => setPosition(p)}
                  data-testid={`pos-${p}`}
                  title={off ? `La charge coûte ${rules.chargeCost} énergie` : undefined}
                >
                  <PositionIcon position={p} />
                  {POSITION_LABEL[p]}
                  {p === 'charge' && <span className="duel-pos-cost">⚡{rules.chargeCost}</span>}
                  {loss > 0 && <span className="duel-pos-elan">élan −{loss} %</span>}
                </button>
              );
            })}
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
            {koPips(me.ko, 'Tes KO', 'my-ko')} {me.left} cartes · {me.deck} dans le deck
          </span>
          {!mustPose && !game.myChoiceLocked && me.retreatable.length > 0 && (
            <button
              type="button"
              className={`btn btn-small duel-retreat${retreat ? ' is-on' : ' btn-ghost'}`}
              aria-pressed={retreat}
              onClick={() => {
                setRetreat(!retreat);
                setPlay(null);
              }}
              data-testid="duel-retreat"
              data-tuto={step?.highlight === 'field' ? 'hl' : undefined}
            >
              {retreat ? 'Annuler la relève' : `Relève · ⚡${rules.retreatCost} + coût`}
            </button>
          )}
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
            const can =
              !game.myChoiceLocked &&
              ((mustPose && me.playable.includes(u.uid)) ||
                (retreat && me.retreatable.includes(u.uid)));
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
              : retreat && play === null
                ? 'Choisis la remplaçante'
                : `Valider · ${POSITION_LABEL[chosen]}`}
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
            <li>
              Mets {view.koToWin} cartes adverses KO pour gagner. Chaque tour, les deux joueurs
              choisissent en même temps, face cachée.
            </li>
            <li>
              +{rules.energyPerTurn} d’énergie par tour ({rules.energyMax} au plus) ; poser une
              carte coûte son coût.
            </li>
            <li>
              <strong>Attaque</strong> bat Charge (la charge est coupée, +
              {Math.round(rules.interruptBonus * 100)} %). <strong>Parade</strong> bat Attaque
              (l’attaque passe à {Math.round(rules.parryBlock * 100)} %, la parade riposte avec sa
              DEF). <strong>Charge</strong> ({rules.chargeCost} énergie) bat Parade (×
              {String(rules.chargeMultiplier).replace('.', ',')}, DEF ignorée).
            </li>
            <li>
              Même posture des deux côtés : deux attaques ou deux charges, la plus rapide (VIT)
              frappe d’abord ; deux parades, +{rules.parryEnergy} énergie chacun. Dégâts : ATK − DEF
              ÷ 2, {rules.minDamage} au moins.
            </li>
            <li>
              Élan : rejouer la même posture l’affaiblit (−{Math.round(rules.momentum[0] * 100)} %,
              puis −{Math.round(rules.momentum[1] * 100)} %).
            </li>
            <li>
              Relève : ta carte revient en main avec ses PV, une autre la remplace (
              {rules.retreatCost} énergie + son coût).
            </li>
            <li>
              Familles en roue : Action → Stratégie → Réflexion → Tir → Course & Sport → RPG &
              Aventure → Action, +{Math.round(rules.familyBonus * 100)} % de dégâts à la suivante.
            </li>
            <li>
              Mort subite dès le tour {rules.suddenDeathFrom} : +
              {Math.round(rules.suddenDeathStep * 100)} % de dégâts par tour. Après {rules.maxTurns}{' '}
              tours, le moins de KO subis gagne, puis le plus de PV.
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
