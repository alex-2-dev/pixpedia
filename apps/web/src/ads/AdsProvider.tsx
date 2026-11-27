import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { adMode, gptPrivacy, servesAds, type AdMode, type TcData } from '@pixpedia/shared';
import { api } from '../api';
import { useSession } from '../session';

/**
 * Publicités (chantier C1) : configuration du serveur, consentement TCF v2.2 et chargement de
 * Google Publisher Tag. RIEN ne se charge avant le choix du joueur : sans CMP (dev, compte
 * absent), `__tcfapi` n'existe pas, le mode reste `wait` et aucune pub n'est demandée.
 */
export interface AdsConfig {
  enabled: boolean;
  rewarded: boolean;
  testUnits: boolean;
  /** Aperçu des admins en prod (pas encore de code réseau) : blocs de test, pubs limitées, sans CMP. */
  preview?: boolean;
  cmp: 'google' | null;
  publisherId: string | null;
  minor: boolean;
  adsFree: boolean;
  units: Record<'home' | 'codex' | 'duel_end' | 'leaderboard' | 'rewarded', string>;
}

interface AdsState {
  config: AdsConfig | null;
  mode: AdMode;
  /** GPT chargé et réglé (confidentialité, mineurs) : les emplacements peuvent s'afficher. */
  ready: boolean;
}

type TcfApi = (
  command: string,
  version: number,
  callback: (data: TcData, success: boolean) => void,
) => void;
declare global {
  interface Window {
    __tcfapi?: TcfApi;
    googletag?: {
      cmd: (() => void)[];
      pubads: () => {
        setPrivacySettings: (s: Record<string, boolean>) => void;
        enableSingleRequest: () => void;
        addEventListener: (e: string, cb: (ev: unknown) => void) => void;
        removeEventListener?: (e: string, cb: (ev: unknown) => void) => void;
      };
      enableServices: () => void;
      defineSlot: (
        unit: string,
        sizes: number[][],
        id: string,
      ) => { addService: (s: unknown) => unknown } | null;
      defineOutOfPageSlot: (
        unit: string,
        format: unknown,
      ) => { addService: (s: unknown) => unknown } | null;
      display: (idOrSlot: unknown) => void;
      destroySlots: (slots?: unknown[]) => void;
      enums: { OutOfPageFormat: { REWARDED: unknown } };
    };
  }
}

const AdsContext = createContext<AdsState>({ config: null, mode: 'wait', ready: false });
export const useAds = () => useContext(AdsContext);

function injectScript(src: string, id: string) {
  if (document.getElementById(id)) return;
  const s = document.createElement('script');
  s.id = id;
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

/** CMP Google « Confidentialité et messages » (certifiée TCF v2.2), seule chargée avant le choix. */
function loadGoogleCmp(publisherId: string) {
  injectScript(`https://fundingchoicesmessages.google.com/i/${publisherId}?ers=1`, 'px-google-cmp');
}

/** Google Publisher Tag, chargé seulement après un consentement qui autorise des pubs. */
function loadGpt(mode: AdMode, minor: boolean, done: () => void) {
  window.googletag = window.googletag ?? ({ cmd: [] } as unknown as Window['googletag']);
  injectScript('https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'px-gpt');
  window.googletag!.cmd.push(() => {
    const pubads = window.googletag!.pubads();
    pubads.setPrivacySettings(gptPrivacy(mode, minor));
    pubads.enableSingleRequest();
    window.googletag!.enableServices();
    done();
  });
}

export function AdsProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const [config, setConfig] = useState<AdsConfig | null>(null);
  const [tc, setTc] = useState<TcData | null>(null);
  const [ready, setReady] = useState(false);
  const userKey = me ? me.id : me === null ? 'anon' : 'loading';

  useEffect(() => {
    if (userKey === 'loading') return;
    api<AdsConfig>('/ads/config').then(setConfig, () => setConfig(null));
  }, [userKey]);

  // CMP puis écoute du TCF (le choix du joueur, puis chaque changement).
  useEffect(() => {
    if (!config?.enabled || config.adsFree || config.preview) return;
    if (config.cmp === 'google' && config.publisherId) loadGoogleCmp(config.publisherId);
    let stopped = false;
    let tries = 0;
    const listen = () => {
      if (stopped) return;
      if (!window.__tcfapi) {
        // La CMP arrive de façon asynchrone ; sans elle, on attend (jamais de pub par défaut).
        if (++tries < 40) setTimeout(listen, 250);
        return;
      }
      window.__tcfapi('addEventListener', 2, (data, success) => {
        if (success && !stopped) setTc({ ...data });
      });
    };
    listen();
    return () => {
      stopped = true;
    };
  }, [config]);

  const mode: AdMode =
    config?.enabled && !config.adsFree
      ? config.preview
        ? 'preview'
        : adMode(tc, config.minor)
      : 'none';

  useEffect(() => {
    if (!config || ready || !servesAds(mode)) return;
    loadGpt(mode, config.minor, () => setReady(true));
  }, [config, mode, ready]);

  // Choix modifié après le chargement (« Gérer mes cookies ») : GPT suit tout de suite.
  useEffect(() => {
    if (!ready || !config || !servesAds(mode)) return;
    window.googletag?.cmd.push(() =>
      window.googletag!.pubads().setPrivacySettings(gptPrivacy(mode, config.minor)),
    );
  }, [ready, mode, config]);

  return <AdsContext.Provider value={{ config, mode, ready }}>{children}</AdsContext.Provider>;
}
