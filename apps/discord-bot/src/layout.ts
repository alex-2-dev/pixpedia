import { readFileSync } from 'node:fs';

/** Structure du serveur (`server-layout.json`, versionné dans le dépôt). */
export interface LayoutRole {
  key: string;
  name: string;
  color: string | null;
  hoist?: boolean;
  permissions?: string[];
  /** Rôle attribué par le bot (calculé sur le compte principal). */
  managed?: boolean;
}
export interface LayoutChannel {
  name: string;
  type?: 'text' | 'announcement' | 'voice' | 'forum';
  readOnly?: boolean;
  slowmode?: number;
  tags?: string[];
  reactions?: boolean;
  linksAllowed?: boolean;
}
export interface LayoutCategory {
  name: string;
  /** `everyone` (avant vérification), `members` (après ✅), `role:<clé>` (rôle seulement). */
  visibility: string;
  channels: LayoutChannel[];
}
export interface LayoutPinned {
  channel: string[];
  key: string;
  title: string;
  body: string;
  verifyReaction?: string;
  button?: { label: string; path: string };
}
export interface Layout {
  roles: LayoutRole[];
  factionRolePrefix: string;
  categories: LayoutCategory[];
  pinned: LayoutPinned[];
  linkChannels: string[];
  automod: { blockedWords: string[]; mentionLimit: number };
}

export function loadLayout(path = new URL('../server-layout.json', import.meta.url)): Layout {
  return JSON.parse(readFileSync(path, 'utf8')) as Layout;
}

/** Nom du rôle Discord d'une clé de rôle calculée par l'API (`duel_gold`, `faction_sega`…). */
export function roleName(layout: Layout, key: string): string | null {
  if (key.startsWith('faction_')) {
    const slug = key.slice('faction_'.length);
    return `${layout.factionRolePrefix}${slug.charAt(0).toUpperCase()}${slug.slice(1)}`;
  }
  return layout.roles.find((r) => r.key === key)?.name ?? null;
}

/** Tous les rôles que le bot gère (attribués ou retirés selon le calcul de l'API). */
export function managedRoleNames(layout: Layout, existing: readonly string[]): Set<string> {
  const names = new Set(layout.roles.filter((r) => r.managed).map((r) => r.name));
  for (const n of existing) if (n.startsWith(layout.factionRolePrefix)) names.add(n);
  return names;
}
