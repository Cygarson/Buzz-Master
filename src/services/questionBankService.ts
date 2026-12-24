import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { isCurrentUserAdmin } from './authService';
import type {
  AiCategoryPoolDoc,
  CategoryId,
  Question,
  QuestionHistoryDoc,
} from '../types/game';
import { getEstimatedServerNow } from '../utils/appUpdate';
import {
  canonicalizeAnswerKey,
  mergeQuestionBank,
  mergeUniqueStrings,
  normalizeAnswerKey,
  type MergedQuestionBank,
} from '../utils/questionPool';

const LOCAL_HISTORY_KEY = 'buzz_master_question_history_v1';
const MAX_STORED_HISTORY = 5000;
const MAX_AI_QUESTIONS_PER_CATEGORY = 500;

let cachedAiPools: AiCategoryPoolDoc[] = [];
let cachedMergedBank: MergedQuestionBank = mergeQuestionBank([]);
let cachedHistory: QuestionHistoryDoc = loadLocalHistory();

function createDefaultHistory(): QuestionHistoryDoc {
  return {
    usedIds: [],
    usedAnswers: [],
    groundingEnabled: true,
    galaAwardsEnabled: true,
    updatedAt: 0,
    updatedBy: null,
  };
}

function normalizeTimestamp(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object') {
    const maybeTs = value as { toMillis?: unknown; seconds?: unknown };
    if (typeof maybeTs.toMillis === 'function') {
      return (maybeTs.toMillis as () => number)();
    }
    if (typeof maybeTs.seconds === 'number') {
      return maybeTs.seconds * 1000;
    }
  }
  return fallback;
}

export function loadLocalHistory(): QuestionHistoryDoc {
  if (typeof window === 'undefined') return createDefaultHistory();
  try {
    const raw = window.localStorage.getItem(LOCAL_HISTORY_KEY);
    if (!raw) return createDefaultHistory();
    const parsed = JSON.parse(raw) as Partial<QuestionHistoryDoc>;
    return {
      usedIds: Array.isArray(parsed.usedIds)
        ? parsed.usedIds.filter((v): v is string => typeof v === 'string').slice(-MAX_STORED_HISTORY)
        : [],
      usedAnswers: Array.isArray(parsed.usedAnswers)
        ? parsed.usedAnswers
            .filter((v): v is string => typeof v === 'string')
            .slice(-MAX_STORED_HISTORY)
        : [],
      groundingEnabled: parsed.groundingEnabled !== false,
      galaAwardsEnabled: parsed.galaAwardsEnabled !== false,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : null,
    };
  } catch {
    return createDefaultHistory();
  }
}

function saveLocalHistory(history: QuestionHistoryDoc): void {
  cachedHistory = history;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(history));
  } catch (err) {
    console.warn('[questionBankService] Nie udało się zapisać lokalnej historii pytań:', err);
  }
}

function normalizePoolDoc(docId: string, raw: DocumentData): AiCategoryPoolDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : docId;
  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
  const questions: Question[] = [];
  for (const item of rawQuestions) {
    if (!item || typeof item !== 'object') continue;
    const q = item as Partial<Question>;
    if (typeof q.id !== 'string' || typeof q.question !== 'string' || typeof q.answer !== 'string') {
      continue;
    }
    questions.push({
      id: q.id,
      categoryId: id,
      question: q.question,
      answer: q.answer,
      isAi: true,
      ...(Array.isArray(q.aliases)
        ? { aliases: q.aliases.filter((a): a is string => typeof a === 'string') }
        : {}),
      ...(typeof q.funFact === 'string' && q.funFact.trim() ? { funFact: q.funFact.trim() } : {}),
      ...(typeof q.grounded === 'boolean' ? { grounded: q.grounded } : {}),
      ...(typeof q.createdAt === 'number' ? { createdAt: q.createdAt } : {}),
    });
  }

  return {
    id,
    isCustom: raw.isCustom === true,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    shortName: typeof raw.shortName === 'string' && raw.shortName.trim() ? raw.shortName.trim() : id,
    accentColor:
      typeof raw.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(raw.accentColor)
        ? raw.accentColor
        : '#A78BFA',
    grounded: raw.grounded === true,
    questions,
    createdAt: normalizeTimestamp(raw.createdAt, 0),
    updatedAt: normalizeTimestamp(raw.updatedAt, 0),
  };
}

