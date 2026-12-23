import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  increment,
  onSnapshot,
  runTransaction as firestoreRunTransaction,
  serverTimestamp,
  setDoc as firestoreSetDoc,
  updateDoc as firestoreUpdateDoc,
  type DocumentData,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { ALL_CATEGORY_IDS } from '../data/questionsLoader';
import { db, firebaseRestConfig, isAppleWebKit } from '../lib/firebase';
import { getCachedMergedQuestionBank } from './questionBankService';
import type {
  CategoryId,
  GameMode,
  LastOutcome,
  Player,
  PlayerAward,
  Question,
  RoomDoc,
} from '../types/game';
import { getEstimatedServerNow, syncServerTimeFromHeader } from '../utils/appUpdate';
import { decodeFirestoreRestDocument, type FirestoreRestDocument } from '../utils/firestoreRest';
import {
  DEFAULT_LIVES,
  advanceFromReveal,
  createEmptyPlayerStats,
  createInitialRoom,
  drawRandomAvailableCategory,
  finishGameEarly,
  generateRoomCode,
  getPlayerLives,
  isOneOfTenMode,
  isRoomExpired,
  isStaleRoomSnapshot,
  markAnswerCorrect,
  markAnswerWrong,
  normalizePlayerStats,
  pickRandomAlivePlayerId,
  releaseHostFromRoom,
  removePlayerFromRoom,
  resetGameForReplay,
  revealNoWinner,
  selectCategory,
  selectTargetPlayer,
  skipCurrentQuestion,
  startGame,
  unlockBuzzers,
} from '../utils/gameLogic';
import { mergeUniqueStrings } from '../utils/questionPool';

export type ConnectionStatus = 'live' | 'syncing' | 'reconnecting' | 'offline';

const DEFAULT_TIMEOUT_MS = 10_000;
const REST_FETCH_TIMEOUT_MS = 4_500;
const BUZZ_TIMEOUT_MS = 8_000;
const INITIAL_LOAD_TIMEOUT_MS = 4_500;
const RESYNC_COOLDOWN_MS = 1_500;
const NETWORK_RESET_COOLDOWN_MS = 12_000;
const WATCHDOG_TICK_MS = 1_500;
const SLEEP_DRIFT_THRESHOLD_MS = 4_500;
const MISSED_UPDATE_MIN_AGE_MS = 1_800;
const MAX_PLAYERS_PER_ROOM = 30;
const BACKOFF_STEPS_MS = [2_000, 4_000, 8_000, 16_000, 30_000] as const;

type CodedError = Error & { code?: string; permanent?: boolean };

interface RoomSyncHandle {
  forceResync: () => Promise<RoomDoc | null>;
  nudge: () => void;
}

const activeRoomSyncers = new Map<string, Set<RoomSyncHandle>>();
let activeWritesCount = 0;
let lastNetworkResetAt = 0;
let networkResetPromise: Promise<void> | null = null;

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function createCodedError(message: string, code?: string, permanent = false): CodedError {
  const err = new Error(message) as CodedError;
  if (code) err.code = code;
  err.permanent = permanent;
  return err;
}

function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function isFatalFirestoreCode(code: string | undefined): boolean {
  return code === 'permission-denied' || code === 'resource-exhausted' || code === 'unauthenticated';
}

export function isPermanentRoomError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if ((err as CodedError).permanent === true) return true;
  const code = getErrorCode(err);
  if (code === 'permission-denied' || code === 'not-found' || code === 'invalid-argument') {
    return true;
  }
  const msg = err instanceof Error ? err.message : '';
  return (
    msg.includes('nie istnieje') ||
    msg.includes('wygasł') ||
    msg.includes('został zakończony') ||
    msg.includes('jest już zajęta') ||
    msg.includes('jest pełny')
  );
}

function isTransientError(err: unknown): boolean {
  const code = getErrorCode(err);
  if (isFatalFirestoreCode(code)) return false;
  if ((err as CodedError | null)?.permanent === true) return false;
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'internal' ||
    code === 'unknown' ||
    code === 'cancelled'
  ) {
    return true;
  }
  if (err instanceof TypeError) return true;
  return false;
}

export function mapFirestoreError(err: unknown, fallback: string): CodedError {
  const code = getErrorCode(err);
  if (code === 'resource-exhausted') {
    return createCodedError(
      'Przekroczono dzienny limit darmowego planu Firebase (Spark). Spróbuj ponownie później.',
      code,
      false,
    );
  }
  if (code === 'permission-denied') {
    return createCodedError(
      'Brak uprawnień do wykonania tej operacji w bazie Firebase.',
      code,
      true,
    );
  }
  if (code === 'unavailable') {
    return createCodedError(
      'Brak połączenia z serwerem Firebase. Sprawdź internet i spróbuj ponownie.',
      code,
      false,
    );
  }
  if (code === 'deadline-exceeded') {
    return createCodedError(
      'Przekroczono czas oczekiwania na odpowiedź serwera. Spróbuj ponownie.',
      code,
      false,
    );
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err as CodedError;
  }
  return createCodedError(fallback, code);
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms = DEFAULT_TIMEOUT_MS,
  timeoutMessage = 'Przekroczono czas oczekiwania na odpowiedź serwera. Spróbuj ponownie.',
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      reject(createCodedError(timeoutMessage, 'deadline-exceeded'));
    }, ms);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(
  fn: () => Promise<T>,
  retries = 2,
  baseDelayMs = 450,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === retries || isBrowserOffline() || !isTransientError(err)) {
        throw err;
      }
      await delay(baseDelayMs * (attempt + 1));
    }
  }
  throw lastError;
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object') {
    const maybeTs = value as { toMillis?: unknown; seconds?: unknown; nanoseconds?: unknown };
    if (typeof maybeTs.toMillis === 'function') {
      return (maybeTs.toMillis as () => number)();
    }
    if (typeof maybeTs.seconds === 'number') {
      const nanos = typeof maybeTs.nanoseconds === 'number' ? maybeTs.nanoseconds : 0;
      return maybeTs.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return fallback;
}

function normalizeOptionalTimestamp(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return normalizeTimestamp(value, getEstimatedServerNow());
}

