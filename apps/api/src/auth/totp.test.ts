import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  totpCode,
  totpKey,
  totpStep,
  verifyTotp,
} from './totp';

describe('double authentification (TOTP)', () => {
  // Vecteurs de la RFC 6238 (SHA-1), tronqués à 6 chiffres.
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it('base32 aller-retour', () => {
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
  });
  it('codes de la RFC 6238', () => {
    expect(totpCode(secret, totpStep(new Date(59_000)))).toBe('287082');
    expect(totpCode(secret, totpStep(new Date(1_111_111_109_000)))).toBe('081804');
    expect(totpCode(secret, totpStep(new Date(2_000_000_000_000)))).toBe('279037');
  });
  it('vérification : ±30 s, un code ne sert qu’une fois', () => {
    const now = new Date(1_111_111_109_000);
    const step = totpStep(now);
    expect(verifyTotp(secret, '081804', now, null)).toBe(step);
    expect(verifyTotp(secret, '081804', new Date(now.getTime() + 30_000), null)).toBe(step);
    expect(verifyTotp(secret, '081804', new Date(now.getTime() + 90_000), null)).toBeNull();
    expect(verifyTotp(secret, '081804', now, step)).toBeNull();
    expect(verifyTotp(secret, '12345', now, null)).toBeNull();
  });
  it('secret chiffré au repos', () => {
    const key = totpKey({ ADMIN_TOTP_KEY: 'cle-de-test' } as NodeJS.ProcessEnv);
    const enc = encryptSecret(key, secret);
    expect(enc).not.toContain(secret);
    expect(decryptSecret(key, enc)).toBe(secret);
    const other = totpKey({ ADMIN_TOTP_KEY: 'autre' } as NodeJS.ProcessEnv);
    expect(() => decryptSecret(other, enc)).toThrow();
  });
});
