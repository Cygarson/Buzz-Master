import { ALL_CATEGORY_IDS, ALL_QUESTIONS, CATEGORIES } from '../data/questionsLoader';
import type { AiCategoryPoolDoc, CategoryId, CategoryMeta, Question } from '../types/game';

interface CustomTheme {
  accentColor: string;
  badgeClass: string;
  glowClass: string;
}

const CUSTOM_THEMES: CustomTheme[] = [
  {
    accentColor: '#A78BFA',
    badgeClass: 'bg-violet-500/20 text-violet-200 border-violet-400/40',
    glowClass: 'hover:border-violet-400/60 hover:shadow-[0_0_24px_rgba(167,139,250,0.24)]',
  },
  {
    accentColor: '#38BDF8',
    badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
    glowClass: 'hover:border-sky-400/60 hover:shadow-[0_0_24px_rgba(56,189,248,0.24)]',
  },
  {
    accentColor: '#F472B6',
    badgeClass: 'bg-pink-500/20 text-pink-200 border-pink-400/40',
    glowClass: 'hover:border-pink-400/60 hover:shadow-[0_0_24px_rgba(244,114,182,0.24)]',
  },
  {
    accentColor: '#34D399',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    glowClass: 'hover:border-emerald-400/60 hover:shadow-[0_0_24px_rgba(52,211,153,0.24)]',
  },
  {
    accentColor: '#FB923C',
    badgeClass: 'bg-orange-500/20 text-orange-200 border-orange-400/40',
    glowClass: 'hover:border-orange-400/60 hover:shadow-[0_0_24px_rgba(251,146,60,0.24)]',
  },
  {
    accentColor: '#FBBF24',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    glowClass: 'hover:border-amber-400/60 hover:shadow-[0_0_24px_rgba(251,191,36,0.24)]',
  },
];

const POLISH_CHAR_MAP: Record<string, string> = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
};

export function stripPolishDiacritics(input: string): string {
  return input
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (ch) => POLISH_CHAR_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Normalizuje odpowiedź lub treść do porównywania duplikatów (np. "Risotto!" -> "risotto").
 */
export function normalizeAnswerKey(input: string): string {
  return stripPolishDiacritics(input)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Kanoniczny klucz odpowiedzi ujednolicający zapisy lat (np. "w 2008 roku" / "2008 r." -> "2008").
 */
export function canonicalizeAnswerKey(input: string): string {
  const norm = normalizeAnswerKey(input);
  const yearMatch = norm.match(/^(?:w\s+)?(\d{4})(?:\s+(?:rok|roku|r))?$/);
  if (yearMatch) return yearMatch[1];
  return norm;
}

const QUESTION_STOP_WORDS = new Set([
  'podaj',
  'imie',
  'nazwisko',
  'jakie',
  'jaki',
  'jaka',
  'jakim',
  'jakiej',
  'ktory',
  'ktora',
  'ktore',
  'ktorym',
  'ktorej',
  'ktorego',
  'ktorych',
  'nazwa',
  'nazwe',
  'nazywa',
  'nazywaja',
  'tytul',
  'nosi',
  'chodzi',
  'swiata',
  'roku',
  'jest',
  'bylo',
  'byla',
  'byli',
  'byly',
  'miedzy',
  'przez',
  'jako',
  'oraz',
  'tego',
  'swoim',
  'swoja',
  'swoje',
  'pierwszy',
  'pierwsza',
  'pierwsze',
  'slynny',
  'slynna',
  'slynne',
  'znany',
  'znana',
  'znane',
  'polski',
  'polska',
  'polskie',
  'polskiego',
  'wloski',
  'wloska',
  'wloskie',
  'ktorych',
]);

function extractQuestionContentStems(question: string): Set<string> {
  const tokens = normalizeAnswerKey(question).split(' ');
  const stems = new Set<string>();
  for (const tok of tokens) {
    if (tok.length < 4 || QUESTION_STOP_WORDS.has(tok)) continue;
    stems.add(tok.length >= 6 ? tok.slice(0, 6) : tok);
  }
  return stems;
}

function isNearDuplicateQuestion(
  candidateStems: Set<string>,
  existingStemSets: Set<string>[],
): boolean {
  if (candidateStems.size < 4) return false;
  for (const existing of existingStemSets) {
    if (existing.size < 4) continue;
    let overlap = 0;
    for (const stem of candidateStems) {
      if (existing.has(stem)) overlap += 1;
    }
    if (overlap < 4) continue;
    const union = candidateStems.size + existing.size - overlap;
    if (union > 0 && overlap / union >= 0.65) {
      return true;
    }
  }
  return false;
}

function extractTopicStems(topicName: string): string[] {
  const stopWords = new Set(['dla', 'bez', 'pod', 'nad', 'przy', 'oraz', 'czyli', 'the', 'and']);
  const tokens = normalizeAnswerKey(topicName).split(' ');
  const stems: string[] = [];
  const seen = new Set<string>();
  for (const tok of tokens) {
    if (tok.length < 3 || stopWords.has(tok)) continue;
    const stem = tok.length >= 6 ? tok.slice(0, 6) : tok;
    if (!seen.has(stem)) {
      seen.add(stem);
      stems.push(stem);
    }
  }
  return stems;
}

export function pickCustomTheme(seed: string): CustomTheme {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return CUSTOM_THEMES[hash % CUSTOM_THEMES.length];
}

export function getThemeForAccentColor(accentColor: string, fallbackSeed: string): CustomTheme {
  const exact = CUSTOM_THEMES.find(
    (t) => t.accentColor.toLowerCase() === accentColor.toLowerCase(),
  );
  return exact ?? pickCustomTheme(fallbackSeed);
}

/**
 * Tworzy bezpieczny identyfikator własnej kategorii AI zgodny z regułami Firestore (^[a-z0-9-]{2,48}$).
 */
export function createCustomCategoryId(topicName: string, rng: () => number = Math.random): string {
  const baseSlug = stripPolishDiacritics(topicName)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += chars[Math.min(Math.floor(rng() * chars.length), chars.length - 1)];
  }
  return `ai-${baseSlug || 'temat'}-${suffix}`;
}

export function formatShortCategoryName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, ' ');
  if (cleaned.length <= 24) return cleaned;
  return `${cleaned.slice(0, 23).trim()}…`;
}