function normalizeRoomDoc(raw: DocumentData): RoomDoc {
  const now = getEstimatedServerNow();
  const rawPlayers = raw.players && typeof raw.players === 'object' ? (raw.players as Record<string, unknown>) : {};
  const players: Record<string, Player> = {};

  for (const [id, entry] of Object.entries(rawPlayers)) {
    if (!entry || typeof entry !== 'object') continue;
    const p = entry as Partial<Player> & { joinedAt?: unknown };
    players[id] = {
      id: typeof p.id === 'string' && p.id ? p.id : id,
      name: typeof p.name === 'string' && p.name ? p.name : 'Gracz',
      score: typeof p.score === 'number' && Number.isFinite(p.score) ? p.score : 0,
      joinedAt: normalizeTimestamp(p.joinedAt, now),
      lives: getPlayerLives(p),
      stats: normalizePlayerStats(p.stats),
    };
  }

  const rawOutcome = (raw.lastOutcome && typeof raw.lastOutcome === 'object'
    ? raw.lastOutcome
    : {}) as Partial<LastOutcome> & { timestamp?: unknown };

  const lastOutcome: LastOutcome = {
    type:
      rawOutcome.type === 'CORRECT' || rawOutcome.type === 'WRONG' || rawOutcome.type === 'NO_ONE'
        ? rawOutcome.type
        : null,
    playerId: typeof rawOutcome.playerId === 'string' ? rawOutcome.playerId : null,
    playerName: typeof rawOutcome.playerName === 'string' ? rawOutcome.playerName : null,
    delta: typeof rawOutcome.delta === 'number' ? rawOutcome.delta : 0,
    timestamp: normalizeTimestamp(rawOutcome.timestamp, now),
  };

  const activeCategories = Array.isArray(raw.activeCategories)
    ? (raw.activeCategories as unknown[]).filter(
        (id): id is CategoryId =>
          typeof id === 'string' &&
          id !== 'sylwester' &&
          /^[a-z0-9-]{2,48}$/.test(id),
      )
    : [...ALL_CATEGORY_IDS];

  const rawAwards = Array.isArray(raw.podiumAwards) ? raw.podiumAwards : [];
  const podiumAwards: PlayerAward[] = [];
  for (const item of rawAwards) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Partial<PlayerAward>;
    if (typeof a.playerId === 'string' && typeof a.title === 'string' && a.title.trim()) {
      podiumAwards.push({
        playerId: a.playerId,
        title: a.title.trim(),
        reason: typeof a.reason === 'string' ? a.reason.trim() : '',
      });
    }
  }

  return {
    code: typeof raw.code === 'string' ? raw.code.toUpperCase() : '',
    status: raw.status as RoomDoc['status'],
    gameMode: raw.gameMode === 'jeden_z_dziesieciu' ? 'jeden_z_dziesieciu' : 'va_banque',
    threeLives: raw.threeLives === true,
    questionMultiplier: raw.questionMultiplier === 2 ? 2 : 1,
    turnAssignedBy:
      raw.turnAssignedBy === 'self' || raw.turnAssignedBy === 'pass' ? raw.turnAssignedBy : 'draw',
    hostId: typeof raw.hostId === 'string' ? raw.hostId : null,
    hostName: typeof raw.hostName === 'string' ? raw.hostName : null,
    players,
    totalRounds:
      typeof raw.totalRounds === 'number' && Number.isFinite(raw.totalRounds) && raw.totalRounds >= 0
        ? raw.totalRounds
        : 20,
    currentRound: typeof raw.currentRound === 'number' ? raw.currentRound : 0,
    activeCategories,
    usedQuestionIds: Array.isArray(raw.usedQuestionIds) ? (raw.usedQuestionIds as string[]) : [],
    currentCategoryId: (raw.currentCategoryId as CategoryId | null) ?? null,
    currentQuestionId: typeof raw.currentQuestionId === 'string' ? raw.currentQuestionId : null,
    categoryPickerId: typeof raw.categoryPickerId === 'string' ? raw.categoryPickerId : null,
    activeBuzzerId: typeof raw.activeBuzzerId === 'string' ? raw.activeBuzzerId : null,
    blockedPlayerIds: Array.isArray(raw.blockedPlayerIds) ? (raw.blockedPlayerIds as string[]) : [],
    lastOutcome,
    wrongAnswerNonce: typeof raw.wrongAnswerNonce === 'number' ? raw.wrongAnswerNonce : 0,
    gameVersion: typeof raw.gameVersion === 'number' ? raw.gameVersion : 1,
    podiumAwards,
    podiumAwardsGameVersion:
      typeof raw.podiumAwardsGameVersion === 'number' ? raw.podiumAwardsGameVersion : 0,
    revision: typeof raw.revision === 'number' ? raw.revision : 0,
    closed: raw.closed === true,
    closedAt: normalizeOptionalTimestamp(raw.closedAt),
    buzzersOpenedAt: normalizeOptionalTimestamp(raw.buzzersOpenedAt),
    buzzedAt: normalizeOptionalTimestamp(raw.buzzedAt),
    createdAt: normalizeTimestamp(raw.createdAt, now),
    updatedAt: normalizeTimestamp(raw.updatedAt, now),
  };
}

function requireDb(): Firestore {
  if (!db) {
    throw createCodedError(
      'Brak konfiguracji Firebase (.env). Skonfiguruj zmienne środowiskowe VITE_FIREBASE_*.',
      'failed-precondition',
      true,
    );
  }
  return db;
}

function getRoomRef(code: string) {
  return doc(requireDb(), 'rooms', code.toUpperCase());
}

function getRoomSignature(room: RoomDoc): string {
  const playerScores = Object.entries(room.players)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, p]) => `${id}:${p.name}:${p.score}:${p.lives ?? DEFAULT_LIVES}`)
    .join(',');
  const awardsSig = (room.podiumAwards ?? [])
    .map((a) => `${a.playerId}:${a.title}`)
    .join(',');
  return [
    room.status,
    room.gameMode ?? 'va_banque',
    room.threeLives ? '1' : '0',
    room.questionMultiplier ?? 1,
    room.turnAssignedBy ?? 'draw',
    room.closed ? '1' : '0',
    room.revision ?? 0,
    room.updatedAt,
    room.buzzedAt ?? 0,
    room.activeBuzzerId ?? '',
    room.currentQuestionId ?? '',
    room.currentCategoryId ?? '',
    room.categoryPickerId ?? '',
    room.currentRound,
    room.totalRounds,
    room.hostId ?? '',
    room.hostName ?? '',
    room.wrongAnswerNonce,
    room.gameVersion,
    room.podiumAwardsGameVersion ?? 0,
    awardsSig,
    room.lastOutcome.type ?? '',
    room.lastOutcome.playerId ?? '',
    room.usedQuestionIds.length,
    room.blockedPlayerIds.join(','),
    room.activeCategories.join(','),
    playerScores,
  ].join('|');
}

function registerSyncer(code: string, handle: RoomSyncHandle): () => void {
  let set = activeRoomSyncers.get(code);
  if (!set) {
    set = new Set();
    activeRoomSyncers.set(code, set);
  }
  set.add(handle);
  return () => {
    const current = activeRoomSyncers.get(code);
    if (!current) return;
    current.delete(handle);
    if (current.size === 0) {
      activeRoomSyncers.delete(code);
    }
  };
}

async function trackWrite<T>(fn: () => Promise<T>): Promise<T> {
  activeWritesCount += 1;
  try {
    return await fn();
  } finally {
    activeWritesCount = Math.max(0, activeWritesCount - 1);
  }
}

const setDoc: typeof firestoreSetDoc = ((...args: Parameters<typeof firestoreSetDoc>) =>
  trackWrite(() => firestoreSetDoc(...args))) as typeof firestoreSetDoc;

const updateDoc: typeof firestoreUpdateDoc = ((...args: Parameters<typeof firestoreUpdateDoc>) =>
  trackWrite(() => firestoreUpdateDoc(...args))) as typeof firestoreUpdateDoc;

const runTransaction: typeof firestoreRunTransaction = ((
  ...args: Parameters<typeof firestoreRunTransaction>
) => trackWrite(() => firestoreRunTransaction(...args))) as typeof firestoreRunTransaction;

/**
 * Wymusza realne zamknięcie i ponowne otwarcie połączenia sieciowego Firestore
 * (samo unsub + onSnapshot często ponownie używa tego samego „martwego” strumienia WebChannel).
 */
async function resetFirestoreNetwork(
  firestore: Firestore,
  minGapMs = NETWORK_RESET_COOLDOWN_MS,
): Promise<void> {
  if (isBrowserOffline()) return;
  if (activeWritesCount > 0) return;
  const now = Date.now();
  if (minGapMs > 0 && now - lastNetworkResetAt < minGapMs) return;
  if (networkResetPromise) return networkResetPromise;

  lastNetworkResetAt = now;
  networkResetPromise = (async () => {
    try {
      await withTimeout(disableNetwork(firestore), 3_000, 'Timeout resetu połączenia (disable).');
    } catch (err) {
      console.error('[roomService] Błąd disableNetwork podczas resetu połączenia:', err);
    } finally {
      try {
        await withTimeout(enableNetwork(firestore), 4_000, 'Timeout resetu połączenia (enable).');
      } catch (err) {
        console.error('[roomService] Błąd enableNetwork podczas resetu połączenia:', err);
      }
      networkResetPromise = null;
    }
  })();

  return networkResetPromise;
}

