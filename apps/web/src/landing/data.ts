import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CardView, Rarity } from '@pixpedia/shared';

/** Lecture seule sur l'API publique (aucun cookie envoyé). */
export const get = <T>(path: string) =>
  fetch(`/api${path}`, { credentials: 'omit' }).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<T>;
  });

export const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Au-delà, la page tirée au hasard coûterait un grand OFFSET à l'API pour rien. */
const MAX_PAGES = 500;

/**
 * `count` cartes d'une rareté, prises au hasard dans une page tirée au hasard du catalogue public.
 * La page est plus grande que `count` : le catalogue est trié par nom, et des cartes voisines
 * seraient souvent de la même série (cinq Grand Theft Auto à la suite).
 */
export async function randomCards(rarity: Rarity, count: number): Promise<CardView[]> {
  const size = Math.min(40, count * 5);
  const { total } = await get<{ total: number }>(`/catalogue?rarity=${rarity}&pageSize=1`);
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / size)));
  const page = 1 + Math.floor(Math.random() * pages);
  const { cards } = await get<{ cards: CardView[] }>(
    `/catalogue?rarity=${rarity}&pageSize=${size}&page=${page}`,
  );
  return shuffle(cards).slice(0, count);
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
