import { describe, expect, it } from 'vitest';
import { ALL_QUESTIONS } from '../../data/questionsLoader';
import type { AiCategoryPoolDoc } from '../../types/game';
import {
  canonicalizeAnswerKey,
  collectBlockedAnswersForPrompt,
  createCustomCategoryId,
  filterGeneratedAiQuestions,
  filterGeneratedAiQuestionsDetailed,
  isQuestionFreshInRoom,
  mergeQuestionBank,
  normalizeAnswerKey,
} from '../questionPool';

describe('questionPool — AI merging, history dedup & quality filtering', () => {
  it('normalizes Polish answers and builds Firestore-safe custom category IDs', () => {
    expect(normalizeAnswerKey('  Risotto! ')).toBe('risotto');
    expect(normalizeAnswerKey('Żółć — gęślą jaźń')).toBe('zolc gesla jazn');

    const id = createCustomCategoryId('Wiedźmin 3: Dziki Gon — Polskie RPG', () => 0.1);
    expect(id).toMatch(/^[a-z0-9-]{2,48}$/);
    expect(id.startsWith('ai-wiedzmin-')).toBe(true);
  });

  it('merges 900 base questions with built-in AI extensions and custom AI categories', () => {
    const pools: AiCategoryPoolDoc[] = [
      {
        id: 'kuchnia',
        isCustom: false,
        name: 'Kuchnia i Smaki Świata',
        shortName: 'Kuchnia',
        accentColor: '#F97316',
        grounded: false,
        questions: [
          {
            id: 'ai-kuchnia-1',
            categoryId: 'kuchnia',
            question: 'Z jakiego regionu Włoch pochodzi sos pesto alla genovese?',
            answer: 'Liguria',
            isAi: true,
            aliases: ['Genua'],
            funFact: 'Tradycyjne pesto uciera się w marmurowym moździerzu.',
          },
        ],
        createdAt: 1000,
        updatedAt: 1000,
      },
      {
        id: 'ai-wiedzmin-ab12',
        isCustom: true,
        name: 'Wiedźmin',
        shortName: 'Wiedźmin',
        accentColor: '#A78BFA',
        grounded: true,
        questions: [
          {
            id: 'ai-wiedzmin-1',
            categoryId: 'ai-wiedzmin-ab12',
            question: 'Jak nazywa się klacz, na której podróżuje Geralt z Rivii?',
            answer: 'Płotka',
            isAi: true,
            funFact: 'Geralt nadaje to samo imię każdemu swojemu wierzchowcowi.',
          },
        ],
        createdAt: 2000,
        updatedAt: 2000,
      },
    ];

    const merged = mergeQuestionBank(pools);
    expect(merged.categories).toHaveLength(10);
    expect(merged.questions).toHaveLength(902);
    expect(merged.aiCountByCategory.kuchnia).toBe(1);
    expect(merged.aiCountByCategory['ai-wiedzmin-ab12']).toBe(1);

    // Base questions remain untouched (no isAi / funFact)
    expect(merged.questionsById['kino-001'].isAi).toBeUndefined();
    expect(merged.questionsById['kino-001'].funFact).toBeUndefined();

    // AI questions carry isAi, aliases and funFact
    expect(merged.questionsById['ai-kuchnia-1'].isAi).toBe(true);
    expect(merged.questionsById['ai-kuchnia-1'].aliases).toEqual(['Genua']);
    expect(merged.questionsById['ai-kuchnia-1'].funFact).toContain('moździerzu');
  });

  it('rejects duplicate answers from base bank, cross-game history (e.g. risotto), leaks, and batch dupes', () => {
    const existing = [
      ...ALL_QUESTIONS.slice(0, 5),
      {
        id: 'kuchnia-test',
        categoryId: 'kuchnia',
        question: 'Jak nazywa się włoska potrawa z ryżu gotowanego w bulionie?',
        answer: 'Risotto',
      },
    ];

    const accepted = filterGeneratedAiQuestions(
      [
        // Duplicate answer from existing bank (different wording!)
        {
          question: 'Jaką słynną włoską potrawę z ryżu arborio podaje się często z grzybami?',
          answer: 'risotto!',
          funFact: 'Ryż arborio ma dużo skrobi.',
        },
        // Duplicate answer from cross-game history
        {
          question: 'Z jakiej rośliny wytwarza się japońską zieloną herbatę w proszku?',
          answer: 'Matcha',
          funFact: 'Liście osłania się przed słońcem przed zbiorami.',
        },
        // Answer leak directly inside the question
        {
          question: 'Z jakiego kraju pochodzi deser tiramisu podawany z kawą?',
          answer: 'Tiramisu',
          funFact: 'Nazwa oznacza dosłownie podnieś mnie.',
        },
        // Valid question #1
        {
          question: 'Jak nazywa się klasyczny francuski wywar z karmelizowanej cebuli zapiekany pod grzanką z serem?',
          answer: 'Zupa cebulowa',
          aliases: ['Zupa cebulowa', 'Soupe à l’oignon'],
          funFact: 'Tradycyjnie zapieka się ją z serem Gruyère.',
        },
        // Batch duplicate of #1
        {
          question: 'Która paryska zupa z karmelizowanej cebuli jest podawana z grzanką?',
          answer: 'zupa cebulowa',
          funFact: 'Podawana w kamionkowych miseczkach.',
        },
        // Valid question #2
        {
          question: 'Jaki ser jest głównym składnikiem klasycznego greckiego sera w sałatce horiatiki?',
          answer: 'Feta',
          aliases: ['Ser feta'],
          funFact: 'Nazwa feta jest w UE chroniona oznaczeniem pochodzenia.',
        },
      ],
      'kuchnia',
      existing,
      ['matcha'],
      10,
      false,
      5000,
    );

    expect(accepted).toHaveLength(2);
    expect(accepted.map((q) => q.answer)).toEqual(['Zupa cebulowa', 'Feta']);
    // Duplicate alias equal to main answer was stripped
    expect(accepted[0].aliases).toEqual(['Soupe à l’oignon']);
    expect(accepted[0].isAi).toBe(true);
    expect(accepted[0].funFact).toContain('Gruyère');
  });

  it('collects blocked answers for Gemini prompt from category and cross-game history', () => {
    const blocked = collectBlockedAnswersForPrompt('kuchnia', ALL_QUESTIONS, ['risotto', 'pad thai']);
    expect(blocked.length).toBeGreaterThan(100);
    expect(blocked.some((a) => normalizeAnswerKey(a) === 'risotto')).toBe(true);
    expect(blocked.some((a) => normalizeAnswerKey(a) === 'pad thai')).toBe(true);
  });

  it('detects whether an AI question was freshly generated in the current room', () => {
    const roomCreatedAt = 1_700_000_000_000;
    expect(isQuestionFreshInRoom({ createdAt: roomCreatedAt + 5_000 }, roomCreatedAt)).toBe(true);
    // Small clock skew tolerance (-10s) still counts as fresh
    expect(isQuestionFreshInRoom({ createdAt: roomCreatedAt - 10_000 }, roomCreatedAt)).toBe(true);
    // Old AI question from an earlier session does NOT count as fresh
    expect(isQuestionFreshInRoom({ createdAt: roomCreatedAt - 60_000 }, roomCreatedAt)).toBe(false);
    expect(isQuestionFreshInRoom({ createdAt: undefined }, roomCreatedAt)).toBe(false);
  });

  it('blocks cross-category topic overlaps for new categories (e.g. Formuła 1 vs sport.json), aliases, year variants & near-duplicate wording', () => {
    expect(canonicalizeAnswerKey('w 2008 roku')).toBe('2008');
    expect(canonicalizeAnswerKey('2008 r.')).toBe('2008');

    // New category "Formuła 1" automatically collects existing F1 answers from sport.json
    const blockedForF1 = collectBlockedAnswersForPrompt(
      'ai-formula-1-abcd',
      ALL_QUESTIONS,
      [],
      220,
      'Formuła 1',
    );
    const blockedNorm = new Set(blockedForF1.map((a) => normalizeAnswerKey(a)));
    expect(blockedNorm.has('michael schumacher')).toBe(true);
    expect(blockedNorm.has('ayrton senna')).toBe(true);
    expect(blockedNorm.has('lewis hamilton')).toBe(true);
    expect(blockedNorm.has('max verstappen')).toBe(true);
    expect(blockedNorm.has('ferrari')).toBe(true);
    expect(blockedNorm.has('niki lauda')).toBe(true);

    // Alias collision, year-format collision, and near-duplicate wording are rejected
    const detailed = filterGeneratedAiQuestionsDetailed(
      [
        // Existing answer disguised with title + existing answer in aliases
        {
          question: 'Który brytyjski kierowca zdobył siedem tytułów mistrza świata w XXI wieku?',
          answer: 'Sir Lewis Hamilton',
          aliases: ['Lewis Hamilton'],
          funFact: 'Został pasowany na rycerza w 2021 roku.',
        },
        // Near-duplicate wording of existing Schumacher question
        {
          question:
            'Który niemiecki kierowca wyścigowy zdobył siedem tytułów mistrza Formuły 1 w latach 1994–2004, w tym pięć w Ferrari?',
          answer: 'M. Schumacher',
          funFact: 'Wygrał 91 wyścigów Grand Prix.',
        },
        // Valid completely fresh F1 question #1
        {
          question:
            'Jak nazywa się włoski tor wyścigowy pod Mediolanem, znany w Formule 1 jako „Świątynia Prędkości”?',
          answer: 'Monza',
          aliases: ['Autodromo Nazionale di Monza'],
          funFact: 'To jeden z najszybszych torów w historii kalendarza F1.',
        },
        // Valid completely fresh F1 question #2
        {
          question:
            'Podaj skrót systemu ruchomego tylnego skrzydła, który ułatwia wyprzedzanie w bolidach Formuły 1.',
          answer: 'DRS',
          aliases: ['Drag Reduction System'],
          funFact: 'System DRS zadebiutował w Formule 1 w sezonie 2011.',
        },
      ],
      'ai-formula-1-abcd',
      ALL_QUESTIONS,
      [],
      10,
      false,
      6000,
    );

    expect(detailed.accepted).toHaveLength(2);
    expect(detailed.accepted.map((q) => q.answer)).toEqual(['Monza', 'DRS']);
    expect(detailed.rejectedDuplicateAnswers).toContain('Sir Lewis Hamilton');
    expect(detailed.rejectedDuplicateAnswers).toContain('M. Schumacher');
  });
});