function getWatchdogThresholdMs(
  status: RoomDoc['status'] | null,
  streamSuspect: boolean,
  appleWebKit: boolean,
): number | null {
  if (streamSuspect) {
    switch (status) {
      case 'CATEGORY_SELECT':
      case 'LOCKED':
      case 'REVEAL':
        return 2_000;
      case 'OPEN':
      case 'BUZZED':
        return 3_000;
      case 'LOBBY':
        return 8_000;
      case 'FINISHED':
      default:
        return null;
    }
  }

  switch (status) {
    case 'CATEGORY_SELECT':
    case 'LOCKED':
    case 'REVEAL':
      return appleWebKit ? 4_000 : 5_000;
    case 'OPEN':
    case 'BUZZED':
      return 8_000;
    case 'LOBBY':
      return 15_000;
    case 'FINISHED':
    default:
      return null;
  }
}

/**
 * Pobiera aktualny dokument pokoju bezpośrednio przez Firestore REST API (`fetch`).
 * Uwaga: `getDocFromServer()` w SDK Firestore JS przy aktywnym `onSnapshot` na ten sam
 * dokument zwraca `ListenerSetupAction.NoActionRequired` i oddaje STARY snapshot z pamięci
 * bez wysłania zapytania sieciowego, gdy WebKit/Safari po cichu zawiesi strumień WebChannel.
 * Bezpośredni prosty GET CORS (`credentials: 'omit'`, `cache: 'no-store'`, bez własnych nagłówków)
 * zawsze dociera na serwer bez preflightu OPTIONS i całkowicie omija kolejkę SDK.
 */
async function fetchRoomDirectFromServer(code: string): Promise<RoomDoc | null> {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized)) return null;

  if (firebaseRestConfig && typeof fetch === 'function') {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseRestConfig.projectId,
    )}/databases/(default)/documents/rooms/${normalized}?key=${encodeURIComponent(
      firebaseRestConfig.apiKey,
    )}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId =
      controller !== null ? setTimeout(() => controller.abort(), REST_FETCH_TIMEOUT_MS) : null;

    try {
      const res = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
        signal: controller?.signal,
      });
      syncServerTimeFromHeader(res.headers.get('date'));

      if (res.status === 404) {
        return null;
      }
      if (res.status === 403 || res.status === 401) {
        throw createCodedError(
          'Brak uprawnień do odczytu pokoju w bazie Firebase.',
          'permission-denied',
          true,
        );
      }
      if (res.status === 429) {
        throw createCodedError(
          'Przekroczono dzienny limit darmowego planu Firebase (Spark). Spróbuj ponownie później.',
          'resource-exhausted',
        );
      }
      if (!res.ok) {
        throw createCodedError(
          `Błąd odpowiedzi serwera Firebase (HTTP ${res.status}).`,
          res.status >= 500 ? 'unavailable' : 'unknown',
        );
      }

      const payload = (await res.json()) as FirestoreRestDocument;
      const decoded = decodeFirestoreRestDocument(payload);
      if (!decoded) return null;
      return normalizeRoomDoc(decoded);
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === 'AbortError') {
        throw createCodedError(
          'Przekroczono czas oczekiwania na odpowiedź serwera. Spróbuj ponownie.',
          'deadline-exceeded',
        );
      }
      if (err instanceof TypeError) {
        throw createCodedError(
          'Brak połączenia z serwerem Firebase. Sprawdź internet i spróbuj ponownie.',
          'unavailable',
        );
      }
      throw err;
    } finally {
      if (timerId !== null) clearTimeout(timerId);
    }
  }

  const snap = await withTimeout(getDocFromServer(getRoomRef(normalized)));
  return snap.exists() ? normalizeRoomDoc(snap.data()) : null;
}

export async function createRoom(options?: {
  activeCategories?: CategoryId[];
  usedQuestionIds?: string[];
}): Promise<string> {
  const firestore = requireDb();

  try {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const code = generateRoomCode();
      const ref = doc(firestore, 'rooms', code);
      const existing = await withRetry(() => fetchRoomDirectFromServer(code));
      if (!existing || isRoomExpired(existing, getEstimatedServerNow())) {
        const roomDoc = createInitialRoom(code, getEstimatedServerNow(), options);
        await withRetry(() =>
          withTimeout(
            setDoc(ref, {
              ...roomDoc,
              closedAt: null,
              buzzersOpenedAt: null,
              buzzedAt: null,
              lastOutcome: {
                ...roomDoc.lastOutcome,
                timestamp: serverTimestamp(),
              },
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          ),
        );
        return code;
      }
    }
  } catch (err) {
    console.error('[roomService] Błąd tworzenia pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się utworzyć pokoju. Spróbuj ponownie.');
  }

  throw new Error('Nie udało się wygenerować unikalnego kodu pokoju. Spróbuj ponownie.');
}

export async function checkRoomExists(code: string): Promise<boolean> {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized)) return false;

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const existing = await withRetry(() => fetchRoomDirectFromServer(normalized));
      if (existing) {
        return !isRoomExpired(existing, getEstimatedServerNow());
      }
      // Krótka powtórka eliminuje wyścig tuż po utworzeniu pokoju przez hosta
      if (attempt === 0) {
        await delay(350);
      }
    }
    return false;
  } catch (err) {
    console.error(`[roomService] Błąd sprawdzania pokoju ${normalized}:`, err);
    throw mapFirestoreError(err, 'Nie udało się sprawdzić kodu pokoju. Sprawdź połączenie.');
  }
}

export async function forceRefreshRoom(code: string): Promise<RoomDoc | null> {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized) || !db) return null;
  try {
    return await withRetry(() => fetchRoomDirectFromServer(normalized));
  } catch (err) {
    console.error(`[roomService] Błąd odświeżania pokoju ${normalized}:`, err);
    throw mapFirestoreError(err, 'Nie udało się odświeżyć stanu pokoju.');
  }
}

/**
 * Wymusza realny reset połączenia sieciowego, ponowne podpięcie aktywnych
 * nasłuchiwaczy onSnapshot dla pokoju oraz pobiera świeży stan z serwera
 * (z zachowaniem sesji gracza).
 */
export async function resyncRoom(code: string): Promise<RoomDoc | null> {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized) || !db) return null;
  const syncers = activeRoomSyncers.get(normalized);
  if (syncers && syncers.size > 0) {
    const results = await Promise.all(Array.from(syncers).map((h) => h.forceResync()));
    return results[0] ?? null;
  }
  return forceRefreshRoom(normalized);
}

/**
 * Ciche, ograniczone cooldownem sprawdzenie stanu pokoju (np. po dotknięciu
 * ekranu oczekiwania na telefonie). Nie wywołuje migotania statusu.
 */
export function nudgeRoomSync(code: string): void {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized) || !db) return;
  const syncers = activeRoomSyncers.get(normalized);
  if (!syncers) return;
  for (const handle of syncers) {
    handle.nudge();
  }
}

export async function closeRoom(code: string): Promise<void> {
  const ref = getRoomRef(code);
  try {
    await withRetry(() =>
      withTimeout(
        updateDoc(ref, {
          closed: true,
          closedAt: serverTimestamp(),
          hostId: null,
          hostName: null,
          revision: increment(1),
          updatedAt: serverTimestamp(),
        }),
      ),
    );
  } catch (err) {
    console.error('[roomService] Błąd zamykania pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się zamknąć pokoju.');
  }
}

