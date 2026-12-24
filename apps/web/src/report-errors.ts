/**
 * Erreurs du navigateur vers le tableau de bord Alex² (F27), via `<base>/api/client-errors`.
 * Seulement : message, pile, chemin de la page (sans paramètres). Jamais de pseudo, de cookie ni de
 * donnée de formulaire. 5 envois au plus par page, doublons ignorés, en production seulement.
 */
const MAX = 5;

function maskPath(p: string): string {
  const segs = p.split('/').filter(Boolean);
  return segs.length === 0 ? '/' : `/${segs[0]}${segs.length > 1 ? '/:…' : ''}`;
}
const seen = new Set<string>();

function send(message: unknown, stack: unknown) {
  if (!message || seen.size >= MAX) return;
  const m = String(message).slice(0, 1000);
  const s = typeof stack === 'string' ? stack.slice(0, 6000) : null;
  const key = `${m}\n${(s ?? '').slice(0, 300)}`;
  if (seen.has(key)) return;
  seen.add(key);
  try {
    void fetch(`${import.meta.env.BASE_URL}api/client-errors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // Premier segment seulement (le reste peut être un pseudo ou un identifiant) ; le serveur refait ce masque.
      body: JSON.stringify({ message: m, stack: s, page: maskPath(location.pathname) }),
      keepalive: true,
      credentials: 'omit',
    }).catch(() => undefined);
  } catch {
    // Un rapport d'erreur ne doit jamais en créer une autre.
  }
}

export function installErrorReporting() {
  if (!import.meta.env.PROD || navigator.webdriver) return;
  window.addEventListener('error', (e) => {
    if (!e.error && !e.message) return;
    send(e.message || (e.error as Error | undefined)?.message, (e.error as Error | undefined)?.stack);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason;
    send(r instanceof Error ? r.message : `Promesse rejetée : ${String(r).slice(0, 200)}`, r instanceof Error ? r.stack : null);
  });
}
