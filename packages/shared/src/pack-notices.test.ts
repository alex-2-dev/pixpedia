import { describe, expect, it } from 'vitest';
import {
  isPushEndpoint,
  isQuietHour,
  mergeNoticeKeys,
  packNoticeMessage,
  shouldSendPackNotice,
  type PackNoticeItem,
} from './pack-notices';

const stock: PackNoticeItem = { kind: 'stock', key: 'stock:1', count: 10, name: '', path: '/' };
const season: PackNoticeItem = {
  kind: 'season',
  key: 'season:S1:2026-12-21:2',
  count: 2,
  name: 'CONSOLE WARS',
  path: '/saison',
};
const rule = { perDay: 3, minGapHours: 3, quietFrom: 22, quietTo: 9 };
// Heure d'hiver : Paris = UTC + 1.
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 21, h - 1, m));

describe('alertes de packs', () => {
  it('un seul message, regroupé', () => {
    expect(packNoticeMessage([])).toBeNull();
    expect(packNoticeMessage([season])).toEqual({
      title: 'Des packs t’attendent !',
      body: '2 packs CONSOLE WARS à ouvrir.',
      path: '/saison',
    });
    expect(packNoticeMessage([stock])!.title).toBe('Ton stock de packs est plein !');
    expect(packNoticeMessage([stock, season])).toEqual({
      title: 'Des packs t’attendent !',
      body: 'Stock plein : 10 packs · 2 packs CONSOLE WARS',
      path: '/',
    });
  });

  it('silence la nuit, plage qui passe minuit', () => {
    expect([8, 9, 21, 22].map((h) => isQuietHour(at(h), rule))).toEqual([true, false, false, true]);
    expect(isQuietHour(at(13), { quietFrom: 12, quietTo: 14 })).toBe(true);
    expect(isQuietHour(at(3), { quietFrom: 0, quietTo: 0 })).toBe(false);
  });

  it('seulement du nouveau, 3 par jour, 3 h d’écart', () => {
    const base = {
      items: [stock],
      sentKeys: [] as string[],
      sentToday: 0,
      lastSentAt: null as Date | null,
      now: at(12),
      rule,
    };
    expect(shouldSendPackNotice(base)).toBe(true);
    expect(shouldSendPackNotice({ ...base, items: [] })).toBe(false);
    expect(shouldSendPackNotice({ ...base, sentKeys: ['stock:1'] })).toBe(false);
    expect(shouldSendPackNotice({ ...base, items: [stock, season], sentKeys: ['stock:1'] })).toBe(
      true,
    );
    expect(shouldSendPackNotice({ ...base, now: at(23) })).toBe(false);
    expect(shouldSendPackNotice({ ...base, sentToday: 3 })).toBe(false);
    expect(shouldSendPackNotice({ ...base, lastSentAt: at(9, 30) })).toBe(false);
    expect(shouldSendPackNotice({ ...base, lastSentAt: at(9) })).toBe(true);
  });

  it('clés : sans doublon, les 30 dernières', () => {
    expect(mergeNoticeKeys(['stock:1', 'x'], [stock])).toEqual(['x', 'stock:1']);
    const many = Array.from({ length: 40 }, (_, i) => `k${i}`);
    expect(mergeNoticeKeys(many, [stock])).toHaveLength(30);
    expect(mergeNoticeKeys(many, [stock]).at(-1)).toBe('stock:1');
  });

  it('n’écrit qu’aux services des navigateurs', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    for (const bad of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com.evil.fr/x',
      'https://evilpush.apple.com.fr/x',
      'https://api:3014/internal',
      'https://127.0.0.1/x',
      'https://fcm.googleapis.com:8443/x',
      'pas une adresse',
    ])
      expect(isPushEndpoint(bad)).toBe(false);
  });
});