export function subscribeToRoom(
  code: string,
  onData: (room: RoomDoc | null) => void,
  onStatusChange?: (status: ConnectionStatus) => void,
  onError?: (error: Error | null) => void,
): Unsubscribe {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized) || !db) {
    onData(null);
    return () => {};
  }

  const firestore = requireDb();
  const ref = getRoomRef(normalized);
  const appleWebKit = isAppleWebKit();
  let disposed = false;
  let hasDeliveredInitial = false;
  let verifiedMissingOnce = false;
  let fatalErrorActive = false;
  let healingStream = false;
  let streamSuspect = false;
  let lastStateSignature = '';
  let lastServerRevision = -1;
  let lastServerCreatedAt = 0;
  let lastServerEventAt = 0;
  let lastSnapshotServerAt = 0;
  let lastRoomStatus: RoomDoc['status'] | null = null;
  let lastStatus: ConnectionStatus = isBrowserOffline() ? 'offline' : 'syncing';
  let lastSyncAt = 0;
  let lastTickAt = Date.now();
  let hiddenSince: number | null =
    typeof document !== 'undefined' && document.visibilityState === 'hidden' ? Date.now() : null;
  let inFlightSync: Promise<RoomDoc | null> | null = null;
  let inFlightForce = false;
  let backoffAttempt = 0;
  let currentUnsub: Unsubscribe | null = null;
  let reconnectTimer: number | null = null;
  let initialLoadTimer: number | null = null;
  let missingRetryTimer: number | null = null;
  let watchdogTimer: number | null = null;

  const setStatus = (next: ConnectionStatus) => {
    if (disposed || lastStatus === next) return;
    lastStatus = next;
    onStatusChange?.(next);
  };

  onStatusChange?.(lastStatus);

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (initialLoadTimer !== null) {
      window.clearTimeout(initialLoadTimer);
      initialLoadTimer = null;
    }
    if (missingRetryTimer !== null) {
      window.clearTimeout(missingRetryTimer);
      missingRetryTimer = null;
    }
    if (watchdogTimer !== null) {
      window.clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const healZombieStream = async (minGapMs = NETWORK_RESET_COOLDOWN_MS) => {
    if (disposed || healingStream || isBrowserOffline() || fatalErrorActive) return;
    if (activeWritesCount > 0) return;
    healingStream = true;
    try {
      currentUnsub?.();
      currentUnsub = null;
      await resetFirestoreNetwork(firestore, minGapMs);
      if (!disposed) {
        attachListener();
      }
    } finally {
      healingStream = false;
    }
  };

  const deliverSnapshot = (data: RoomDoc | null, fromServer: boolean, fromPoll = false) => {
    if (disposed) return;

    const nowMs = Date.now();
    if (fromServer) {
      fatalErrorActive = false;
      backoffAttempt = 0;
      lastServerEventAt = nowMs;
      if (!fromPoll) {
        lastSnapshotServerAt = nowMs;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (initialLoadTimer !== null) {
        window.clearTimeout(initialLoadTimer);
        initialLoadTimer = null;
      }
      setStatus('live');
      onError?.(null);
    }

    if (data === null) {
      if (!fromServer) return;
      if (!hasDeliveredInitial && !verifiedMissingOnce) {
        verifiedMissingOnce = true;
        if (missingRetryTimer === null) {
          missingRetryTimer = window.setTimeout(() => {
            missingRetryTimer = null;
            void syncFromServer(true);
          }, 450);
        }
        return;
      }
      hasDeliveredInitial = true;
      lastStateSignature = 'NULL';
      lastRoomStatus = null;
      onData(null);
      return;
    }

    if (missingRetryTimer !== null) {
      window.clearTimeout(missingRetryTimer);
      missingRetryTimer = null;
    }

    // Nigdy nie cofaj UI do starszej rewizji tej samej instancji pokoju (np. spóźniony getDocFromServer)
    if (isStaleRoomSnapshot(data, lastServerRevision, lastServerCreatedAt)) {
      return;
    }

    const incomingRev = data.revision ?? 0;
    const sameRoomInstance =
      lastServerCreatedAt > 0 && Math.abs(data.createdAt - lastServerCreatedAt) < 60_000;
    const updateAgeMs = getEstimatedServerNow() - data.updatedAt;
    const pushedFreshByListener =
      !fromPoll &&
      fromServer &&
      sameRoomInstance &&
      lastServerRevision >= 0 &&
      incomingRev > lastServerRevision;
    const missedByListener =
      fromPoll &&
      fromServer &&
      hasDeliveredInitial &&
      sameRoomInstance &&
      lastServerRevision >= 0 &&
      incomingRev > lastServerRevision &&
      (updateAgeMs >= MISSED_UPDATE_MIN_AGE_MS || Math.abs(updateAgeMs) > 30_000) &&
      nowMs - lastSnapshotServerAt >= MISSED_UPDATE_MIN_AGE_MS;

    if (fromServer) {
      lastServerRevision = sameRoomInstance ? Math.max(lastServerRevision, incomingRev) : incomingRev;
      lastServerCreatedAt = data.createdAt;
    }
    lastRoomStatus = data.status;

    if (pushedFreshByListener && streamSuspect) {
      streamSuspect = false;
    }

    if (missedByListener) {
      streamSuspect = true;
      console.warn(
        `[roomService] Wykryto opóźniony/martwy strumień onSnapshot w pokoju ${normalized} (rev ${incomingRev}) — przełączam na szybką weryfikację REST i resetuję połączenie.`,
      );
      void healZombieStream();
    }

    const sig = getRoomSignature(data);
    if ((fromPoll || hasDeliveredInitial) && sig === lastStateSignature) {
      return;
    }

    hasDeliveredInitial = true;
    lastStateSignature = sig;
    onData(data);
  };

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer !== null || isBrowserOffline()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const waitMs = BACKOFF_STEPS_MS[Math.min(backoffAttempt, BACKOFF_STEPS_MS.length - 1)];
    backoffAttempt += 1;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      attachListener();
    }, waitMs);
  };

  const syncFromServer = (force = false): Promise<RoomDoc | null> => {
    if (disposed) return Promise.resolve(null);
    if (isBrowserOffline()) {
      setStatus('offline');
      const offlineErr = createCodedError(
        'Brak połączenia z internetem. Po odzyskaniu sieci pokój odświeży się automatycznie.',
        'unavailable',
      );
      if (!hasDeliveredInitial || force) {
        onError?.(offlineErr);
      }
      return force ? Promise.reject(offlineErr) : Promise.resolve(null);
    }

    const now = Date.now();
    const cooldownMs =
      backoffAttempt > 0
        ? BACKOFF_STEPS_MS[Math.min(backoffAttempt - 1, BACKOFF_STEPS_MS.length - 1)]
        : RESYNC_COOLDOWN_MS;
    if (!force && now - lastSyncAt < cooldownMs) {
      return inFlightSync ?? Promise.resolve(null);
    }
    if (inFlightSync && (!force || inFlightForce)) {
      return inFlightSync;
    }

    lastSyncAt = now;
    if (lastStatus !== 'live' || force) {
      setStatus('syncing');
    }

    inFlightForce = force;
    let task: Promise<RoomDoc | null> | null = null;
    task = (async () => {
      try {
        const freshDoc = await withRetry(() => fetchRoomDirectFromServer(normalized), force ? 1 : 0);
        if (disposed) return null;
        if (!freshDoc) {
          deliverSnapshot(null, true, true);
          return null;
        }
        deliverSnapshot(freshDoc, true, true);
        return freshDoc;
      } catch (err) {
        console.error(`[roomService] Błąd synchronizacji pokoju ${normalized}:`, err);
        const mapped = mapFirestoreError(err, 'Nie udało się połączyć z pokojem.');
        if (!disposed) {
          setStatus(isBrowserOffline() ? 'offline' : 'reconnecting');
          const code = getErrorCode(err);
          if (isFatalFirestoreCode(code)) {
            fatalErrorActive = true;
          }
          if (!hasDeliveredInitial || force || isFatalFirestoreCode(code)) {
            onError?.(mapped);
          }
          if (!isFatalFirestoreCode(code)) {
            scheduleReconnect();
          }
        }
        if (force) throw mapped;
        return null;
      } finally {
        if (inFlightSync === task) {
          inFlightSync = null;
          inFlightForce = false;
        }
      }
    })();

    inFlightSync = task;
    return task;
  };

  const attachListener = () => {
    if (disposed) return;
    currentUnsub?.();
    currentUnsub = null;

    if (isBrowserOffline()) {
      setStatus('offline');
      return;
    }

    currentUnsub = onSnapshot(
      ref,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (disposed) return;
        const fromServer = !snapshot.metadata.fromCache;
        const hasPendingWrites = snapshot.metadata.hasPendingWrites;

        if (!fromServer && !hasPendingWrites) {
          setStatus(isBrowserOffline() ? 'offline' : 'reconnecting');
        }

        if (!snapshot.exists()) {
          if (fromServer) {
            deliverSnapshot(null, true);
          }
          return;
        }

        deliverSnapshot(normalizeRoomDoc(snapshot.data()), fromServer);
      },
      (err) => {
        console.error(`[roomService] Błąd nasłuchiwania pokoju ${normalized}:`, err);
        if (disposed) return;
        const code = getErrorCode(err);
        if (isFatalFirestoreCode(code)) {
          fatalErrorActive = true;
        } else {
          streamSuspect = true;
        }
        const mapped = mapFirestoreError(err, 'Utracono połączenie na żywo z pokojem.');
        setStatus(isBrowserOffline() ? 'offline' : 'reconnecting');
        if (!hasDeliveredInitial || isFatalFirestoreCode(code)) {
          onError?.(mapped);
        }
        if (!isFatalFirestoreCode(code)) {
          scheduleReconnect();
        }
      },
    );
  };

  attachListener();

  // Zabezpieczenie przed wiecznym wiszeniem na ekranie "Łączenie..."
  initialLoadTimer = window.setTimeout(() => {
    initialLoadTimer = null;
    if (!disposed && !hasDeliveredInitial) {
      void syncFromServer(true).catch(() => {
        // Błąd został już zalogowany i przekazany do onError
      });
    }
  }, INITIAL_LOAD_TIMEOUT_MS);

  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenSince = Date.now();
      return;
    }
    const wasHiddenMs = hiddenSince !== null ? Date.now() - hiddenSince : 0;
    hiddenSince = null;
    lastTickAt = Date.now();
    if (isBrowserOffline()) {
      setStatus('offline');
      return;
    }
    if (wasHiddenMs >= 15_000) {
      backoffAttempt = 0;
      void healZombieStream();
      void syncFromServer(false);
      return;
    }
    if (wasHiddenMs >= 5_000 || lastStatus !== 'live') {
      backoffAttempt = 0;
      attachListener();
      void syncFromServer(false);
      return;
    }
    // Nawet bardzo krótkie zablokowanie/przełączenie na iOS Safari/PWA potrafi zawiesić strumień
    if (wasHiddenMs >= 250) {
      void syncFromServer(false);
    }
  };

  const handleFocus = () => {
    if (document.visibilityState !== 'visible' || isBrowserOffline()) return;
    lastTickAt = Date.now();
    if (lastStatus !== 'live' || Date.now() - lastServerEventAt >= RESYNC_COOLDOWN_MS) {
      void syncFromServer(false);
    }
  };

  const handleOnline = () => {
    backoffAttempt = 0;
    fatalErrorActive = false;
    void healZombieStream(0);
    void syncFromServer(true).catch(() => {
      // Błąd obsłużony w syncFromServer
    });
  };

  const handleOffline = () => {
    setStatus('offline');
    onError?.(
      createCodedError(
        'Brak połączenia z internetem. Sprawdź Wi-Fi lub dane komórkowe.',
        'unavailable',
      ),
    );
  };

  const handlePageShow = (event: PageTransitionEvent) => {
    lastTickAt = Date.now();
    if (event.persisted) {
      backoffAttempt = 0;
      void healZombieStream(0);
      void syncFromServer(false);
      return;
    }
    if (lastStatus !== 'live' || Date.now() - lastServerEventAt >= RESYNC_COOLDOWN_MS) {
      void syncFromServer(false);
    }
  };

  // Cichy, adaptacyjny watchdog chroniący przed „martwym” strumieniem na telefonach
  // przy jednoczesnej oszczędności limitu odczytów Spark (brak odczytów w FINISHED / w tle / przy świeżych zdarzeniach).
  watchdogTimer = window.setInterval(() => {
    const now = Date.now();
    const tickDrift = now - lastTickAt;
    lastTickAt = now;

    if (
      disposed ||
      fatalErrorActive ||
      isBrowserOffline() ||
      document.visibilityState !== 'visible' ||
      !hasDeliveredInitial
    ) {
      return;
    }

    if (tickDrift > SLEEP_DRIFT_THRESHOLD_MS) {
      void syncFromServer(false);
      return;
    }

    const thresholdMs = getWatchdogThresholdMs(lastRoomStatus, streamSuspect, appleWebKit);
    if (thresholdMs === null) return;

    if (now - lastServerEventAt >= thresholdMs) {
      void syncFromServer(false);
    }
  }, WATCHDOG_TICK_MS);

  window.addEventListener('focus', handleFocus);
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('pageshow', handlePageShow);
  document.addEventListener('visibilitychange', handleVisibility);

  const unregisterSyncer = registerSyncer(normalized, {
    forceResync: async () => {
      backoffAttempt = 0;
      fatalErrorActive = false;
      verifiedMissingOnce = false;
      // Uruchamiamy reset SDK równolegle z REST fetch, aby UI odświeżyło się od razu (~40 ms)
      void healZombieStream(0);
      return syncFromServer(true);
    },
    nudge: () => {
      if (!disposed && !isBrowserOffline() && document.visibilityState === 'visible') {
        backoffAttempt = 0;
        void syncFromServer(false);
      }
    },
  });

  return () => {
    disposed = true;
    clearTimers();
    unregisterSyncer();
    currentUnsub?.();
    currentUnsub = null;
    window.removeEventListener('focus', handleFocus);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    window.removeEventListener('pageshow', handlePageShow);
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}