export function isBuiltinCategoryId(categoryId: CategoryId): boolean {
  return (ALL_CATEGORY_IDS as string[]).includes(categoryId);
}

export interface MergedQuestionBank {
  categories: CategoryMeta[];
  questions: Question[];
  questionsById: Record<string, Question>;
  categoriesById: Record<string, CategoryMeta>;
  aiCountByCategory: Record<string, number>;
}

/**
 * Łączy 900 pytań bazowych (JSON) z trwałymi rozszerzeniami i nowymi kategoriami AI z Firestore.
 */
export function mergeQuestionBank(aiPools: AiCategoryPoolDoc[]): MergedQuestionBank {
  const categories: CategoryMeta[] = [...CATEGORIES];
  const categoriesById: Record<string, CategoryMeta> = Object.fromEntries(
    categories.map((c) => [c.id, c]),
  );
  const questions: Question[] = [...ALL_QUESTIONS];
  const seenIds = new Set<string>(questions.map((q) => q.id));
  const aiCountByCategory: Record<string, number> = {};

  const sortedPools = [...aiPools].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));

  for (const pool of sortedPools) {
    if (!pool || typeof pool.id !== 'string' || !pool.id) continue;

    if (pool.isCustom && !categoriesById[pool.id]) {
      const theme = getThemeForAccentColor(pool.accentColor || '', pool.id);
      const meta: CategoryMeta = {
        id: pool.id,
        name: pool.name.trim() || pool.shortName.trim() || pool.id,
        shortName: formatShortCategoryName(pool.shortName || pool.name || pool.id),
        accentColor: theme.accentColor,
        badgeClass: theme.badgeClass,
        glowClass: theme.glowClass,
        isCustom: true,
        createdAt: pool.createdAt,
        grounded: pool.grounded,
      };
      categories.push(meta);
      categoriesById[meta.id] = meta;
    }

    if (!categoriesById[pool.id]) continue;

    const poolQuestions = Array.isArray(pool.questions) ? pool.questions : [];
    for (const rawQ of poolQuestions) {
      if (!rawQ || typeof rawQ.id !== 'string' || seenIds.has(rawQ.id)) continue;
      if (typeof rawQ.question !== 'string' || typeof rawQ.answer !== 'string') continue;
      const qText = rawQ.question.trim();
      const aText = rawQ.answer.trim();
      if (!qText || !aText) continue;

      seenIds.add(rawQ.id);
      const q: Question = {
        id: rawQ.id,
        categoryId: pool.id,
        question: qText,
        answer: aText,
        isAi: true,
        aliases: Array.isArray(rawQ.aliases)
          ? rawQ.aliases.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          : undefined,
        funFact:
          typeof rawQ.funFact === 'string' && rawQ.funFact.trim().length > 0
            ? rawQ.funFact.trim()
            : undefined,
        grounded: rawQ.grounded ?? pool.grounded,
        createdAt: rawQ.createdAt ?? pool.updatedAt,
      };
      questions.push(q);
      aiCountByCategory[pool.id] = (aiCountByCategory[pool.id] ?? 0) + 1;
    }
  }

  const questionsById: Record<string, Question> = Object.fromEntries(
    questions.map((q) => [q.id, q]),
  );

  return {
    categories,
    questions,
    questionsById,
    categoriesById,
    aiCountByCategory,
  };
}