function normalizeHistoryDoc(raw: DocumentData | undefined): QuestionHistoryDoc {
  if (!raw || typeof raw !== 'object') return createDefaultHistory();
  return {
    usedIds: Array.isArray(raw.usedIds)
      ? raw.usedIds.filter((v): v is string => typeof v === 'string').slice(-MAX_STORED_HISTORY)
      : [],
    usedAnswers: Array.isArray(raw.usedAnswers)
      ? raw.usedAnswers
          .filter((v): v is string => typeof v === 'string')
          .slice(-MAX_STORED_HISTORY)
      : [],
    groundingEnabled: raw.groundingEnabled !== false,
    galaAwardsEnabled: raw.galaAwardsEnabled !== false,
    updatedAt: normalizeTimestamp(raw.updatedAt, 0),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
  };
}

function updateAiPoolsCache(pools: AiCategoryPoolDoc[]): MergedQuestionBank {
  cachedAiPools = pools;
  cachedMergedBank = mergeQuestionBank(pools);
  return cachedMergedBank;
}

export function getCachedAiPools(): AiCategoryPoolDoc[] {
  return cachedAiPools;
}

export function getCachedMergedQuestionBank(): MergedQuestionBank {
  return cachedMergedBank;
}

export function getCachedQuestionHistory(): QuestionHistoryDoc {
  return cachedHistory;
}

export function subscribeToAiPools(
  onData: (pools: AiCategoryPoolDoc[], merged: MergedQuestionBank) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  if (!db) {
    onData(cachedAiPools, cachedMergedBank);
    return () => {};
  }

  return onSnapshot(
    collection(db, 'aiPools'),
    (snapshot) => {
      const pools: AiCategoryPoolDoc[] = [];
      snapshot.forEach((docSnap) => {
        const parsed = normalizePoolDoc(docSnap.id, docSnap.data());
        if (parsed) pools.push(parsed);
      });
      const merged = updateAiPoolsCache(pools);
      onData(pools, merged);
    },
    (err) => {
      console.error('[questionBankService] Błąd nasłuchiwania aiPools:', err);
      onError?.(err instanceof Error ? err : new Error('Nie udało się pobrać kategorii AI.'));
    },
  );
}

export async function fetchAiPoolsOnce(): Promise<MergedQuestionBank> {
  if (!db) return cachedMergedBank;
  try {
    const snap = await getDocs(collection(db, 'aiPools'));
    const pools: AiCategoryPoolDoc[] = [];
    snap.forEach((docSnap) => {
      const parsed = normalizePoolDoc(docSnap.id, docSnap.data());
      if (parsed) pools.push(parsed);
    });
    return updateAiPoolsCache(pools);
  } catch (err) {
    console.error('[questionBankService] Błąd jednorazowego pobrania aiPools:', err);
    return cachedMergedBank;
  }
}

export function subscribeToQuestionHistory(
  onData: (history: QuestionHistoryDoc) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const local = loadLocalHistory();
  cachedHistory = local;
  onData(local);

  if (!db) {
    return () => {};
  }

  const ref = doc(db, 'meta', 'questionHistory');
  return onSnapshot(
    ref,
    (snapshot) => {
      if (!snapshot.exists()) {
        const latestLocal = loadLocalHistory();
        cachedHistory = latestLocal;
        onData(latestLocal);
        return;
      }
      const cloud = normalizeHistoryDoc(snapshot.data());
      const latestLocal = loadLocalHistory();
      // Jeśli chmura została zresetowana później niż lokalny cache, uszanuj reset z chmury
      const cloudIsNewerReset =
        cloud.usedIds.length === 0 &&
        cloud.updatedAt > 0 &&
        cloud.updatedAt >= latestLocal.updatedAt;
      const merged: QuestionHistoryDoc = cloudIsNewerReset
        ? cloud
        : {
            usedIds: mergeUniqueStrings(cloud.usedIds, latestLocal.usedIds).slice(
              -MAX_STORED_HISTORY,
            ),
            usedAnswers: mergeUniqueStrings(cloud.usedAnswers, latestLocal.usedAnswers).slice(
              -MAX_STORED_HISTORY,
            ),
            groundingEnabled: cloud.groundingEnabled,
            galaAwardsEnabled: cloud.galaAwardsEnabled,
            updatedAt: Math.max(cloud.updatedAt, latestLocal.updatedAt),
            updatedBy: cloud.updatedBy ?? latestLocal.updatedBy ?? null,
          };
      saveLocalHistory(merged);
      onData(merged);
    },
    (err) => {
      console.error('[questionBankService] Błąd nasłuchiwania historii pytań:', err);
      onError?.(err instanceof Error ? err : new Error('Nie udało się pobrać historii pytań.'));
    },
  );
}

