import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  LISTS,
  encodeList,
  hasListParams,
  resolveList,
  type ListKey,
  type ListState,
} from '@pixpedia/shared';
import { api } from './api';
import { useSession } from './session';

/**
 * Tri, filtres et recherche d'une liste, gardés dans l'URL (rafraîchissement, lien partagé,
 * bouton retour) et dans le profil (autre appareil). Priorité : URL > profil > défauts.
 * Chaque changement réécrit l'URL (sans nouvelle entrée d'historique) puis s'enregistre côté
 * serveur 500 ms plus tard ; « Réinitialiser » revient aux défauts et efface la préférence.
 */
export function useListState<K extends ListKey>(list: K) {
  const [params, setParams] = useSearchParams();
  const { me, setMe } = useSession();
  const saved = me?.preferences.lists?.[list] as ListState<K> | undefined;
  // Connecté ou non, on attend de savoir avant d'appliquer les préférences du profil.
  const ready = me !== undefined;
  const resolved = useMemo(() => resolveList(list, params, saved), [list, params, saved]);
  // Choix affiché tout de suite, avant que la navigation (asynchrone) ne mette l'URL à jour :
  // sans lui, une case cochée revient décochée le temps d'une image.
  const [optimistic, setOptimistic] = useState<{ state: ListState<K>; for: string } | null>(null);
  const state = optimistic && optimistic.for !== params.toString() ? optimistic.state : resolved;
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loggedIn = Boolean(me);

  // Sans paramètre dans l'URL, les préférences du profil y sont recopiées (lien partageable).
  useEffect(() => {
    if (!ready || hasListParams(list, params) || !saved) return;
    const encoded = encodeList(list, saved);
    if (!encoded.toString()) return;
    setParams(merge(params, list, encoded), { replace: true });
  }, [ready, list, params, saved, setParams]);

  useEffect(() => () => void (pending.current && clearTimeout(pending.current)), []);

  const save = useCallback(
    (next: ListState<K> | null) => {
      if (!loggedIn) return;
      if (pending.current) clearTimeout(pending.current);
      pending.current = setTimeout(() => {
        void (
          next
            ? api(`/me/preferences/lists/${list}`, { method: 'PUT', body: next })
            : api(`/me/preferences/lists/${list}`, { method: 'DELETE' })
        ).catch(() => undefined);
      }, 500);
      // Copie locale tout de suite : revenir sur la liste sans paramètres retrouve ces choix.
      if (me) {
        const lists = { ...me.preferences.lists };
        if (next) (lists as Record<string, unknown>)[list] = next;
        else delete (lists as Record<string, unknown>)[list];
        setMe({ ...me, preferences: { ...me.preferences, lists } });
      }
    },
    [list, loggedIn, me, setMe],
  );

  // Dernière URL écrite : la navigation de React Router est asynchrone, deux choix rapprochés
  // partiraient sinon de la même URL et le second effacerait le premier.
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);

  const write = useCallback(
    (next: URLSearchParams, nextState: ListState<K>) => {
      setOptimistic({ state: nextState, for: latest.current.toString() });
      latest.current = next;
      setParams(next, { replace: true });
    },
    [setParams],
  );

  const update = useCallback(
    (patch: ListState<K>) => {
      const current = resolveList(list, latest.current, saved);
      const next = clean({ ...current, ...patch } as Record<string, unknown>) as ListState<K>;
      write(merge(latest.current, list, encodeList(list, next)), next);
      save(next);
    },
    [list, saved, write, save],
  );

  const reset = useCallback(() => {
    write(merge(latest.current, list, new URLSearchParams()), {});
    save(null);
  }, [list, write, save]);

  const defaults = LISTS[list].defaults as Record<string, string>;
  const value = <F extends keyof ListState<K>>(key: F) =>
    (state[key] ?? defaults[key as string]) as NonNullable<ListState<K>[F]>;
  const isDefault = !encodeList(list, state).toString();

  return { state, value, update, reset, ready, isDefault };
}

/** Remplace les paramètres de la liste dans l'URL, en gardant les autres. */
function merge(params: URLSearchParams, list: ListKey, encoded: URLSearchParams) {
  const next = new URLSearchParams(params);
  for (const key of Object.keys(LISTS[list].fields)) next.delete(key);
  for (const [k, v] of encoded) next.set(k, v);
  return next;
}

/** Retire les champs vides (liste vide, case décochée, texte vide). */
function clean(state: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(state).filter(
      ([, v]) => v !== undefined && v !== false && v !== '' && !(Array.isArray(v) && !v.length),
    ),
  );
}
