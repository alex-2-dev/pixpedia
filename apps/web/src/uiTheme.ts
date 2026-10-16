import { useEffect } from 'react';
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
  }[];
}

const KEY = 'pixpedia:ui-theme';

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
export function applyUiTheme(slug: string | null) {
  const root = document.documentElement;
  if (slug) root.dataset.uiTheme = slug;
  else delete root.dataset.uiTheme;
  try {
    if (slug) localStorage.setItem(KEY, slug);
    else localStorage.removeItem(KEY);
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
    const load = () =>
      api<ThemesView>('/themes').then(
        (v) => alive && applyUiTheme(effectiveTheme(v)),
        () => undefined,
      );
    void load();
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);
}
