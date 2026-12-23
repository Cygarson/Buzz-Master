import { getGenerativeModel, Schema, type ModelParams } from 'firebase/ai';
import { ai } from '../lib/firebase';
import { isCurrentUserAdmin } from './authService';
import type {
  AiDifficulty,
  CategoryId,
  PlayerAward,
  Question,
  RoomDoc,
} from '../types/game';
import {
  getPlayerLives,
  getRankedPlayersForRoom,
  isOneOfTenMode,
  normalizePlayerStats,
} from '../utils/gameLogic';
import {
  collectBlockedAnswersForPrompt,
  filterGeneratedAiQuestions,
  type RawAiQuestionCandidate,
} from '../utils/questionPool';

const MODEL_CANDIDATES = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;

const QUESTIONS_RESPONSE_SCHEMA = Schema.object({
  properties: {
    questions: Schema.array({
      items: Schema.object({
        properties: {
          question: Schema.string({
            description:
              'Krótkie, naturalne, otwarte pytanie quizowe po polsku (1-2 zdania), jasno określające czego oczekujemy, bez wariantów A/B/C/D.',
          }),
          answer: Schema.string({
            description:
              'Jednoznaczna, zwięzła odpowiedź wzorcowa po polsku (1-3 słowa, liczba lub konkretna nazwa własna).',
          }),
          aliases: Schema.array({
            items: Schema.string(),
            description:
              'Opcjonalnie 0-2 krótkie akceptowalne warianty lub skróty odpowiedzi (widoczne tylko dla prowadzącego).',
          }),
          funFact: Schema.string({
            description:
              'Jedno krótkie, ciekawe zdanie ciekawostki (maks. 140 znaków) powiązane z odpowiedzią, wyświetlane po odsłonięciu odpowiedzi na TV.',
          }),
        },
        optionalProperties: ['aliases'],
      }),
    }),
  },
});

const PODIUM_AWARDS_SCHEMA = Schema.object({
  properties: {
    awards: Schema.array({
      items: Schema.object({
        properties: {
          playerId: Schema.string({
            description: 'Dokładne ID gracza z listy wejściowej.',
          }),
          title: Schema.string({
            description:
              'Krótki, humorystyczny tytuł nagrody po polsku (2-4 słowa, np. „Ryzykant Wieczoru”, „Snajper 1 z 10”, „Najszybszy Palec”).',
          }),
          reason: Schema.string({
            description:
              'Jedno krótkie, ciepłe i zabawne zdanie uzasadnienia (maks. 90 znaków) odwołujące się do prawdziwych statystyk gracza z tej gry.',
          }),
        },
      }),
    }),
  },
});

function isQuotaOrModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('not found') ||
    msg.includes('404') ||
    msg.includes('not supported')
  );
}

function mapGeminiError(err: unknown, fallback: string): Error {
  const msg = err instanceof Error ? err.message : '';
  const lower = msg.toLowerCase();
  if (lower.includes('app check') || lower.includes('recaptcha')) {
    return new Error(
      'Błąd weryfikacji Firebase App Check (reCAPTCHA). Jeśli masz włączony AdBlock, dodaj buzz-masterquiz.web.app do wyjątków i odśwież stronę.',
    );
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new Error(
      'Przekroczono chwilowy limit darmowego API Gemini. Odczekaj minutę i spróbuj ponownie.',
    );
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('unauthenticated')) {
    return new Error(
      'Brak autoryzacji Firebase AI Logic. Zaloguj się ponownie kontem administratora Google.',
    );
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return new Error('Brak połączenia z serwerem Gemini. Sprawdź internet i spróbuj ponownie.');
  }
  if (err instanceof Error && msg.trim()) return err;
  return new Error(fallback);
}

function parseJsonResponse<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const stripped = trimmed
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(stripped) as T;
}

async function runStructuredPrompt<T>(params: {
  prompt: string;
  schema: ReturnType<typeof Schema.object>;
  useGoogleSearch: boolean;
  temperature: number;
  maxOutputTokens: number;
}): Promise<{ data: T; grounded: boolean; groundingFallback: boolean }> {
  if (!ai) {
    throw new Error('Brak konfiguracji Firebase AI Logic.');
  }
  const aiClient = ai;
  if (!isCurrentUserAdmin()) {
    throw new Error('Zaloguj się kontem administratora Google, aby korzystać z funkcji AI.');
  }

  const attemptCall = async (modelName: string, withSearch: boolean): Promise<T> => {
    const modelParams: ModelParams = {
      model: modelName,
      generationConfig: {
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
        responseMimeType: 'application/json',
        responseSchema: params.schema,
      },
      ...(withSearch ? { tools: [{ googleSearch: {} }] } : {}),
    };
    const model = getGenerativeModel(aiClient, modelParams);
    const result = await model.generateContent(params.prompt);
    const text = result.response.text();
    if (!text || !text.trim()) {
      throw new Error('Model Gemini zwrócił pustą odpowiedź.');
    }
    return parseJsonResponse<T>(text);
  };

  let groundingFallback = false;
  let lastError: unknown;

  if (params.useGoogleSearch) {
    try {
      const data = await attemptCall(MODEL_CANDIDATES[0], true);
      return { data, grounded: true, groundingFallback: false };
    } catch (err) {
      console.warn(
        '[geminiService] Weryfikacja Google Search niedostępna w tym limicie — przełączam na standardowe generowanie Gemini:',
        err,
      );
      lastError = err;
      groundingFallback = true;
    }
  }

  for (const modelName of MODEL_CANDIDATES) {
    try {
      const data = await attemptCall(modelName, false);
      return { data, grounded: false, groundingFallback };
    } catch (err) {
      console.error(`[geminiService] Błąd modelu ${modelName}:`, err);
      lastError = err;
      if (!isQuotaOrModelError(err)) {
        break;
      }
    }
  }

  throw mapGeminiError(lastError, 'Nie udało się wygenerować odpowiedzi przez Gemini.');
}

