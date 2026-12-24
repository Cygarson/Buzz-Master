import {
  getGenerativeModel,
  Schema,
  ThinkingLevel,
  type ModelParams,
} from 'firebase/ai';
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
  isUnlimitedRounds,
  normalizePlayerStats,
} from '../utils/gameLogic';
import { getEstimatedServerNow } from '../utils/appUpdate';
import {
  collectBlockedAnswersForPrompt,
  filterGeneratedAiQuestionsDetailed,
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
              'Krótki, bekowy, memiczny tytuł nagrody po polsku (2–5 słów, lekki imprezowy roast, np. „Najpierw Klika, Potem Myśli”, „Sponsor Punktów Ujemnych”, „Honorowy Widz Na Kanapie”, „Podejrzanie Dobry”).',
          }),
          reason: Schema.string({
            description:
              'Jedno krótkie, śmieszne, zadziorne zdanie po polsku (maks. 110 znaków) wbijające lekką szpilę w prawdziwe liczby gracza z tej gry.',
          }),
        },
      }),
    }),
  },
});

function isFatalClientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('app check') ||
    msg.includes('recaptcha') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('unauthenticated') ||
    msg.includes('failed to fetch') ||
    msg.includes('network')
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
  thinkingLevel: ThinkingLevel;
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
        responseMimeType: 'application/json',
        responseSchema: params.schema,
        // Brak sztucznego cięcia maxOutputTokens (pełny domyślny budżet 64K) + dobrany thinkingLevel.
        thinkingConfig: {
          thinkingLevel: params.thinkingLevel,
        },
      },
      ...(withSearch ? { tools: [{ googleSearch: {} }] } : {}),
    };
    const model = getGenerativeModel(aiClient, modelParams);
    const result = await model.generateContent(params.prompt);
    const response = result.response;
    let text = '';
    try {
      text = response.text();
    } catch {
      text = '';
    }
    if (!text.trim()) {
      const candidate = response.candidates?.[0];
      const fallbackParts = (candidate?.content?.parts ?? [])
        .map((part) => ('text' in part && typeof part.text === 'string' && !part.thought ? part.text : ''))
        .join('')
        .trim();
      text = fallbackParts;
      if (!text) {
        console.error(`[geminiService] Pusta odpowiedź z ${modelName} (search=${withSearch}):`, {
          finishReason: candidate?.finishReason,
          promptFeedback: response.promptFeedback,
        });
        throw new Error('Model Gemini zwrócił pustą odpowiedź.');
      }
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
      if (isFatalClientError(err)) {
        throw mapGeminiError(err, 'Nie udało się wygenerować odpowiedzi przez Gemini.');
      }
      console.warn(
        '[geminiService] Weryfikacja Google Search niedostępna lub przerwana — przełączam na standardowe generowanie Gemini:',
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
      if (isFatalClientError(err)) {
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
  onStageChange?: (
    stage: 'generating' | 'verifying' | 'filtering' | 'topup',
    progress?: { current: number; target: number },
  ) => void;
}): Promise<GenerateAiQuestionsResult> {
  const topic = options.topicName.trim();
  if (topic.length < 2) {
    throw new Error('Wpisz nazwę tematu (co najmniej 2 znaki).');
  }

  const safeRequested = Math.max(5, Math.min(25, Math.floor(options.requestedCount)));
  const batchNow = getEstimatedServerNow();
  const modeContext = options.isExtension
    ? `Rozszerzasz istniejącą kategorię teleturniejową „${topic}” o zupełnie nowe, świeże pytania.`
    : `Tworzysz nową kategorię teleturniejową na temat: „${topic}”.`;

  const buildPrompt = (askCount: number, blockedAnswers: string[], isTopUp: boolean): string => {
    const blockedBlock =
      blockedAnswers.length > 0
        ? `\nZAKAZANE ODPOWIEDZI I TEMATY (te hasła już padły lub są w bazie — NIE wolno generować pytań z żadną z tych odpowiedzi ani ich synonimów/aliasów!):\n${blockedAnswers.join(', ')}\n`
        : '';

    const topUpHint = isTopUp
      ? '\nWAŻNE (DOGRYWKA): To jest uzupełnienie brakujących pytań po odfiltrowaniu powtórek z bazy — wybierz inne, bardziej zróżnicowane podtematy (np. tory, regulamin, historyczne rekordy, konstruktorzy, słynne momenty, technologia, pojęcia) i unikaj odpowiedzi będących samymi nazwami popularnych krajów lub już zakazanych haseł.\n'
      : '';

    return `Jesteś redaktorem nowoczesnego polskiego teleturnieju imprezowego z buzzerem (jak Va Banque / 1 z 10).
${modeContext}
Wygeneruj dokładnie ${askCount} unikalnych, różnorodnych pytań OTWARTYCH po polsku (BEZ wariantów A/B/C/D).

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
${topUpHint}${blockedBlock}
Zwróć wyłącznie poprawny JSON zgodny ze schematem.`;
  };

  const accepted: Question[] = [];
  const rejectedDuplicateAnswers: string[] = [];
  let grounded: boolean = false;
  let groundingFallback: boolean = false;
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts && accepted.length < safeRequested; attempt += 1) {
    const missing = safeRequested - accepted.length;
    const isTopUp = attempt > 1;
    // Pierwsza tura prosi o solidny zapas (+8), a ewentualne dogrywki dobierają brakujące (+6 zapasu)
    const askCount = isTopUp ? Math.min(missing + 6, 18) : Math.min(safeRequested + 8, 32);
    const useSearchThisPass: boolean = options.useGoogleSearch && !groundingFallback;

    const extraBlocked = [
      ...accepted.map((q) => q.answer),
      ...rejectedDuplicateAnswers,
    ];
    const blockedAnswers = collectBlockedAnswersForPrompt(
      options.categoryId,
      options.existingQuestions,
      options.historyUsedAnswers,
      240,
      topic,
      extraBlocked,
    );

    if (isTopUp) {
      options.onStageChange?.('topup', { current: accepted.length, target: safeRequested });
    } else {
      options.onStageChange?.(useSearchThisPass ? 'verifying' : 'generating');
    }

    let passData: { questions?: RawAiQuestionCandidate[] };
    try {
      const res: {
        data: { questions?: RawAiQuestionCandidate[] };
        grounded: boolean;
        groundingFallback: boolean;
      } = await runStructuredPrompt<{ questions?: RawAiQuestionCandidate[] }>({
        prompt: buildPrompt(askCount, blockedAnswers, isTopUp),
        schema: QUESTIONS_RESPONSE_SCHEMA,
        useGoogleSearch: useSearchThisPass,
        thinkingLevel: ThinkingLevel.MEDIUM,
      });
      passData = res.data;
      if (!isTopUp) {
        grounded = res.grounded;
      } else {
        grounded = grounded || res.grounded;
      }
      groundingFallback = groundingFallback || res.groundingFallback;
    } catch (err) {
      if (accepted.length > 0) {
        console.warn(
          `[geminiService] Dogrywka pytań AI (${attempt}/${maxAttempts}) przerwana — zachowuję ${accepted.length} już zaakceptowanych pytań:`,
          err,
        );
        break;
      }
      throw err;
    }

    options.onStageChange?.('filtering', { current: accepted.length, target: safeRequested });

    const rawList = Array.isArray(passData?.questions) ? passData.questions : [];
    const passFiltered = filterGeneratedAiQuestionsDetailed(
      rawList,
      options.categoryId,
      [...options.existingQuestions, ...accepted],
      options.historyUsedAnswers,
      missing,
      grounded,
      batchNow,
      accepted.length,
    );

    accepted.push(...passFiltered.accepted);
    rejectedDuplicateAnswers.push(...passFiltered.rejectedDuplicateAnswers);

    if (rawList.length === 0) {
      break;
    }
  }

  if (accepted.length === 0) {
    throw new Error(
      'Wszystkie wygenerowane pytania pokrywały się z istniejącą bazą lub nie przeszły kontroli jakości. Spróbuj innego tematu albo spróbuj ponownie.',
    );
  }

  return {
    questions: accepted,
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

  const roundsSummary = isUnlimitedRounds(room.totalRounds)
    ? `${room.currentRound} (bez limitu)`
    : `${room.currentRound} / ${room.totalRounds}`;

  const prompt = `Jesteś błyskotliwym komikiem prowadzącym imprezową galę finałową teleturnieju „Buzz Master”.
Tryb: ${is1z10 ? `1 z 10${room.threeLives ? ' (3 szanse)' : ''}` : 'Va Banque'}. Rundy: ${roundsSummary}.

Statystyki graczy (JSON):
${JSON.stringify(playersSummary)}

Daj KAŻDEMU graczowi 1 unikalną, BEKOWĄ nagrodę po polsku (lekki imprezowy roast z przymrużeniem oka — potocznie, memicznie, żeby stół parsknął śmiechem; zero przekleństw, zero nudnych pochwał typu „Świetna gra” czy „Mistrz Wiedzy”!).
Przykłady tonu: „Sponsor Punktów Ujemnych”, „Najpierw Klika, Potem Myśli”, „Podejrzanie Dobry (Sprawdźcie Telefon)”, „Kamikadze 2×”, „Honorowy Widz Na Kanapie”, „Na Oparach Do Mety”.
- "playerId": dokładne ID gracza z wejścia,
- "title": krótki, bekowy tytuł (2–5 słów),
- "reason": 1 zadziorne, śmieszne zdanie (maks. 110 znaków) nawiązujące do prawdziwych liczb tego gracza z JSON-a (nie zmyślaj statystyk).
Zwróć wyłącznie JSON zgodny ze schematem.`;

  const { data } = await runStructuredPrompt<{ awards?: PlayerAward[] }>({
    prompt,
    schema: PODIUM_AWARDS_SCHEMA,
    useGoogleSearch: false,
    thinkingLevel: ThinkingLevel.LOW,
  });

  const rawAwards = Array.isArray(data?.awards) ? data.awards : [];
  const validIds = new Set(ranked.map((p) => p.id));
  const seenIds = new Set<string>();
  const cleaned: PlayerAward[] = [];

  for (const item of rawAwards) {
    if (!item || typeof item.playerId !== 'string' || !validIds.has(item.playerId)) continue;
    if (seenIds.has(item.playerId)) continue;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 56) : '';
    const reason = typeof item.reason === 'string' ? item.reason.trim().slice(0, 140) : '';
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
