import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  SUBSCRIBER_PACK_CODE,
  CLASSIC_PACK_ODDS,
  formatChance,
  perCardChance,
  type Rarity,
  type SeasonSeal,
  type SlotOdds,
} from '@pixpedia/shared';
import {
  api,
  ApiError,
  errorMessage,
  type DrawnCard,
  type OpenResult,
  type PackType,
} from '../api';
import { toCardData } from '../card/adapt';
import { PackOpening } from '../features/pack-opening/PackOpening';
import type { OpeningCard, RevealSource } from '../features/pack-opening/types';
import { useSession } from '../session';
import { useReducedMotionPref } from '../useReducedMotion';
import { openPackState, type OpenPackState } from './openPackState';

/**
 * Inscrit la reprise dans l'entrée d'historique courante (`history.state.usr`, là où React Router
 * range l'état de navigation) et ramène l'adresse à `/ouverture`, sans notifier le routeur.
 */
function rememberResume(resume: number[], recap = false) {
  const current = (window.history.state ?? {}) as { usr?: Partial<OpenPackState> | null };
  window.history.replaceState(
    { ...current, usr: { ...current.usr, resume, recap } },
    '',
    `${import.meta.env.BASE_URL}ouverture`,
  );
}

/** Packs ouverts ou révélés par requête groupée (limite du serveur). */
const OPEN_BATCH_MAX = 20;

/**
 * Ouverture d'un ou plusieurs packs. Les tirages sont décidés par le serveur (spec §8.4) dès
 * l'arrivée sur l'écran, mais il ne dévoile chaque carte qu'au toucher qui la retourne (règle
 * anti-fuite) : `/packs/openings/:id/reveal`, ou `reveal-all` pour « Tout révéler ».
 */
