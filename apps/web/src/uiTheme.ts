import { useEffect } from 'react';
import { THEME_TOKENS, type ThemeVars } from '@pixpedia/shared';
import { api } from './api';
import { useSession } from './session';

/** Thèmes d'interface (`GET /themes`, spec §26.3 ter). */
export interface ThemesView {
  current: string | null;
  preference: string;
  themes: {
    slug: string;
    name: string;
    seasonCode: string | null;
    unlocked: boolean;
    current: boolean;
    /** Jetons envoyés depuis le planificateur ; vide pour un thème livré en CSS. */
    vars: ThemeVars;
  }[];
}

const KEY = 'pixpedia:ui-theme';
const VARS_KEY = 'pixpedia:ui-theme-vars';

/**
 * Thème réellement affiché : `pixpedia` = thème d'origine ; un slug = ce thème s'il est
 * débloqué ou si c'est celui de la saison en cours ; `auto` = celui de la saison en cours.
 */
export function effectiveTheme(view: ThemesView): string | null {
  if (view.preference === 'pixpedia') return null;
  if (view.preference !== 'auto') {
    const t = view.themes.find((x) => x.slug === view.preference);
    if (t && (t.unlocked || t.current)) return t.slug;
  }
  return view.current;
}

/**
 * Applique le thème (`data-ui-theme` sur <html>) et le garde pour le prochain chargement : le
 * script de `index.html` le pose avant le premier affichage, sans flash de l'ancien thème.
 */
export function applyUiTheme(slug: string | null, vars: ThemeVars = {}) {
  const root = document.documentElement;
  if (slug) root.dataset.uiTheme = slug;
  else delete root.dataset.uiTheme;
  // Thème du planificateur : ses jetons remplacent ceux de la DA (jamais dans les cartes, qui
  // redéfinissent leurs propres jetons).
  for (const t of THEME_TOKENS) {
    const v = slug ? vars[t] : undefined;
    if (v) root.style.setProperty(`--${t}`, v);
    else root.style.removeProperty(`--${t}`);
  }
  try {
    if (slug) localStorage.setItem(KEY, slug);
    else localStorage.removeItem(KEY);
    if (slug && Object.keys(vars).length) localStorage.setItem(VARS_KEY, JSON.stringify(vars));
    else localStorage.removeItem(VARS_KEY);
  } catch {
    /* stockage indisponible : le thème s'applique quand même, après le chargement */
  }
}

/** Relit les thèmes au démarrage, au changement de session et au retour sur l'onglet. */
export function useUiTheme() {
  const { me } = useSession();
  const userId = me?.id;
  useEffect(() => {
    let alive = true;
    const load = () => {
      // Aperçu d'une saison (admins) : c'est la page qui pose le thème de la saison prévue.
      if (new URLSearchParams(window.location.search).has('apercu')) return Promise.resolve();
      return api<ThemesView>('/themes').then(
        (v) => {
          // Réponse incomplète : on garde le thème affiché (jamais de retour au thème de base).
          if (!alive || !Array.isArray(v?.themes) || typeof v.preference !== 'string') return;
          const slug = effectiveTheme(v);
          applyUiTheme(slug, v.themes.find((t) => t.slug === slug)?.vars ?? {});
        },
        () => undefined,
      );
    };
    void load();
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);
}
