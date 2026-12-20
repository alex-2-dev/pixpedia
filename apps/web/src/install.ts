import { useEffect, useState } from 'react';

/**
 * Installer Pixpedia comme une appli (06/12). Chrome, Edge et Android donnent l'invite
 * `beforeinstallprompt`, gardée dès le chargement (elle arrive tôt, souvent avant React) ;
 * iPhone et iPad n'en ont pas : on explique « Partager, puis Sur l'écran d'accueil ».
 * Rien à proposer si l'appli est déjà ouverte en plein écran ou sur un autre navigateur.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
const EVENT = 'pixpedia:install';

export function listenInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    window.dispatchEvent(new Event(EVENT));
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    window.dispatchEvent(new Event(EVENT));
  });
}

export const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** iPhone, iPad (y compris iPadOS qui se présente comme un Mac tactile). */
export const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export type InstallMode = 'prompt' | 'ios' | null;

export function useInstall(): { mode: InstallMode; install: () => Promise<boolean> } {
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump((n) => n + 1);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const mode: InstallMode = standalone() ? null : deferred ? 'prompt' : isIos() ? 'ios' : null;
  const install = async () => {
    const e = deferred;
    if (!e) return false;
    await e.prompt();
    const { outcome } = await e.userChoice;
    // Une invite ne sert qu'une fois.
    deferred = null;
    window.dispatchEvent(new Event(EVENT));
    return outcome === 'accepted';
  };
  return { mode, install };
}