export function OpenPack() {
  const location = useLocation();
  const navigate = useNavigate();
  const { me, setMe, refresh } = useSession();
  const reduced = useReducedMotionPref();
  const [params] = useSearchParams();
  const state = location.state as Partial<OpenPackState> | null;
  // Reprise d'un tirage déjà ouvert : par l'état de l'historique (`resumeState`). Les anciennes
  // adresses `?reprise=12,13&recap=1` (favoris, liens déjà partagés) marchent encore, puis
  // l'adresse est nettoyée.
  const legacyIds = (params.get('reprise') ?? '')
    .split(',')
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);
  const resumeIds = state?.resume?.length ? state.resume : legacyIds;
  const recap = state?.resume?.length ? !!state.recap : params.get('recap') === '1';
  const resume = resumeIds.length ? (recap ? 'recap' : 'reveal') : undefined;
  const keys = resume ? undefined : state?.keys;
  const [resumedType, setResumedType] = useState<number | undefined>(undefined);
  const packTypeId = state?.packTypeId ?? resumedType;
  const [source, setSource] = useState<RevealSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<OpenResult | null>(null);
  const [pack, setPack] = useState<{
    name: string;
    odds: SlotOdds[];
    season?: SeasonSeal;
    combat?: boolean;
    vip?: boolean;
  }>({
    name: 'Pack',
    odds: CLASSIC_PACK_ODDS,
  });

  useEffect(() => {
    if (!packTypeId) return;
    api<PackType>(`/packs/${packTypeId}`).then(
      (p) =>
        setPack({
          name: p.name,
          odds: p.odds,
          season: p.season,
          combat: p.code === 'combat',
          vip: p.code === SUBSCRIBER_PACK_CODE,
        }),
      () => {},
    );
  }, [packTypeId]);

  // Ancienne adresse `?reprise=` : même reprise, adresse ramenée à `/ouverture`.
  useEffect(() => {
    if (legacyIds.length && !state?.resume?.length) rememberResume(legacyIds, recap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reprise : les ouvertures sont relues sur le serveur (cartes révélées seulement).
  useEffect(() => {
    if (!resume) return;
    let cancelled = false;
    Promise.all(resumeIds.map((id) => api<OpenResult>(`/packs/openings/${id}`))).then(
      (openings) => {
        if (cancelled) return;
        setResumedType(openings[0]!.packTypeId);
        setSource(serverSource(openings));
      },
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeIds.join()]);

  useEffect(() => {
    if (!packTypeId || !keys?.length) return;
    let cancelled = false;
    (async () => {
      const opened: OpenResult[] = [];
      const useShards = state?.useShards ?? false;
      const partial = (err: unknown) =>
        opened.length
          ? `Seuls ${opened.length} pack${opened.length > 1 ? 's ont pu être ouverts' : ' a pu être ouvert'}. ${errorMessage(err)}`
          : errorMessage(err);
      try {
        if (keys.length === 1) {
          opened.push(
            await api<OpenResult>('/packs/open', {
              method: 'POST',
              body: { packTypeId, idempotencyKey: keys[0], useShards },
            }),
          );
        } else {
          // Plusieurs packs : une requête par lot de 20 (05/12), ouverts dans l'ordre par le
          // serveur ; au premier refus, il renvoie ceux déjà ouverts avec l'erreur.
          for (let from = 0; from < keys.length; from += OPEN_BATCH_MAX) {
            const r = await api<{ openings: OpenResult[]; error?: string }>('/packs/open-batch', {
              method: 'POST',
              body: {
                packTypeId,
                idempotencyKeys: keys.slice(from, from + OPEN_BATCH_MAX),
                useShards,
              },
            });
            opened.push(...r.openings);
            if (r.error) {
              if (!cancelled) setError(partial(new ApiError(409, r.error)));
              break;
            }
          }
        }
      } catch (err) {
        if (!cancelled) setError(partial(err));
      }
      if (cancelled || !opened.length) return;
      // L'entrée d'historique désigne désormais ce tirage : rafraîchir, ou revenir d'une fiche,
      // le reprend là où il en est (sans repasser par React Router, pour ne pas remonter
      // l'écran en cours). L'adresse reste `/ouverture`.
      rememberResume(opened.map((o) => o.openingId));
      setSource(serverSource(opened));
      setLast(opened[opened.length - 1]!);
    })();
    return () => {
      cancelled = true;
    };
    // Les clés suffisent à identifier les tirages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packTypeId, keys?.join()]);

  // Stock et éclats à jour dans l'en-tête dès que les tirages sont connus.
  useEffect(() => {
    if (last && me) {
      setMe({
        ...me,
        packsAvailable: last.packsAvailable,
        nextPackAt: last.nextPackAt,
        pityCounter: last.pityCounter,
        shards: last.shards,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);

  if (!resume && (!packTypeId || !keys?.length)) return <Navigate to="/" replace />;

  const count = resume ? resumeIds.length : keys!.length;
  const stock = last?.packsAvailable ?? me?.packsAvailable ?? 0;
  const canReplay = !state?.paid && Boolean(packTypeId) && stock > 0;
  const replayCount = Math.min(count, stock);

  return (
    <PackOpening
      packCount={source ? source.slots[source.slots.length - 1]! : count}
      packName={pack.name}
      season={pack.season}
      combat={pack.combat}
      vip={pack.vip}
      source={source}
      error={error}
      reduced={reduced}
      hofSeen={me?.hofSeen ?? true}
      username={me?.username}
      chance={(r: Rarity) => formatChance(perCardChance(r, pack.odds))}
      replayLabel={
        canReplay
          ? `Rejouer (${replayCount} pack${replayCount > 1 ? 's' : ''})`
          : 'Retour aux packs'
      }
      onAddToCodex={() => {
        void refresh();
        navigate('/codex');
      }}
      onReplay={() =>
        canReplay
          ? navigate('/ouverture', { state: openPackState(packTypeId!, { count: replayCount }) })
          : navigate('/')
      }
      resume={resume}
      onOpenCard={(cardId, version) =>
        navigate(`/carte/${cardId}${version ? `?version=${version}` : ''}`)
      }
      onClose={() => navigate('/')}
      onHofSeen={() => {
        void api('/me/hof-seen', { method: 'POST' }).catch(() => {});
      }}
    />
  );
}

/** Cartes cachées de plusieurs ouvertures, mises bout à bout (pack 1, puis pack 2…). */
function serverSource(openings: readonly OpenResult[]): RevealSource {
  const toOpening = (c: DrawnCard, pack: number): OpeningCard => ({
    card: toCardData(c),
    rarity: c.rarity,
    pack,
    isNew: c.isNew,
  });
  const slots: number[] = [];
  const initial: (OpeningCard | undefined)[] = [];
  const where: { opening: OpenResult; index: number }[] = [];
  openings.forEach((o, p) => {
    for (let i = 0; i < o.total; i++) {
      slots.push(p + 1);
      const seen = o.revealed[i];
      initial.push(seen && toOpening(seen, p + 1));
      where.push({ opening: o, index: i });
    }
  });
  return {
    id: openings.map((o) => o.openingId).join('-'),
    slots,
    initial,
    async reveal(at) {
      const { opening, index } = where[at]!;
      const r = await api<{ card: DrawnCard }>(`/packs/openings/${opening.openingId}/reveal`, {
        method: 'POST',
        body: { index },
      });
      return toOpening(r.card, slots[at]!);
    },
    async revealAll() {
      if (openings.length === 1) {
        const r = await api<{ cards: DrawnCard[] }>(
          `/packs/openings/${openings[0]!.openingId}/reveal-all`,
          { method: 'POST' },
        );
        return r.cards.map((c) => toOpening(c, 1));
      }
      // Plusieurs packs : une requête par lot de 20 (05/12), révélés dans l'ordre par le serveur.
      const all: OpeningCard[] = [];
      for (let from = 0; from < openings.length; from += OPEN_BATCH_MAX) {
        const r = await api<{ openings: { openingId: number; cards: DrawnCard[] }[] }>(
          '/packs/openings/reveal-batch',
          {
            method: 'POST',
            body: { ids: openings.slice(from, from + OPEN_BATCH_MAX).map((o) => o.openingId) },
          },
        );
        r.openings.forEach((o, i) => all.push(...o.cards.map((c) => toOpening(c, from + i + 1))));
      }
      return all;
    },
  };
}
