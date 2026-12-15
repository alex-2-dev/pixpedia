import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  CLASSIC_PACK_ODDS,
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

/**
 * Une carte au hasard par rareté demandée (dans l'ordre), prise dans le pool du pack standard :
 * des jeux que ce pack peut vraiment tirer (`GET /catalogue/sample`, une seule requête).
 */
export async function sampleCards(rarities: readonly Rarity[]): Promise<CardView[]> {
  const { cards } = await get<{ cards: CardView[] }>(
    `/catalogue/sample?rarities=${rarities.join(',')}`,
  );
  return cards;
}

export interface StandardPack {
  odds: SlotOdds[];
  /** Chance d'une finition par carte (holo, full art), indépendante de la rareté. */
  finishOdds: { holo: number; fullart: number } | null;
}

/** Pack standard tel qu'en base (`GET /packs`, public) ; taux du code en secours. */
export async function standardPack(): Promise<StandardPack> {
  try {
    const { packs } = await get<{ packs: (StandardPack & { code: string })[] }>('/packs');
    const std = packs.find((p) => p.code === 'standard');
    if (std?.odds.length) return { odds: std.odds, finishOdds: std.finishOdds ?? null };
  } catch {
    // Secours ci-dessous.
  }
  return { odds: CLASSIC_PACK_ODDS, finishOdds: null };
}

/**
 * Un pack de démonstration : la rareté de chaque emplacement est tirée avec les vrais taux, puis
 * une carte de cette rareté est prise dans le pool du pack standard. Rien n'est enregistré.
 * Les cartes sont rangées de la moins rare à la plus rare, comme une révélation.
 */
export async function drawDemoPack(odds: SlotOdds[]): Promise<CardView[]> {
  const randomInt = (max: number) => Math.floor(Math.random() * max);
  const cards = await sampleCards(odds.map((slot) => rollRarity(slot, randomInt)));
  return cards.sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity));
}

/** Largeur réelle d'un élément, pour donner sa taille en px au composant Card. */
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