export async function joinAsHost(
  code: string,
  sessionId: string,
  nick: string,
): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);
  const trimmedNick = nick.trim();
  if (!trimmedNick) throw createCodedError('Podaj swój nick.', 'invalid-argument', true);

  try {
    await withRetry(() =>
      withTimeout(
        runTransaction(firestore, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            throw createCodedError('Pokój o tym kodzie nie istnieje.', 'not-found', true);
          }

          const room = normalizeRoomDoc(snap.data());
          const now = getEstimatedServerNow();
          if (isRoomExpired(room, now)) {
            throw createCodedError('Pokój wygasł lub został zakończony.', 'failed-precondition', true);
          }
          if (room.hostId && room.hostId !== sessionId) {
            throw createCodedError(
              `Rola Prowadzącego jest już zajęta przez: ${room.hostName ?? 'innego gracza'}.`,
              'already-exists',
              true,
            );
          }

          const cleanedRoom = room.players[sessionId]
            ? removePlayerFromRoom(room, sessionId, Math.random, now)
            : room;

          tx.update(ref, {
            hostId: sessionId,
            hostName: trimmedNick,
            players: cleanedRoom.players,
            status: cleanedRoom.status,
            activeBuzzerId: cleanedRoom.activeBuzzerId,
            blockedPlayerIds: cleanedRoom.blockedPlayerIds,
            categoryPickerId: cleanedRoom.categoryPickerId,
            questionMultiplier: cleanedRoom.questionMultiplier ?? 1,
            turnAssignedBy: cleanedRoom.turnAssignedBy ?? 'draw',
            revision: increment(1),
            updatedAt: serverTimestamp(),
          });
        }),
      ),
    );
  } catch (err) {
    console.error('[roomService] Błąd dołączania jako Prowadzący:', err);
    throw mapFirestoreError(err, 'Nie udało się przejąć roli Prowadzącego.');
  }
}

