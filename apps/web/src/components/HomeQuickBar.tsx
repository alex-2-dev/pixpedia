import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type OpenResult, type PacksResponse } from '../api';
import { CombatPackArt } from '../card/combat';
import { VipPackArt } from '../card/vip';
import { BookMark } from '../card/pixel';
import { SeasonPackArt } from '../card/season';
import { openPackState, resumeState } from '../pages/openPackState';
import { useSession } from '../session';
import { Missions, useMissions } from './economy/Missions';
import { StreakText, daysLabel } from './economy/Streak';

/** Stocks de packs autres que le pack standard (`GET /me/pack-stock`). */
interface PackStock {
  season: {
    packTypeId: number | null;
    code: string;
    name: string;
    theme?: string;
    available: number;
    bonus: number;
  } | null;
  collection: { packTypeId: number | null; count: number } | null;
  combat: { packTypeId: number | null; count: number } | null;
  clan: { packTypeId: number | null; count: number } | null;
  referral?: { packTypeId: number | null; count: number } | null;
  welcome?: { packTypeId: number | null; count: number } | null;
  /** Pack abonné Pixpedia+ du jour (8 cartes liées). */
  subscriber?: { packTypeId: number | null; count: number } | null;
}

/** Au plus 10 packs par ouverture groupée (comme « Tout ouvrir »). */
const MAX_BATCH = 10;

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
export function HomeQuickBar({ economy }: { economy: boolean }) {
  const navigate = useNavigate();
  const { me } = useSession();
  const missions = useMissions();
  const [stock, setStock] = useState<PackStock | null>(null);
  const [standardId, setStandardId] = useState<number | null>(null);
  const [pending, setPending] = useState<OpenResult[]>([]);
  useEffect(() => {
    api<PackStock>('/me/pack-stock').then(setStock, () => setStock(null));
    api<PacksResponse>('/packs').then(
      (r) => setStandardId(r.packs.find((p) => p.code === 'standard')?.id ?? null),
      () => undefined,
    );
    api<{ openings: OpenResult[] }>('/openings/pending').then(
      (r) => setPending(r.openings),
      () => setPending([]),
    );
  }, []);
  if (!me) return null;

  const done = missions.missions?.filter((m) => m.completed).length ?? 0;
  const total = missions.missions?.length ?? 0;
  const seasonCount = stock?.season ? stock.season.available + stock.season.bonus : 0;
  const hidden = pending.reduce((n, o) => n + o.total - o.revealedCount, 0);
  const packTotal =
    me.packsAvailable +
    seasonCount +
    (stock?.collection?.count ?? 0) +
    (stock?.combat?.count ?? 0) +
    (stock?.clan?.count ?? 0) +
    (stock?.referral?.count ?? 0) +
    (stock?.welcome?.count ?? 0) +
    (stock?.subscriber?.count ?? 0);
  const open = (packTypeId: number | null, count: number) => {
    if (!packTypeId || count < 1) return;
    navigate('/ouverture', {
      state: openPackState(packTypeId, { count: Math.min(MAX_BATCH, count) }),
    });
  };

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
              <StockRow
                testId="stock-standard"
                art={<BookMark size={28} />}
                name="Pack standard"
                detail={`${me.packsAvailable} / ${me.packsMax}`}
                count={me.packsAvailable}
                action={me.packsAvailable > 1 ? 'Tout ouvrir' : 'Ouvrir'}
                onAction={() => (close(), open(standardId, me.packsAvailable))}
              />
              {stock?.season && (
                <StockRow
                  testId="stock-season"
                  art={
                    <SeasonPackArt
                      season={{
                        code: stock.season.code,
                        number: 0,
                        cards: 0,
                        name: stock.season.name,
                        theme: stock.season.theme,
                      }}
                      width={30}
                    />
                  }
                  name={`Pack de saison ${stock.season.code}`}
                  detail={`${stock.season.available} du jour${stock.season.bonus ? ` · ${stock.season.bonus} bonus` : ''}`}
                  count={seasonCount}
                  action="Ouvrir"
                  onAction={() => (close(), open(stock.season!.packTypeId, seasonCount))}
                />
              )}
              {stock?.collection && (
                <StockRow
                  testId="stock-collection"
                  art={<BookMark size={28} />}
                  name="Pack collection"
                  detail="Une Combo ou mieux garantie"
                  count={stock.collection.count}
                  action="Ouvrir"
                  onAction={() => (
                    close(),
                    open(stock.collection!.packTypeId, stock.collection!.count)
                  )}
                />
              )}
              {stock?.combat && (
                <StockRow
                  testId="stock-combat"
                  art={<CombatPackArt width={30} />}
                  name="Pack de combat"
                  detail="Édition Combat, une Combo ou mieux"
                  count={stock.combat.count}
                  action="Ouvrir"
                  onAction={() => (close(), open(stock.combat!.packTypeId, stock.combat!.count))}
                />
              )}
              {stock?.subscriber && (
                <StockRow
                  testId="stock-subscriber"
                  art={<VipPackArt width={30} />}
                  name="Pack VIP Pixpedia+"
                  detail="Un par jour, 8 cartes Variante VIP (liées)"
                  count={stock.subscriber.count}
                  action="Ouvrir"
                  onAction={() => (
                    close(),
                    open(stock.subscriber!.packTypeId, stock.subscriber!.count)
                  )}
                />
              )}
              {stock?.welcome && (
                <StockRow
                  testId="stock-welcome"
                  art={<BookMark size={28} />}
                  name="Pack de bienvenue"
                  detail="Offert par ton parrain, cartes liées 30 jours"
                  count={stock.welcome.count}
                  action="Ouvrir"
                  onAction={() => (close(), open(stock.welcome!.packTypeId, stock.welcome!.count))}
                />
              )}
              {stock?.referral && (
                <StockRow
                  testId="stock-referral"
                  art={<BookMark size={28} />}
                  name="Pack de parrainage"
                  detail="Gagné grâce à tes filleuls"
                  count={stock.referral.count}
                  action="Ouvrir"
                  onAction={() => (
                    close(),
                    open(stock.referral!.packTypeId, stock.referral!.count)
                  )}
                />
              )}
              {stock?.clan && (
                <StockRow
                  testId="stock-clan"
                  art={<BookMark size={28} />}
                  name="Pack de clan"
                  detail="Gagné au coffre, cartes liées"
                  count={stock.clan.count}
                  action="Ouvrir"
                  onAction={() => (close(), open(stock.clan!.packTypeId, stock.clan!.count))}
                />
              )}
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
