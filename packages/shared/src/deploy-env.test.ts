import { describe, expect, it } from 'vitest';
import {
  BETA_FORBIDDEN_VARS,
  BETA_SESSION_COOKIE,
  GAME_SESSION_COOKIE,
  betaEnvProblems,
  canEnterEnv,
  deployEnv,
  sessionCookieName,
} from './deploy-env';

const beta = { PIXPEDIA_ENV: 'beta', SESSION_COOKIE_NAME: BETA_SESSION_COOKIE };

describe('environnement de mise en ligne', () => {
  it('prod par défaut, beta seulement si demandé', () => {
    expect(deployEnv({})).toBe('prod');
    expect(deployEnv({ PIXPEDIA_ENV: 'autre' })).toBe('prod');
    expect(deployEnv({ PIXPEDIA_ENV: ' beta ' })).toBe('beta');
  });

  it('le jeu n’est jamais bloqué par les règles de la bêta', () => {
    expect(betaEnvProblems({ COOKIE_DOMAIN: 'pixpedia.fr', SMTP_HOST: 'x' })).toEqual([]);
  });

  it('bêta correcte : aucun problème', () => {
    expect(betaEnvProblems({ ...beta, STRIPE_SECRET_KEY: 'sk_test_x' })).toEqual([]);
  });

  it('bêta : refuse le cookie partagé, les envois vers l’extérieur et les vraies clés', () => {
    const problems = betaEnvProblems({
      PIXPEDIA_ENV: 'beta',
      COOKIE_DOMAIN: 'pixpedia.fr',
      SMTP_HOST: 'smtp.exemple.fr',
      DISCORD_BOT_TOKEN: 'x',
      STRIPE_SECRET_KEY: 'sk_live_x',
    });
    expect(problems.join('\n')).toMatch(/COOKIE_DOMAIN/);
    expect(problems.join('\n')).toMatch(/SMTP_HOST/);
    expect(problems.join('\n')).toMatch(/DISCORD_BOT_TOKEN/);
    expect(problems.join('\n')).toMatch(/SESSION_COOKIE_NAME/);
    expect(problems.join('\n')).toMatch(/clé de test/);
    expect(betaEnvProblems({ ...beta, STRIPE_SECRET_KEY: 'rk_live_x' })).toHaveLength(1);
  });

  it('bêta : chaque variable interdite bloque le démarrage', () => {
    for (const key of BETA_FORBIDDEN_VARS)
      expect(betaEnvProblems({ ...beta, [key]: 'x' }).join('\n')).toMatch(key);
    // Les webhooks Discord que le code lit vraiment sont dans la liste.
    expect(BETA_FORBIDDEN_VARS).toContain('DISCORD_ADMIN_WEBHOOK');
  });

  it('nom du cookie : celui du jeu sauf réglage', () => {
    expect(sessionCookieName({})).toBe(GAME_SESSION_COOKIE);
    expect(sessionCookieName({ SESSION_COOKIE_NAME: BETA_SESSION_COOKIE })).toBe(
      BETA_SESSION_COOKIE,
    );
  });

  it('accès : tout le monde sur le jeu, testeurs et admins sur la bêta', () => {
    const player = { role: 'player', betaTester: false };
    expect(canEnterEnv('prod', player)).toBe(true);
    expect(canEnterEnv('beta', player)).toBe(false);
    expect(canEnterEnv('beta', { ...player, betaTester: true })).toBe(true);
    expect(canEnterEnv('beta', { role: 'admin', betaTester: false })).toBe(true);
    expect(canEnterEnv('beta', { role: 'moderator', betaTester: false })).toBe(false);
  });
});
