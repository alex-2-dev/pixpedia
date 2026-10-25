import { PixLoading } from '../../pix/PixMoments';
import { outfitOf } from '../../pix/useMyPix';
import { Pix } from '../../pix/Pix';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CLAN_COLORS, CLAN_EMBLEMS, CLAN_MOTTOS, type ClanMotto } from '@pixpedia/shared';
import {
  api,
  errorMessage,
  type ClanChest,
  type ClanRankingRow,
  type ClanSummary,
  type FriendEntry,
  type MyClanView,
} from '../../api';
import { Avatar } from '../../components/community/Avatar';
import { ClanEmblem, EMBLEM_LABELS } from '../../components/community/ClanEmblem';
import { CommunityNav } from '../../components/community/CommunityNav';
import { PlayerLink } from '../../components/community/PlayerLink';
import { SearchField } from '../../components/ListControls';
import { Progress } from '../../components/Progress';

export interface ClanIdentity {
  emblem: string;
  emblemColor: string;
  motto: string;
  recruit: 'open' | 'request' | 'invite';
}

export const RECRUIT_LABEL = {
  open: 'Entrée libre',
  request: 'Sur demande',
  invite: 'Sur invitation',
} as const;
const ROLE_LABEL = { leader: 'Chef', officer: 'Officier', member: 'Membre' } as const;

const date = (s: string) =>
  new Date(s).toLocaleString('fr-FR', {
    timeZone: 'Europe/Paris',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Tag et nom d'un clan, avec son emblème. */
export function ClanName({
  clan,
  size = 40,
}: {
  clan: Omit<ClanSummary, 'mottoText' | 'recruit' | 'members'>;
  size?: number;
}) {
  return (
    <span className="clan-name">
      <ClanEmblem emblem={clan.emblem} color={clan.emblemColor} size={size} />
      <span>
        <strong>{clan.name}</strong> <span className="px-label clan-tag">[{clan.tag}]</span>
      </span>
    </span>
  );
}

/** Choix de l'emblème, de la couleur, de la devise et du recrutement (listes fermées). */
function IdentityFields({
  value,
  onChange,
}: {
  value: ClanIdentity;
  onChange: (v: ClanIdentity) => void;
}) {
  return (
    <>
      <div className="clan-identity-preview">
        <ClanEmblem emblem={value.emblem} color={value.emblemColor} size={64} />
        <div className="avatar-colors" role="radiogroup" aria-label="Couleur du clan">
          {CLAN_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={value.emblemColor === c}
              aria-label={`Couleur ${c}`}
              className="avatar-color"
              style={{ background: c }}
              onClick={() => onChange({ ...value, emblemColor: c })}
            />
          ))}
        </div>
      </div>
      <div className="avatar-grid" role="radiogroup" aria-label="Emblème">
        {CLAN_EMBLEMS.map((e) => (
          <button
            key={e}
            type="button"
            role="radio"
            aria-checked={value.emblem === e}
            className="avatar-choice"
            title={EMBLEM_LABELS[e]}
            onClick={() => onChange({ ...value, emblem: e })}
            data-testid={`emblem-${e}`}
          >
            <ClanEmblem emblem={e} color={value.emblemColor} size={40} label={EMBLEM_LABELS[e]} />
          </button>
        ))}
      </div>
      <label className="field">
        <span className="px-label profile-section">Devise</span>
        <select
          value={value.motto}
          onChange={(e) => onChange({ ...value, motto: e.target.value })}
          data-testid="clan-motto"
        >
          {(Object.keys(CLAN_MOTTOS) as ClanMotto[]).map((k) => (
            <option key={k} value={k}>
              {CLAN_MOTTOS[k]}
            </option>
          ))}
        </select>
      </label>
      <div className="segmented" role="radiogroup" aria-label="Recrutement">
        {(Object.keys(RECRUIT_LABEL) as ClanIdentity['recruit'][]).map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={value.recruit === r}
            aria-pressed={value.recruit === r}
            onClick={() => onChange({ ...value, recruit: r })}
          >
            {RECRUIT_LABEL[r]}
          </button>
        ))}
      </div>
    </>
  );
}