export interface RawAiQuestionCandidate {
  question: string;
  answer: string;
  aliases?: string[];
  funFact?: string;
}

export interface FilteredAiQuestionsResult {
  accepted: Question[];
  rejectedDuplicateAnswers: string[];
}

/**
 * Szczegółowy wariant filtrowania pytań AI: zwraca zaakceptowane pytania oraz listę odrzuconych
 * kolizyjnych odpowiedzi (do przekazania w automatycznym dogrywaniu brakujących pytań).
 */
export function filterGeneratedAiQuestionsDetailed(
  candidates: RawAiQuestionCandidate[],
  categoryId: CategoryId,
  existingQuestions: Question[],
  historyUsedAnswers: string[],
  maxCount: number,
  grounded: boolean,
  now: number = Date.now(),
  idStartIndex = 0,
): FilteredAiQuestionsResult {
  const blockedAnswers = new Set<string>();
  const blockedQuestions = new Set<string>();
  const existingQuestionStems: Set<string>[] = [];

  const registerBlockedAnswer = (raw: string) => {
    const norm = normalizeAnswerKey(raw);
    const canon = canonicalizeAnswerKey(raw);
    if (norm) blockedAnswers.add(norm);
    if (canon) blockedAnswers.add(canon);
  };

  for (const q of existingQuestions) {
    registerBlockedAnswer(q.answer);
    if (Array.isArray(q.aliases)) {
      for (const alias of q.aliases) {
        registerBlockedAnswer(alias);
      }
    }
    const qKey = normalizeAnswerKey(q.question);
    if (qKey) blockedQuestions.add(qKey);
    const stems = extractQuestionContentStems(q.question);
    if (stems.size >= 4) existingQuestionStems.push(stems);
  }

  for (const usedAns of historyUsedAnswers) {
    registerBlockedAnswer(usedAns);
  }

  const accepted: Question[] = [];
  const rejectedDuplicateAnswers: string[] = [];
  const seenRejected = new Set<string>();
  const batchPrefix = `ai-${categoryId}-${now.toString(36)}`;

  const recordRejected = (answer: string) => {
    const key = normalizeAnswerKey(answer);
    if (!key || seenRejected.has(key)) return;
    seenRejected.add(key);
    rejectedDuplicateAnswers.push(answer);
  };

  for (let i = 0; i < candidates.length && accepted.length < maxCount; i += 1) {
    const raw = candidates[i];
    if (!raw || typeof raw.question !== 'string' || typeof raw.answer !== 'string') continue;

    const question = raw.question.trim().replace(/\s+/g, ' ');
    const answer = raw.answer.trim().replace(/\s+/g, ' ');
    if (question.length < 14 || question.length > 220) continue;
    if (answer.length < 1 || answer.length > 64) continue;

    const aKey = normalizeAnswerKey(answer);
    const aCanon = canonicalizeAnswerKey(answer);
    const qKey = normalizeAnswerKey(question);
    if (!aKey || !qKey) continue;

    // Odrzuć duplikaty treści i duplikaty odpowiedzi względem całej bazy i historii gier
    if (blockedAnswers.has(aKey) || blockedAnswers.has(aCanon) || blockedQuestions.has(qKey)) {
      recordRejected(answer);
      continue;
    }

    // Sprawdź, czy któryś z aliasów nie koliduje z już istniejącą odpowiedzią w bazie
    // (np. "Sir Lewis Hamilton" z aliasem "Lewis Hamilton", gdy "Lewis Hamilton" już istnieje)
    let aliasCollidesWithExisting = false;
    const cleanAliases: string[] = [];
    if (Array.isArray(raw.aliases)) {
      const seenAliases = new Set<string>([aKey, aCanon]);
      for (const item of raw.aliases) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim().replace(/\s+/g, ' ');
        const aliasKey = normalizeAnswerKey(trimmed);
        const aliasCanon = canonicalizeAnswerKey(trimmed);
        if (!trimmed || trimmed.length > 64 || !aliasKey) continue;
        if (blockedAnswers.has(aliasKey) || blockedAnswers.has(aliasCanon)) {
          aliasCollidesWithExisting = true;
          break;
        }
        if (seenAliases.has(aliasKey) || seenAliases.has(aliasCanon)) continue;
        seenAliases.add(aliasKey);
        seenAliases.add(aliasCanon);
        cleanAliases.push(trimmed);
        if (cleanAliases.length >= 3) break;
      }
    }
    if (aliasCollidesWithExisting) {
      recordRejected(answer);
      continue;
    }

    // Odrzuć oczywisty przeciek pełnej odpowiedzi w treści pytania (dla słów >= 4 znaków)
    if (aKey.length >= 4 && ` ${qKey} `.includes(` ${aKey} `)) {
      recordRejected(answer);
      continue;
    }

    // Odrzuć niemal identycznie brzmiące parafrazy już istniejących pytań
    const candidateStems = extractQuestionContentStems(question);
    if (isNearDuplicateQuestion(candidateStems, existingQuestionStems)) {
      recordRejected(answer);
      continue;
    }

    const rawFact = typeof raw.funFact === 'string' ? raw.funFact.trim().replace(/\s+/g, ' ') : '';
    const funFact = rawFact.length >= 8 ? rawFact.slice(0, 190) : undefined;

    registerBlockedAnswer(answer);
    for (const alias of cleanAliases) {
      registerBlockedAnswer(alias);
    }
    blockedQuestions.add(qKey);
    if (candidateStems.size >= 4) {
      existingQuestionStems.push(candidateStems);
    }

    accepted.push({
      id: `${batchPrefix}-${String(idStartIndex + accepted.length + 1).padStart(2, '0')}`,
      categoryId,
      question,
      answer,
      isAi: true,
      ...(cleanAliases.length > 0 ? { aliases: cleanAliases } : {}),
      ...(funFact ? { funFact } : {}),
      grounded,
      createdAt: now,
    });
  }

  return { accepted, rejectedDuplicateAnswers };
}