function getDifficultyInstruction(difficulty: AiDifficulty): string {
  if (difficulty === 'easy') {
    return 'Poziom ŁATWY (rodzinny / imprezowy): ok. 75% bardzo przystępnych, znanych faktów i 25% średnich. Unikaj niszowych szczegółów.';
  }
  if (difficulty === 'hard') {
    return 'Poziom TRUDNY (dla fanów tematu): ok. 20% średnich i 80% wymagających, ale nadal bezspornych i jednoznacznych pytań.';
  }
  return 'Poziom MIESZANY (teleturniejowy): ok. 40% łatwych, 45% średnich i 15% trudnych.';
}

export interface GenerateAiQuestionsResult {
  questions: Question[];
  grounded: boolean;
  groundingFallback: boolean;
}

export async function generateAiQuestions(options: {
  topicName: string;
  categoryId: CategoryId;
  isExtension: boolean;
  requestedCount: number;
  difficulty: AiDifficulty;
  useGoogleSearch: boolean;
  existingQuestions: Question[];
  historyUsedAnswers: string[];
  onStageChange?: (stage: 'generating' | 'verifying' | 'filtering') => void;
}): Promise<GenerateAiQuestionsResult> {
  const topic = options.topicName.trim();
  if (topic.length < 2) {
    throw new Error('Wpisz nazwę tematu (co najmniej 2 znaki).');
  }

  const safeRequested = Math.max(5, Math.min(25, Math.floor(options.requestedCount)));
  // Prosimy o kilka pytań zapasu, żeby po rygorystycznym filtrowaniu duplikatów i przecieków została pełna pula
  const targetRawCount = Math.min(safeRequested + 6, 30);
  const blockedAnswers = collectBlockedAnswersForPrompt(
    options.categoryId,
    options.existingQuestions,
    options.historyUsedAnswers,
    180,
  );

  const blockedBlock =
    blockedAnswers.length > 0
      ? `\nZAKAZANE ODPOWIEDZI I TEMATY (te hasła już padły lub są w bazie — NIE wolno generować pytań z żadną z tych odpowiedzi ani o te same pojęcia!):\n${blockedAnswers.join(', ')}\n`
      : '';

  const modeContext = options.isExtension
    ? `Rozszerzasz istniejącą kategorię teleturniejową „${topic}” o zupełnie nowe, świeże pytania.`
    : `Tworzysz nową kategorię teleturniejową na temat: „${topic}”.`;

  const prompt = `Jesteś redaktorem nowoczesnego polskiego teleturnieju imprezowego z buzzerem (jak Va Banque / 1 z 10).
${modeContext}
Wygeneruj dokładnie ${targetRawCount} unikalnych, różnorodnych pytań OTWARTYCH po polsku (BEZ wariantów A/B/C/D).

ZASADY JAKOŚCI (BEZWZGLĘDNIE PRZESTRZEGAJ):
1. Jednoznaczność: każde pytanie ma dokładnie JEDNĄ bezsporną odpowiedź (1–3 słowa, liczba albo konkretna nazwa własna / tytuł). Zakaz pytań opisowych typu „dlaczego” czy „jak”.
2. Jasny format: treść pytania musi od razu wskazywać, czego oczekujemy (np. „Podaj imię i nazwisko…”, „O jakie państwo chodzi?”, „W jakim roku…”, „Jaki tytuł nosi…”).
3. Zwięzły styl pod czytanie na głos jednym tchem (1–2 zdania). Używaj polskich cudzysłowów „…” i oficjalnych polskich tytułów.
4. ZERO przecieków: nigdy nie umieszczaj w treści pytania rdzenia słowa będącego odpowiedzią.
5. Trwałe fakty: nie używaj sformułowań „obecny”, „aktualny”, „najnowszy”, „w tym roku”. Podawaj konkretny rok albo ponadczasowe fakty.
6. Rzetelność 100%: wybieraj wyłącznie fakty, których jesteś całkowicie pewien — zero zgadywania niszowych dat dziennych czy statystyk.
7. ${getDifficultyInstruction(options.difficulty)}
8. Różnorodność podtematów: rozłóż pytania na różne wątki w ramach tematu „${topic}” i upewnij się, że żadna odpowiedź nie powtarza się w tej paczce.
9. Dla każdego pytania dodaj:
   - "aliases": 0–2 krótkie synonimy/skróty, które prowadzący również może zaliczyć (lub pusta tablica, jeśli nie ma),
   - "funFact": jedno krótkie, intrygujące zdanie ciekawostki po polsku (maks. 140 znaków), które wyświetli się na TV po odsłonięciu odpowiedzi.
${blockedBlock}
Zwróć wyłącznie poprawny JSON zgodny ze schematem.`;

  options.onStageChange?.(options.useGoogleSearch ? 'verifying' : 'generating');

  const { data, grounded, groundingFallback } = await runStructuredPrompt<{
    questions?: RawAiQuestionCandidate[];
  }>({
    prompt,
    schema: QUESTIONS_RESPONSE_SCHEMA,
    useGoogleSearch: options.useGoogleSearch,
    temperature: 0.65,
    maxOutputTokens: 8192,
  });

  options.onStageChange?.('filtering');

  const rawList = Array.isArray(data?.questions) ? data.questions : [];
  const filtered = filterGeneratedAiQuestions(
    rawList,
    options.categoryId,
    options.existingQuestions,
    options.historyUsedAnswers,
    safeRequested,
    grounded,
  );

  if (filtered.length === 0) {
    throw new Error(
      'Wszystkie wygenerowane pytania pokrywały się z istniejącą bazą lub nie przeszły kontroli jakości. Spróbuj innego tematu albo spróbuj ponownie.',
    );
  }

  return {
    questions: filtered,
    grounded,
    groundingFallback,
  };
}

