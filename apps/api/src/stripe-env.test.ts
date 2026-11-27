import { describe, expect, it } from 'vitest';
import { testCardsAnyCountry } from './services/stripe';

describe('exception de pays de carte (mode test Stripe seulement)', () => {
  it('jamais avec une clé de production', () => {
    expect(
      testCardsAnyCountry({ STRIPE_TEST_CARD_ANY_COUNTRY: '1', STRIPE_SECRET_KEY: 'sk_live_x' }),
    ).toBe(false);
    expect(
      testCardsAnyCountry({ STRIPE_TEST_CARD_ANY_COUNTRY: '1', STRIPE_SECRET_KEY: 'rk_live_x' }),
    ).toBe(false);
    expect(testCardsAnyCountry({ STRIPE_TEST_CARD_ANY_COUNTRY: '1' })).toBe(false);
  });
  it('seulement si demandé, avec une clé de test', () => {
    expect(testCardsAnyCountry({ STRIPE_SECRET_KEY: 'sk_test_x' })).toBe(false);
    expect(
      testCardsAnyCountry({ STRIPE_TEST_CARD_ANY_COUNTRY: '1', STRIPE_SECRET_KEY: 'sk_test_x' }),
    ).toBe(true);
    expect(
      testCardsAnyCountry({ STRIPE_TEST_CARD_ANY_COUNTRY: '1', STRIPE_SECRET_KEY: 'rk_test_x' }),
    ).toBe(true);
  });
});
