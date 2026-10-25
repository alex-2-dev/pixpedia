import { useEffect, useState } from 'react';
import type { PixMood, PixOutfit, PixSlot } from '@pixpedia/shared';
import { api } from '../api';
import { useMaybeSession } from '../session';
import type { PixOutfitSet } from './Pix';

export interface PixItemView {
  code: string;
  slot: PixSlot;
  name: string;
  grid: string[];
  effect: PixOutfit['effect'] | null;
}
export interface PixLook {
  outfit: Partial<Record<PixSlot, PixItemView>>;
  mood: PixMood;
  clanColor: string | null;
}
export interface MyPix {
  items: PixItemView[];
  equipped: Record<PixSlot, string | null>;
  profileMood: PixMood;
  clanColor: string | null;
  moods: { mood: PixMood; unlocked: boolean }[];
}

/** Tenue (vue serveur) → tenue du composant `<Pix>`. */
export function outfitOf(look: { outfit: PixLook['outfit'] } | null | undefined): PixOutfitSet {
  const out: PixOutfitSet = {};
  for (const [slot, i] of Object.entries(look?.outfit ?? {})) {
    if (i) out[slot as PixSlot] = { ...i, effect: i.effect ?? undefined };
  }
  return out;
}

let cache: { userId: number; data: MyPix } | null = null;
const listeners = new Set<(d: MyPix) => void>();

/** Met à jour « Mon Pix » partout (après Enregistrer). */
export function publishMyPix(userId: number, data: MyPix) {
  cache = { userId, data };
  listeners.forEach((l) => l(data));
}

/**
 * Pix du joueur connecté, pour l'aide, le tutoriel et les bulles ; Pix classique (sans tenue)
 * hors connexion ou si l'option « Pix classique » est cochée.
 */
export function useMyPix(): { outfit: PixOutfitSet; clanColor?: string; data: MyPix | null } {
  const me = useMaybeSession()?.me;
  const [data, setData] = useState<MyPix | null>(
    cache && me && cache.userId === me.id ? cache.data : null,
  );
  useEffect(() => {
    if (!me) return;
    listeners.add(setData);
    if (!cache || cache.userId !== me.id) {
      void api<MyPix>('/me/pix').then(
        (d) => publishMyPix(me.id, d),
        () => undefined,
      );
    }
    return () => {
      listeners.delete(setData);
    };
  }, [me]);
  if (!me || !data || me.preferences.pix?.classic) return { outfit: {}, data };
  const outfit: PixOutfitSet = {};
  for (const [slot, code] of Object.entries(data.equipped)) {
    const item = data.items.find((i) => i.code === code);
    if (item) outfit[slot as PixSlot] = { ...item, effect: item.effect ?? undefined };
  }
  return { outfit, clanColor: data.clanColor ?? undefined, data };
}