export async function generatePodiumAwards(room: RoomDoc): Promise<PlayerAward[]> {
  const ranked = getRankedPlayersForRoom(room);
  if (ranked.length === 0) return [];

  const is1z10 = isOneOfTenMode(room);
  const playersSummary = ranked.map((p, idx) => {
    const stats = normalizePlayerStats(p.stats);
    return {
      playerId: p.id,
      name: p.name,
      rank: idx + 1,
      score: p.score,
      ...(is1z10 && room.threeLives ? { remainingLives: getPlayerLives(p) } : {}),
      correct: stats.correct,
      wrong: stats.wrong,
      bestStreak: stats.bestStreak,
      ...(is1z10
        ? {
            selfPicks2x: stats.selfPicks,
            selfPick2xHits: stats.selfPickHits,
            selfPick2xMisses: stats.selfPickMisses,
            lastChanceSaves: stats.lastChanceSaves,
          }
        : {
            buzzes: stats.buzzes,
          }),
    };
  });

  const prompt = `Jesteś charyzmatycznym, zabawnym gospodarzem polskiej gali finałowej teleturnieju „Buzz Master”.
Tryb gry: ${is1z10 ? `1 z 10${room.threeLives ? ' (z 3 szansami)' : ' (na punkty)'}` : 'Va Banque (z buzzerami)'}.
Rozegrane rundy: ${room.currentRound} / ${room.totalRounds}.

Statystyki graczy z zakończonej gry (JSON):
${JSON.stringify(playersSummary, null, 2)}

Przyznaj KAŻDEMU graczowi z listy dokładnie JEDNĄ unikalną, humorystyczną, ciepłą nagrodę po polsku (styl imprezowy/rodzinny, bez złośliwości i obrażania!):
- "playerId": skopiuj dokładnie ID gracza z danych wejściowych,
- "title": krótki, chwytliwy tytuł (2–4 słowa, np. „Ryzykant Wieczoru”, „Snajper 1 z 10”, „Najszybszy Palec”, „Żelazne Nerwy”, „Mistrz Cierpliwości”),
- "reason": 1 krótkie zdanie (maks. 90 znaków) nawiązujące do prawdziwych liczb/osiągnięć tego gracza z powyższego JSON-a (nie zmyślaj statystyk, których nie ma!).

Każdy gracz musi dostać inny tytuł. Zwróć wyłącznie poprawny JSON zgodny ze schematem.`;

  const { data } = await runStructuredPrompt<{ awards?: PlayerAward[] }>({
    prompt,
    schema: PODIUM_AWARDS_SCHEMA,
    useGoogleSearch: false,
    temperature: 0.85,
    maxOutputTokens: 2048,
  });

  const rawAwards = Array.isArray(data?.awards) ? data.awards : [];
  const validIds = new Set(ranked.map((p) => p.id));
  const seenIds = new Set<string>();
  const cleaned: PlayerAward[] = [];

  for (const item of rawAwards) {
    if (!item || typeof item.playerId !== 'string' || !validIds.has(item.playerId)) continue;
    if (seenIds.has(item.playerId)) continue;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 48) : '';
    const reason = typeof item.reason === 'string' ? item.reason.trim().slice(0, 120) : '';
    if (!title) continue;
    seenIds.add(item.playerId);
    cleaned.push({
      playerId: item.playerId,
      title,
      reason,
    });
  }

  return cleaned;
}
