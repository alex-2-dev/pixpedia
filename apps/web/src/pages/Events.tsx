import { PixLoading } from '../pix/PixMoments';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EVENT_TYPE_LABELS } from '@pixpedia/shared';
import {
  api,
  errorMessage,
  type EventMatchView,
  type EventPageView,
  type EventSummary,
} from '../api';
import { Progress } from '../components/Progress';
import { artSrc } from '../components/eventArt';
import { resumeState } from './openPackState';

const when = (s: string) =>
  new Date(s).toLocaleString('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
const day = (s: string) => new Date(s).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });

const COSMETIC_LABEL: Record<string, string> = {
  badge: 'badge de profil',
  frame: 'cadre de profil',
  background: 'fond de profil',
  avatar: 'avatar',
  cardBack: 'dos de carte',
  title: 'titre',
};

function EventTile({ e }: { e: EventSummary }) {
  return (
    <li>
      <Link
        to={`/evenements/${e.code}`}
        className="panel event-tile"
        data-testid={`event-${e.code}`}
      >
        <span className="px-label event-type">{EVENT_TYPE_LABELS[e.type]}</span>
        <strong>{e.name}</strong>
        <span className="muted small">
          {e.status === 'scheduled'
            ? `Ouvre le ${when(e.startsAt)}`
            : e.status === 'ended'
              ? `Terminé le ${day(e.endsAt)}`
              : `Jusqu’au ${when(e.endsAt)}`}
        </span>
      </Link>
    </li>
  );
}

