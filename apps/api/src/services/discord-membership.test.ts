import { describe, expect, it, vi } from 'vitest';
import { createGuildMembership } from './discord-membership';

describe('présence sur le serveur Discord', () => {
  const setup = (answer: () => Response | Promise<Response>) => {
    const clock = { t: new Date('2026-12-28T10:00:00Z') };
    const fetch = vi.fn(async () => answer());
    const inGuild = createGuildMembership(
      {
        url: 'http://bot:3200',
        token: 'jeton',
        fetch: fetch as unknown as typeof globalThis.fetch,
      },
      () => clock.t,
    );
    const wait = (min: number) => (clock.t = new Date(clock.t.getTime() + min * 60_000));
    return { inGuild, fetch, wait };
  };

  it('membre : une seule question au bot pendant 10 min, même en parallèle', async () => {
    const { inGuild, fetch, wait } = setup(() => Response.json({ member: true }));
    expect(await Promise.all([inGuild('42'), inGuild('42')])).toEqual([true, true]);
    wait(9);
    expect(await inGuild('42')).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    wait(2);
    await inGuild('42');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('pas membre : relu après 1 min, pour voir vite un joueur qui vient de rejoindre', async () => {
    let member = false;
    const { inGuild, wait } = setup(() => Response.json({ member }));
    expect(await inGuild('42')).toBe(false);
    member = true;
    expect(await inGuild('42')).toBe(false);
    wait(1);
    expect(await inGuild('42')).toBe(true);
  });
  it('bot en panne, ancien bot sans la route ou bot non configuré : inconnu, jamais d’erreur', async () => {
    const down = setup(() => Promise.reject(new Error('ECONNREFUSED')));
    expect(await down.inGuild('42')).toBeNull();
    expect(await down.inGuild('42')).toBeNull();
    expect(down.fetch).toHaveBeenCalledTimes(1);
    const old = setup(() => Response.json({ error: 'not_found' }, { status: 404 }));
    expect(await old.inGuild('42')).toBeNull();
    const none = createGuildMembership({ url: undefined, token: undefined }, () => new Date());
    expect(await none('42')).toBeNull();
  });
});
