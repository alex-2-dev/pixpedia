import { PixLoading } from '../../pix/PixMoments';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AVATAR_COLORS, SHOWCASE_SIZE } from '@pixpedia/shared';
import {
  ApiError,
  api,
  errorMessage,
  type CollectionPage,
  type MyProfile,
  type OwnedCard,
} from '../../api';
import { toCardData } from '../../card/adapt';
import { Card } from '../../card/Card';
import { Avatar, AVATAR_LABELS } from '../../components/community/Avatar';
import { SearchField } from '../../components/ListControls';
import { FavoritePicker } from '../../components/economy/FavoritePicker';
import { useFeature } from '../../flags';
import { useSession } from '../../session';
import { DecorBackOf, FramedAvatar, ProfileBackdrop } from '../../components/cosmetics/ShopLooks';

const PRIVACY = [
  ['public', 'Public', 'Tout le monde voit ta vitrine et tes statistiques.'],
  ['friends', 'Amis', 'Seuls tes amis voient ta vitrine ; les autres, ton pseudo et ton avatar.'],
  ['private', 'Privé', 'Personne ne voit ta vitrine ni tes statistiques.'],
] as const;

type Pick = { copyId: number; card: OwnedCard };

const SOURCES = [
  ['icon', 'Avatar pixel'],
  ['card', 'Une de mes cartes'],
  ['upload', 'Importer une image'],
] as const;

/** Lit une image et la réduit à 1024 px au plus (envoi léger, même pour une photo de téléphone). */
async function toDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.9);
}

/**
 * Éditeur du profil public (lot 5) : avatar et couleur, titre, confidentialité, activité masquée
 * et vitrine de six cartes prises dans le classeur. Aucun champ de texte libre.
 */
