import { PixLoading } from '../../pix/PixMoments';
import { outfitOf } from '../../pix/useMyPix';
import { Pix } from '../../pix/Pix';
import { useFeature } from '../../flags';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { CardView } from '@pixpedia/shared';
import { api, errorMessage, type PublicProfile } from '../../api';
import { CardLink } from '../../components/CardLink';
import { Avatar } from '../../components/community/Avatar';
import { ClanEmblem } from '../../components/community/ClanEmblem';
import { FRIEND_LABEL, useFriendActions } from '../../components/community/useFriendActions';
import { useGridCardWidth } from '../../useCardWidth';
import { AdSlot } from '../../ads/AdSlot';
import { SubscriberBadge } from '../../components/SubscriberBadge';
import { FramedAvatar, ProfileBackdrop } from '../../components/cosmetics/ShopLooks';

const date = (s: string) =>
  new Date(s).toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    month: 'long',
    year: 'numeric',
  });

const PRIVACY_TEXT = {
  public: 'Profil public',
  friends: 'Visible par tes amis',
  private: 'Profil privé',
} as const;

/**
 * Profil public d'un joueur (lot 5, spec §25.4) : avatar, titre, statistiques, vitrine de six
 * cartes et comparaison des collections. Rien de saisi librement : tout vient du jeu.
 */