export async function fetchQuestionHistoryOnce(): Promise<QuestionHistoryDoc> {
  const local = loadLocalHistory();
  if (!db) {
    cachedHistory = local;
    return local;
  }

  try {
    const snap = await getDoc(doc(db, 'meta', 'questionHistory'));
    if (!snap.exists()) {
      cachedHistory = local;
      return local;
    }
    const cloud = normalizeHistoryDoc(snap.data());
    const cloudIsNewerReset =
      cloud.usedIds.length === 0 && cloud.updatedAt > 0 && cloud.updatedAt >= local.updatedAt;
    const merged: QuestionHistoryDoc = cloudIsNewerReset
      ? cloud
      : {
          usedIds: mergeUniqueStrings(cloud.usedIds, local.usedIds).slice(-MAX_STORED_HISTORY),
          usedAnswers: mergeUniqueStrings(cloud.usedAnswers, local.usedAnswers).slice(
            -MAX_STORED_HISTORY,
          ),
          groundingEnabled: cloud.groundingEnabled,
          galaAwardsEnabled: cloud.galaAwardsEnabled,
          updatedAt: Math.max(cloud.updatedAt, local.updatedAt),
          updatedBy: cloud.updatedBy ?? local.updatedBy ?? null,
        };
    saveLocalHistory(merged);
    return merged;
  } catch (err) {
    console.error('[questionBankService] Błąd pobierania historii pytań:', err);
    cachedHistory = local;
    return local;
  }
}

export async function recordPlayedQuestionInHistory(question: Question): Promise<void> {
  const normAns = normalizeAnswerKey(question.answer);
  const local = loadLocalHistory();
  const nextIds = mergeUniqueStrings(local.usedIds, [question.id]).slice(-MAX_STORED_HISTORY);
  const nextAnswers = normAns
    ? mergeUniqueStrings(local.usedAnswers, [normAns]).slice(-MAX_STORED_HISTORY)
    : local.usedAnswers;
  const now = Date.now();

  saveLocalHistory({
    ...local,
    usedIds: nextIds,
    usedAnswers: nextAnswers,
    updatedAt: now,
  });

  if (!db || !isCurrentUserAdmin()) return;

  const ref = doc(db, 'meta', 'questionHistory');
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existing = snap.exists() ? normalizeHistoryDoc(snap.data()) : createDefaultHistory();
      const cloudIds = mergeUniqueStrings(existing.usedIds, [question.id]).slice(
        -MAX_STORED_HISTORY,
      );
      const cloudAnswers = normAns
        ? mergeUniqueStrings(existing.usedAnswers, [normAns]).slice(-MAX_STORED_HISTORY)
        : existing.usedAnswers;

      tx.set(ref, {
        usedIds: cloudIds,
        usedAnswers: cloudAnswers,
        groundingEnabled: existing.groundingEnabled,
        galaAwardsEnabled: existing.galaAwardsEnabled,
        updatedAt: serverTimestamp(),
        updatedBy: 'admin',
      });
    });
  } catch (err) {
    console.error('[questionBankService] Nie udało się zsynchronizować użytego pytania w chmurze:', err);
  }
}

