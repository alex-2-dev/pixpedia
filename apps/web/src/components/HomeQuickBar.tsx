import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PackSlot } from '@pixpedia/shared';
import { api, type OpenResult } from '../api';
import { CombatPackArt } from '../card/combat';
import { VipPackArt } from '../card/vip';
import { BookMark } from '../card/pixel';
import { SeasonPackArt } from '../card/season';
import { resumeState } from '../pages/openPackState';
import { useSession } from '../session';
import { batchOf, packInfo } from './packInfo';
import { Missions, useMissions } from './economy/Missions';
import { StreakText, daysLabel } from './economy/Streak';

/**
 * Menu flottant ancré sous son bouton (en bas de l'écran sur mobile), fermé par Échap, un clic
 * à côté ou le bouton lui-même.
 */
function QuickMenu({
  label,
  badge,
  testId,
  name,
  className,
  children,
}: {
  label: ReactNode;
  badge?: ReactNode;
  /** Nom lu par les lecteurs d'écran, quand le texte affiché ne suffit pas (« 🔥 5 »). */
  name?: string;
  className?: string;
  testId: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const opener = button.current;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      // Le focus était dans le menu fermé : il revient sur le bouton qui l'a ouvert.
      if (document.activeElement === document.body) opener?.focus();
    };
  }, [open]);
  return (
    <div className={`quick${className ? ` ${className}` : ''}`} ref={root}>
      <button
        ref={button}
        type="button"
        className={`quick-btn${open ? ' is-open' : ''}`}
        aria-label={name}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        data-testid={testId}
      >
        {label}
        {badge}
      </button>
      {open && (
        <div
          className="quick-menu panel"
          id={id}
          role="dialog"
          aria-label={name}
          data-testid={`${testId}-menu`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** Petit visuel d'un pack dans la liste. */
function StockArt({ slot }: { slot: PackSlot }) {
  if (slot.season) return <SeasonPackArt season={slot.season} width={30} />;
  if (slot.code === 'combat') return <CombatPackArt width={30} />;
  if (slot.code === 'subscriber') return <VipPackArt width={30} />;
  return <BookMark size={28} />;
}

/** Une ligne de « Tous les packs » : visuel, nom, nombre, bouton. */
function StockRow({
  art,
  name,
  detail,
  count,
  action,
  onAction,
  testId,
}: {
  art: ReactNode;
  name: string;
  detail?: string;
  count: number;
  action: string;
  onAction: () => void;
  testId: string;
}) {
  return (
    <li className="stock-row" data-testid={testId}>
      <span className="stock-art" aria-hidden="true">
        {art}
      </span>
      <span className="stock-text">
        <strong>{name}</strong>
        {detail && <span className="muted small">{detail}</span>}
      </span>
      <span className="stock-count px-label">×{count}</span>
      <button type="button" className="btn btn-small" disabled={count < 1} onClick={onAction}>
        {action}
      </button>
    </li>
  );
}

/**
 * Accueil, en haut : la série « 🔥 5 » à gauche (mobile seulement), puis à droite « Missions 2/7 » et « Packs ×N », chacun avec son menu flottant.
 * « Packs » réunit tous les packs du compte (standard, saison, collection, combat) et les
 * tirages pas encore révélés.
 */
export function HomeQuickBar({
  economy,
  packs,
  onOpen,
}: {
  economy: boolean;
  /** Tous les packs du joueur (les mêmes que le carousel), le standard d'abord. */
  packs: PackSlot[];
  onOpen: (slot: PackSlot, count: number) => void;
}) {
  const navigate = useNavigate();
  const { me } = useSession();
  const missions = useMissions();
  const [pending, setPending] = useState<OpenResult[]>([]);
  useEffect(() => {
    api<{ openings: OpenResult[] }>('/openings/pending').then(
      (r) => setPending(r.openings),
      () => setPending([]),
    );
  }, []);
  if (!me) return null;

  const done = missions.missions?.filter((m) => m.completed).length ?? 0;
  const total = missions.missions?.length ?? 0;
  const hidden = pending.reduce((n, o) => n + o.total - o.revealedCount, 0);
  const packTotal = packs.reduce((n, p) => n + p.count, 0);
  // À 0, seuls les packs qui reviennent chaque jour restent dans la liste.
  const listed = packs.filter((p) => p.count > 0 || p.code === 'standard' || p.code === 'season');

  return (
    <div className="home-quick" data-testid="home-quick">
      {economy && me.streak && me.streak.days > 0 && (
        <QuickMenu
          testId="quick-streak"
          className="quick--streak"
          name={`Série de ${daysLabel(me.streak.days)}`}
          label={<span aria-hidden="true">🔥</span>}
          badge={<span className="px-label">{me.streak.days}</span>}
        >
          {(close) => (
            <div className="streak-menu">
              <button
                type="button"
                className="streak-menu__close"
                aria-label="Fermer"
                autoFocus
                onClick={close}
              >
                ×
              </button>
              <h2>Série · {daysLabel(me.streak!.days)}</h2>
              <p>
                <StreakText streak={me.streak!} />
              </p>
            </div>
          )}
        </QuickMenu>
      )}
      {economy && (
        <QuickMenu
          testId="quick-missions"
          label={<span className="px-label">Missions</span>}
          badge={
            <span className={`quick-badge${total && done === total ? ' is-done' : ''}`}>
              {missions.missions ? `${done}/${total}` : '…'}
            </span>
          }
        >
          {() => <Missions {...missions} />}
        </QuickMenu>
      )}
      <QuickMenu
        testId="quick-packs"
        label={<span className="px-label">Packs</span>}
        badge={<span className={`quick-badge${packTotal ? ' is-ready' : ''}`}>{packTotal}</span>}
      >
        {(close) => (
          <div className="stock-menu">
            <h2>Tous les packs</h2>
            <ul className="stock-list">
              {listed.map((p) => {
                const { name, detail } = packInfo(p);
                return (
                  <StockRow
                    key={p.key}
                    testId={`stock-${p.key}`}
                    art={<StockArt slot={p} />}
                    name={name}
                    detail={
                      p.code === 'standard'
                        ? `${me.packsAvailable} / ${me.packsMax}`
                        : p.code === 'season'
                          ? `${p.count - (p.bonus ?? 0)} du jour${p.bonus ? ` · ${p.bonus} bonus` : ''}`
                          : detail
                    }
                    count={p.count}
                    action={batchOf(p) > 1 ? 'Tout ouvrir' : 'Ouvrir'}
                    onAction={() => (close(), onOpen(p, batchOf(p)))}
                  />
                );
              })}
            </ul>
            {hidden > 0 && (
              <button
                type="button"
                className="btn btn-ghost stock-pending"
                onClick={() => {
                  close();
                  navigate('/ouverture', {
                    state: resumeState(pending.map((o) => o.openingId)),
                  });
                }}
              >
                Reprendre le tirage en cours ({hidden} carte{hidden > 1 ? 's' : ''})
              </button>
            )}
          </div>
        )}
      </QuickMenu>
    </div>
  );
}
