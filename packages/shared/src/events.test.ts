import { describe, expect, it } from 'vitest';
import {
  defaultEventConfig,
  eventAlerts,
  eventChecklist,
  eventConfigSchema,
  nextEventStatus,
  type EventCheckInput,
} from './events';

const d = (s: string) => new Date(s);
const seasons = [
  { code: 'S0', startsAt: d('2026-10-01'), playEndsAt: d('2027-01-01'), endsAt: d('2027-01-08') },
  { code: 'S1', startsAt: d('2027-01-08'), playEndsAt: d('2027-04-02'), endsAt: d('2027-04-09') },
];

describe('événements', () => {
  it('configuration de départ valide pour chaque type', () => {
    for (const t of ['esport', 'thematic', 'community'] as const) {
      expect(eventConfigSchema.safeParse(defaultEventConfig(t)).success).toBe(true);
    }
    expect(defaultEventConfig('thematic').pool).not.toBeNull();
    expect(defaultEventConfig('esport').goal).toBeNull();
  });

  it('alertes : chevauchement, deux saisons, transition, pas prêt à J−7', () => {
    const now = d('2026-10-20');
    const alerts = eventAlerts(
      [
        { code: 'WORLDS', status: 'draft', startsAt: d('2026-10-25'), endsAt: d('2026-11-08') },
        {
          code: 'HALLOWEEN',
          status: 'scheduled',
          startsAt: d('2026-10-28'),
          endsAt: d('2026-11-02'),
        },
        { code: 'NOEL', status: 'scheduled', startsAt: d('2026-12-28'), endsAt: d('2027-01-10') },
      ],
      seasons,
      now,
    );
    expect(alerts).toContainEqual({ kind: 'overlap', a: 'WORLDS', b: 'HALLOWEEN' });
    expect(alerts).toContainEqual({ kind: 'two_seasons', code: 'NOEL' });
    expect(alerts).toContainEqual({ kind: 'transition', code: 'NOEL', season: 'S0' });
    expect(alerts).toContainEqual({ kind: 'not_ready', code: 'WORLDS', days: 5 });
    expect(alerts.some((a) => a.kind === 'not_ready' && a.code === 'HALLOWEEN')).toBe(false);
  });

  it('liste de contrôle esport', () => {
    const base: EventCheckInput = {
      type: 'esport',
      config: defaultEventConfig('esport'),
      alerts: [],
      code: 'WORLDS',
      startsAt: d('2026-10-25'),
      endsAt: d('2026-11-08'),
      matches: 15,
      teamCards: 16,
      teamCardsWithArt: 16,
      announcements: ['teaser', 'launch', 'end'],
      approvals: 2,
    };
    expect(eventChecklist(base).every((c) => c.ok)).toBe(true);
    const bad = eventChecklist({
      ...base,
      teamCardsWithArt: 10,
      announcements: ['teaser'],
      approvals: 1,
    });
    expect(bad.filter((c) => !c.ok).map((c) => c.key)).toEqual([
      'visuals',
      'announcements',
      'approvals',
    ]);
    expect(
      eventChecklist({ ...base, alerts: [{ kind: 'overlap', a: 'WORLDS', b: 'X' }] }).find(
        (c) => c.key === 'dates',
      )!.ok,
    ).toBe(false);
  });

  it('passage automatique des statuts', () => {
    const e = { startsAt: d('2026-10-25'), endsAt: d('2026-11-08'), rewardsAt: d('2026-11-09') };
    expect(nextEventStatus({ ...e, status: 'ready' }, d('2026-10-26'))).toBe('ready');
    expect(nextEventStatus({ ...e, status: 'scheduled' }, d('2026-10-26'))).toBe('active');
    expect(nextEventStatus({ ...e, status: 'active' }, d('2026-11-08'))).toBe('results');
    expect(nextEventStatus({ ...e, status: 'results' }, d('2026-11-09'))).toBe('ended');
    // Programmé en retard, après la fermeture : directement en résultats.
    expect(nextEventStatus({ ...e, status: 'scheduled' }, d('2026-11-08T12:00:00Z'))).toBe(
      'results',
    );
  });
});
