import { useState } from 'react';
import { useInstall } from '../install';
import { ConfirmDialog } from './ConfirmDialog';
import { useOAuthProviders } from './community/oauth';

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

/** Panneau de l'accueil : les deux boutons côte à côte. */
export function AppLinksPanel() {
  return (
    <div className="panel app-links" data-testid="app-links">
      <div>
        <h2>Pixpedia partout</h2>
        <p className="muted small">
          Installe l’appli sur ton téléphone ou ton ordinateur, et retrouve les autres joueurs sur
          le Discord : annonces, échanges, entraide.
        </p>
      </div>
      <div className="app-links__actions">
        <InstallButton />
        <DiscordButton />
      </div>
    </div>
  );
}
