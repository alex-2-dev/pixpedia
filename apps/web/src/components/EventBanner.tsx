import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EVENT_TYPE_LABELS } from '@pixpedia/shared';
import { api, type EventSummary } from '../api';
import { useFeature } from '../flags';

/** Bannière d'accueil : l'événement en cours (lot 7), sinon le prochain. */
export function EventBanner() {
  const on = useFeature('FEATURE_EVENTS');
  const [e, setE] = useState<EventSummary | null>(null);
  useEffect(() => {
    if (!on) return;
    api<{ current: EventSummary[]; upcoming: EventSummary[] }>('/events').then(
      (r) => setE(r.current[0] ?? r.upcoming[0] ?? null),
      () => undefined,
    );
  }, [on]);
  if (!on || !e) return null;
  const live = e.status === 'active' || e.status === 'results';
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
