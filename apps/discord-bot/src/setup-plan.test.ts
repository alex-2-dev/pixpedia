import { describe, expect, it } from 'vitest';
import { loadLayout, rulesBody, rulesPasteText, withRules } from './layout';
import { PASSWORD_PATTERNS, countRuleChanges } from './setup-apply';
import { AUTOMOD_RULES, expectedOverwrites, planSetup, type GuildSnapshot } from './setup-plan';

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
    automod: [...AUTOMOD_RULES],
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

describe('règles du serveur (25/10)', () => {
  it('11 règles FR et EN, la règle de confidentialité bêta une seule fois', () => {
    expect(layout.rules.fr).toHaveLength(11);
    expect(layout.rules.en).toHaveLength(11);
    expect(layout.rules.fr.filter((r) => r.startsWith('Bêta'))).toHaveLength(1);
    expect(layout.rules.fr[10]).toContain('mot de passe');
  });

  it('message de #règles : FR puis EN, numérotées, signé ✅ ; texte à coller une règle par ligne', () => {
    const body = rulesBody(layout.rules);
    expect(body.indexOf('Règles du serveur')).toBeLessThan(body.indexOf('Server rules'));
    expect(body).toContain('**11.** Pixpedia ne te demandera jamais');
    expect(body).toContain('**11.** Pixpedia will never ask');
    expect(rulesPasteText(layout.rules).split('\n')).toHaveLength(11);
    expect(layout.pinned.find((m) => m.key === 'rules')!.body).toBe(body);
  });

  it('/setup-serveur deux fois de suite : le message des règles n’est jamais recréé', () => {
    const plan = planSetup(layout, configured());
    const rules = plan.filter((c) => c.kind === 'message' && c.name.startsWith('Règles'));
    expect(rules).toEqual([expect.objectContaining({ action: 'keep' })]);
    // Règles modifiées dans le dashboard : mise à jour sur place, pas de création.
    const edited = withRules(layout, {
      ...layout.rules,
      fr: ['Soyez sympas.', ...layout.rules.fr.slice(1)],
    });
    const again = planSetup(edited, configured());
    expect(again.filter((c) => c.kind === 'message' && c.action !== 'keep')).toEqual([
      expect.objectContaining({ action: 'update', name: expect.stringContaining('Règles') }),
    ]);
    expect(countRuleChanges(rulesBody(layout.rules), edited)).toBe(1);
  });

  it('AutoMod mot de passe : demande avec lien ou en MP, pas une phrase anodine', () => {
    const res = PASSWORD_PATTERNS.map((p) => new RegExp(p.replace('(?i)', ''), 'i'));
    const hit = (t: string) => res.some((r) => r.test(t));
    expect(hit('Envoie ton mot de passe en MP stp')).toBe(true);
    expect(hit('donne ton password ici https://phish.example')).toBe(true);
    expect(hit('DM moi ton mdp')).toBe(true);
    expect(hit('J’ai oublié mon mot de passe, comment faire ?')).toBe(false);
    for (const p of PASSWORD_PATTERNS) expect(p.length).toBeLessThanOrEqual(260);
  });
});
