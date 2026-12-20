import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, api, errorMessage, type AccountLink } from '../../api';
import { switchAccount, type MyAccounts } from '../../components/AccountSwitcher';
import { PROVIDER_LABEL, oauthStartUrl } from '../../components/community/oauth';
import { useFeature } from '../../flags';

const dateFr = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * « Mes comptes liés » (§25.3.1) : Discord (groupe de 5 comptes au plus, compte principal ★,
 * rappel en message privé) et Twitch (connexion seulement). La liaison passe toujours par le
 * site ; le retour du fournisseur arrive ici avec `?liaison=…` (et `&jusqua=…` pour un délai).
 */
export function LinkedAccounts() {
  const grouped = useFeature('FEATURE_LINKED_ACCOUNTS');
  const [links, setLinks] = useState<AccountLink[] | null>(null);
  const [mine, setMine] = useState<MyAccounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const result = params.get('liaison');
  const until = params.get('jusqua');

  const load = useCallback(() => {
    api<{ links: AccountLink[] }>('/me/links').then(
      (r) => setLinks(r.links),
      () => setLinks([]),
    );
    if (grouped) api<MyAccounts>('/me/accounts').then(setMine, () => setMine(null));
  }, [grouped]);
  useEffect(load, [load]);

  const act = (p: Promise<unknown>) =>
    p.then(
      () => {
        setError(null);
        setParams({}, { replace: true });
        load();
      },
      (e) => setError(errorMessage(e)),
    );
  const unlink = (provider: string) => {
    const msg =
      provider === 'discord'
        ? 'Délier ce compte de Discord ? Il garde ses cartes, mais ne pourra pas rejoindre un autre Discord avant 30 jours.'
        : 'Délier Twitch ? Ce Twitch ne pourra pas être relié à un autre compte avant 30 jours.';
    if (window.confirm(msg)) void act(api(`/me/links/${provider}`, { method: 'DELETE' }));
  };

  if (!links) return null;
  const discord = links.find((l) => l.provider === 'discord');
  const twitch = links.find((l) => l.provider === 'twitch');
  const left = mine?.discord?.primaryChangesLeft;

  return (
    <section className="page linked-page" data-testid="linked-page">
      <p className="muted small">
        <Link to="/moi">← Mon profil</Link>
      </p>
      <h1>Mes comptes liés</h1>
      {result &&
        (result in PROVIDER_LABEL ? (
          <p className="success" role="status">
            Compte {PROVIDER_LABEL[result as keyof typeof PROVIDER_LABEL]} lié.
          </p>
        ) : (
          <p className="error" role="alert">
            {errorMessage(new ApiError(400, result))}
            {until && ` Possible à partir du ${dateFr(until)}.`}
          </p>
        ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {discord && (
        <div className="panel form" data-testid="linked-discord">
          <h2>Discord</h2>
          {discord.username ? (
            <>
              <p>
                Lié à <strong>{discord.username}</strong>
                {mine && (
                  <span className="muted">
                    {' '}
                    · {mine.accounts.length}/{mine.max} comptes
                  </span>
                )}
              </p>
              {mine && mine.accounts.length > 0 && (
                <ul className="linked-group" data-testid="linked-group">
                  {mine.accounts.map((a) => (
                    <li key={a.id} className={a.active ? 'is-active' : undefined}>
                      <span>
                        {a.isPrimary && (
                          <span className="account-star" title="Compte principal">
                            ★{' '}
                          </span>
                        )}
                        <strong>{a.username}</strong>
                        {a.active && <span className="px-label muted"> · actif</span>}
                        {a.banned && <span className="px-label error"> · suspendu</span>}
                      </span>
                      <span className="row-actions">
                        {!a.isPrimary && !a.banned && left !== 0 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() =>
                              void act(
                                api('/me/primary', { method: 'POST', body: { userId: a.id } }),
                              )
                            }
                          >
                            Définir comme principal
                          </button>
                        )}
                        {!a.active && !a.banned && (
                          <button
                            type="button"
                            className="btn btn-small"
                            onClick={() => switchAccount(a).catch((e) => setError(errorMessage(e)))}
                          >
                            Passer sur ce compte
                          </button>
                        )}
                        {a.active && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => unlink('discord')}
                          >
                            Délier ce compte
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {mine && (
                <p className="muted small">
                  {left === null || left === undefined
                    ? 'Compte principal : changement libre hors saison.'
                    : `Changement de compte principal possible encore ${left} fois cette saison.`}
                </p>
              )}
              {!mine && (
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => unlink('discord')}
                >
                  Délier
                </button>
              )}
              {mine?.discord && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={mine.discord.dmSeasonReminder}
                    onChange={(e) =>
                      void act(
                        api('/me/discord/settings', {
                          method: 'PUT',
                          body: { dmSeasonReminder: e.target.checked },
                        }),
                      )
                    }
                  />{' '}
                  Rappels de packs en message privé (packs qui t’attendent, et packs de saison à 23
                  h)
                </label>
              )}
            </>
          ) : (
            <>
              <p className="muted">
                Lie ton Discord pour te connecter avec lui, être mentionné sur le serveur quand tu
                tires un Hall of Fame, et utiliser le bot Pixpedia.
              </p>
              {discord.available && (
                <a
                  className="btn"
                  href={oauthStartUrl('discord', 'link')}
                  data-testid="link-discord"
                >
                  Lier mon Discord
                </a>
              )}
              <p className="small password-note" data-testid="password-note">
                🔒 Pixpedia ne te demandera jamais ton mot de passe, ni par MP ni sur le site. Ne le
                donne à personne, même à quelqu’un qui dit être du staff.
              </p>
            </>
          )}
          {grouped && (
            <>
              <p className="muted small">
                Plusieurs comptes ? Connecte-toi avec chacun et refais « Lier mon Discord » : ils
                rejoignent le même groupe, 5 au plus.
              </p>
              <ul className="linked-rules muted small">
                {(mine?.rules ?? []).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {twitch && (
        <div className="panel form" data-testid="linked-twitch">
          <h2>Twitch</h2>
          {twitch.username ? (
            <p>
              Lié à <strong>{twitch.username}</strong>{' '}
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => unlink('twitch')}
              >
                Délier
              </button>
            </p>
          ) : (
            twitch.available && (
              <a className="btn" href={oauthStartUrl('twitch', 'link')}>
                Lier mon Twitch
              </a>
            )
          )}
          <p className="muted small">
            Twitch sert à te connecter. Le groupe de comptes passe par Discord.
          </p>
        </div>
      )}
      <p className="muted small">
        Seuls l’identifiant et le pseudo Discord ou Twitch sont gardés. Pixpedia ne te demandera
        jamais ton mot de passe.
      </p>
    </section>
  );
}
