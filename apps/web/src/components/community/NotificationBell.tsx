import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { REACTIONS } from '@pixpedia/shared';
import { api, type NotificationItem } from '../../api';
import { Px } from '../../card/pixel';
import { useFeature } from '../../flags';
import { useSession } from '../../session';
import { useFriendActions } from './useFriendActions';

const POLL_MS = 30_000;
const REACTION_LABEL: Record<string, string> = Object.fromEntries(
  REACTIONS.map((r) => [r.key, r.label]),
);

const ago = (s: string) => {
  const min = Math.round((Date.now() - new Date(s).getTime()) / 60_000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;
};

function Line({ n, refresh }: { n: NotificationItem; refresh: () => void }) {
  const from = n.payload.from ?? '';
  const actions = useFriendActions(refresh);
  const who = <Link to={`/joueur/${encodeURIComponent(from)}`}>{from}</Link>;
  return (
    <li className={`notif${n.read ? '' : ' is-unread'}`} data-testid={`notif-${n.kind}`}>
      <p>
        {n.kind === 'friend_request' && <>{who} veut devenir ton ami.</>}
        {n.kind === 'friend_accepted' && <>{who} a accepté ta demande d’ami.</>}
        {n.kind === 'duel_challenge' && <>{who} te défie en duel.</>}
        {n.kind === 'clan_invite' && (
          <>
            {who} t’invite dans le clan {n.payload.clan}.
          </>
        )}
        {n.kind === 'clan_join' &&
          (from ? (
            <>{who} a rejoint ton clan.</>
          ) : (
            <>Ta demande est acceptée : bienvenue dans le clan {n.payload.clan} !</>
          ))}
        {n.kind === 'achievement' && (
          <>
            Succès débloqué : <strong>{n.payload.label}</strong>
            {n.payload.shards ? ` (+${n.payload.shards} éclats)` : ''}.
          </>
        )}
        {n.kind === 'referral' && (
          <>
            {n.payload.step === 'joined' && <>{who} s’est inscrit avec ton code de parrainage.</>}
            {n.payload.step === 'validated_referrer' && (
              <>Un de tes filleuls est validé : un pack arrive !</>
            )}
            {n.payload.step === 'validated_referee' && (
              <>Bienvenue pour de bon : tu as le titre « Recrue ».</>
            )}
            {n.payload.step === 'pack' && <>Pack de parrainage disponible dans « Packs ».</>}
          </>
        )}
        {n.kind === 'event_result' &&
          (n.payload.cancelled ? (
            <>Match annulé ({n.payload.match}) : ton pronostic est annulé.</>
          ) : (
            <>
              Bon pronostic ({n.payload.match}) : {n.payload.cards?.join(', ')}
              {n.payload.coins ? ` et ${n.payload.coins} coins` : ''} !
            </>
          ))}
        {n.kind === 'season_packs' && (
          <>
            +{n.payload.amount ?? 1} pack{(n.payload.amount ?? 1) > 1 ? 's' : ''} de saison
            {n.payload.source === 'pixels'
              ? ' (boutique Pixels)'
              : n.payload.source === 'compensation'
                ? ' (dédommagement)'
                : n.payload.tier
                  ? ` (palier ${n.payload.tier} du passe)`
                  : ''}{' '}
            : <Link to="/saison">ouvre-{(n.payload.amount ?? 1) > 1 ? 'les' : 'le'}</Link>.
          </>
        )}
        {n.kind === 'season_tokens' && (
          <>
            Fin de {n.payload.code} : tes {n.payload.tokens} jetons restants sont devenus{' '}
            {n.payload.shards} éclats.
          </>
        )}
        {n.kind === 'beta_reset_soon' && (
          <>
            Fin de la bêta le{' '}
            {n.payload.date ? new Date(n.payload.date).toLocaleDateString('fr-FR') : 'bientôt'} : ta
            progression sera remise à zéro pour le lancement. Ta carte, ton titre et ton thème de
            testeur restent.
          </>
        )}
        {n.kind === 'event_rewards' && (
          <>Fin de {n.payload.event} : tes récompenses sont dans ton profil.</>
        )}
        {n.kind === 'market_sold' && (
          <>
            Vendu : <strong>{n.payload.card}</strong> (+{n.payload.coins} coins).
          </>
        )}
        {n.kind === 'trade_offer' && <>{who} te propose un échange.</>}
        {n.kind === 'trade_accepted' && <>{who} a accepté ton échange.</>}
        {n.kind === 'trade_declined' && <>{who} a refusé ton échange.</>}
        {n.kind === 'gift_received' &&
          (n.payload.team ? (
            <>
              L’équipe Pixpedia t’offre des cartes
              {typeof n.payload.reason === 'string' ? <> : {n.payload.reason}</> : null}.
            </>
          ) : (
            <>{who} t’a offert des cartes.</>
          ))}
        {n.kind === 'avatar_rejected' && (
          <>Ton image de profil n’a pas été acceptée : ton avatar pixel est revenu.</>
        )}
        {n.kind === 'clan_request' && (
          <>
            {who} demande à entrer dans le clan {n.payload.clan}.
          </>
        )}
        {n.kind === 'reaction' && (
          <>
            {who} a réagi {REACTION_LABEL[n.payload.reaction ?? ''] ?? ''} à ton activité
            {n.payload.card ? ` (${n.payload.card})` : ''}.
          </>
        )}
      </p>
      <span className="px-label muted">{ago(n.createdAt)}</span>
      {n.kind === 'friend_request' && (
        <span className="notif-actions">
          <button
            type="button"
            className="btn btn-small"
            disabled={actions.pending}
            onClick={() => actions.accept(from)}
          >
            Accepter
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={actions.pending}
            onClick={() => actions.remove(from)}
          >
            Refuser
          </button>
        </span>
      )}
      {n.kind === 'trade_offer' && (
        <Link to="/echanges" className="btn btn-small">
          Voir l’échange
        </Link>
      )}
      {n.kind === 'gift_received' && (
        <Link to="/echanges#dons" className="btn btn-small">
          Voir le don
        </Link>
      )}
      {(n.kind === 'clan_invite' || n.kind === 'clan_request') && (
        <Link to="/clan" className="btn btn-small">
          Voir
        </Link>
      )}
      {n.kind === 'duel_challenge' && (
        <Link to="/combat#defis" className="btn btn-small">
          Voir le défi
        </Link>
      )}
      {actions.error && <span className="error small">{actions.error}</span>}
    </li>
  );
}

/**
 * Centre de notifications (lot 5) : demandes d'ami, défis de duel… depuis n'importe quel
 * écran. Compteur relu toutes les 30 s et à chaque changement de page ; ouvrir le panneau
 * marque tout comme lu.
 */
export function NotificationBell() {
  const { me } = useSession();
  const community = useFeature('FEATURE_COMMUNITY');
  const location = useLocation();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const active = !!me && community;

  useEffect(() => {
    if (!active) return;
    const load = () =>
      api<{ unread: number }>('/me/notifications/unread').then(
        (r) => setUnread(r.unread),
        () => undefined,
      );
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [active, location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!active) return null;

  const refresh = () =>
    api<{ unread: number; items: NotificationItem[] }>('/me/notifications').then((r) => {
      setItems(r.items);
      setUnread(r.unread);
      if (r.unread) {
        void api('/me/notifications/read', { method: 'POST' }).then(() => setUnread(0));
      }
    });
  const toggle = () => {
    if (!open) void refresh();
    setOpen(!open);
  };

  return (
    <div className="notif-root" ref={root}>
      <button
        type="button"
        className="notif-bell"
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} non lues` : 'Notifications'}
        onClick={toggle}
        data-testid="notif-bell"
      >
        <Px name="bell" color="currentColor" scale={2} />
        {unread > 0 && (
          <span className="notif-count" data-testid="notif-count">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="notif-panel panel" role="dialog" aria-label="Notifications">
          <header>
            <h2>Notifications</h2>
            <Link to="/amis" onClick={() => setOpen(false)} className="px-label">
              Mes amis
            </Link>
          </header>
          {!items ? (
            <p className="muted">Chargement…</p>
          ) : !items.length ? (
            <p className="muted">Rien de nouveau.</p>
          ) : (
            <ul className="notif-list" data-testid="notif-list">
              {items.map((n) => (
                <Line key={n.id} n={n} refresh={() => void refresh()} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
