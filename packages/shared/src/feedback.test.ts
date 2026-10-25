import { describe, expect, it } from 'vitest';
import {
  feedbackLimitReached,
  feedbackStatusMessage,
  feedbackTopicTags,
  forumTagsFor,
} from './feedback';

describe('retours de la bêta (D6)', () => {
  it('tags du post : ceux du membre + celui du statut, sans doublon de statut', () => {
    expect(forumTagsFor(['iPhone', 'nouveau', 'packs'], 'done')).toEqual([
      'iPhone',
      'packs',
      'corrigé',
    ]);
    expect(feedbackTopicTags(['en cours', 'PC'])).toEqual(['PC']);
  });
  it('message de fusion avec le numéro du retour gardé', () => {
    expect(feedbackStatusMessage('duplicate', 12)).toContain('n° 12');
  });
  it('5 posts par jour au plus', () => {
    expect(feedbackLimitReached(4)).toBe(false);
    expect(feedbackLimitReached(5)).toBe(true);
  });
});
