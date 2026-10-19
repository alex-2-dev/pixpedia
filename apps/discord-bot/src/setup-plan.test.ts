import { describe, expect, it } from 'vitest';
import { loadLayout } from './layout';
import { expectedOverwrites, planSetup, type GuildSnapshot } from './setup-plan';

const layout = loadLayout();
const empty: GuildSnapshot = { roles: [], categories: [], channels: [], pinned: [], automod: [] };

/** État d'un serveur où tout a été appliqué (ce que `readGuild` lirait après la création). */
function configured(): GuildSnapshot {
  return {
    roles: layout.roles.map((r) => ({
      name: r.name,
      color: r.color,
      hoist: !!r.hoist,
      managedByBot: true,
    })),
    categories: layout.categories.map((c) => ({
      name: c.name,
      overwrites: expectedOverwrites(c.visibility, false),
    })),
    channels: layout.categories.flatMap((c) =>
      c.channels.map((ch) => ({
        name: ch.name,
        parent: c.name,
        type: ch.type ?? 'text',
        slowmode: ch.slowmode ?? 0,
        overwrites: expectedOverwrites(c.visibility, !!ch.readOnly),
        tags: ch.tags,
      })),
    ),
    pinned: layout.pinned.flatMap((m) =>
      m.channel.map((channel) => ({ channel, key: m.key, body: m.body })),
    ),
    automod: ['Pixpedia · mots', 'Pixpedia · mentions', 'Pixpedia · liens', 'Pixpedia · spam'],
  };
}

describe('/setup-serveur (plan)', () => {
  it('serveur vide : tout est à créer', () => {
    const plan = planSetup(layout, empty);
    expect(plan.every((c) => c.action === 'create')).toBe(true);
    expect(plan.filter((c) => c.kind === 'role')).toHaveLength(layout.roles.length);
    expect(plan.find((c) => c.name === '#hall-of-fame')).toMatchObject({ action: 'create' });
    expect(plan.find((c) => c.name === '#bugs')?.detail).toContain('forum');
  });

  it('serveur déjà configuré : zéro changement la 2e fois', () => {
    const plan = planSetup(layout, configured());
    expect(plan.filter((c) => c.action !== 'keep')).toEqual([]);
  });

  it('changement repéré, suppression seulement avec --prune', () => {
    const g = configured();
    g.channels.find((c) => c.name === 'général')!.slowmode = 0;
    g.channels.push({
      name: 'ancien-salon',
      parent: null,
      type: 'text',
      slowmode: 0,
      overwrites: '',
    });
    g.roles.find((r) => r.name === 'Top 100')!.color = '#000000';
    const plan = planSetup(layout, g);
    expect(plan.filter((c) => c.action !== 'keep')).toEqual([
      { kind: 'role', name: 'Top 100', action: 'update', detail: 'couleur ou affichage' },
      { kind: 'channel', name: '#général', action: 'update', detail: 'mode lent' },
    ]);
    expect(planSetup(layout, g, { prune: true }).filter((c) => c.action === 'delete')).toEqual([
      { kind: 'channel', name: '#ancien-salon', action: 'delete' },
    ]);
  });

  it('permissions : Bienvenue visible de tous, Bêta du rôle Testeur seulement', () => {
    expect(expectedOverwrites('everyone', true)).toBe(
      'everyone:view,everyone:noSend,bot:view,bot:send,staff:view,staff:send',
    );
    // Salon réservé au Staff : un seul réglage pour le rôle.
    expect(expectedOverwrites('role:staff', false)).toBe('everyone:hide,staff:view');
    expect(expectedOverwrites('role:tester_s0', false)).toBe(
      'everyone:hide,tester_s0:view,staff:view',
    );
  });
});
