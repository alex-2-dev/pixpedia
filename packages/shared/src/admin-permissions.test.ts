import { describe, expect, it } from 'vitest';
import { can, isStaff, needsReauth, permissionFor } from './admin-permissions';

describe('droits du dashboard admin', () => {
  it('un joueur ne peut rien', () => {
    expect(isStaff('player')).toBe(false);
    expect(can('player', 'stats.read')).toBe(false);
  });
  it('un modérateur ne change pas l’économie ni les soldes, ne remet rien à zéro', () => {
    expect(can('moderator', 'moderation.write')).toBe(true);
    expect(can('moderator', 'players.sanction')).toBe(true);
    expect(can('moderator', 'discord.moderate')).toBe(true);
    expect(can('moderator', 'economy.write')).toBe(false);
    expect(can('moderator', 'players.balance')).toBe(false);
    expect(can('moderator', 'players.reset')).toBe(false);
    expect(can('moderator', 'seasons.write')).toBe(false);
    expect(can('moderator', 'staff.roles')).toBe(false);
    // Accès à la bêta : comme un rôle, avec un code récent.
    expect(permissionFor('PUT', '/admin/players/:id/beta-tester')).toBe('staff.roles');
    expect(needsReauth('PUT', '/admin/players/12/beta-tester')).toBe(true);
  });
  it('lecture seule : statistiques et journal, aucune action', () => {
    expect(can('readonly', 'stats.read')).toBe(true);
    expect(can('readonly', 'log.read')).toBe(true);
    expect(can('readonly', 'moderation.write')).toBe(false);
    expect(can('readonly', 'players.read')).toBe(false);
  });
  it('admin : tout', () => {
    expect(can('admin', 'staff.roles')).toBe(true);
    expect(can('admin', 'economy.write')).toBe(true);
  });
  it('permission de chaque route, refus par défaut', () => {
    expect(permissionFor('GET', '/admin/reports')).toBe('moderation.read');
    expect(permissionFor('POST', '/admin/games/:id/decision')).toBe('moderation.write');
    expect(permissionFor('PUT', '/admin/seasons/:code/economy/:key')).toBe('seasons.write');
    expect(permissionFor('POST', '/admin/links/sanction')).toBe('players.sanction');
    expect(permissionFor('POST', '/admin/players/:id/balance')).toBe('players.balance');
    expect(permissionFor('GET', '/admin/inconnue')).toBeNull();
    expect(permissionFor('GET', '/autre')).toBeNull();
  });
  it('actions sensibles : nouvelle double authentification', () => {
    expect(needsReauth('POST', '/admin/links/sanction')).toBe(true);
    expect(needsReauth('POST', '/admin/seasons/:code/status')).toBe(true);
    expect(needsReauth('GET', '/admin/events/:code/export')).toBe(true);
    expect(needsReauth('GET', '/admin/log/export.csv')).toBe(true);
    expect(needsReauth('GET', '/admin/reports')).toBe(false);
  });
});

describe('Pix et aide (25/10) : droits serveur des nouvelles sections', () => {
  it('tenues : écriture réservée à config.write ; aide : droits Bêta', () => {
    expect(permissionFor('PUT', '/admin/pix/items/ps_cap')).toBe('config.write');
    expect(permissionFor('GET', '/admin/pix/items')).toBe('config.read');
    expect(permissionFor('PUT', '/admin/help/raretes')).toBe('beta.write');
    expect(permissionFor('GET', '/admin/beta/help-unanswered')).toBe('beta.read');
    expect(can('moderator', 'config.write')).toBe(false);
    expect(can('readonly', 'beta.write')).toBe(false);
  });
});
