import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  contextQuestions,
  editDistance,
  indexArticles,
  parseHelpMarkdown,
  searchHelp,
  tokens,
} from './help-search';

const dir = fileURLToPath(new URL('../../../docs/aide/', import.meta.url));
const articles = readdirSync(dir)
  .filter((f) => f.endsWith('.md'))
  .map((f) => parseHelpMarkdown(f.replace('.md', ''), readFileSync(dir + f, 'utf8')));
const index = indexArticles(articles);
const first = (q: string, page?: string) => searchHelp(index, q, page)[0]?.slug;

describe('Demande à Pix : fiches et recherche', () => {
  it('fiches lisibles : titre, questions, pages, réponse', () => {
    expect(articles.length).toBeGreaterThanOrEqual(13);
    for (const a of articles) {
      expect(a.title).not.toBe('');
      expect(a.questions.length).toBeGreaterThanOrEqual(2);
      expect(a.pages.length).toBeGreaterThanOrEqual(1);
      expect(a.body.length).toBeGreaterThan(80);
    }
  });
  it('synonymes : « hof », « dupli »', () => {
    expect(tokens('c’est quoi un HoF')).toEqual(['hall', 'fame']);
    expect(first('c’est quoi un hof')).toBe('raretes');
    expect(first('que faire de mes duplis')).toBe('doublons');
  });
  it('fautes de frappe', () => {
    expect(editDistance('recylcage', 'recyclage')).toBe(1);
    expect(first('recylcage des cartes')).toBe('doublons');
    expect(first('comment marhce le dule')).toBe('duel');
    expect(first('fabriqer une carte a la froge')).toBe('forge');
  });
  it('questions fréquentes de chaque page', () => {
    expect(first('pourquoi je peux pas valider mon deck')).toBe('deck');
    expect(contextQuestions(articles, '/combat/deck/3')[0]).toBe(
      'Pourquoi je ne peux pas valider mon deck ?',
    );
    expect(contextQuestions(articles, '/combat/deck/3')).toHaveLength(3);
  });
  it('rien de pertinent : aucune réponse (question notée sans réponse)', () => {
    expect(searchHelp(index, 'recette de la pizza margherita')).toEqual([]);
    expect(searchHelp(index, '???')).toEqual([]);
  });
});
