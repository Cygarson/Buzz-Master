import kinoQuestions from './categories/kino.json';
import muzykaQuestions from './categories/muzyka.json';
import wiedzaQuestions from './categories/wiedza.json';
import geografiaQuestions from './categories/geografia.json';
import kuchniaQuestions from './categories/kuchnia.json';
import sportQuestions from './categories/sport.json';
import przyrodaQuestions from './categories/przyroda.json';
import popkulturaQuestions from './categories/popkultura.json';
import absurdyQuestions from './categories/absurdy.json';
import sylwesterQuestions from './categories/sylwester.json';
import type { CategoryId, CategoryMeta, Question } from '../types/game';

export const CATEGORIES: CategoryMeta[] = [
  {
    id: 'kino',
    name: 'Polskie Kino i Seriale',
    shortName: 'Kino i Seriale',
    accentColor: '#F59E0B',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
    glowClass: 'hover:border-amber-400/60 hover:shadow-[0_0_24px_rgba(245,158,11,0.22)]',
  },
  {
    id: 'muzyka',
    name: 'Hity Muzyczne',
    shortName: 'Muzyka',
    accentColor: '#EC4899',
    badgeClass: 'bg-pink-500/15 text-pink-300 border-pink-400/30',
    glowClass: 'hover:border-pink-400/60 hover:shadow-[0_0_24px_rgba(236,72,153,0.22)]',
  },
  {
    id: 'wiedza',
    name: 'Wiedza Ogólna',
    shortName: 'Wiedza Ogólna',
    accentColor: '#3B82F6',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-400/30',
    glowClass: 'hover:border-blue-400/60 hover:shadow-[0_0_24px_rgba(59,130,246,0.22)]',
  },
  {
    id: 'geografia',
    name: 'Geografia i Podróże',
    shortName: 'Geografia',
    accentColor: '#10B981',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
    glowClass: 'hover:border-emerald-400/60 hover:shadow-[0_0_24px_rgba(16,185,129,0.22)]',
  },
  {
    id: 'kuchnia',
    name: 'Kuchnia i Smaki Świata',
    shortName: 'Kuchnia',
    accentColor: '#F97316',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-400/30',
    glowClass: 'hover:border-orange-400/60 hover:shadow-[0_0_24px_rgba(249,115,22,0.22)]',
  },
  {
    id: 'sport',
    name: 'Sport i Wielkie Emocje',
    shortName: 'Sport',
    accentColor: '#22C55E',
    badgeClass: 'bg-green-500/15 text-green-300 border-green-400/30',
    glowClass: 'hover:border-green-400/60 hover:shadow-[0_0_24px_rgba(34,197,94,0.22)]',
  },
  {
    id: 'przyroda',
    name: 'Świat Przyrody i Kosmos',
    shortName: 'Przyroda i Kosmos',
    accentColor: '#06B6D4',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30',
    glowClass: 'hover:border-cyan-400/60 hover:shadow-[0_0_24px_rgba(6,182,212,0.22)]',
  },
  {
    id: 'popkultura',
    name: 'Gry, Internet i Popkultura',
    shortName: 'Gry i Popkultura',
    accentColor: '#A855F7',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-400/30',
    glowClass: 'hover:border-purple-400/60 hover:shadow-[0_0_24px_rgba(168,85,247,0.22)]',
  },
  {
    id: 'absurdy',
    name: 'Ciekawostki i Absurdy',
    shortName: 'Absurdy',
    accentColor: '#EAB308',
    badgeClass: 'bg-yellow-500/15 text-yellow-300 border-yellow-400/30',
    glowClass: 'hover:border-yellow-400/60 hover:shadow-[0_0_24px_rgba(234,179,8,0.22)]',
  },
  {
    id: 'sylwester',
    name: 'Sylwester i Tradycje',
    shortName: 'Sylwester',
    accentColor: '#F43F5E',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
    glowClass: 'hover:border-rose-400/60 hover:shadow-[0_0_24px_rgba(244,63,94,0.22)]',
  },
];

export const ALL_CATEGORY_IDS: CategoryId[] = CATEGORIES.map((c) => c.id);

export const ALL_QUESTIONS: Question[] = [
  ...(kinoQuestions as Question[]),
  ...(muzykaQuestions as Question[]),
  ...(wiedzaQuestions as Question[]),
  ...(geografiaQuestions as Question[]),
  ...(kuchniaQuestions as Question[]),
  ...(sportQuestions as Question[]),
  ...(przyrodaQuestions as Question[]),
  ...(popkulturaQuestions as Question[]),
  ...(absurdyQuestions as Question[]),
  ...(sylwesterQuestions as Question[]),
];

export const QUESTIONS_BY_CATEGORY: Record<CategoryId, Question[]> = {
  kino: kinoQuestions as Question[],
  muzyka: muzykaQuestions as Question[],
  wiedza: wiedzaQuestions as Question[],
  geografia: geografiaQuestions as Question[],
  kuchnia: kuchniaQuestions as Question[],
  sport: sportQuestions as Question[],
  przyroda: przyrodaQuestions as Question[],
  popkultura: popkulturaQuestions as Question[],
  absurdy: absurdyQuestions as Question[],
  sylwester: sylwesterQuestions as Question[],
};

export const QUESTIONS_BY_ID: Record<string, Question> = Object.fromEntries(
  ALL_QUESTIONS.map((q) => [q.id, q]),
);

const CATEGORY_MAP: Record<CategoryId, CategoryMeta> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c]),
) as Record<CategoryId, CategoryMeta>;

export function getCategoryMeta(categoryId: CategoryId | null | undefined): CategoryMeta | null {
  if (!categoryId) return null;
  return CATEGORY_MAP[categoryId] ?? null;
}

export function getQuestionById(questionId: string | null | undefined): Question | null {
  if (!questionId) return null;
  return QUESTIONS_BY_ID[questionId] ?? null;
}