export function Profile() {
  const { username = '' } = useParams();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<CardView[] | null>(null);
  const width = useGridCardWidth(150);
  const [reload, setReload] = useState(0);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const trades = useFeature('FEATURE_TRADES');
  const giftsOn = useFeature('FEATURE_GIFTS');
  const referralOn = useFeature('FEATURE_REFERRAL');
  const actions = useFriendActions(() => setReload((n) => n + 1));

  useEffect(() => {
    let alive = true;
    api<PublicProfile>(`/profiles/${encodeURIComponent(username)}`).then(
      (p) => {
        if (!alive) return;
        setProfile(p);
        setError(null);
        setMissing(null);
      },
      (err) => alive && setError(errorMessage(err)),
    );
    return () => {
      alive = false;
    };
  }, [username, reload]);

  const showMissing = () =>
    api<{ cards: CardView[] }>(`/profiles/${encodeURIComponent(username)}/missing`).then(
      (r) => setMissing(r.cards),
      (err) => setError(errorMessage(err)),
    );

  if (error) return <p className="error">{error}</p>;
  if (!profile) return <PixLoading />;
  const s = profile.stats;
  return (
    <section className="profile" data-testid="profile">
      <header className={`profile-head panel${profile.backgroundRef ? ' has-backdrop' : ''}`}>
        <ProfileBackdrop refId={profile.backgroundRef} />
        <FramedAvatar refId={profile.frameRef}>
          <Avatar
            avatar={profile.avatar}
            color={profile.avatarColor}
            image={profile.avatarImage}
            size={96}
          />
        </FramedAvatar>
        {profile.pix && (
          <span className="profile-pix" data-testid="profile-pix">
            <Pix
              mood={profile.pix.mood}
              outfit={outfitOf(profile.pix)}
              clanColor={profile.pix.clanColor ?? undefined}
              size={5}
              label={`Le Pix de ${profile.username}`}
            />
          </span>
        )}
        <div className="profile-id">
          <h1>
            {profile.username}
            {profile.subscriber && <SubscriberBadge />}
          </h1>
          <p className="px-label profile-title">
            {profile.title}
            {profile.level ? (
              <span className="profile-level" data-testid="profile-level">
                {' '}
                · Niv. {profile.level}
              </span>
            ) : null}
          </p>
          {profile.fan && (
            <Link
              to={`/sets/franchise/${profile.fan.slug}`}
              className="profile-fan px-label"
              data-testid="profile-fan"
            >
              ★ Fan de {profile.fan.label}
            </Link>
          )}
          {profile.clan && (
            <Link
              to={`/clans/${profile.clan.tag}`}
              className="profile-clan"
              data-testid="profile-clan"
            >
              <ClanEmblem emblem={profile.clan.emblem} color={profile.clan.emblemColor} size={24} />
              {profile.clan.name} [{profile.clan.tag}]
            </Link>
          )}
          {profile.memberSince && (
            <p className="muted small">Joueur depuis {date(profile.memberSince)}</p>
          )}
        </div>
        {profile.friend && (
          <div className="profile-self" data-testid="profile-friend">
            {profile.friend === 'none' || profile.friend === 'incoming' ? (
              <button
                type="button"
                className="btn btn-small"
                disabled={actions.pending}
                onClick={() =>
                  profile.friend === 'none'
                    ? actions.add(profile.username)
                    : actions.accept(profile.username)
                }
              >
                {FRIEND_LABEL[profile.friend]}
              </button>
            ) : (
              <span className="px-label profile-title">{FRIEND_LABEL[profile.friend]}</span>
            )}
            {profile.friend !== 'none' && profile.friend !== 'incoming' && (
              <button
                type="button"
                className="btn-link small"
                disabled={actions.pending}
                onClick={() => actions.remove(profile.username)}
              >
                {profile.friend === 'friend' ? 'Retirer de mes amis' : 'Annuler la demande'}
              </button>
            )}
            {trades && profile.visibility === 'full' && (
              <Link
                to={`/echanges/nouveau/${encodeURIComponent(profile.username)}`}
                className="btn btn-ghost btn-small"
                data-testid="profile-trade"
              >
                Proposer un échange
              </Link>
            )}
            {trades && giftsOn && profile.visibility === 'full' && (
              <Link
                to={`/dons/nouveau/${encodeURIComponent(profile.username)}`}
                className="btn btn-ghost btn-small"
                data-testid="profile-gift"
              >
                Offrir une carte
              </Link>
            )}
            <button
              type="button"
              className="btn-link small"
              disabled={actions.pending}
              onClick={() =>
                confirmBlock ? actions.block(profile.username) : setConfirmBlock(true)
              }
              data-testid="profile-block"
            >
              {confirmBlock ? 'Confirmer : bloquer ce joueur' : 'Bloquer'}
            </button>
            {actions.error && <span className="error small">{actions.error}</span>}
          </div>
        )}
        {profile.relation === 'self' && (
          <div className="profile-self">
            {profile.privacy && (
              <span className="px-label muted">{PRIVACY_TEXT[profile.privacy]}</span>
            )}
            <Link to="/profil" className="btn btn-small" data-testid="profile-edit">
              Modifier le profil
            </Link>
            <Link to="/moi/comptes-lies" className="btn btn-ghost btn-small">
              Mes comptes liés
            </Link>
            {referralOn && (
              <Link
                to="/parrainage"
                className="btn btn-ghost btn-small"
                data-testid="profile-referral"
              >
                Parrainage
              </Link>
            )}
            <Link to="/quetes" className="btn btn-ghost btn-small" data-testid="profile-quests">
              Quêtes
            </Link>
            <Link to="/moi/pix" className="btn btn-ghost btn-small" data-testid="profile-my-pix">
              Mon Pix
            </Link>
            {trades && (
              <Link
                to="/succes"
                className="btn btn-ghost btn-small"
                data-testid="profile-achievements"
              >
                Succès
              </Link>
            )}
            <Link to="/reglages" className="btn btn-ghost btn-small" data-testid="profile-settings">
              Paramètres
            </Link>
          </div>
        )}
      </header>

      {profile.visibility === 'card' ? (
        <p className="panel muted" data-testid="profile-private">
          {profile.relation === 'friend'
            ? 'Ce profil est privé.'
            : 'Ce profil est réservé aux amis de ce joueur.'}
        </p>
      ) : (
        <>
          {s && (
            <dl className="profile-stats" data-testid="profile-stats">
              <div>
                <dt>Cartes</dt>
                <dd>{s.cards}</dd>
              </div>
              <div>
                <dt>Hall of Fame</dt>
                <dd>{s.hof}</dd>
              </div>
              <div>
                <dt>Sets complets</dt>
                <dd>{s.setsDone}</dd>
              </div>
              <div>
                <dt>Victoires en duel</dt>
                <dd>{s.duelWins}</dd>
              </div>
              {profile.duel && (
                <div>
                  <dt>Meilleur rang</dt>
                  <dd className="profile-rank">{profile.duel.rank.label}</dd>
                </div>
              )}
            </dl>
          )}

          {!!profile.badges?.length && (
            <ul className="profile-badges" aria-label="Badges">
              {profile.badges.map((b) => (
                <li key={b.ref} className="px-label">
                  {b.label}
                </li>
              ))}
            </ul>
          )}

          <h2 className="px-label profile-section">Vitrine</h2>
          {profile.showcase?.length ? (
            <ul
              className="card-grid profile-showcase"
              data-testid="profile-showcase"
              style={{ ['--card-w' as string]: `${width}px` }}
            >
              {profile.showcase.map((c) => (
                <li key={c.slot} className="card-cell">
                  <CardLink view={c} width={width} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              {profile.relation === 'self'
                ? 'Ta vitrine est vide : choisis jusqu’à six cartes à montrer.'
                : 'Pas encore de carte en vitrine.'}
            </p>
          )}

          {profile.comparison && (
            <div className="panel profile-compare" data-testid="profile-compare">
              <p>
                <strong>{profile.comparison.theyHaveYouMiss}</strong> carte
                {profile.comparison.theyHaveYouMiss > 1 ? 's' : ''} de {profile.username} te manque
                {profile.comparison.theyHaveYouMiss > 1 ? 'nt' : ''} ·{' '}
                <strong>{profile.comparison.youHaveTheyMiss}</strong> des tiennes lui manque
                {profile.comparison.youHaveTheyMiss > 1 ? 'nt' : ''}.
              </p>
              {profile.comparison.theyHaveYouMiss > 0 && !missing && (
                <button type="button" className="btn btn-small" onClick={() => void showMissing()}>
                  Voir les cartes qui me manquent
                </button>
              )}
            </div>
          )}
          {missing && (
            <ul
              className="card-grid"
              data-testid="profile-missing"
              style={{ ['--card-w' as string]: `${width}px` }}
            >
              {missing.map((c) => (
                <li key={c.cardId} className="card-cell">
                  <CardLink view={c} width={width} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <AdSlot place="profile" />
    </section>
  );
}
