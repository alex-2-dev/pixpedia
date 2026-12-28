import { Link } from 'react-router-dom';
import { EVENT_TYPE_LABELS } from '@pixpedia/shared';
import type { EventSummary } from '../api';
import { useFeature } from '../flags';
import { soonest, useLive } from '../useLive';

/** `pack` : pack du jour du joueur, `null` si l'événement n'en offre pas. */
type CurrentEvent = EventSummary & {
  pack?: { left: number; total: number; collected: boolean; nextAt: string | null } | null;
};

/**
 * Événements de l'accueil (lot 7), quel que soit l'événement : `main` = celui du bloc (en cours,
 * sinon le prochain) ; `collected` = ceux dont les packs du jour sont tous ouverts, réduits à une
 * ligne en bas de page jusqu'au pack suivant. Un événement terminé n'apparaît plus.
 */
export function useHomeEvents(): { main: EventSummary | null; collected: CurrentEvent[] } {
  const on = useFeature('FEATURE_EVENTS');
  const { data } = useLive<{ current: CurrentEvent[]; upcoming: EventSummary[] }>(
    on ? '/events' : null,
    (d) => soonest(d.current.map((e) => e.pack?.nextAt)),
  );
  if (!on || !data) return { main: null, collected: [] };
  const active = data.current.filter((e) => e.status === 'active');
  const collected = active.filter((e) => e.pack?.collected);
  const main = active.length
    ? (active.find((e) => !e.pack?.collected) ?? null)
    : (data.upcoming[0] ?? null);
  return { main, collected };
}

/** Bannière d'accueil : l'événement en cours (lot 7), sinon le prochain. */
export function EventBanner({ event: e }: { event: EventSummary }) {
  const live = e.status === 'active';
  return (
    <Link to={`/evenements/${e.code}`} className="panel event-banner" data-testid="event-banner">
      <span className="px-label event-type">
        {live ? 'Événement en cours' : 'Bientôt'} · {EVENT_TYPE_LABELS[e.type]}
      </span>
      <strong>{e.name}</strong>
      <span className="muted small">
        {live
          ? e.type === 'esport'
            ? 'Pronostique les matchs, gagne des cartes d’équipe.'
            : e.type === 'thematic'
              ? 'Ton pack gratuit du jour t’attend.'
              : 'Participe à l’objectif de toute la communauté.'
          : `Ouvre le ${new Date(e.startsAt).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}.`}
      </span>
    </Link>
  );
}

/** Packs du jour récupérés : une ligne discrète en bas de page. */
export function EventCollectedLine({ event: e }: { event: CurrentEvent }) {
  return (
    <p className="muted small event-collected" data-testid="event-collected">
      {e.pack && e.pack.total > 1 ? 'Packs du jour récupérés' : 'Pack du jour récupéré'} ·{' '}
      <Link to={`/evenements/${e.code}`}>{e.name}</Link>
      {e.pack?.nextAt ? ' · prochain à minuit' : ''}
    </p>
  );
}
