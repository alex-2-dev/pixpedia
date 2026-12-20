import { parisParts } from './gameclock';

/**
 * Alertes de packs (20/12, `FEATURE_PACK_ALERTS`) : stock plein, pack de saison, pack VIP, pack
 * d'événement. Pop-up dans le jeu ; hors du jeu, notification du téléphone et message Discord,
 * regroupés et limités par le réglage `packNotices`.
 */
export type PackNoticeKind = 'stock' | 'season' | 'vip' | 'event';

export interface PackNoticeItem {
  kind: PackNoticeKind;
  /** Ce pack-là, à ce moment-là (créneau, jour…) : une même clé n'est jamais signalée deux fois. */
  key: string;
  count: number;
  /** Nom affiché (saison, événement), vide pour le stock et le VIP. */
  name: string;
  /** Page où l'ouvrir. */
  path: string;
}

export interface PackNoticeRule {
  perDay: number;
  minGapHours: number;
  /** Silence de `quietFrom` h à `quietTo` h (heure de Paris). */
  quietFrom: number;
  quietTo: number;
}

const packs = (n: number) => `${n} pack${n > 1 ? 's' : ''}`;

/** Une ligne par sorte de pack (« 2 packs CONSOLE WARS »). */
export function packNoticeLine(i: PackNoticeItem): string {
  switch (i.kind) {
    case 'stock':
      return `Stock plein : ${packs(i.count)}`;
    case 'vip':
      return `${packs(i.count)} VIP`;
    default:
      return `${packs(i.count)} ${i.name}`;
  }
}

/** Titre, texte et page du message regroupé, `null` s'il n'y a rien à dire. */
export function packNoticeMessage(
  items: readonly PackNoticeItem[],
): { title: string; body: string; path: string } | null {
  const first = items[0];
  if (!first) return null;
  if (items.length > 1) {
    return {
      title: 'Des packs t’attendent !',
      body: items.map(packNoticeLine).join(' · '),
      path: '/',
    };
  }
  if (first.kind === 'stock') {
    return {
      title: 'Ton stock de packs est plein !',
      body: `${packs(first.count)} à ouvrir. Les prochains sont perdus tant que tu n’en ouvres pas.`,
      path: first.path,
    };
  }
  return {
    title: first.count > 1 ? 'Des packs t’attendent !' : 'Un pack t’attend !',
    body: `${packNoticeLine(first)} à ouvrir.`,
    path: first.path,
  };
}

/** Heure de silence ? Gère une plage qui passe minuit (22 h → 9 h). */
export function isQuietHour(now: Date, rule: Pick<PackNoticeRule, 'quietFrom' | 'quietTo'>) {
  const { hour } = parisParts(now);
  const { quietFrom: from, quietTo: to } = rule;
  if (from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Envoyer maintenant hors du jeu ? Il faut du nouveau, et respecter silence, écart et maximum. */
export function shouldSendPackNotice(o: {
  items: readonly PackNoticeItem[];
  sentKeys: readonly string[];
  sentToday: number;
  lastSentAt: Date | null;
  now: Date;
  rule: PackNoticeRule;
}): boolean {
  if (!o.items.some((i) => !o.sentKeys.includes(i.key))) return false;
  if (isQuietHour(o.now, o.rule) || o.sentToday >= o.rule.perDay) return false;
  return (
    !o.lastSentAt || o.now.getTime() - o.lastSentAt.getTime() >= o.rule.minGapHours * 3_600_000
  );
}

/** Clés gardées d'un passage à l'autre (les plus récentes). */
export const mergeNoticeKeys = (old: readonly string[], items: readonly PackNoticeItem[]) =>
  [
    ...new Set([...old.filter((k) => !items.some((i) => i.key === k)), ...items.map((i) => i.key)]),
  ].slice(-30);

/** Services d'envoi des navigateurs : le serveur n'écrit jamais à une autre adresse (SSRF). */
export function isPushEndpoint(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
  return (
    u.hostname === 'fcm.googleapis.com' ||
    ['.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'].some((h) =>
      u.hostname.endsWith(h),
    )
  );
}
