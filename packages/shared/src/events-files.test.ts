import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { eventChecklist, eventExportSchema } from './events';

const dir = fileURLToPath(new URL('../../../events/', import.meta.url));

/** Événements prêts à importer (retours D5) : valides et complets hors validation des admins. */
describe('événements préparés (events/*.json)', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  it('la bêta et le lancement de la S1 sont prêts', () => {
    // Calendrier complet (un vendredi sur deux) : au moins la bêta et le lancement.
    expect(files).toEqual(expect.arrayContaining(['BETA-CHASSE.json', 'S1-LANCEMENT.json']));
  });
  for (const f of files) {
    it(f, () => {
      const e = eventExportSchema.parse(JSON.parse(readFileSync(dir + f, 'utf8')));
      expect(e.code).toBe(f.replace('.json', ''));
      const checks = eventChecklist({
        type: e.type,
        config: e.config,
        alerts: [],
        code: e.code,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        matches: 0,
        teamCards: 0,
        teamCardsWithArt: 0,
        announcements: e.announcements.map((a) => a.kind),
        approvals: 0,
      });
      expect(checks.filter((c) => !c.ok).map((c) => c.key)).toEqual(['approvals']);
      // Thématique : packs gratuits et objectif commun sur les packs ; communautaire : un objectif commun.
      if (e.type === 'thematic') {
        expect(e.config.pool?.dailyPacks).toBeGreaterThan(0);
        expect(e.config.goal?.metric).toBe('packs_opened');
      } else {
        expect(e.config.goal?.metric).toBeTruthy();
      }
      // La fin tombe à la date de fin.
      const end = e.announcements.find((a) => a.kind === 'end')!;
      expect(e.startsAt.getTime() + end.offsetHours * 3_600_000).toBe(e.endsAt.getTime());
      expect(e.rewardsAt > e.endsAt).toBe(true);
    });
  }
});
