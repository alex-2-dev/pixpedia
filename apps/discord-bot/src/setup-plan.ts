import type { Layout } from './layout';

/**
 * `/setup-serveur`, partie pure : compare la structure voulue (`server-layout.json`) à l'état
 * du serveur et liste les changements. Idempotent : sur un serveur déjà configuré, tout est
 * « keep ». Rien n'est supprimé sans `prune`.
 */
export interface SetupChange {
  kind: 'role' | 'category' | 'channel' | 'permission' | 'message' | 'automod';
  name: string;
  action: 'create' | 'update' | 'delete' | 'keep';
  detail?: string;
}

/** État du serveur, lu par `readGuild` (ou simulé dans les tests). */
export interface GuildSnapshot {
  roles: { name: string; color: string | null; hoist: boolean; managedByBot?: boolean }[];
  categories: { name: string; overwrites: string }[];
  channels: {
    name: string;
    parent: string | null;
    type: string;
    slowmode: number;
    overwrites: string;
    tags?: string[];
  }[];
  /** Messages épinglés du bot, par clé (`rules`, `link`…) et salon. */
  pinned: { channel: string; key: string; body: string }[];
  automod: string[];
}

/** Permissions attendues d'un salon, en texte stable (comparaison simple). */
export function expectedOverwrites(visibility: string, readOnly: boolean): string {
  const view =
    visibility === 'everyone'
      ? 'everyone:view'
      : visibility === 'members'
        ? 'everyone:hide,member:view'
        : `everyone:hide,${visibility.slice('role:'.length)}:view,staff:view`;
  const all = readOnly ? `${view},everyone:noSend,bot:view,bot:send,staff:view,staff:send` : view;
  // Un rôle n'a qu'un réglage par salon : pas de doublon (ex. visibilité `role:staff`).
  return [...new Set(all.split(','))].join(',');
}

export const AUTOMOD_RULES = [
  'Pixpedia · mots',
  'Pixpedia · mentions',
  'Pixpedia · liens',
  'Pixpedia · spam',
  'Pixpedia · mot de passe',
];
const norm = (c: string | null | undefined) => (c ?? '').toLowerCase();
/** Permissions comparées sans tenir compte de l'ordre. */
const overSet = (x: string) => [...new Set(x.split(',').filter(Boolean))].sort().join(',');
const sameOver = (a: string, b: string) => overSet(a) === overSet(b);
/** Serveur sans « Communauté » : annonces et forums restent des salons texte (pas un écart). */
const sameType = (cur: string, want: string) =>
  cur === want || (cur === 'text' && (want === 'announcement' || want === 'forum'));

export function planSetup(
  layout: Layout,
  g: GuildSnapshot,
  opts: { prune?: boolean } = {},
): SetupChange[] {
  const out: SetupChange[] = [];
  for (const r of layout.roles) {
    const cur = g.roles.find((x) => x.name === r.name);
    if (!cur) out.push({ kind: 'role', name: r.name, action: 'create' });
    else if (norm(cur.color) !== norm(r.color) || cur.hoist !== !!r.hoist) {
      out.push({ kind: 'role', name: r.name, action: 'update', detail: 'couleur ou affichage' });
    } else out.push({ kind: 'role', name: r.name, action: 'keep' });
  }
  const wantedChannels = new Set<string>();
  for (const c of layout.categories) {
    const cat = g.categories.find((x) => x.name === c.name);
    const catOver = expectedOverwrites(c.visibility, false);
    if (!cat) out.push({ kind: 'category', name: c.name, action: 'create', detail: c.visibility });
    else if (!sameOver(cat.overwrites, catOver))
      out.push({ kind: 'permission', name: c.name, action: 'update', detail: c.visibility });
    else out.push({ kind: 'category', name: c.name, action: 'keep' });
    for (const ch of c.channels) {
      wantedChannels.add(ch.name);
      const cur = g.channels.find((x) => x.name === ch.name);
      const type = ch.type ?? 'text';
      const over = expectedOverwrites(c.visibility, !!ch.readOnly);
      const label = type === 'voice' ? ch.name : `#${ch.name}`;
      if (!cur) {
        out.push({
          kind: 'channel',
          name: label,
          action: 'create',
          detail: [
            c.name,
            type !== 'text' ? type : '',
            ch.slowmode ? `mode lent ${ch.slowmode} s` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        });
        continue;
      }
      const diffs: string[] = [];
      if (cur.parent !== c.name) diffs.push('catégorie');
      if (!sameType(cur.type, type)) diffs.push('type');
      if ((cur.slowmode ?? 0) !== (ch.slowmode ?? 0)) diffs.push('mode lent');
      if (!sameOver(cur.overwrites, over)) diffs.push('permissions');
      if (ch.tags && (cur.tags ?? []).join('|') !== ch.tags.join('|')) diffs.push('tags');
      out.push({
        kind: 'channel',
        name: label,
        action: diffs.length ? 'update' : 'keep',
        detail: diffs.join(', ') || undefined,
      });
    }
  }
  for (const m of layout.pinned) {
    for (const channel of m.channel) {
      const cur = g.pinned.find((p) => p.key === m.key && p.channel === channel);
      const name = `${m.title} (#${channel})`;
      if (!cur) out.push({ kind: 'message', name, action: 'create' });
      else if (cur.body !== m.body) out.push({ kind: 'message', name, action: 'update' });
      else out.push({ kind: 'message', name, action: 'keep' });
    }
  }
  for (const rule of AUTOMOD_RULES) {
    out.push({ kind: 'automod', name: rule, action: g.automod.includes(rule) ? 'keep' : 'create' });
  }
  if (opts.prune) {
    const wantedCats = new Set(layout.categories.map((c) => c.name));
    for (const ch of g.channels) {
      if (!wantedChannels.has(ch.name))
        out.push({ kind: 'channel', name: `#${ch.name}`, action: 'delete' });
    }
    for (const c of g.categories) {
      if (!wantedCats.has(c.name)) out.push({ kind: 'category', name: c.name, action: 'delete' });
    }
    const wantedRoles = new Set(layout.roles.map((r) => r.name));
    for (const r of g.roles) {
      if (
        r.managedByBot &&
        !wantedRoles.has(r.name) &&
        !r.name.startsWith(layout.factionRolePrefix)
      ) {
        out.push({ kind: 'role', name: r.name, action: 'delete' });
      }
    }
  }
  return out;
}

export function summarize(changes: SetupChange[], applied = false): string {
  const n = (a: SetupChange['action']) => changes.filter((c) => c.action === a).length;
  const parts = applied
    ? [
        `${n('create')} créé(s)`,
        `${n('update')} modifié(s)`,
        `${n('delete')} supprimé(s)`,
        `${n('keep')} laissé(s) tel(s) quel(s)`,
      ]
    : [
        `${n('create')} à créer`,
        `${n('update')} à modifier`,
        `${n('delete')} à supprimer`,
        `${n('keep')} déjà là`,
      ];
  return parts.join(', ');
}
