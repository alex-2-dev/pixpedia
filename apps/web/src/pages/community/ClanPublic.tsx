import { PixLoading } from '../../pix/PixMoments';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { RARITY_KEYS, SET_TYPES } from '@pixpedia/shared';
import { api, errorMessage, type PublicClanView } from '../../api';
import { Avatar } from '../../components/community/Avatar';
import { ClanEmblem } from '../../components/community/ClanEmblem';
import { CommunityNav } from '../../components/community/CommunityNav';
import { PlayerLink } from '../../components/community/PlayerLink';
import { Progress } from '../../components/Progress';
import { RECRUIT_LABEL } from './Clan';

const RARITY_TEXT: Record<string, string> = {
  starter: 'Starter',
  bonus: 'Bonus',
  combo: 'Combo',
  boss: 'Boss',
  final: 'Boss final',
  hof: 'Hall of Fame',
};
const ROLE_LABEL = { leader: 'Chef', officer: 'Officier', member: 'Membre' } as const;

/**
 * Fiche d'un clan : membres et codex de clan (une carte compte dès qu'un membre la possède ;
 * rien n'est partagé ni transféré).
 */
export function ClanPublic() {
  const { tag = '' } = useParams();
  const [view, setView] = useState<PublicClanView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<PublicClanView>(`/clans/${encodeURIComponent(tag)}`).then(setView, (err) =>
      setError(errorMessage(err)),
    );
  }, [tag]);
  useEffect(load, [load]);
  if (error) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;
  const c = view.clan;
  const join = () =>
    api(`/clans/${c.tag}/join`, { method: 'POST' }).then(load, (err) =>
      setError(errorMessage(err)),
    );

  return (
    <section className="friends clan-page" data-testid="clan-public">
      <header className="collection-head">
        <h1>Communauté</h1>
      </header>
      <CommunityNav />
      <header className="panel clan-head">
        <ClanEmblem emblem={c.emblem} color={c.emblemColor} size={72} />
        <div className="profile-id">
          <h2>
            {c.name} <span className="px-label clan-tag">[{c.tag}]</span>
          </h2>
          <p className="muted">« {c.mottoText} »</p>
          <p className="px-label muted">
            {c.members}/{view.maxMembers} membres · {RECRUIT_LABEL[c.recruit]}
          </p>
        </div>
        {view.mine ? (
          <Link to="/clan" className="btn btn-ghost btn-small">
            Mon clan
          </Link>
        ) : view.request === 'request' ? (
          <span className="px-label muted">Demande envoyée</span>
        ) : view.request === 'invite' || (c.recruit !== 'invite' && c.members < view.maxMembers) ? (
          <button type="button" className="btn btn-small" onClick={() => void join()}>
            {view.request === 'invite' || c.recruit === 'open' ? 'Rejoindre' : 'Demander à entrer'}
          </button>
        ) : null}
      </header>

      <div className="panel friends-block" data-testid="clan-codex">
        <h2 className="px-label profile-section">Codex du clan</h2>
        <dl className="profile-stats">
          <div>
            <dt>Cartes</dt>
            <dd>{view.codex.cards}</dd>
          </div>
          <div>
            <dt>Sets complets</dt>
            <dd>{view.codex.setsDone}</dd>
          </div>
          {[...RARITY_KEYS]
            .reverse()
            .slice(0, 3)
            .map((r) => (
              <div key={r}>
                <dt>{RARITY_TEXT[r]}</dt>
                <dd>{view.codex.byRarity[r] ?? 0}</dd>
              </div>
            ))}
        </dl>
        {view.codex.closestSets.length > 0 && (
          <>
            <h3 className="px-label profile-section">Sets les plus avancés</h3>
            <ul className="clan-objectives">
              {view.codex.closestSets.map((s) => (
                <li key={`${s.type}-${s.key}`}>
                  <span>
                    <Link to={`/sets/${s.type}/${s.key}`}>{s.name}</Link>{' '}
                    <span className="px-label muted">
                      {SET_TYPES.find((t) => t.type === s.type)?.label}
                    </span>
                  </span>
                  <Progress owned={s.owned} total={s.total} label={s.name} />
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="muted small">
          Une carte compte dès qu’un membre la possède. Les cartes restent à leurs propriétaires.
        </p>
      </div>

      <div className="panel friends-block">
        <h2 className="px-label profile-section">Membres</h2>
        <ul className="friend-list">
          {view.members.map((m) => (
            <li key={m.username}>
              <span className="friend-who">
                <Avatar avatar={m.avatar} color={m.avatarColor} image={m.avatarImage} size={32} />
                <PlayerLink username={m.username} />
              </span>
              <span className={`px-label clan-role clan-role--${m.role}`}>
                {ROLE_LABEL[m.role]}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
