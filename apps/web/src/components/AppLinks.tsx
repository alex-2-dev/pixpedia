import { useEffect, useState } from 'react';
import { discordPrompt, type DiscordPrompt, type DiscordStatus } from '@pixpedia/shared';
import { api } from '../api';
import { useInstall } from '../install';
import { ConfirmDialog } from './ConfirmDialog';
import { oauthStartUrl, useOAuthProviders } from './community/oauth';

/**
 * Installer l'appli et rejoindre le Discord officiel (06/12) : panneau de l'accueil et liens du
 * menu. Le bouton « Installer » n'apparaît que si le navigateur le permet (ou sur iPhone, avec
 * la marche à suivre), jamais dans l'appli déjà installée.
 */
export function InstallButton({ className = 'btn' }: { className?: string }) {
  const { mode, install } = useInstall();
  const [help, setHelp] = useState(false);
  if (!mode) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => (mode === 'ios' ? setHelp(true) : void install())}
        data-testid="install-app"
      >
        Installer l’appli
      </button>
      {help && (
        <ConfirmDialog
          title="Installer Pixpedia"
          confirmLabel="Compris"
          onConfirm={() => setHelp(false)}
          onCancel={() => setHelp(false)}
        >
          <ol className="install-steps">
            <li>
              Dans Safari, touche le bouton <strong>Partager</strong> (le carré avec une flèche).
            </li>
            <li>
              Choisis <strong>Sur l’écran d’accueil</strong>, puis <strong>Ajouter</strong>.
            </li>
          </ol>
          <p className="muted small">Pixpedia s’ouvre ensuite en plein écran, comme une appli.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

export function DiscordButton({ className = 'btn btn-discord' }: { className?: string }) {
  const { discordInvite } = useOAuthProviders();
  if (!discordInvite) return null;
  return (
    <a
      href={discordInvite}
      target="_blank"
      rel="noreferrer"
      className={className}
      data-testid="join-discord"
    >
      Rejoindre le Discord
    </a>
  );
}

const PANEL: Record<Exclude<DiscordPrompt, 'none'>, { title: string; text: string }> = {
  default: {
    title: 'Pixpedia partout',
    text: 'Installe l’appli sur ton téléphone ou ton ordinateur, et retrouve les autres joueurs sur le Discord : annonces, échanges, entraide.',
  },
  join: {
    title: 'Rejoins le Discord',
    text: 'Ton compte est déjà associé : il ne te reste qu’à rejoindre le serveur pour les annonces, les échanges et l’entraide.',
  },
  link: {
    title: 'Associe ton compte Discord',
    text: 'Tu es déjà sur le serveur : associe ton compte pour tes rôles, les commandes du bot et les quêtes Discord.',
  },
};

/**
 * Panneau de l'accueil : message Discord selon la situation du joueur (`discordPrompt`), avec le
 * bouton d'installation. Serveur rejoint et compte associé : il ne reste que l'installation, si
 * le navigateur la propose. Situation inconnue (API en erreur) : message complet.
 */
export function AppLinksPanel() {
  const { mode } = useInstall();
  const [prompt, setPrompt] = useState<DiscordPrompt | null>(null);
  useEffect(() => {
    api<DiscordStatus>('/me/discord-status').then(
      (s) => setPrompt(discordPrompt(s)),
      () => setPrompt('default'),
    );
  }, []);
  if (!prompt || (prompt === 'none' && !mode)) return null;
  const { title, text } =
    prompt === 'none'
      ? {
          title: 'Installe l’appli',
          text: 'Retrouve Pixpedia sur ton téléphone ou ton ordinateur, en plein écran.',
        }
      : PANEL[prompt];
  return (
    <div className="panel app-links" data-testid="app-links" data-prompt={prompt}>
      <div>
        <h2>{title}</h2>
        <p className="muted small">{text}</p>
      </div>
      <div className="app-links__actions">
        <InstallButton />
        {prompt === 'link' ? (
          <a
            className="btn btn-discord"
            href={oauthStartUrl('discord', 'link')}
            data-testid="link-discord"
          >
            Associer mon compte
          </a>
        ) : (
          prompt !== 'none' && <DiscordButton />
        )}
      </div>
    </div>
  );
}
