import { describe, expect, it } from 'vitest';
import { discordPrompt } from './discord-prompt';

describe('message Discord de l’accueil', () => {
  it.each([
    [{ linked: true, inGuild: true }, 'none'],
    [{ linked: true, inGuild: false }, 'join'],
    [{ linked: false, inGuild: true }, 'link'],
    [{ linked: false, inGuild: false }, 'default'],
    // Présence inconnue (bot injoignable, compte pas associé) : message complet.
    [{ linked: true, inGuild: null }, 'default'],
    [{ linked: false, inGuild: null }, 'default'],
  ] as const)('%o → %s', (status, prompt) => {
    expect(discordPrompt(status)).toBe(prompt);
  });
});
