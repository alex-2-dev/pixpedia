import { ANNOUNCEMENT_TEST_BANNER } from '@pixpedia/shared';

/** Annonce reçue du jeu (événement `announcement`). */
export interface AnnouncePayload {
  title: string;
  body: string;
  by: string;
  channel: string;
  imageUrl?: string | null;
  button?: { label: string; url: string } | null;
  mention?: boolean;
  everyone?: boolean;
  test?: boolean;
}

/** Message Discord à envoyer (indépendant de discord.js : testable). */
export interface AnnounceMessage {
  channel: string;
  content: string | null;
  embed: {
    author: { name: string; iconURL: string };
    title: string;
    description: string;
    color: number;
    image: string | null;
    footer: string;
  };
  button: { label: string; url: string } | null;
  /** Mention réelle du rôle des annonces (jamais pour un test). */
  pingRole: boolean;
  /** Mention réelle de @everyone (jamais pour un test). */
  pingEveryone: boolean;
}

/**
 * Rendu d'une annonce (25/10) : message intégré signé Pix, image, bouton. Le test a exactement
 * le même rendu, dans #staff-annonces-test, avec le bandeau « 🧪 TEST — non publié » et une
 * mention simulée (aucun ping).
 */
export function announcementMessage(
  a: AnnouncePayload,
  publicUrl: string,
  roleName = 'Annonces',
): AnnounceMessage {
  const base = publicUrl.replace(/\/$/, '');
  const url = (u: string) =>
    /^https?:\/\//.test(u) ? u : `${base}${u.startsWith('/') ? '' : '/'}${u}`;
  const simulated = [a.everyone ? '@everyone' : null, a.mention ? `@${roleName}` : null].filter(
    Boolean,
  );
  const mention = a.test && simulated.length ? `${simulated.join(' ')} (mention simulée)` : null;
  return {
    channel: a.test ? 'staff-annonces-test' : a.channel,
    content: a.test
      ? [`**${ANNOUNCEMENT_TEST_BANNER}**`, mention].filter(Boolean).join(' · ')
      : null,
    embed: {
      author: { name: 'Pix', iconURL: `${base}/brand/pix-mascotte-avatar-512.png` },
      title: a.title,
      description: a.body,
      color: a.test ? 0xffd76a : 0x4fe3d1,
      image: a.imageUrl ? url(a.imageUrl) : null,
      footer: `${a.test ? 'Test' : 'Annonce'} · ${a.by}`,
    },
    button: a.button ? { label: a.button.label, url: url(a.button.url) } : null,
    pingRole: !!a.mention && !a.test,
    pingEveryone: !!a.everyone && !a.test,
  };
}
