import { useEffect, useState } from 'react';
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
const PREVIEW_KEY = 'pixpedia:theme-preview';
/** Paramètre d'adresse posé par le bouton du dashboard : `?apercu-theme=S1`. */
export const PREVIEW_PARAM = 'apercu-theme';
const PREVIEW_EVENT = 'pixpedia:theme-preview';

/**
 * Aperçu du thème d'une saison sur tout le jeu (admins, décision du 06/12) : le code de la
 * saison est gardé dans ce navigateur jusqu'à « Quitter l'aperçu ». Le serveur refuse
 * `/themes?apercu=` à un non-admin (403) : l'aperçu est alors oublié.
 */
export function themePreview(): string | null {
  try {
    return localStorage.getItem(PREVIEW_KEY);
  } catch {
    return null;
  }
}

export function setThemePreview(code: string | null) {
  try {
    if (code) localStorage.setItem(PREVIEW_KEY, code);
    else localStorage.removeItem(PREVIEW_KEY);
  } catch {
    /* stockage indisponible : pas d'aperçu */
  }
  window.dispatchEvent(new Event(PREVIEW_EVENT));
}

/** Lit `?apercu-theme=S1` (lien du dashboard), le garde et le retire de l'adresse. */
export function takePreviewFromUrl() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get(PREVIEW_PARAM);
  if (code === null) return;
  setThemePreview(/^S\d{1,3}$/.test(code) ? code : null);
  url.searchParams.delete(PREVIEW_PARAM);
  window.history.replaceState(window.history.state, '', url.toString());
}

/** Code de la saison en aperçu, suivi en direct (bandeau, hook du thème). */
export function useThemePreview(): string | null {
  const [code, setCode] = useState(themePreview);
  useEffect(() => {
    const update = () => setCode(themePreview());
    window.addEventListener(PREVIEW_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(PREVIEW_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return code;
}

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
  const isAdmin = me?.role === 'admin';
  const preview = useThemePreview();
  useEffect(() => {
    let alive = true;
    const load = () => {
      // Aperçu d'une saison (admins) : c'est la page qui pose le thème de la saison prévue.
      if (new URLSearchParams(window.location.search).has('apercu')) return Promise.resolve();
      // Aperçu partout : seulement un admin connecté ; sinon l'aperçu est oublié.
      if (preview && userId && !isAdmin) setThemePreview(null);
      const pv = preview && isAdmin ? `?apercu=${encodeURIComponent(preview)}` : '';
      return api<ThemesView>(`/themes${pv}`).then(
        (v) => {
          // Réponse incomplète : on garde le thème affiché (jamais de retour au thème de base).
          if (!alive || !Array.isArray(v?.themes) || typeof v.preference !== 'string') return;
          const slug = effectiveTheme(v);
          applyUiTheme(slug, v.themes.find((t) => t.slug === slug)?.vars ?? {});
        },
        () => {
          // Saison introuvable ou droits retirés : on sort de l'aperçu.
          if (pv) setThemePreview(null);
        },
      );
    };
    void load();
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, isAdmin, preview]);
}