function CreateClan({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [identity, setIdentity] = useState<ClanIdentity>({
    emblem: 'shield',
    emblemColor: '#4FE3D1',
    motto: 'collect',
    recruit: 'open',
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        className="btn"
        onClick={() => setOpen(true)}
        data-testid="clan-create-open"
      >
        Créer un clan
      </button>
    );
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api('/clans', { method: 'POST', body: { name, tag, ...identity } });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <form
      className="panel profile-edit-block"
      onSubmit={(e) => void submit(e)}
      data-testid="clan-create"
    >
      <h2>Nouveau clan</h2>
      <label className="field">
        <span className="px-label profile-section">Nom</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required />
      </label>
      <label className="field">
        <span className="px-label profile-section">Tag (3 ou 4 caractères)</span>
        <input
          value={tag}
          onChange={(e) => setTag(e.target.value.toUpperCase())}
          maxLength={4}
          pattern="[A-Za-z0-9]{3,4}"
          required
        />
      </label>
      <IdentityFields value={identity} onChange={setIdentity} />
      <p className="muted small">
        Le nom suit les mêmes règles que les pseudos ; un nom inapproprié est renommé par la
        modération. Le reste se choisit dans des listes.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="profile-save">
        <button type="submit" className="btn" disabled={pending}>
          Créer
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Annuler
        </button>
      </div>
    </form>
  );
}

/** Recherche et liste des clans, avec le bouton adapté au mode de recrutement. */
function ClanBrowser({ requested, onChange }: { requested: string[]; onChange: () => void }) {
  const [search, setSearch] = useState('');
  const [list, setList] = useState<{ maxMembers: number; clans: ClanSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    api<{ maxMembers: number; clans: ClanSummary[] }>(`/clans?q=${encodeURIComponent(search)}`, {
      signal: ctrl.signal,
    }).then(setList, () => undefined);
    return () => ctrl.abort();
  }, [search]);
  const join = (tag: string) =>
    api(`/clans/${tag}/join`, { method: 'POST' }).then(onChange, (err) =>
      setError(errorMessage(err)),
    );
  const cancel = (tag: string) =>
    api(`/clans/${tag}/request`, { method: 'DELETE' }).then(onChange, (err) =>
      setError(errorMessage(err)),
    );
  return (
    <div className="panel friends-block" data-testid="clan-browser">
      <h2 className="px-label profile-section">Trouver un clan</h2>
      <SearchField value={search} onChange={setSearch} label="Nom ou tag du clan" />
      {error && <p className="error small">{error}</p>}
      {list && !list.clans.length && (
        <p className="muted small">
          {search.trim() ? 'Aucun clan trouvé.' : 'Aucun clan pour l’instant : crée le premier !'}
        </p>
      )}
      <ul className="friend-list">
        {list?.clans.map((c) => (
          <li key={c.tag}>
            <Link to={`/clans/${c.tag}`} className="friend-who">
              <ClanName clan={c} size={36} />
            </Link>
            <span className="clan-row-meta px-label muted">
              {c.members}/{list.maxMembers} · {RECRUIT_LABEL[c.recruit]}
            </span>
            {requested.includes(c.tag) ? (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void cancel(c.tag)}
              >
                Annuler la demande
              </button>
            ) : c.recruit !== 'invite' && c.members < list.maxMembers ? (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void join(c.tag)}
                data-testid={`clan-join-${c.tag}`}
              >
                {c.recruit === 'open' ? 'Rejoindre' : 'Demander à entrer'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Ranking() {
  const [data, setData] = useState<{ month: string; clans: ClanRankingRow[] } | null>(null);
  useEffect(() => {
    api<{ month: string; clans: ClanRankingRow[] }>('/clans/ranking').then(
      setData,
      () => undefined,
    );
  }, []);
  if (!data || !data.clans.length) return null;
  return (
    <div className="panel friends-block" data-testid="clan-ranking">
      <h2 className="px-label profile-section">Classement du mois</h2>
      <p className="muted small">
        Objectifs remplis et cartes du codex de clan. Les clans de 10 membres et plus sont classés ;
        les trois premiers gagnent des cosmétiques le 1er du mois.
      </p>
      <ol className="friend-list clan-ranking">
        {data.clans.slice(0, 20).map((c) => (
          <li key={c.tag}>
            <span className="px-label clan-rank">{c.rank ?? '–'}</span>
            <Link to={`/clans/${c.tag}`} className="friend-who">
              <ClanName clan={c} size={32} />
            </Link>
            <span className="px-label muted">
              {c.score} pts · {c.objectives} obj. · {c.codex} cartes
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const CHEST_REASON = {
  no_objective: 'Aucun objectif rempli la semaine dernière : pas de coffre.',
  opened: 'Coffre ouvert.',
  too_new: 'Arrivé trop récemment : ton premier coffre sera celui de la semaine prochaine.',
  inactive: 'Tu n’as pas participé la semaine dernière : pas de coffre cette fois.',
} as const;

function Chest({ chest, onOpened }: { chest: ClanChest; onOpened: () => void }) {
  const [result, setResult] = useState<ClanChest['opened']>(null);
  const [error, setError] = useState<string | null>(null);
  const open = () =>
    api<NonNullable<ClanChest['opened']>>('/clan/chest', { method: 'POST' }).then(
      (r) => {
        setResult(r);
        onOpened();
      },
      (err) => setError(errorMessage(err)),
    );
  const shown = result ?? chest.opened;
  return (
    <div className="panel friends-block clan-chest" data-testid="clan-chest">
      <h2 className="px-label profile-section">Coffre de la semaine passée</h2>
      <p>
        {chest.objectivesDone} objectif{chest.objectivesDone > 1 ? 's' : ''} rempli
        {chest.objectivesDone > 1 ? 's' : ''}
        {chest.tier &&
          ` : ${chest.tier.shards} éclats${chest.tier.clanPacks ? `, ${chest.tier.clanPacks} pack de clan` : ''}${chest.tier.cosmeticPercent ? `, ${chest.tier.cosmeticPercent} % de chance d’un badge` : ''}`}
        .
      </p>
      {shown ? (
        <p className="success" data-testid="clan-chest-result">
          +{shown.shards} éclats
          {shown.clanPacks
            ? ` · +${shown.clanPacks} pack de clan (dans « Packs » à l’accueil)`
            : ''}
          {shown.cosmetic ? ' · un badge de clan pour ton profil !' : ''}
        </p>
      ) : chest.canOpen ? (
        <button
          type="button"
          className="btn"
          onClick={() => void open()}
          data-testid="clan-chest-open"
        >
          Ouvrir le coffre
        </button>
      ) : (
        chest.reason && <p className="muted small">{CHEST_REASON[chest.reason]}</p>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

function InviteSearch({ onDone }: { onDone: () => void }) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<FriendEntry[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (search.trim().length < 2) return;
    const ctrl = new AbortController();
    api<{ players: FriendEntry[] }>(`/players/search?q=${encodeURIComponent(search)}`, {
      signal: ctrl.signal,
    }).then(
      (r) => setFound(r.players),
      () => undefined,
    );
    return () => ctrl.abort();
  }, [search]);
  const invite = (u: string) =>
    api(`/clan/invite/${encodeURIComponent(u)}`, { method: 'POST' }).then(
      () => {
        setMsg(`Invitation envoyée à ${u}.`);
        onDone();
      },
      (err) => setMsg(errorMessage(err)),
    );
  return (
    <div className="friends-block">
      <SearchField value={search} onChange={setSearch} label="Inviter un joueur (pseudo)" />
      {msg && <p className="muted small">{msg}</p>}
      {search.trim().length >= 2 && (
        <ul className="friend-list">
          {found.map((p) => (
            <li key={p.username}>
              <span className="friend-who">
                <Avatar avatar={p.avatar} color={p.avatarColor} image={p.avatarImage} size={32} />
                {p.username}
              </span>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void invite(p.username)}
              >
                Inviter
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function InClan({
  view,
  reload,
}: {
  view: Extract<MyClanView, { clan: ClanSummary }>;
  reload: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ClanIdentity | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const staff = view.role !== 'member';
  const leader = view.role === 'leader';
  const run = (path: string, method: 'POST' | 'PUT' | 'DELETE' | 'PATCH', body?: unknown) =>
    api(path, { method, body }).then(reload, (err) => setError(errorMessage(err)));
  const u = encodeURIComponent;
  const c = view.clan;

  return (
    <>
      <header className="panel clan-head" data-testid="clan-head">
        <ClanEmblem emblem={c.emblem} color={c.emblemColor} size={72} />
        <div className="profile-id">
          <h2>
            {c.name} <span className="px-label clan-tag">[{c.tag}]</span>
          </h2>
          <p className="muted">« {c.mottoText} »</p>
          <p className="px-label muted">
            {c.members}/{view.maxMembers} membres · {RECRUIT_LABEL[c.recruit]} · tu es{' '}
            {ROLE_LABEL[view.role].toLowerCase()}
          </p>
        </div>
        <Link to={`/clans/${c.tag}`} className="btn btn-ghost btn-small">
          Codex du clan
        </Link>
      </header>
      {error && <p className="error">{error}</p>}

      <div className="panel friends-block" data-testid="clan-objectives">
        <h2 className="px-label profile-section">Objectifs de la semaine</h2>
        <ul className="clan-objectives">
          {view.objectives.map((o) => (
            <li key={o.type} className={o.done ? 'is-done' : ''}>
              <span>
                {o.done ? '✓ ' : ''}
                {o.label}
              </span>
              <Progress owned={o.progress} total={o.target} label={o.label} />
            </li>
          ))}
        </ul>
        <p className="muted small">
          Chaque objectif rempli améliore le coffre que chaque membre actif ouvre la semaine
          suivante (cartes liées, jamais échangeables).
        </p>
      </div>

      <Chest chest={view.chest} onOpened={reload} />

      <div className="panel friends-block" data-testid="clan-members">
        <h2 className="px-label profile-section">Membres · points de la semaine</h2>
        <ul className="friend-list">
          {view.members.map((m) => (
            <li key={m.username}>
              <span className="friend-who">
                <Avatar avatar={m.avatar} color={m.avatarColor} image={m.avatarImage} size={32} />
                {m.pix && (
                  <Pix
                    mood={m.pix.mood}
                    outfit={outfitOf(m.pix)}
                    clanColor={m.pix.clanColor ?? undefined}
                    size={2}
                    still
                  />
                )}
                <PlayerLink username={m.username} />
                <span className={`px-label clan-role clan-role--${m.role}`}>
                  {ROLE_LABEL[m.role]}
                </span>
              </span>
              <span className="friend-actions">
                <span className="px-label muted">{m.points ?? 0} pts</span>
                {leader && m.role === 'member' && (
                  <button
                    type="button"
                    className="btn-link small"
                    onClick={() =>
                      void run(`/clan/members/${u(m.username)}/role`, 'PUT', { role: 'officer' })
                    }
                  >
                    Nommer officier
                  </button>
                )}
                {leader && m.role === 'officer' && (
                  <>
                    <button
                      type="button"
                      className="btn-link small"
                      onClick={() =>
                        void run(`/clan/members/${u(m.username)}/role`, 'PUT', { role: 'member' })
                      }
                    >
                      Retirer officier
                    </button>
                    <button
                      type="button"
                      className="btn-link small"
                      onClick={() =>
                        void run(`/clan/members/${u(m.username)}/role`, 'PUT', { role: 'leader' })
                      }
                    >
                      Passer chef
                    </button>
                  </>
                )}
                {m.role !== 'leader' && (leader || (staff && m.role === 'member')) && (
                  <button
                    type="button"
                    className="btn-link small danger"
                    onClick={() => void run(`/clan/members/${u(m.username)}`, 'DELETE')}
                  >
                    Exclure
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {staff && (
        <div className="panel friends-block" data-testid="clan-staff">
          <h2 className="px-label profile-section">Recrutement</h2>
          {view.requests.length > 0 && (
            <ul className="friend-list" data-testid="clan-requests">
              {view.requests.map((r) => (
                <li key={r}>
                  <PlayerLink username={r} />
                  <span className="friend-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() => void run(`/clan/requests/${u(r)}`, 'POST', { accept: true })}
                    >
                      Accepter
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => void run(`/clan/requests/${u(r)}`, 'POST', { accept: false })}
                    >
                      Refuser
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {view.invited.length > 0 && (
            <p className="muted small">Invitations en attente : {view.invited.join(', ')}</p>
          )}
          <InviteSearch onDone={reload} />
        </div>
      )}

      {leader &&
        (editing ? (
          <div className="panel profile-edit-block">
            <h2 className="px-label profile-section">Identité du clan</h2>
            <IdentityFields value={editing} onChange={setEditing} />
            <div className="profile-save">
              <button
                type="button"
                className="btn"
                onClick={() => void run('/clan', 'PATCH', editing).then(() => setEditing(null))}
              >
                Enregistrer
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() =>
              setEditing({
                emblem: c.emblem,
                emblemColor: c.emblemColor,
                motto: c.motto ?? 'collect',
                recruit: c.recruit,
              })
            }
          >
            Modifier l’emblème, la devise, le recrutement
          </button>
        ))}

      <div className="clan-leave">
        <button
          type="button"
          className="btn-link danger"
          onClick={() => (confirmLeave ? void run('/clan/leave', 'POST') : setConfirmLeave(true))}
          data-testid="clan-leave"
        >
          {confirmLeave
            ? `Confirmer : quitter ${c.name} (un délai s’applique avant de rejoindre un autre clan)`
            : 'Quitter le clan'}
        </button>
      </div>
    </>
  );
}

/**
 * Clan (lot 5, §25.6) : sans clan, invitations, création et recherche ; dans un clan,
 * objectifs de la semaine, coffre, membres, recrutement et identité.
 */
export function Clan() {
  const [view, setView] = useState<MyClanView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<MyClanView>('/clan').then(setView, (err) => setError(errorMessage(err)));
  }, []);
  useEffect(load, [load]);

  return (
    <section className="friends clan-page" data-testid="clan-page">
      <header className="collection-head">
        <h1>Communauté</h1>
      </header>
      <CommunityNav />
      {error && <p className="error">{error}</p>}
      {!view ? (
        !error && <PixLoading />
      ) : view.clan ? (
        <InClan view={view} reload={load} />
      ) : (
        <>
          <p className="muted">
            Un clan réunit 30 joueurs au plus : une collection commune (le codex de clan), trois
            objectifs par semaine et un coffre pour chaque membre actif.
          </p>
          {view.invites.length > 0 && (
            <div className="panel friends-block" data-testid="clan-invites">
              <h2 className="px-label profile-section">Invitations</h2>
              <ul className="friend-list">
                {view.invites.map((i) => (
                  <li key={i.tag}>
                    <Link to={`/clans/${i.tag}`} className="friend-who">
                      <ClanName clan={i} size={32} />
                    </Link>
                    <span className="friend-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() =>
                          void api(`/clans/${i.tag}/join`, { method: 'POST' }).then(load, (err) =>
                            setError(errorMessage(err)),
                          )
                        }
                      >
                        Rejoindre
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() =>
                          void api(`/clans/${i.tag}/request`, { method: 'DELETE' }).then(load)
                        }
                      >
                        Refuser
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {view.cooldownUntil ? (
            <p className="panel muted">
              Tu as quitté un clan récemment : tu pourras en rejoindre un autre le{' '}
              {date(view.cooldownUntil)}.
            </p>
          ) : view.canCreateAt ? (
            <p className="muted small">
              Tu pourras créer un clan le {date(view.canCreateAt)} (compte de plus de 7 jours). En
              attendant, rejoins-en un.
            </p>
          ) : (
            <CreateClan onDone={load} />
          )}
          {!view.cooldownUntil && <ClanBrowser requested={view.requested} onChange={load} />}
        </>
      )}
      <Ranking />
    </section>
  );
}