/**
 * Odfiltrowuje słabe, nieszczelne lub zduplikowane pytania AI (w tym po znormalizowanych odpowiedziach
 * z całej bazy 900+ pytań i historii rozegranych gier, np. "risotto").
 */
export function filterGeneratedAiQuestions(
  candidates: RawAiQuestionCandidate[],
  categoryId: CategoryId,
  existingQuestions: Question[],
  historyUsedAnswers: string[],
  maxCount: number,
  grounded: boolean,
  now: number = Date.now(),
): Question[] {
  return filterGeneratedAiQuestionsDetailed(
    candidates,
    categoryId,
    existingQuestions,
    historyUsedAnswers,
    maxCount,
    grounded,
    now,
  ).accepted;
}

/**
 * Zbiera zwartą listę istniejących odpowiedzi (z danej kategorii, powiązanych tematycznie z całej
 * bazy 900+ pytań, z historii gier oraz ewentualnych świeżo odrzuconych kolizji), aby wysłać ją
 * w prompcie do Gemini i zapobiec powtórkom (np. "Risotto", "Michael Schumacher", "Ferrari").
 */
export function collectBlockedAnswersForPrompt(
  categoryId: CategoryId,
  existingQuestions: Question[],
  historyUsedAnswers: string[],
  limit = 220,
  topicName = '',
  extraBlockedAnswers: string[] = [],
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushAnswer = (raw: string) => {
    const trimmed = raw.trim();
    const key = canonicalizeAnswerKey(trimmed);
    if (!trimmed || !key || seen.has(key)) return;
    seen.add(key);
    result.push(trimmed);
  };

  // 1. Najpierw dodatkowe blokady (np. odrzucone kolizje lub już zaakceptowane w 1. turze dogrywki)
  for (const ans of extraBlockedAnswers) {
    pushAnswer(ans);
  }

  // 2. Wszystkie istniejące odpowiedzi w tej samej kategorii
  for (const q of existingQuestions) {
    if (q.categoryId === categoryId) {
      pushAnswer(q.answer);
    }
  }

  // 3. Odpowiedzi z pozostałych kategorii powiązane tematycznie z nazwą kategorii (np. "Formuła 1" -> sport.json)
  const topicStems = extractTopicStems(topicName);
  if (topicStems.length > 0) {
    for (const q of existingQuestions) {
      if (q.categoryId === categoryId) continue;
      const haystackWords = normalizeAnswerKey(
        `${q.question} ${q.answer} ${(q.aliases ?? []).join(' ')}`,
      ).split(' ');
      const matchesTopic = topicStems.some((stem) =>
        haystackWords.some((word) => word.startsWith(stem)),
      );
      if (matchesTopic) {
        pushAnswer(q.answer);
      }
    }
  }

  // 4. Historia odpowiedzi rozegranych w poprzednich grach
  for (const ans of historyUsedAnswers) {
    pushAnswer(ans);
  }

  return result.slice(0, limit);
}

export function mergeUniqueStrings(...lists: Array<string[] | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && item && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

/**
 * Zwraca true, jeśli pytanie AI zostało wygenerowane w trakcie istnienia bieżącego pokoju
 * (z 15-sekundowym marginesem na różnice zegarów urządzeń).
 */
export function isQuestionFreshInRoom(
  question: Pick<Question, 'createdAt'>,
  roomCreatedAt: number,
): boolean {
  if (typeof question.createdAt !== 'number' || question.createdAt <= 0) return false;
  if (typeof roomCreatedAt !== 'number' || roomCreatedAt <= 0) return false;
  return question.createdAt >= roomCreatedAt - 15_000;
}
