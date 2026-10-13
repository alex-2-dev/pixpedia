import { useEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const KEY = 'pixpedia:scroll';

function read(): Record<string, number> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

function save(key: string, y: number) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...read(), [key]: y }));
  } catch {
    /* stockage indisponible : pas de restauration, sans gêner la navigation */
  }
}

/**
 * Position de défilement de chaque entrée d'historique (BrowserRouter n'a pas de
 * ScrollRestoration) : retour arrière = même position, même si la liste arrive après coup
 * (on réessaie pendant 2 s). Nouvelle page : en haut.
 */
export function useScrollRestoration() {
  const location = useLocation();
  const type = useNavigationType();
  // La position est notée juste avant de naviguer (appui sur un lien ou une carte, Entrée au
  // clavier), avant que la page suivante, plus courte, ne fasse redescendre le défilement.
  useEffect(() => {
    const key = location.key;
    const note = () => save(key, window.scrollY);
    const onKey = (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && note();
    // `pointerdown` précède toujours la navigation (une carte navigue dès le relâchement).
    document.addEventListener('pointerdown', note, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', note, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [location.key]);

  useEffect(() => {
    if (type !== 'POP') {
      window.scrollTo(0, 0);
      return;
    }
    const target = read()[location.key];
    if (!target) return;
    const started = Date.now();
    let frame = 0;
    const tryScroll = () => {
      window.scrollTo(0, target);
      if (Math.abs(window.scrollY - target) > 2 && Date.now() - started < 2000) {
        frame = requestAnimationFrame(tryScroll);
      }
    };
    tryScroll();
    return () => cancelAnimationFrame(frame);
  }, [location.key, type]);
}

const PAGES = 'pixpedia:pages';

/**
 * Nombre de pages chargées (« Afficher plus ») de la liste de cette entrée d'historique : au
 * retour, la liste recharge ces pages une à une, sinon elle serait trop courte pour retrouver
 * la position de défilement.
 */
export function usePagesMemory() {
  const { key } = useLocation();
  const readAll = (): Record<string, number> => {
    try {
      return JSON.parse(sessionStorage.getItem(PAGES) ?? '{}') as Record<string, number>;
    } catch {
      return {};
    }
  };
  const target = readAll()[key] ?? 1;
  const remember = (page: number) => {
    try {
      sessionStorage.setItem(PAGES, JSON.stringify({ ...readAll(), [key]: page }));
    } catch {
      /* sans stockage, on recharge seulement la première page */
    }
  };
  return { target, remember };
}