export async function syncLocalHistoryToCloudIfAdmin(): Promise<void> {
  if (!db || !isCurrentUserAdmin()) return;
  const local = loadLocalHistory();
  if (local.usedIds.length === 0 && local.usedAnswers.length === 0) return;

  const ref = doc(db, 'meta', 'questionHistory');
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existing = snap.exists() ? normalizeHistoryDoc(snap.data()) : createDefaultHistory();
      const cloudIsNewerReset =
        existing.usedIds.length === 0 &&
        existing.updatedAt > 0 &&
        existing.updatedAt >= local.updatedAt;
      if (cloudIsNewerReset) return;

      const mergedIds = mergeUniqueStrings(existing.usedIds, local.usedIds).slice(
        -MAX_STORED_HISTORY,
      );
      const mergedAnswers = mergeUniqueStrings(existing.usedAnswers, local.usedAnswers).slice(
        -MAX_STORED_HISTORY,
      );

      if (
        mergedIds.length === existing.usedIds.length &&
        mergedAnswers.length === existing.usedAnswers.length &&
        snap.exists()
      ) {
        return;
      }

      tx.set(ref, {
        usedIds: mergedIds,
        usedAnswers: mergedAnswers,
        groundingEnabled: existing.groundingEnabled,
        galaAwardsEnabled: existing.galaAwardsEnabled,
        updatedAt: serverTimestamp(),
        updatedBy: 'admin',
      });
    });
  } catch (err) {
    console.error('[questionBankService] Błąd synchronizacji lokalnej historii do chmury:', err);
  }
}

export async function updateAiPreferences(patch: {
  groundingEnabled?: boolean;
  galaAwardsEnabled?: boolean;
}): Promise<void> {
  const local = loadLocalHistory();
  const next: QuestionHistoryDoc = {
    ...local,
    groundingEnabled: patch.groundingEnabled ?? local.groundingEnabled,
    galaAwardsEnabled: patch.galaAwardsEnabled ?? local.galaAwardsEnabled,
    updatedAt: Date.now(),
  };
  saveLocalHistory(next);

  if (!db || !isCurrentUserAdmin()) return;

  const ref = doc(db, 'meta', 'questionHistory');
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists() ? normalizeHistoryDoc(snap.data()) : createDefaultHistory();
    tx.set(ref, {
      usedIds: existing.usedIds,
      usedAnswers: existing.usedAnswers,
      groundingEnabled: patch.groundingEnabled ?? existing.groundingEnabled,
      galaAwardsEnabled: patch.galaAwardsEnabled ?? existing.galaAwardsEnabled,
      updatedAt: serverTimestamp(),
      updatedBy: 'admin',
    });
  });
}

export async function resetGlobalQuestionHistory(): Promise<void> {
  const local = loadLocalHistory();
  const now = Date.now();
  saveLocalHistory({
    ...local,
    usedIds: [],
    usedAnswers: [],
    updatedAt: now,
  });

  if (!db) return;
  if (!isCurrentUserAdmin()) {
    throw new Error('Zaloguj się kontem administratora Google, aby zresetować historię w chmurze.');
  }

  const ref = doc(db, 'meta', 'questionHistory');
  await setDoc(ref, {
    usedIds: [],
    usedAnswers: [],
    groundingEnabled: local.groundingEnabled,
    galaAwardsEnabled: local.galaAwardsEnabled,
    updatedAt: serverTimestamp(),
    updatedBy: 'admin',
  });
}

