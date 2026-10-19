import { describe, expect, it } from 'vitest';
import { signBotPayload } from '../../../packages/db/src/bot-webhooks';
import { signPayload, verifySignature } from './signature';

describe('signature des webhooks du jeu', () => {
  const now = new Date('2026-10-20T08:00:00Z');
  const ts = Math.floor(now.getTime() / 1000);
  const body = '{"event":"card_drop_hof","data":{"userId":1}}';

  it('même signature que celle du jeu', () => {
    expect(signPayload('s', ts, body)).toBe(signBotPayload('s', ts, body));
  });
  it('acceptée seulement exacte, avec le bon secret, dans les 5 minutes', () => {
    const signature = signPayload('s', ts, body);
    expect(verifySignature('s', { signature, timestamp: String(ts), body }, now)).toBe(true);
    expect(verifySignature('autre', { signature, timestamp: String(ts), body }, now)).toBe(false);
    expect(verifySignature('s', { signature, timestamp: String(ts), body: `${body} ` }, now)).toBe(
      false,
    );
    expect(
      verifySignature(
        's',
        { signature, timestamp: String(ts), body },
        new Date(now.getTime() + 301_000),
      ),
    ).toBe(false);
    expect(verifySignature('s', { signature: undefined, timestamp: String(ts), body }, now)).toBe(
      false,
    );
    expect(verifySignature('', { signature, timestamp: String(ts), body }, now)).toBe(false);
  });
});
