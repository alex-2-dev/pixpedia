import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  CLASSIC_PACK_ODDS,
  pickCataloguePage,
  rarityRank,
  rollRarity,
  type CardView,
  type Rarity,
  type SlotOdds,
} from '@pixpedia/shared';

/** Lecture seule sur l'API publique (aucun cookie envoyé). */
export const get = <T>(path: string) =>
  fetch(`/api${path}`, { credentials: 'omit' }).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<T>;
  });

/** Au-delà, la page tirée au hasard coûterait un grand OFFSET à l'API pour rien. */
const MAX_PAGES = 500;

/** Nombre de cartes par rareté, demandé une seule fois par visite. */
const totals = new Map<Rarity, Promise<number>>();
const totalOf = (rarity: Rarity) => {
  let t = totals.get(rarity);
  if (!t) {
    t = get<{ total: number }>(`/catalogue?rarity=${rarity}&pageSize=1`).then((r) => r.total);
    totals.set(rarity, t);
  }
  return t;
};

/**
 * Sens de lecture du catalogue (par nom) : la page tirée est plafonnée, on change donc de bout.
 * Pas de tri par année : sans index, c'est la requête la plus lourde pour la base.
 */
const ORDERS = ['sort=name&dir=asc', 'sort=name&dir=desc'];

/**
 * `count` cartes d'une rareté, prises au hasard dans une page tirée au hasard du catalogue public,
 * lu dans un sens tiré au hasard (sinon, avec le plafond de pages, toujours le début de l'alphabet).
 * Page de 40 : des cartes voisines seraient souvent de la même série (cinq Grand Theft Auto).
 */
export async function randomCards(rarity: Rarity, count: number): Promise<CardView[]> {
  const size = 40;
  const total = await totalOf(rarity);
  const page = pickCataloguePage(total, size, MAX_PAGES, Math.random());
  const order = ORDERS[Math.floor(Math.random() * ORDERS.length)] ?? ORDERS[0];
  const { cards } = await get<{ cards: CardView[] }>(
    `/catalogue?rarity=${rarity}&${order}&pageSize=${size}&page=${page}`,
  );
  return shuffle(cards).slice(0, count);
}

interface PublicPack {
  code: string;
  odds: SlotOdds[];
}

/** Taux du pack standard tels qu'en base (`GET /packs`, public) ; ceux du code en secours. */
export async function standardOdds(): Promise<SlotOdds[]> {
  try {
    const { packs } = await get<{ packs: PublicPack[] }>('/packs');
    const std = packs.find((p) => p.code === 'standard');
    return std?.odds.length ? std.odds : CLASSIC_PACK_ODDS;
  } catch {
    return CLASSIC_PACK_ODDS;
  }
}

/**
 * Un pack de démonstration : la rareté de chaque emplacement est tirée avec les vrais taux, puis
 * une carte de cette rareté est prise au hasard dans le catalogue public. Rien n'est enregistré.
 * Les cartes sont rangées de la moins rare à la plus rare, comme une révélation.
 */
export async function drawDemoPack(odds: SlotOdds[]): Promise<CardView[]> {
  const randomInt = (max: number) => Math.floor(Math.random() * max);
  const rarities = odds.map((slot) => rollRarity(slot, randomInt));
  // Une requête par rareté : chaque lecture du catalogue compte toutes les cartes de la rareté
  // (environ 150 000 Starter), on n'en fait donc pas une par carte.
  const wanted = new Map<Rarity, number>();
  for (const r of rarities) wanted.set(r, (wanted.get(r) ?? 0) + 1);
  const groups = await Promise.all([...wanted].map(([r, n]) => randomCards(r, n)));
  return groups.flat().sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity));
}

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

/** Largeur réelle d'un élément (pochette), pour donner sa taille en px au composant Card. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Une largeur nulle = élément détaché ou masqué : on garde la dernière mesure.
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.floor(entry?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** Vrai une fois que l'élément approche de l'écran (pour ne charger les sections du bas qu'à ce moment). */
export function useNear<T extends HTMLElement>(margin = '200px'): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setNear(true);
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [margin, near]);
  return [ref, near];
}