export async function joinAsPlayer(
  code: string,
  sessionId: string,
  nick: string,
): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);
  const trimmedNick = nick.trim();
  if (!trimmedNick) throw createCodedError('Podaj swój nick.', 'invalid-argument', true);

  try {
    await withRetry(() =>
      withTimeout(
        runTransaction(firestore, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            throw createCodedError('Pokój o tym kodzie nie istnieje.', 'not-found', true);
          }

          const room = normalizeRoomDoc(snap.data());
          const now = getEstimatedServerNow();
          if (isRoomExpired(room, now)) {
            throw createCodedError('Pokój wygasł lub został zakończony.', 'failed-precondition', true);
          }
          const isReleasingHost = room.hostId === sessionId;
          const baseRoom = isReleasingHost
            ? releaseHostFromRoom(room, sessionId, now)
            : room;

          const existingPlayer = baseRoom.players[sessionId];
          if (!existingPlayer && Object.keys(baseRoom.players).length >= MAX_PLAYERS_PER_ROOM) {
            throw createCodedError(
              `Pokój jest pełny (maksymalnie ${MAX_PLAYERS_PER_ROOM} graczy).`,
              'failed-precondition',
              true,
            );
          }

          const updatedPlayers = {
            ...baseRoom.players,
            [sessionId]: {
              id: sessionId,
              name: trimmedNick,
              score: existingPlayer ? existingPlayer.score : 0,
              lives: existingPlayer ? getPlayerLives(existingPlayer) : DEFAULT_LIVES,
              stats: existingPlayer
                ? normalizePlayerStats(existingPlayer.stats)
                : createEmptyPlayerStats(),
              joinedAt: existingPlayer ? existingPlayer.joinedAt : serverTimestamp(),
            },
          };

          if (isReleasingHost && room.status !== 'LOBBY') {
            tx.update(ref, {
              ...buildLobbyResetFields(baseRoom),
              players: updatedPlayers,
              hostId: null,
              hostName: null,
            });
            return;
          }

          const nextHostId = isReleasingHost ? null : room.hostId;
          const nextHostName = isReleasingHost ? null : room.hostName;
          const nextCategoryPickerId =
            baseRoom.status === 'CATEGORY_SELECT' &&
            (!baseRoom.categoryPickerId || !baseRoom.players[baseRoom.categoryPickerId])
              ? sessionId
              : baseRoom.categoryPickerId;

          tx.update(ref, {
            players: updatedPlayers,
            hostId: nextHostId,
            hostName: nextHostName,
            categoryPickerId: nextCategoryPickerId,
            revision: increment(1),
            updatedAt: serverTimestamp(),
          });
        }),
      ),
    );
  } catch (err) {
    console.error('[roomService] Błąd dołączania jako Uczestnik:', err);
    throw mapFirestoreError(err, 'Nie udało się dołączyć do pokoju.');
  }
}

export async function removePlayerInRoom(code: string, playerId: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  try {
    await withRetry(() =>
      withTimeout(
        runTransaction(firestore, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) return;
          const room = normalizeRoomDoc(snap.data());
          if (!room.players[playerId]) return;

          const next = removePlayerFromRoom(room, playerId, Math.random, getEstimatedServerNow());
          tx.update(ref, {
            players: next.players,
            status: next.status,
            activeBuzzerId: next.activeBuzzerId,
            blockedPlayerIds: next.blockedPlayerIds,
            categoryPickerId: next.categoryPickerId,
            questionMultiplier: next.questionMultiplier ?? 1,
            turnAssignedBy: next.turnAssignedBy ?? 'draw',
            revision: increment(1),
            updatedAt: serverTimestamp(),
          });
        }),
      ),
    );
  } catch (err) {
    console.error('[roomService] Błąd usuwania gracza z pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się usunąć gracza z pokoju.');
  }
}