/** Événements (lot 7, §18) : en cours, à venir, archives. Tout est gratuit. */
export function Events() {
  const [data, setData] = useState<{
    current: EventSummary[];
    upcoming: EventSummary[];
    past: EventSummary[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<typeof data>('/events').then(setData, (err) => setError(errorMessage(err)));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <PixLoading />;
  return (
    <section className="friends events-page" data-testid="events">
      <header className="collection-head">
        <h1>Événements</h1>
      </header>
      <p className="muted">
        Pronostics sur les grands tournois, packs à thème, défis de toute la communauté. Tout est
        gratuit : rien ne s’achète pendant un événement.
      </p>
      <h2 className="px-label profile-section">En cours</h2>
      {data.current.length ? (
        <ul className="event-list">
          {data.current.map((e) => (
            <EventTile key={e.code} e={e} />
          ))}
        </ul>
      ) : (
        <p className="muted small">Aucun événement en ce moment.</p>
      )}
      {data.upcoming.length > 0 && (
        <>
          <h2 className="px-label profile-section">À venir</h2>
          <ul className="event-list">
            {data.upcoming.map((e) => (
              <EventTile key={e.code} e={e} />
            ))}
          </ul>
        </>
      )}
      {data.past.length > 0 && (
        <>
          <h2 className="px-label profile-section">Archives</h2>
          <ul className="event-list">
            {data.past.map((e) => (
              <EventTile key={e.code} e={e} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function MatchRow({
  m,
  code,
  onPicked,
}: {
  m: EventMatchView;
  code: string;
  onPicked: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pick = (p: 'a' | 'b') => {
    setPending(true);
    setError(null);
    api(`/events/${code}/predictions`, { method: 'POST', body: { matchId: m.id, pick: p } })
      .then(onPicked, (err) => setError(errorMessage(err)))
      .finally(() => setPending(false));
  };
  const total = m.split ? m.split.a + m.split.b : 0;
  const team = (side: 'a' | 'b') => {
    const name = side === 'a' ? m.teamA : m.teamB;
    const won = m.winner === side;
    const lost = m.winner && m.winner !== side;
    return (
      <button
        type="button"
        className={`event-team${m.pick === side ? ' is-picked' : ''}${won ? ' is-won' : ''}${lost ? ' is-lost' : ''}`}
        disabled={!m.open || pending}
        aria-pressed={m.pick === side}
        onClick={() => pick(side)}
        data-testid={`pick-${m.id}-${side}`}
      >
        <span>{name}</span>
        {m.outsider === side && <span className="px-label event-outsider">Outsider</span>}
        {m.split && total > 0 && (
          <span className="px-label muted">
            {Math.round(((side === 'a' ? m.split.a : m.split.b) / total) * 100)} %
          </span>
        )}
      </button>
    );
  };
  return (
    <li className={`panel event-match status-${m.status}`} data-testid={`match-${m.id}`}>
      <header className="trade-head">
        <span className="px-label muted">{m.phase}</span>
        <span className="px-label muted">
          {m.status === 'cancelled'
            ? 'Annulé'
            : m.winner
              ? m.pick
                ? m.pick === m.winner
                  ? 'Bon pronostic !'
                  : 'Raté'
                : 'Terminé'
              : m.open
                ? `Jusqu’au ${when(m.startsAt)}`
                : 'En cours ou en attente du résultat'}
        </span>
      </header>
      <div className="event-teams">
        {team('a')}
        <span className="px-label muted">VS</span>
        {team('b')}
      </div>
      {error && <p className="error small">{error}</p>}
    </li>
  );
}

/** Pack thématique du jour : ouvert comme les autres packs (même animation, même révélation). */
function ThematicPack({
  code,
  pool,
  active,
}: {
  code: string;
  pool: NonNullable<EventPageView['rules']['pool']>;
  active: boolean;
}) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const open = () => {
    setPending(true);
    setError(null);
    api<{ openingId: number }>(`/events/${code}/pack`, {
      method: 'POST',
      body: { idempotencyKey: crypto.randomUUID() },
    })
      .then(
        (r) => navigate('/ouverture', { state: resumeState([r.openingId]) }),
        (err) => setError(errorMessage(err)),
      )
      .finally(() => setPending(false));
  };
  const theme = [...pool.genres, ...pool.themes, ...pool.franchises, ...pool.platforms].join(', ');
  return (
    <div className="panel friends-block" data-testid="event-pack">
      <h2 className="px-label profile-section">Pack de l’événement</h2>
      <p>
        {pool.dailyPacks} pack{pool.dailyPacks > 1 ? 's' : ''} gratuit
        {pool.dailyPacks > 1 ? 's' : ''} par jour, tiré{pool.dailyPacks > 1 ? 's' : ''} dans les
        jeux du thème ({theme}). La dernière carte est en Édition Arène de l’événement, liée à ton
        compte.
      </p>
      <button
        type="button"
        className="btn"
        disabled={!active || pending}
        onClick={open}
        data-testid="event-pack-open"
      >
        {active ? 'Ouvrir le pack du jour' : 'Événement fermé'}
      </button>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** Page d'un événement : pronostics (esport), pack du jour (thématique) ou jauge (communautaire). */
export function EventDetail() {
  const { code = '' } = useParams();
  const [page, setPage] = useState<EventPageView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<EventPageView>(`/events/${encodeURIComponent(code)}`).then(setPage, (err) =>
      setError(errorMessage(err)),
    );
  }, [code]);
  useEffect(load, [load]);
  if (error) return <p className="error">{error}</p>;
  if (!page) return <PixLoading />;
  const e = page.event;
  const r = page.rules;
  const done = page.collections.filter((c) => c.complete).length;
  return (
    <section className="friends event-detail" data-testid="event-detail">
      <header className="panel event-head">
        <span className="px-label event-type">{EVENT_TYPE_LABELS[e.type]}</span>
        <h1>{e.name}</h1>
        {e.description && <p>{e.description}</p>}
        <p className="px-label muted">
          {day(e.startsAt)} → {day(e.endsAt)}
          {e.status === 'results' && ' · résultats en cours'}
          {e.status === 'ended' && ' · terminé'}
        </p>
        <Link to="/evenements" className="btn-link small">
          ← Tous les événements
        </Link>
      </header>

      {e.type === 'thematic' && r.pool && (
        <ThematicPack code={e.code} pool={r.pool} active={e.status === 'active'} />
      )}

      {page.goal && (
        <div className="panel friends-block" data-testid="event-goal">
          <h2 className="px-label profile-section">Objectif de la communauté</h2>
          <p>
            <strong>{page.goal.label}</strong>
          </p>
          <Progress
            owned={Math.min(page.goal.total, page.goal.target)}
            total={page.goal.target}
            label={page.goal.label}
          />
          <p className="muted small">
            Ta part : {page.goal.mine.toLocaleString('fr-FR')}. Objectif atteint à la fin :
            récompense pour tous les participants.
            {r.rewards.participation &&
              ` Participation : ${COSMETIC_LABEL[r.rewards.participation] ?? r.rewards.participation}.`}
          </p>
        </div>
      )}

      {e.type === 'esport' && (
        <>
          <div className="panel friends-block" data-testid="event-me">
            <p>
              <strong>{page.me.correct}</strong> bon{page.me.correct > 1 ? 's' : ''} pronostic
              {page.me.correct > 1 ? 's' : ''} sur {page.me.played} · {done}/
              {page.collections.length} collection{page.collections.length > 1 ? 's' : ''} complète
              {done > 1 ? 's' : ''}
              {page.me.outsiderCoins > 0 && ` · bonus outsider : ${page.me.outsiderCoins} coins`}
            </p>
            <p className="muted small">
              Chaque bon pronostic donne un pack de {r.packSize} cartes d’équipe (en priorité celles
              qui te manquent, liées à ton compte). Outsider désigné à l’avance : +{r.outsiderCoins}{' '}
              coins s’il gagne ({r.outsiderCap} au plus sur l’événement, compte de 30 jours).
              {r.rewards.participation &&
                ` Participation : ${COSMETIC_LABEL[r.rewards.participation] ?? r.rewards.participation}.`}
              {r.rewards.tiers.map(
                (t) =>
                  ` ${t.count} collection${t.count > 1 ? 's' : ''} : ${COSMETIC_LABEL[t.cosmetic] ?? t.cosmetic}${t.title ? ' et titre' : ''}.`,
              )}
            </p>
          </div>
          <h2 className="px-label profile-section">Matchs</h2>
          {page.matches.length ? (
            <ul className="event-matches-list" data-testid="event-matches">
              {page.matches.map((m) => (
                <MatchRow key={m.id} m={m} code={e.code} onPicked={load} />
              ))}
            </ul>
          ) : (
            <p className="muted small">Les matchs arrivent bientôt.</p>
          )}
          <h2 className="px-label profile-section">Collections</h2>
          {page.collections.map((c) => (
            <div key={c.id} className="panel friends-block" data-testid={`collection-${c.id}`}>
              <header className="trade-head">
                <strong>{c.name}</strong>
                <span className="px-label muted">
                  {c.complete
                    ? '✓ Complète'
                    : `${c.cards.filter((k) => k.owned).length}/${c.cards.length}`}
                </span>
              </header>
              <Progress
                owned={c.cards.filter((k) => k.owned).length}
                total={c.cards.length}
                label={c.name}
              />
              <ul className="team-cards">
                {c.cards.map((k) => (
                  <li key={k.id} className={`team-card${k.owned ? '' : ' is-missing'}`}>
                    {k.owned && k.artworkRef ? (
                      <img
                        src={artSrc(k.artworkRef)}
                        alt=""
                        width={90}
                        height={126}
                        loading="lazy"
                      />
                    ) : k.owned ? (
                      // Visuel pas encore envoyé : initiales de l'équipe, en carte d'événement.
                      <span className="team-card-empty is-owned" aria-hidden="true">
                        {k.name
                          .split(/\s+/)
                          .map((w) => w[0])
                          .join('')
                          .slice(0, 3)
                          .toUpperCase()}
                      </span>
                    ) : (
                      <span className="team-card-empty">?</span>
                    )}
                    <span className="px-label">{k.name}</span>
                    {k.owned > 1 && <span className="px-label muted">×{k.owned}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