export function ProfileEdit() {
  const economy = useFeature('FEATURE_ECONOMY');
  const favoriteBoost = useFeature('FEATURE_FAVORITE_BOOST');
  const { me, refresh } = useSession();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<OwnedCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cardCover, setCardCover] = useState<string | null>(null);

  useEffect(() => {
    api<MyProfile>('/me/profile').then(
      (p) => {
        setProfile(p);
        setPicks(p.showcase.map((c) => ({ copyId: c.copyId, card: c as unknown as OwnedCard })));
      },
      (err) => setError(errorMessage(err)),
    );
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    const q = new URLSearchParams({ view: 'full', sort: 'rarity', pageSize: '24' });
    if (search) q.set('search', search);
    api<CollectionPage>(`/collection?${q}`, { signal: ctrl.signal }).then(
      (r) => setResults(r.cards),
      () => {},
    );
    return () => ctrl.abort();
  }, [search]);

  if (error && !profile) return <p className="error">{error}</p>;
  if (!profile) return <PixLoading />;

  // Aperçu : avatar pixel, jaquette de la carte choisie, ou image importée.
  const preview =
    profile.avatarSource === 'card'
      ? (cardCover ?? (profile.avatarCopyId ? profile.avatarImage : null))
      : profile.avatarSource === 'upload'
        ? (profile.upload?.url ?? null)
        : null;
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      // Fichier illisible par le navigateur (pas une image) : message clair, rien n'est envoyé.
      const image = await toDataUrl(file).catch(() => {
        throw new ApiError(400, 'avatar_invalid');
      });
      const up = await api<NonNullable<MyProfile['upload']>>('/me/avatar', {
        method: 'POST',
        body: { image },
      });
      setProfile({ ...profile, avatarSource: 'upload', upload: up });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };
  const set = (patch: Partial<MyProfile>) => {
    setProfile({ ...profile, ...patch });
    setSaved(false);
  };
  // Vitrine : 6 emplacements, 12 pour un abonné Pixpedia+ (taille donnée par le serveur).
  const showcaseSize = profile?.showcaseSize ?? SHOWCASE_SIZE;
  const toggle = (card: OwnedCard) => {
    setSaved(false);
    setPicks((list) =>
      list.some((p) => p.copyId === card.copyId)
        ? list.filter((p) => p.copyId !== card.copyId)
        : list.length < showcaseSize
          ? [...list, { copyId: card.copyId, card }]
          : list,
    );
  };
  const save = async () => {
    setPending(true);
    setError(null);
    try {
      const p = await api<MyProfile>('/me/profile', {
        method: 'PUT',
        body: {
          avatar: profile.avatar,
          avatarColor: profile.avatarColor,
          avatarSource: profile.avatarSource,
          avatarCopyId: profile.avatarSource === 'card' ? profile.avatarCopyId : null,
          titleRef: profile.titleRef,
          frameRef: profile.frameRef ?? null,
          backgroundRef: profile.backgroundRef ?? null,
          cardBackRef: profile.cardBackRef ?? null,
          privacy: profile.privacy,
          hideActivity: profile.hideActivity,
          discordMention: profile.discordMention,
          showcase: picks.map((p) => p.copyId),
        },
      });
      setProfile(p);
      setSaved(true);
      // Le dos de carte choisi est lu dans la session (`/me`).
      void refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="profile-edit" data-testid="profile-edit-page">
      <header className="collection-head">
        <h1>Mon profil public</h1>
        {me && (
          <Link to={`/joueur/${me.username}`} className="btn btn-ghost btn-small">
            Voir mon profil
          </Link>
        )}
      </header>

      <div className="panel profile-edit-block" data-testid="avatar-block">
        <h2 className="px-label profile-section">Photo de profil</h2>
        <div className="profile-preview">
          <Avatar
            avatar={profile.avatar}
            color={profile.avatarColor}
            image={preview}
            size={96}
            label="Aperçu"
          />
          <div className="avatar-colors" role="radiogroup" aria-label="Couleur du cadre">
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={profile.avatarColor === c}
                aria-label={`Couleur ${c}`}
                className="avatar-color"
                style={{ background: c }}
                onClick={() => set({ avatarColor: c })}
              />
            ))}
          </div>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Type de photo">
          {SOURCES.map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={profile.avatarSource === v}
              aria-pressed={profile.avatarSource === v}
              onClick={() => set({ avatarSource: v })}
              data-testid={`avatar-source-${v}`}
            >
              {label}
            </button>
          ))}
        </div>

        {profile.avatarSource === 'icon' && (
          <div className="avatar-grid" role="radiogroup" aria-label="Avatar">
            {profile.options.avatars.map((a) => (
              <button
                key={a.ref}
                type="button"
                role="radio"
                aria-checked={profile.avatar === a.ref}
                className="avatar-choice"
                title={AVATAR_LABELS[a.ref] ?? a.label}
                onClick={() => set({ avatar: a.ref })}
                data-testid={`avatar-${a.ref}`}
              >
                <Avatar
                  avatar={a.ref}
                  color={profile.avatarColor}
                  size={40}
                  label={AVATAR_LABELS[a.ref] ?? a.label}
                />
              </button>
            ))}
          </div>
        )}

        {profile.avatarSource === 'card' && (
          <>
            <p className="muted small">
              La jaquette d’une carte de ton classeur, recadrée dans le cadre.
            </p>
            <SearchField value={search} onChange={setSearch} label="Chercher une carte" />
            <ul className="showcase-results" data-testid="avatar-cards">
              {results.map((c) => (
                <li key={c.copyId}>
                  <div className="showcase-result" aria-pressed={profile.avatarCopyId === c.copyId}>
                    <Card
                      data={toCardData(c)}
                      width={88}
                      onActivate={() => {
                        set({ avatarCopyId: c.copyId });
                        setCardCover(c.coverUrl);
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {profile.avatarSource === 'upload' && (
          <div className="avatar-upload">
            <label className="btn btn-small avatar-upload-btn">
              {uploading ? 'Envoi…' : 'Choisir une image'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="sr-only"
                disabled={uploading}
                onChange={(e) => void onFile(e.target.files?.[0])}
                data-testid="avatar-file"
              />
            </label>
            {profile.upload?.status === 'pending' && (
              <p className="muted small" data-testid="avatar-pending">
                En attente de validation : tu la vois déjà, les autres joueurs la verront une fois
                validée par l’équipe (en général sous 24 h).
              </p>
            )}
            {profile.upload?.status === 'approved' && (
              <p className="success small">Image validée, visible par tous.</p>
            )}
            <p className="muted small">
              PNG, JPEG, WebP ou GIF, 5 Mo au plus, recadrée en carré. Pas de photo de quelqu’un
              d’autre, rien de choquant ni d’informations personnelles : l’image est vérifiée avant
              d’être montrée aux autres.
            </p>
          </div>
        )}
      </div>

      <div className="panel profile-edit-block">
        <label className="field">
          <span className="px-label profile-section">Titre</span>
          <select
            value={profile.titleRef ?? ''}
            onChange={(e) => set({ titleRef: e.target.value || null })}
            data-testid="profile-title"
          >
            <option value="">{profile.options.titles[0]?.label} (par défaut)</option>
            {profile.options.titles.slice(1).map((t) => (
              <option key={t.ref} value={t.ref}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">
          D’autres titres se gagnent en jouant : collection, Hall of Fame, sets complets, duels,
          passe de saison.
        </p>
      </div>

      <ShopLooksPicker profile={profile} onPick={(patch) => set(patch)} />

      {economy && favoriteBoost && <FavoritePicker />}

      <div className="panel profile-edit-block">
        <h2 className="px-label profile-section">Qui voit mon profil</h2>
        <div className="segmented" role="radiogroup" aria-label="Confidentialité">
          {PRIVACY.map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={profile.privacy === v}
              aria-pressed={profile.privacy === v}
              onClick={() => set({ privacy: v })}
              data-testid={`privacy-${v}`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="muted small">{PRIVACY.find(([v]) => v === profile.privacy)?.[2]}</p>
        <label className="check">
          <input
            type="checkbox"
            checked={profile.hideActivity}
            onChange={(e) => set({ hideActivity: e.target.checked })}
          />
          Masquer mes tirages du fil d’activité
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={profile.discordMention ?? profile.privacy === 'public'}
            onChange={(e) => set({ discordMention: e.target.checked })}
            data-testid="discord-mention"
          />
          Me mentionner sur Discord quand je tire une grosse carte
        </label>
        <p className="muted small">
          Boss final, Hall of Fame, Full art et sets finis dans #drops (compte Discord lié). Si ton
          profil n’est pas public, seul ton nom Discord apparaît, jamais ton pseudo du jeu.
        </p>
      </div>

      <div className="panel profile-edit-block">
        <h2 className="px-label profile-section">
          Vitrine · {picks.length}/{showcaseSize}
        </h2>
        <ol className="showcase-picks" data-testid="showcase-picks">
          {Array.from({ length: showcaseSize }, (_, i) => {
            const p = picks[i];
            return (
              <li key={p ? p.copyId : `vide-${i}`} className={p ? '' : 'is-empty'}>
                {p ? (
                  <div className="showcase-pick" title={`Retirer ${p.card.name}`}>
                    <Card data={toCardData(p.card)} width={72} onActivate={() => toggle(p.card)} />
                  </div>
                ) : (
                  <span className="px-label muted">{i + 1}</span>
                )}
              </li>
            );
          })}
        </ol>
        <SearchField value={search} onChange={setSearch} label="Chercher dans mon classeur" />
        <ul className="showcase-results" data-testid="showcase-results">
          {results.map((c) => {
            const chosen = picks.some((p) => p.copyId === c.copyId);
            return (
              <li key={c.copyId}>
                <div
                  className="showcase-result"
                  aria-pressed={chosen}
                  data-full={!chosen && picks.length >= showcaseSize ? '' : undefined}
                >
                  <Card data={toCardData(c)} width={88} onActivate={() => toggle(c)} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {error && <p className="error">{error}</p>}
      <div className="profile-save">
        <button
          type="button"
          className="btn"
          disabled={pending}
          onClick={() => void save()}
          data-testid="profile-save"
        >
          Enregistrer
        </button>
        {saved && <span className="px-label success">Profil enregistré</span>}
      </div>
    </section>
  );
}

type LookKey = 'frameRef' | 'backgroundRef' | 'cardBackRef';

/** Objets achetés en Octets (12/12) : cadre d'avatar, fond de profil, dos de carte. */
function ShopLooksPicker({
  profile,
  onPick,
}: {
  profile: MyProfile;
  onPick: (patch: Partial<Record<LookKey, string | null>>) => void;
}) {
  const groups: {
    key: LookKey;
    label: string;
    options: { ref: string; label: string }[];
    preview: (ref: string) => ReactNode;
  }[] = [
    {
      key: 'frameRef',
      label: 'Cadre d’avatar',
      options: profile.options.frames ?? [],
      preview: (ref) => (
        <FramedAvatar refId={ref}>
          <Avatar avatar={profile.avatar} color={profile.avatarColor} size={36} />
        </FramedAvatar>
      ),
    },
    {
      key: 'backgroundRef',
      label: 'Fond de profil',
      options: profile.options.backgrounds ?? [],
      preview: (ref) => (
        <span className="shop-look-bg">
          <ProfileBackdrop refId={ref} />
        </span>
      ),
    },
    {
      key: 'cardBackRef',
      label: 'Dos de carte',
      options: profile.options.cardBacks ?? [],
      preview: (ref) => (
        <span className="shop-look-back">
          <span className="shop-look-back-inner">
            <DecorBackOf refId={ref} />
          </span>
        </span>
      ),
    },
  ];
  const owned = groups.some((g) => g.options.length > 0);
  return (
    <div className="panel profile-edit-block" data-testid="profile-shop-looks">
      <span className="px-label profile-section">Objets de la boutique</span>
      {!owned && (
        <p className="muted small">
          Cadres, fonds et dos de carte s’achètent en Octets, dans la{' '}
          <Link to="/octets">boutique</Link>.
        </p>
      )}
      {groups
        .filter((g) => g.options.length > 0)
        .map((g) => (
          <div key={g.key} className="shop-look-group">
            <span className="small">{g.label}</span>
            <div className="shop-look-grid" role="radiogroup" aria-label={g.label}>
              <button
                type="button"
                role="radio"
                aria-checked={!profile[g.key]}
                className="shop-look-choice shop-look-none"
                onClick={() => onPick({ [g.key]: null })}
              >
                Aucun
              </button>
              {g.options.map((o) => (
                <button
                  key={o.ref}
                  type="button"
                  role="radio"
                  aria-checked={profile[g.key] === o.ref}
                  className="shop-look-choice"
                  title={o.label}
                  aria-label={o.label}
                  onClick={() => onPick({ [g.key]: o.ref })}
                  data-testid={`look-${o.ref}`}
                >
                  {g.preview(o.ref)}
                </button>
              ))}
            </div>
            {g.key === 'cardBackRef' && (
              <p className="muted small">
                Sur tes cartes découvertes qui ont le dos standard. Jamais pendant l’ouverture d’un
                pack, et les dos de rareté et d’édition restent devant.
              </p>
            )}
          </div>
        ))}
    </div>
  );
}