export async function leaveRoom(code: string, sessionId: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  try {
    await withTimeout(
      runTransaction(firestore, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = normalizeRoomDoc(snap.data());

        const hasPlayer = Boolean(room.players[sessionId]);
        const isHost = room.hostId === sessionId;
        if (!hasPlayer && !isHost) return;

        const now = getEstimatedServerNow();
        const afterHostRelease = isHost ? releaseHostFromRoom(room, sessionId, now) : room;
        const next = hasPlayer
          ? removePlayerFromRoom(afterHostRelease, sessionId, Math.random, now)
          : afterHostRelease;

        if (isHost && room.status !== 'LOBBY') {
          tx.update(ref, {
            ...buildLobbyResetFields(next),
            hostId: null,
            hostName: null,
          });
          return;
        }

        tx.update(ref, {
          players: next.players,
          status: next.status,
          activeBuzzerId: next.activeBuzzerId,
          blockedPlayerIds: next.blockedPlayerIds,
          categoryPickerId: next.categoryPickerId,
          questionMultiplier: next.questionMultiplier ?? 1,
          turnAssignedBy: next.turnAssignedBy ?? 'draw',
          hostId: isHost ? null : room.hostId,
          hostName: isHost ? null : room.hostName,
          revision: increment(1),
          updatedAt: serverTimestamp(),
        });
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd opuszczania pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się opuścić pokoju.');
  }
}

export async function releaseHostRole(code: string, sessionId: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  try {
    await withTimeout(
      runTransaction(firestore, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = normalizeRoomDoc(snap.data());
        if (room.hostId !== sessionId) return;

        const next = releaseHostFromRoom(room, sessionId, getEstimatedServerNow());
        if (room.status !== 'LOBBY') {
          tx.update(ref, {
            ...buildLobbyResetFields(next),
            hostId: null,
            hostName: null,
          });
          return;
        }

        tx.update(ref, {
          hostId: null,
          hostName: null,
          revision: increment(1),
          updatedAt: serverTimestamp(),
        });
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd zwalniania roli Prowadzącego:', err);
    throw mapFirestoreError(err, 'Nie udało się zwolnić roli Prowadzącego.');
  }
}

export async function updateLobbySettings(
  code: string,
  patch: {
    totalRounds?: number;
    activeCategories?: CategoryId[];
    gameMode?: GameMode;
    threeLives?: boolean;
  },
): Promise<void> {
  const ref = getRoomRef(code);
  try {
    await withRetry(() =>
      withTimeout(
        updateDoc(ref, {
          ...patch,
          revision: increment(1),
          updatedAt: serverTimestamp(),
        }),
      ),
    );
  } catch (err) {
    console.error('[roomService] Błąd zapisu ustawień lobby:', err);
    throw mapFirestoreError(err, 'Nie udało się zapisać ustawień pokoju.');
  }
}

export async function startGameInRoom(
  room: RoomDoc,
  allQuestions: Question[] = getCachedMergedQuestionBank().questions,
): Promise<void> {
  const next = startGame(room, allQuestions, Math.random, getEstimatedServerNow());
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: next.status,
        players: next.players,
        currentRound: next.currentRound,
        categoryPickerId: next.categoryPickerId,
        currentCategoryId: next.currentCategoryId,
        currentQuestionId: next.currentQuestionId,
        usedQuestionIds: next.usedQuestionIds,
        activeBuzzerId: next.activeBuzzerId,
        blockedPlayerIds: next.blockedPlayerIds,
        questionMultiplier: next.questionMultiplier ?? 1,
        turnAssignedBy: next.turnAssignedBy ?? 'draw',
        podiumAwards: [],
        podiumAwardsGameVersion: 0,
        buzzersOpenedAt: null,
        buzzedAt: null,
        lastOutcome: {
          ...next.lastOutcome,
          timestamp: serverTimestamp(),
        },
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd rozpoczynania gry:', err);
    throw mapFirestoreError(err, 'Nie udało się rozpocząć gry. Spróbuj ponownie.');
  }
}

export async function selectCategoryInRoom(
  room: RoomDoc,
  categoryId: CategoryId,
  allQuestions: Question[] = getCachedMergedQuestionBank().questions,
): Promise<void> {
  const next = selectCategory(room, categoryId, allQuestions, Math.random, getEstimatedServerNow());
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: next.status,
        currentCategoryId: next.currentCategoryId,
        currentQuestionId: next.currentQuestionId,
        usedQuestionIds: next.usedQuestionIds,
        activeBuzzerId: next.activeBuzzerId,
        blockedPlayerIds: next.blockedPlayerIds,
        buzzersOpenedAt: null,
        buzzedAt: null,
        lastOutcome: {
          ...next.lastOutcome,
          timestamp: serverTimestamp(),
        },
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd wyboru kategorii:', err);
    throw mapFirestoreError(err, 'Nie udało się wybrać kategorii. Spróbuj ponownie.');
  }
}

export async function selectRandomCategoryByHost(
  room: RoomDoc,
  allQuestions: Question[] = getCachedMergedQuestionBank().questions,
): Promise<void> {
  const categoryId = drawRandomAvailableCategory(
    room.activeCategories,
    room.usedQuestionIds,
    allQuestions,
    Math.random,
  );
  if (!categoryId) {
    throw new Error('Brak dostępnych pytań w aktywnych kategoriach.');
  }
  await selectCategoryInRoom(room, categoryId, allQuestions);
}

export async function selectTargetPlayerInRoom(
  room: RoomDoc,
  targetPlayerId: string,
  allQuestions: Question[] = getCachedMergedQuestionBank().questions,
): Promise<void> {
  const next = selectTargetPlayer(
    room,
    targetPlayerId,
    allQuestions,
    Math.random,
    getEstimatedServerNow(),
  );
  const targetStats = next.players[targetPlayerId]?.stats;
  const payload: Record<string, unknown> = {
    status: next.status,
    currentCategoryId: next.currentCategoryId,
    currentQuestionId: next.currentQuestionId,
    usedQuestionIds: next.usedQuestionIds,
    activeBuzzerId: next.activeBuzzerId,
    blockedPlayerIds: next.blockedPlayerIds,
    questionMultiplier: next.questionMultiplier ?? 1,
    turnAssignedBy: next.turnAssignedBy ?? 'draw',
    buzzersOpenedAt: null,
    buzzedAt: null,
    lastOutcome: {
      ...next.lastOutcome,
      timestamp: serverTimestamp(),
    },
    revision: increment(1),
    updatedAt: serverTimestamp(),
  };
  if (targetStats) {
    payload[`players.${targetPlayerId}.stats`] = targetStats;
  }
  try {
    await withTimeout(updateDoc(getRoomRef(room.code), payload));
  } catch (err) {
    console.error('[roomService] Błąd wskazywania gracza:', err);
    throw mapFirestoreError(err, 'Nie udało się wskazać gracza. Spróbuj ponownie.');
  }
}

export async function selectRandomTargetByHost(
  room: RoomDoc,
  allQuestions: Question[] = getCachedMergedQuestionBank().questions,
): Promise<void> {
  const excludeIds = room.categoryPickerId ? [room.categoryPickerId] : [];
  const targetId = pickRandomAlivePlayerId(room, excludeIds, Math.random);
  if (!targetId) {
    throw new Error('Brak aktywnych graczy do wylosowania.');
  }
  await selectTargetPlayerInRoom(room, targetId, allQuestions);
}

export async function skipQuestionInRoom(
  room: RoomDoc,
  allQuestions: Question[] = getCachedMergedQuestionBank().questions,
): Promise<void> {
  const next = skipCurrentQuestion(room, allQuestions, Math.random, getEstimatedServerNow());
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: next.status,
        currentCategoryId: next.currentCategoryId,
        currentQuestionId: next.currentQuestionId,
        usedQuestionIds: next.usedQuestionIds,
        activeBuzzerId: next.activeBuzzerId,
        blockedPlayerIds: next.blockedPlayerIds,
        buzzersOpenedAt: null,
        buzzedAt: null,
        lastOutcome: {
          ...next.lastOutcome,
          timestamp: serverTimestamp(),
        },
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd podmiany pytania:', err);
    throw mapFirestoreError(err, 'Nie udało się podmienić pytania. Spróbuj ponownie.');
  }
}

export async function excludeQuestionInRoom(code: string, questionId: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);
  try {
    await withTimeout(
      runTransaction(firestore, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = normalizeRoomDoc(snap.data());
        const nextUsed = mergeUniqueStrings(room.usedQuestionIds, [questionId]);
        if (nextUsed.length === room.usedQuestionIds.length) return;
        tx.update(ref, {
          usedQuestionIds: nextUsed,
          revision: increment(1),
          updatedAt: serverTimestamp(),
        });
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd wykluczania pytania w pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się wykluczyć pytania.');
  }
}

export async function clearUsedQuestionsInRoom(code: string): Promise<void> {
  const ref = getRoomRef(code);
  try {
    await withTimeout(
      updateDoc(ref, {
        usedQuestionIds: [],
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd czyszczenia zużytych pytań pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się zresetować puli pytań w pokoju.');
  }
}

export async function addActiveCategoryToRoom(
  code: string,
  categoryId: CategoryId,
): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);
  try {
    await withTimeout(
      runTransaction(firestore, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = normalizeRoomDoc(snap.data());
        if (room.activeCategories.includes(categoryId)) return;
        tx.update(ref, {
          activeCategories: [...room.activeCategories, categoryId],
          revision: increment(1),
          updatedAt: serverTimestamp(),
        });
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd dodawania kategorii do pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się aktywować nowej kategorii w pokoju.');
  }
}

export async function removeCategoryFromRoom(
  code: string,
  categoryId: CategoryId,
): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);
  try {
    await withTimeout(
      runTransaction(firestore, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = normalizeRoomDoc(snap.data());
        if (!room.activeCategories.includes(categoryId)) return;
        tx.update(ref, {
          activeCategories: room.activeCategories.filter((id) => id !== categoryId),
          revision: increment(1),
          updatedAt: serverTimestamp(),
        });
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd usuwania kategorii z pokoju:', err);
    throw mapFirestoreError(err, 'Nie udało się usunąć kategorii z pokoju.');
  }
}

export async function savePodiumAwardsInRoom(
  code: string,
  gameVersion: number,
  awards: PlayerAward[],
): Promise<void> {
  const ref = getRoomRef(code);
  try {
    await withTimeout(
      updateDoc(ref, {
        podiumAwards: awards,
        podiumAwardsGameVersion: gameVersion,
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd zapisu nagród na podium:', err);
  }
}

export async function unlockBuzzersInRoom(room: RoomDoc): Promise<void> {
  unlockBuzzers(room, getEstimatedServerNow());
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: 'OPEN',
        activeBuzzerId: null,
        blockedPlayerIds: [],
        buzzersOpenedAt: serverTimestamp(),
        buzzedAt: null,
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd odblokowywania buzzerów:', err);
    throw mapFirestoreError(err, 'Nie udało się odblokować buzzerów. Spróbuj ponownie.');
  }
}

export async function pressBuzzerInRoom(code: string, playerId: string): Promise<boolean> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  try {
    return await withTimeout(
      runTransaction(firestore, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return false;
        const room = normalizeRoomDoc(snap.data());

        if (
          room.closed ||
          isOneOfTenMode(room) ||
          room.status !== 'OPEN' ||
          room.activeBuzzerId !== null ||
          !room.players[playerId] ||
          room.blockedPlayerIds.includes(playerId)
        ) {
          return false;
        }

        const currentStats = normalizePlayerStats(room.players[playerId].stats);
        tx.update(ref, {
          status: 'BUZZED',
          activeBuzzerId: playerId,
          [`players.${playerId}.stats`]: {
            ...currentStats,
            buzzes: currentStats.buzzes + 1,
          },
          buzzedAt: serverTimestamp(),
          revision: increment(1),
          updatedAt: serverTimestamp(),
        });
        return true;
      }),
      BUZZ_TIMEOUT_MS,
      'Nie udało się wysłać zgłoszenia (przekroczono czas). Sprawdź połączenie.',
    );
  } catch (err) {
    console.error('[roomService] Błąd zgłoszenia buzzera:', err);
    nudgeRoomSync(code);
    throw mapFirestoreError(err, 'Nie udało się wysłać zgłoszenia buzzera.');
  }
}

export async function markCorrectInRoom(room: RoomDoc): Promise<void> {
  const next = markAnswerCorrect(room, getEstimatedServerNow());
  const winnerId = room.activeBuzzerId!;
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: next.status,
        categoryPickerId: next.categoryPickerId,
        [`players.${winnerId}.score`]: increment(next.lastOutcome.delta),
        [`players.${winnerId}.stats`]: normalizePlayerStats(next.players[winnerId]?.stats),
        lastOutcome: {
          ...next.lastOutcome,
          timestamp: serverTimestamp(),
        },
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd zatwierdzania poprawnej odpowiedzi:', err);
    throw mapFirestoreError(err, 'Nie udało się zapisać wyniku. Spróbuj ponownie.');
  }
}

export async function markWrongInRoom(room: RoomDoc): Promise<void> {
  const next = markAnswerWrong(room, getEstimatedServerNow());
  const playerId = room.activeBuzzerId!;
  const payload: Record<string, unknown> = {
    status: next.status,
    activeBuzzerId: next.activeBuzzerId,
    buzzedAt: null,
    blockedPlayerIds: next.blockedPlayerIds,
    [`players.${playerId}.stats`]: normalizePlayerStats(next.players[playerId]?.stats),
    wrongAnswerNonce: increment(1),
    lastOutcome: {
      ...next.lastOutcome,
      timestamp: serverTimestamp(),
    },
    revision: increment(1),
    updatedAt: serverTimestamp(),
  };
  if (next.lastOutcome.delta !== 0) {
    payload[`players.${playerId}.score`] = increment(next.lastOutcome.delta);
  }
  if (isOneOfTenMode(room) && room.threeLives) {
    payload[`players.${playerId}.lives`] = getPlayerLives(next.players[playerId]);
  }
  try {
    await withTimeout(updateDoc(getRoomRef(room.code), payload));
  } catch (err) {
    console.error('[roomService] Błąd zapisu złej odpowiedzi:', err);
    throw mapFirestoreError(err, 'Nie udało się zapisać wyniku. Spróbuj ponownie.');
  }
}

export async function revealNoWinnerInRoom(room: RoomDoc): Promise<void> {
  const next = revealNoWinner(room, Math.random, getEstimatedServerNow());
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: next.status,
        activeBuzzerId: next.activeBuzzerId,
        buzzedAt: null,
        categoryPickerId: next.categoryPickerId,
        lastOutcome: {
          ...next.lastOutcome,
          timestamp: serverTimestamp(),
        },
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd odsłaniania odpowiedzi:', err);
    throw mapFirestoreError(err, 'Nie udało się odsłonić odpowiedzi. Spróbuj ponownie.');
  }
}

export async function nextRoundInRoom(
  room: RoomDoc,
  allQuestions: Question[] = getCachedMergedQuestionBank().questions,
): Promise<void> {
  const next = advanceFromReveal(room, allQuestions, Math.random, getEstimatedServerNow());
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: next.status,
        currentRound: next.currentRound,
        categoryPickerId: next.categoryPickerId,
        currentCategoryId: next.currentCategoryId,
        currentQuestionId: next.currentQuestionId,
        usedQuestionIds: next.usedQuestionIds,
        activeBuzzerId: next.activeBuzzerId,
        blockedPlayerIds: next.blockedPlayerIds,
        questionMultiplier: next.questionMultiplier ?? 1,
        turnAssignedBy: next.turnAssignedBy ?? 'draw',
        buzzersOpenedAt: null,
        buzzedAt: null,
        lastOutcome: {
          ...next.lastOutcome,
          timestamp: serverTimestamp(),
        },
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd przejścia do kolejnej rundy:', err);
    throw mapFirestoreError(err, 'Nie udało się przejść do kolejnej rundy. Spróbuj ponownie.');
  }
}

export async function adjustScoreInRoom(
  room: RoomDoc,
  playerId: string,
  delta: number,
): Promise<void> {
  if (!room.players[playerId]) return;
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        [`players.${playerId}.score`]: increment(delta),
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd ręcznej korekty punktów:', err);
    throw mapFirestoreError(err, 'Nie udało się zmienić punktów.');
  }
}

export async function finishGameInRoom(room: RoomDoc): Promise<void> {
  const next = finishGameEarly(room, getEstimatedServerNow());
  try {
    await withTimeout(
      updateDoc(getRoomRef(room.code), {
        status: next.status,
        currentCategoryId: next.currentCategoryId,
        currentQuestionId: next.currentQuestionId,
        activeBuzzerId: next.activeBuzzerId,
        blockedPlayerIds: next.blockedPlayerIds,
        questionMultiplier: next.questionMultiplier ?? 1,
        buzzersOpenedAt: null,
        buzzedAt: null,
        revision: increment(1),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    console.error('[roomService] Błąd kończenia gry:', err);
    throw mapFirestoreError(err, 'Nie udało się zakończyć gry.');
  }
}

function buildLobbyResetFields(next: RoomDoc): Record<string, unknown> {
  return {
    status: next.status,
    players: next.players,
    currentRound: next.currentRound,
    usedQuestionIds: next.usedQuestionIds,
    currentCategoryId: next.currentCategoryId,
    currentQuestionId: next.currentQuestionId,
    categoryPickerId: next.categoryPickerId,
    activeBuzzerId: next.activeBuzzerId,
    blockedPlayerIds: next.blockedPlayerIds,
    questionMultiplier: next.questionMultiplier ?? 1,
    turnAssignedBy: next.turnAssignedBy ?? 'draw',
    podiumAwards: [],
    podiumAwardsGameVersion: 0,
    buzzersOpenedAt: null,
    buzzedAt: null,
    lastOutcome: {
      ...next.lastOutcome,
      timestamp: serverTimestamp(),
    },
    wrongAnswerNonce: next.wrongAnswerNonce,
    gameVersion: next.gameVersion,
    revision: increment(1),
    updatedAt: serverTimestamp(),
  };
}

export async function restartGameInRoom(
  room: RoomDoc,
  persistedUsedIds: string[] = [],
): Promise<void> {
  const preservedUsedIds = mergeUniqueStrings(room.usedQuestionIds, persistedUsedIds);
  const next = resetGameForReplay(room, getEstimatedServerNow(), preservedUsedIds);
  try {
    await withTimeout(updateDoc(getRoomRef(room.code), buildLobbyResetFields(next)));
  } catch (err) {
    console.error('[roomService] Błąd resetowania gry:', err);
    throw mapFirestoreError(err, 'Nie udało się zresetować gry. Spróbuj ponownie.');
  }
}
