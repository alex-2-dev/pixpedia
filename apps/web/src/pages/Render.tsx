import type { PixLook } from '../pix/useMyPix';
import { useEffect, useRef, useState } from 'react';
import { outfitOf } from '../pix/useMyPix';
import { Pix } from '../pix/Pix';
import { useParams } from 'react-router-dom';
import type { CardView } from '@pixpedia/shared';
import { api } from '../api';
import { Card } from '../card/Card';
import { toCardData, type CopyInfo } from '../card/adapt';
import { Avatar } from '../components/community/Avatar';
import { Logo } from '../brand/Logo';

/** Filigrane des images du bot : logo du 25/10, coin bas droit, discret. */
const Watermark = () => (
  <span className="render-watermark" aria-hidden="true">
    <Logo variant="full" size={1} />
  </span>
);

/**
 * Pages de rendu des images du bot Discord (§25.3.4) : photographiées par le service `renderer`
 * (Chromium sans écran), jamais ouvertes par un joueur. Leurs données passent par l'API
 * interne (jeton du bot ajouté par le service de rendu). `data-render-ready` : prête à
 * photographier, images chargées.
 */

type RenderCard = CardView & CopyInfo;

/** Attend le chargement des images, puis signale que la page est prête. */
function useReady(deps: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!deps || !ref.current) return;
    const imgs = [...ref.current.querySelectorAll('img')];
    let cancelled = false;
    Promise.all([
      document.fonts.ready,
      ...imgs.map((i) =>
        i.complete
          ? Promise.resolve()
          : new Promise<void>((r) => {
              i.addEventListener('load', () => r(), { once: true });
              i.addEventListener('error', () => r(), { once: true });
            }),
      ),
    ]).then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [deps]);
  return { ref, ready };
}

export function RenderCardPage() {
  const { copyId } = useParams();
  const [data, setData] = useState<{ username: string; card: RenderCard } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<{ username: string; card: RenderCard }>(
      `/internal/discord/render-data/card/${copyId}`,
    ).then(setData, () => setError(true));
  }, [copyId]);
  const { ref, ready } = useReady(data);
  if (error) return <p data-render-error>Carte introuvable.</p>;
  return (
    <div
      className="render-stage"
      ref={ref}
      data-render-ready={ready || undefined}
      data-testid="render-card"
    >
      {data && <Card data={toCardData(data.card)} width={240} tilt={false} specialBack />}
      {data && <Watermark />}
    </div>
  );
}

interface RenderProfileData {
  username: string;
  level?: number;
  public: boolean;
  profile: {
    avatar: string;
    avatarColor: string;
    avatarImage: string | null;
    title: string;
    clan: { tag: string; name: string } | null;
    duel?: { rank: { label: string } } | null;
    pix?: PixLook | null;
    showcase?: RenderCard[];
  } | null;
  season: {
    code: string;
    name: string;
    set: { owned: number; total: number };
    pass: { tier: number; tiers: number };
    rank: number | null;
  } | null;
}

export function RenderProfilePage() {
  const { userId } = useParams();
  const [data, setData] = useState<RenderProfileData | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<RenderProfileData>(`/internal/discord/render-data/profile/${userId}`).then(setData, () =>
      setError(true),
    );
  }, [userId]);
  const { ref, ready } = useReady(data);
  if (error) return <p data-render-error>Profil introuvable.</p>;
  const p = data?.profile;
  return (
    <div className="render-stage render-profile" ref={ref} data-render-ready={ready || undefined}>
      {data && (
        <>
          <header className="render-profile-head">
            {p && (
              <Avatar avatar={p.avatar} color={p.avatarColor} image={p.avatarImage} size={72} />
            )}
            {p?.pix && (
              <Pix
                mood={p.pix.mood}
                outfit={outfitOf(p.pix)}
                clanColor={p.pix.clanColor ?? undefined}
                size={5}
                still
              />
            )}
            <div>
              <h1>{data.username}</h1>
              {p && <p className="px-label">{p.title}</p>}
              {data.level ? <p className="px-label">Niveau {data.level}</p> : null}
              {p?.clan && (
                <p className="muted">
                  [{p.clan.tag}] {p.clan.name}
                </p>
              )}
            </div>
          </header>
          <dl className="render-profile-stats">
            {p?.duel && (
              <div>
                <dt className="px-label muted">Duel</dt>
                <dd>{p.duel.rank.label}</dd>
              </div>
            )}
            {data.season && (
              <>
                <div>
                  <dt className="px-label muted">{data.season.code}</dt>
                  <dd>
                    {data.season.set.owned}/{data.season.set.total} cartes
                  </dd>
                </div>
                <div>
                  <dt className="px-label muted">Passe</dt>
                  <dd>
                    Palier {data.season.pass.tier}/{data.season.pass.tiers}
                  </dd>
                </div>
                {data.season.rank && (
                  <div>
                    <dt className="px-label muted">Classement</dt>
                    <dd>{data.season.rank}e</dd>
                  </div>
                )}
              </>
            )}
          </dl>
          {p?.showcase && p.showcase.length > 0 && (
            <div className="render-showcase">
              {p.showcase.slice(0, 3).map((c, i) => (
                <Card
                  key={i}
                  data={toCardData({ ...c, discovered: true })}
                  width={160}
                  tilt={false}
                  specialBack
                />
              ))}
            </div>
          )}
          <Watermark />
        </>
      )}
    </div>
  );
}
