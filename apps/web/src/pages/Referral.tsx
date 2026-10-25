import { PixLoading } from '../pix/PixMoments';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { PlayerLink } from '../components/community/PlayerLink';

interface ReferralView {
  code: string;
  rules: {
    activeDays: number;
    windowDays: number;
    weeklyReferrerPacks: number;
    tiers: { count: number; cosmetic: string; title: string | null }[];
  };
  validated: number;
  packsOwed: number;
  referees: {
    username: string;
    status: 'pending' | 'validated' | 'rejected' | 'review';
    since: string;
    activeDays: number;
    validatedAt: string | null;
    collection: boolean;
  }[];
  referrer: { username: string; status: string } | null;
  canChoose: boolean;
}

const COSMETIC: Record<string, string> = {
  badge: 'badge de profil',
  frame: 'cadre de profil',
  background: 'fond de profil',
  avatar: 'avatar',
  cardBack: 'dos de carte',
};

const STATUS = {
  pending: 'En cours',
  validated: 'Validé',
  rejected: 'Refusé',
  review: 'En vérification',
} as const;

/** Parrainage (lot 8, §22) : mon code et mon lien, mes filleuls, choisir mon parrain. */
export function Referral() {
  const [view, setView] = useState<ReferralView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    api<ReferralView>('/referral').then(setView, (err) => setError(errorMessage(err)));
  }, []);
  useEffect(load, [load]);
  if (error && !view) return <p className="error">{error}</p>;
  if (!view) return <PixLoading />;
  const link = `${new URL(import.meta.env.BASE_URL, window.location.origin).href}inscription?parrain=${view.code}`;
  const share = async () => {
    const data = {
      title: 'Pixpedia',
      text: 'Rejoins-moi sur Pixpedia, le jeu de cartes des jeux vidéo !',
      url: link,
    };
    if (navigator.canShare?.(data)) {
      await navigator.share(data).catch(() => undefined);
      return;
    }
    await navigator.clipboard?.writeText(link).then(
      () => setCopied(true),
      () => undefined,
    );
  };
  const choose = () =>
    api<{ referrer: string }>('/referral', { method: 'POST', body: { code } }).then(
      (r) => {
        setMsg(`${r.referrer} est ton parrain. Un pack de bienvenue t’attend dans « Packs » !`);
        load();
      },
      (err) => setError(errorMessage(err)),
    );
  return (
    <section className="friends referral" data-testid="referral">
      <header className="collection-head">
        <h1>Parrainage</h1>
      </header>
      <div className="panel friends-block">
        <h2 className="px-label profile-section">Ton code</h2>
        <p className="referral-code px-label" data-testid="referral-code">
          {view.code}
        </p>
        <div className="friend-actions">
          <button
            type="button"
            className="btn btn-small"
            onClick={() => void share()}
            data-testid="referral-share"
          >
            Partager mon lien
          </button>
          {copied && <span className="success small">Lien copié.</span>}
        </div>
        <p className="muted small">
          Ton ami reçoit un pack de bienvenue en plus. Quand il a ouvert un pack au moins{' '}
          {view.rules.activeDays} jours sur ses {view.rules.windowDays} premiers, tu gagnes un pack,
          et un autre à sa première collection terminée ({view.rules.weeklyReferrerPacks} pack par
          semaine au plus).
          {view.rules.tiers.map(
            (t) =>
              ` ${t.count} filleuls : ${t.title ? `titre « ${t.title} »` : (COSMETIC[t.cosmetic] ?? t.cosmetic)}.`,
          )}
        </p>
        <p className="px-label muted">
          {view.validated} filleul{view.validated > 1 ? 's' : ''} validé
          {view.validated > 1 ? 's' : ''}
          {view.packsOwed > 0 &&
            ` · ${view.packsOwed} pack${view.packsOwed > 1 ? 's' : ''} à venir`}
        </p>
      </div>

      <div className="panel friends-block">
        <h2 className="px-label profile-section">Mes filleuls</h2>
        {view.referees.length ? (
          <ul className="friend-list" data-testid="referees">
            {view.referees.map((r) => (
              <li key={r.username}>
                <PlayerLink username={r.username} />
                <span className="px-label muted">
                  {STATUS[r.status]}
                  {r.status === 'pending' && ` · ${r.activeDays}/${view.rules.activeDays} jours`}
                  {r.collection && ' · collection terminée'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Pas encore de filleul : partage ton lien !</p>
        )}
      </div>

      {view.referrer ? (
        <p className="muted small">
          Ton parrain : <PlayerLink username={view.referrer.username} />
        </p>
      ) : (
        view.canChoose && (
          <div className="panel friends-block" data-testid="referral-choose">
            <h2 className="px-label profile-section">Un ami t’a fait venir ?</h2>
            <p className="muted small">
              Entre son code dans les 7 jours qui suivent ton inscription.
            </p>
            <div className="friend-actions">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={12}
                aria-label="Code de parrainage"
              />
              <button
                type="button"
                className="btn btn-small"
                disabled={!code}
                onClick={() => void choose()}
              >
                Valider
              </button>
            </div>
          </div>
        )
      )}
      {msg && <p className="success">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