export async function saveAiQuestionsToPool(params: {
  categoryId: CategoryId;
  isCustom: boolean;
  name: string;
  shortName: string;
  accentColor: string;
  grounded: boolean;
  newQuestions: Question[];
}): Promise<AiCategoryPoolDoc> {
  if (!db) {
    throw new Error('Brak połączenia z bazą Firestore.');
  }
  if (!isCurrentUserAdmin()) {
    throw new Error('Zaloguj się kontem administratora Google, aby zapisać pytania AI.');
  }

  const ref = doc(db, 'aiPools', params.categoryId);
  const now = getEstimatedServerNow();

  let savedDoc: AiCategoryPoolDoc | null = null;
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists() ? normalizePoolDoc(params.categoryId, snap.data()) : null;
    const prevQuestions = existing?.questions ?? [];
    const seenIds = new Set(prevQuestions.map((q) => q.id));
    const seenAnswers = new Set<string>();
    for (const q of prevQuestions) {
      const aKey = canonicalizeAnswerKey(q.answer);
      if (aKey) seenAnswers.add(aKey);
      for (const alias of q.aliases ?? []) {
        const aliasKey = canonicalizeAnswerKey(alias);
        if (aliasKey) seenAnswers.add(aliasKey);
      }
    }

    const additions = params.newQuestions.filter((q) => {
      const aKey = canonicalizeAnswerKey(q.answer);
      const aliasConflict = (q.aliases ?? []).some((alias) => {
        const aliasKey = canonicalizeAnswerKey(alias);
        return Boolean(aliasKey && seenAnswers.has(aliasKey));
      });
      if (seenIds.has(q.id) || (aKey && seenAnswers.has(aKey)) || aliasConflict) return false;
      seenIds.add(q.id);
      if (aKey) seenAnswers.add(aKey);
      for (const alias of q.aliases ?? []) {
        const aliasKey = canonicalizeAnswerKey(alias);
        if (aliasKey) seenAnswers.add(aliasKey);
      }
      return true;
    });

    const combined = [...prevQuestions, ...additions].slice(0, MAX_AI_QUESTIONS_PER_CATEGORY);
    const serializedQuestions = combined.map((q) => ({
      id: q.id,
      categoryId: params.categoryId,
      question: q.question,
      answer: q.answer,
      isAi: true,
      ...(q.aliases && q.aliases.length > 0 ? { aliases: q.aliases } : {}),
      ...(q.funFact ? { funFact: q.funFact } : {}),
      ...(typeof q.grounded === 'boolean' ? { grounded: q.grounded } : {}),
      createdAt: q.createdAt ?? now,
    }));

    const payload = {
      id: params.categoryId,
      isCustom: existing ? existing.isCustom : params.isCustom,
      name: (existing?.name || params.name).slice(0, 80),
      shortName: (existing?.shortName || params.shortName).slice(0, 32),
      accentColor: existing?.accentColor || params.accentColor,
      grounded: params.grounded || Boolean(existing?.grounded),
      questions: serializedQuestions,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    tx.set(ref, payload);
    savedDoc = {
      ...payload,
      questions: combined,
    };
  });

  if (!savedDoc) {
    throw new Error('Nie udało się zapisać paczki pytań AI.');
  }
  return savedDoc;
}

export async function deleteAiCategoryPool(categoryId: CategoryId): Promise<void> {
  if (!db) throw new Error('Brak połączenia z bazą Firestore.');
  if (!isCurrentUserAdmin()) {
    throw new Error('Zaloguj się kontem administratora Google, aby usunąć kategorię AI.');
  }
  await deleteDoc(doc(db, 'aiPools', categoryId));
}

export async function removeSingleAiQuestionFromPool(
  categoryId: CategoryId,
  questionId: string,
): Promise<void> {
  if (!db) throw new Error('Brak połączenia z bazą Firestore.');
  if (!isCurrentUserAdmin()) {
    throw new Error('Zaloguj się kontem administratora Google, aby edytować bazę AI.');
  }

  const ref = doc(db, 'aiPools', categoryId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const existing = normalizePoolDoc(categoryId, snap.data());
    if (!existing) return;

    const remaining = existing.questions.filter((q) => q.id !== questionId);
    if (remaining.length === 0 && !existing.isCustom) {
      tx.delete(ref);
      return;
    }

    tx.set(ref, {
      id: existing.id,
      isCustom: existing.isCustom,
      name: existing.name,
      shortName: existing.shortName,
      accentColor: existing.accentColor,
      grounded: Boolean(existing.grounded),
      questions: remaining.map((q) => ({
        id: q.id,
        categoryId: existing.id,
        question: q.question,
        answer: q.answer,
        isAi: true,
        ...(q.aliases && q.aliases.length > 0 ? { aliases: q.aliases } : {}),
        ...(q.funFact ? { funFact: q.funFact } : {}),
        ...(typeof q.grounded === 'boolean' ? { grounded: q.grounded } : {}),
        createdAt: q.createdAt ?? existing.updatedAt,
      })),
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
    });
  });
}
