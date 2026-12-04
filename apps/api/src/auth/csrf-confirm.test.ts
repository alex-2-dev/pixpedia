import { describe, expect, it } from 'vitest';
import { CONFIRM_MAX_MS, CONFIRM_MIN_MS, checkConfirm, issueConfirm } from './confirm';
import { csrfToken, originAllowed } from './csrf';

describe('jeton CSRF', () => {
  it('dérivé de la session, stable, différent d’une session à l’autre', () => {
    expect(csrfToken('a')).toBe(csrfToken('a'));
    expect(csrfToken('a')).not.toBe(csrfToken('b'));
    expect(csrfToken('a')).not.toBe('a');
  });

  it('origine : même hôte ou origine déclarée, jamais un autre sous-domaine', () => {
    const allowed = new Set(['http://localhost:5186']);
    expect(originAllowed('https://alex2-server.fr', 'alex2-server.fr', allowed)).toBe(true);
    expect(originAllowed('http://localhost:5186', 'api:3014', allowed)).toBe(true);
    expect(originAllowed('https://dev.alex2-server.fr', 'alex2-server.fr', allowed)).toBe(false);
    expect(originAllowed('https://evil.example', 'alex2-server.fr', allowed)).toBe(false);
    expect(originAllowed('null', 'alex2-server.fr', allowed)).toBe(false);
    expect(originAllowed('https://alex2-server.fr', undefined, allowed)).toBe(false);
  });
});

describe('jeton de confirmation', () => {
  const t0 = new Date('2026-12-04T10:00:00Z');
  const at = (ms: number) => new Date(t0.getTime() + ms);

  it('valable après le délai minimal et avant l’expiration', () => {
    const tok = issueConfirm('s', 'trade:1:7', t0);
    expect(checkConfirm('s', 'trade:1:7', tok, at(0))).toBe('too_soon');
    expect(checkConfirm('s', 'trade:1:7', tok, at(CONFIRM_MIN_MS))).toBe('ok');
    expect(checkConfirm('s', 'trade:1:7', tok, at(CONFIRM_MAX_MS))).toBe('ok');
    expect(checkConfirm('s', 'trade:1:7', tok, at(CONFIRM_MAX_MS + 1))).toBe('invalid');
  });

  it('lié à la session et à l’action, infalsifiable', () => {
    const tok = issueConfirm('s', 'trade:1:7', t0);
    const later = at(5_000);
    expect(checkConfirm('autre', 'trade:1:7', tok, later)).toBe('invalid');
    expect(checkConfirm('s', 'trade:1:8', tok, later)).toBe('invalid');
    const [, mac] = tok.split('.');
    expect(checkConfirm('s', 'trade:1:7', `${t0.getTime() - 60_000}.${mac}`, later)).toBe(
      'invalid',
    );
    expect(checkConfirm('s', 'trade:1:7', 'n/importe/quoi', later)).toBe('invalid');
    expect(checkConfirm('s', 'trade:1:7', '', later)).toBe('invalid');
  });
});
