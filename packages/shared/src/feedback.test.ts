import { describe, expect, it } from 'vitest';
import {
  feedbackKindFor,
  feedbackTitleFromMessage,
  isFeedbackChannel,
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
    expect(feedbackLimitReached(49)).toBe(false);
    expect(feedbackLimitReached(50)).toBe(true);
  });
});

describe('salons Discord des retours (31/10)', () => {
  it('type par salon, équilibrage, titre depuis le message', () => {
    expect(feedbackKindFor('bugs', [])).toBe('bug');
    expect(feedbackKindFor('suggestions', ['idée'])).toBe('idea');
    expect(feedbackKindFor('suggestions', ['équilibrage'])).toBe('balance');
    expect(feedbackKindFor('bêta-retours', [])).toBe('other');
    expect(isFeedbackChannel('bêta-bugs')).toBe(true);
    expect(isFeedbackChannel('général')).toBe(false);
    expect(feedbackTitleFromMessage('\n  Le duel plante\nquand je pose')).toBe('Le duel plante');
    expect(feedbackTitleFromMessage('x'.repeat(100))).toHaveLength(80);
  });
});
