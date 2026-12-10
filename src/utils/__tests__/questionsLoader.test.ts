import { describe, expect, it } from 'vitest';
import {
  ALL_CATEGORY_IDS,
  ALL_QUESTIONS,
  CATEGORIES,
  QUESTIONS_BY_CATEGORY,
  getCategoryMeta,
  getQuestionById,
} from '../../data/questionsLoader';

describe('questionsLoader & 10-category question bank', () => {
  it('contains all 10 required categories with valid Polish metadata', () => {
    expect(CATEGORIES).toHaveLength(10);
    expect(ALL_CATEGORY_IDS).toEqual([
      'kino',
      'muzyka',
      'wiedza',
      'geografia',
      'kuchnia',
      'sport',
      'przyroda',
      'popkultura',
      'absurdy',
      'sylwester',
    ]);

    for (const cat of CATEGORIES) {
      expect(cat.name.trim().length).toBeGreaterThan(2);
      expect(getCategoryMeta(cat.id)?.id).toBe(cat.id);
    }
  });

  it('has 10 unique questions per category (100 total) with no empty fields or duplicate IDs', () => {
    expect(ALL_QUESTIONS).toHaveLength(100);

    const seenIds = new Set<string>();
    const seenQuestions = new Set<string>();

    for (const catId of ALL_CATEGORY_IDS) {
      const catQuestions = QUESTIONS_BY_CATEGORY[catId];
      expect(catQuestions).toHaveLength(10);

      for (const q of catQuestions) {
        expect(q.id.trim()).not.toBe('');
        expect(q.categoryId).toBe(catId);
        expect(q.question.trim().length).toBeGreaterThan(10);
        expect(q.answer.trim().length).toBeGreaterThan(0);

        expect(seenIds.has(q.id)).toBe(false);
        seenIds.add(q.id);

        const normalizedQuestion = q.question.trim().toLowerCase();
        expect(seenQuestions.has(normalizedQuestion)).toBe(false);
        seenQuestions.add(normalizedQuestion);

        expect(getQuestionById(q.id)).toEqual(q);
      }
    }
  });
});
