import {
  doc,
  getDocFromServer,
  increment,
  onSnapshot,
  runTransaction,
  setDoc,
  updateDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { ALL_QUESTIONS } from '../data/questionsLoader';
import { db } from '../lib/firebase';
import type { CategoryId, RoomDoc } from '../types/game';
import {
  adjustPlayerScore,
  advanceFromReveal,
  createInitialRoom,
  drawRandomAvailableCategory,
  generateRoomCode,
  isRoomExpired,
  markAnswerCorrect,
  markAnswerWrong,
  removePlayerFromRoom,
  resetGameForReplay,
  revealNoWinner,
  selectCategory,
  startGame,
  unlockBuzzers,
} from '../utils/gameLogic';

export type ConnectionStatus = 'live' | 'syncing' | 'reconnecting';

function requireDb(): Firestore {
  if (!db) {
    throw new Error('Brak konfiguracji Firebase (.env). Skonfiguruj zmienne środowiskowe VITE_FIREBASE_*.');
  }
  return db;
}

function getRoomRef(code: string) {
  return doc(requireDb(), 'rooms', code.toUpperCase());
}

function getRoomSignature(room: RoomDoc): string {
  const playerScores = Object.entries(room.players)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, p]) => `${id}:${p.name}:${p.score}`)
    .join(',');
  return [
    room.status,
    room.closed ? '1' : '0',
    room.updatedAt,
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
    room.blockedPlayerIds.join(','),
    room.activeCategories.join(','),
    playerScores,
  ].join('|');
}

export async function createRoom(): Promise<string> {
  const firestore = requireDb();

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateRoomCode();
    const ref = doc(firestore, 'rooms', code);
    const existing = await getDocFromServer(ref);
    if (!existing.exists() || isRoomExpired(existing.data() as RoomDoc)) {
      const roomDoc = createInitialRoom(code, Date.now());
      await setDoc(ref, roomDoc);
      return code;
    }
  }

  throw new Error('Nie udało się wygenerować unikalnego kodu pokoju. Spróbuj ponownie.');
}

export async function checkRoomExists(code: string): Promise<boolean> {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized)) return false;
  const snap = await getDocFromServer(getRoomRef(normalized));
  if (!snap.exists()) return false;
  return !isRoomExpired(snap.data() as RoomDoc);
}

export async function forceRefreshRoom(code: string): Promise<RoomDoc | null> {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized) || !db) return null;
  const snap = await getDocFromServer(getRoomRef(normalized));
  return snap.exists() ? (snap.data() as RoomDoc) : null;
}

export async function closeRoom(code: string): Promise<void> {
  const ref = getRoomRef(code);
  const now = Date.now();
  await updateDoc(ref, {
    closed: true,
    closedAt: now,
    hostId: null,
    hostName: null,
    revision: increment(1),
    updatedAt: now,
  });
}

export function subscribeToRoom(
  code: string,
  onData: (room: RoomDoc | null) => void,
  onStatusChange?: (status: ConnectionStatus) => void,
): Unsubscribe {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized) || !db) {
    onData(null);
    return () => {};
  }

  const ref = getRoomRef(normalized);
  let disposed = false;
  let lastStateSignature = '';
  let lastServerEventAt = 0;
  let hiddenSince: number | null =
    document.visibilityState === 'hidden' ? Date.now() : null;
  let inFlight = false;
  let currentUnsub: Unsubscribe | null = null;

  const deliverSnapshot = (data: RoomDoc | null, fromServer: boolean, fromPoll = false) => {
    if (disposed) return;

    if (data === null) {
      if (fromServer) {
        onStatusChange?.('live');
        onData(null);
      }
      return;
    }

    const sig = getRoomSignature(data);

    if (fromServer) {
      lastServerEventAt = Date.now();
      onStatusChange?.('live');
    }

    if (fromPoll && sig === lastStateSignature) {
      return;
    }

    lastStateSignature = sig;
    onData(data);
  };

  const syncFromServer = async () => {
    if (disposed || inFlight) return;
    inFlight = true;
    onStatusChange?.('syncing');
    try {
      const snap = await getDocFromServer(ref);
      if (!snap.exists()) {
        deliverSnapshot(null, true, true);
      } else {
        deliverSnapshot(snap.data() as RoomDoc, true, true);
      }
    } catch {
      if (!disposed) {
        onStatusChange?.('reconnecting');
      }
    } finally {
      inFlight = false;
    }
  };

  const attachListener = () => {
    if (disposed) return;
    currentUnsub?.();
    currentUnsub = onSnapshot(
      ref,
      (snapshot) => {
        const fromServer = !snapshot.metadata.fromCache;
        if (!snapshot.exists()) {
          if (fromServer) {
            deliverSnapshot(null, true);
          }
          return;
        }
        deliverSnapshot(snapshot.data() as RoomDoc, fromServer);
      },
      () => {
        if (!disposed) {
          onStatusChange?.('reconnecting');
        }
      },
    );
  };

  attachListener();

  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenSince = Date.now();
      return;
    }
    const wasHiddenMs = hiddenSince !== null ? Date.now() - hiddenSince : 0;
    hiddenSince = null;
    if (wasHiddenMs >= 15_000) {
      attachListener();
    }
    void syncFromServer();
  };

  const handleFocus = () => {
    if (document.visibilityState === 'visible') {
      void syncFromServer();
    }
  };

  const handleOnline = () => {
    attachListener();
    void syncFromServer();
  };

  const handlePageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      attachListener();
      void syncFromServer();
    }
  };

  window.addEventListener('focus', handleFocus);
  window.addEventListener('online', handleOnline);
  window.addEventListener('pageshow', handlePageShow);
  document.addEventListener('visibilitychange', handleVisibility);

  const stallCheckTimer = window.setInterval(() => {
    if (
      !disposed &&
      document.visibilityState === 'visible' &&
      Date.now() - lastServerEventAt >= 2500
    ) {
      void syncFromServer();
    }
  }, 3000);

  return () => {
    disposed = true;
    currentUnsub?.();
    window.removeEventListener('focus', handleFocus);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('pageshow', handlePageShow);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.clearInterval(stallCheckTimer);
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
  if (!trimmedNick) throw new Error('Podaj swój nick.');

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) {
      throw new Error('Pokój o tym kodzie nie istnieje.');
    }

    const room = snap.data() as RoomDoc;
    if (isRoomExpired(room)) {
      throw new Error('Pokój wygasł lub został zakończony.');
    }
    if (room.hostId && room.hostId !== sessionId) {
      throw new Error(`Rola Prowadzącego jest już zajęta przez: ${room.hostName ?? 'innego gracza'}.`);
    }

    const cleanedRoom = room.players[sessionId]
      ? removePlayerFromRoom(room, sessionId, Math.random, Date.now())
      : room;

    tx.update(ref, {
      hostId: sessionId,
      hostName: trimmedNick,
      players: cleanedRoom.players,
      status: cleanedRoom.status,
      activeBuzzerId: cleanedRoom.activeBuzzerId,
      blockedPlayerIds: cleanedRoom.blockedPlayerIds,
      categoryPickerId: cleanedRoom.categoryPickerId,
      revision: increment(1),
      updatedAt: Date.now(),
    });
  });
}

export async function joinAsPlayer(
  code: string,
  sessionId: string,
  nick: string,
): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);
  const trimmedNick = nick.trim();
  if (!trimmedNick) throw new Error('Podaj swój nick.');

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) {
      throw new Error('Pokój o tym kodzie nie istnieje.');
    }

    const room = snap.data() as RoomDoc;
    if (isRoomExpired(room)) {
      throw new Error('Pokój wygasł lub został zakończony.');
    }
    const now = Date.now();
    const existingPlayer = room.players[sessionId];

    const updatedPlayers = {
      ...room.players,
      [sessionId]: {
        id: sessionId,
        name: trimmedNick,
        score: existingPlayer ? existingPlayer.score : 0,
        joinedAt: existingPlayer ? existingPlayer.joinedAt : now,
      },
    };

    const nextHostId = room.hostId === sessionId ? null : room.hostId;
    const nextHostName = room.hostId === sessionId ? null : room.hostName;
    const nextCategoryPickerId =
      room.status === 'CATEGORY_SELECT' &&
      (!room.categoryPickerId || !room.players[room.categoryPickerId])
        ? sessionId
        : room.categoryPickerId;

    tx.update(ref, {
      players: updatedPlayers,
      hostId: nextHostId,
      hostName: nextHostName,
      categoryPickerId: nextCategoryPickerId,
      revision: increment(1),
      updatedAt: now,
    });
  });
}

export async function removePlayerInRoom(code: string, playerId: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const room = snap.data() as RoomDoc;
    if (!room.players[playerId]) return;

    const next = removePlayerFromRoom(room, playerId, Math.random, Date.now());
    tx.update(ref, {
      players: next.players,
      status: next.status,
      activeBuzzerId: next.activeBuzzerId,
      blockedPlayerIds: next.blockedPlayerIds,
      categoryPickerId: next.categoryPickerId,
      revision: increment(1),
      updatedAt: next.updatedAt,
    });
  });
}

export async function leaveRoom(code: string, sessionId: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const room = snap.data() as RoomDoc;

    const hasPlayer = Boolean(room.players[sessionId]);
    const isHost = room.hostId === sessionId;
    if (!hasPlayer && !isHost) return;

    const now = Date.now();
    const next = hasPlayer
      ? removePlayerFromRoom(room, sessionId, Math.random, now)
      : room;

    tx.update(ref, {
      players: next.players,
      status: next.status,
      activeBuzzerId: next.activeBuzzerId,
      blockedPlayerIds: next.blockedPlayerIds,
      categoryPickerId: next.categoryPickerId,
      hostId: isHost ? null : room.hostId,
      hostName: isHost ? null : room.hostName,
      revision: increment(1),
      updatedAt: now,
    });
  });
}

export async function releaseHostRole(code: string, sessionId: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const room = snap.data() as RoomDoc;
    if (room.hostId === sessionId) {
      tx.update(ref, {
        hostId: null,
        hostName: null,
        revision: increment(1),
        updatedAt: Date.now(),
      });
    }
  });
}

export async function updateLobbySettings(
  code: string,
  patch: { totalRounds?: number; activeCategories?: CategoryId[] },
): Promise<void> {
  const ref = getRoomRef(code);
  await updateDoc(ref, {
    ...patch,
    revision: increment(1),
    updatedAt: Date.now(),
  });
}

export async function startGameInRoom(room: RoomDoc): Promise<void> {
  const next = startGame(room, ALL_QUESTIONS, Math.random, Date.now());
  await updateDoc(getRoomRef(room.code), {
    status: next.status,
    currentRound: next.currentRound,
    categoryPickerId: next.categoryPickerId,
    currentCategoryId: next.currentCategoryId,
    currentQuestionId: next.currentQuestionId,
    activeBuzzerId: next.activeBuzzerId,
    blockedPlayerIds: next.blockedPlayerIds,
    lastOutcome: next.lastOutcome,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function selectCategoryInRoom(
  room: RoomDoc,
  categoryId: CategoryId,
): Promise<void> {
  const next = selectCategory(room, categoryId, ALL_QUESTIONS, Math.random, Date.now());
  await updateDoc(getRoomRef(room.code), {
    status: next.status,
    currentCategoryId: next.currentCategoryId,
    currentQuestionId: next.currentQuestionId,
    usedQuestionIds: next.usedQuestionIds,
    activeBuzzerId: next.activeBuzzerId,
    blockedPlayerIds: next.blockedPlayerIds,
    lastOutcome: next.lastOutcome,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function selectRandomCategoryByHost(room: RoomDoc): Promise<void> {
  const categoryId = drawRandomAvailableCategory(
    room.activeCategories,
    room.usedQuestionIds,
    ALL_QUESTIONS,
    Math.random,
  );
  if (!categoryId) {
    throw new Error('Brak dostępnych pytań w aktywnych kategoriach.');
  }
  await selectCategoryInRoom(room, categoryId);
}

export async function unlockBuzzersInRoom(room: RoomDoc): Promise<void> {
  const next = unlockBuzzers(room, Date.now());
  await updateDoc(getRoomRef(room.code), {
    status: 'OPEN',
    activeBuzzerId: null,
    blockedPlayerIds: [],
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function pressBuzzerInRoom(code: string, playerId: string): Promise<boolean> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  return runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return false;
    const room = snap.data() as RoomDoc;

    if (
      room.status !== 'OPEN' ||
      room.activeBuzzerId !== null ||
      !room.players[playerId] ||
      room.blockedPlayerIds.includes(playerId)
    ) {
      return false;
    }

    tx.update(ref, {
      status: 'BUZZED',
      activeBuzzerId: playerId,
      revision: increment(1),
      updatedAt: Date.now(),
    });
    return true;
  });
}

export async function markCorrectInRoom(room: RoomDoc): Promise<void> {
  const next = markAnswerCorrect(room, Date.now());
  const winnerId = room.activeBuzzerId!;
  await updateDoc(getRoomRef(room.code), {
    status: next.status,
    categoryPickerId: next.categoryPickerId,
    [`players.${winnerId}.score`]: next.players[winnerId].score,
    lastOutcome: next.lastOutcome,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function markWrongInRoom(room: RoomDoc): Promise<void> {
  const next = markAnswerWrong(room, Date.now());
  const playerId = room.activeBuzzerId!;
  await updateDoc(getRoomRef(room.code), {
    status: next.status,
    activeBuzzerId: next.activeBuzzerId,
    blockedPlayerIds: next.blockedPlayerIds,
    wrongAnswerNonce: next.wrongAnswerNonce,
    [`players.${playerId}.score`]: next.players[playerId].score,
    lastOutcome: next.lastOutcome,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function revealNoWinnerInRoom(room: RoomDoc): Promise<void> {
  const next = revealNoWinner(room, Math.random, Date.now());
  await updateDoc(getRoomRef(room.code), {
    status: next.status,
    activeBuzzerId: next.activeBuzzerId,
    categoryPickerId: next.categoryPickerId,
    lastOutcome: next.lastOutcome,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function nextRoundInRoom(room: RoomDoc): Promise<void> {
  const next = advanceFromReveal(room, ALL_QUESTIONS, Math.random, Date.now());
  await updateDoc(getRoomRef(room.code), {
    status: next.status,
    currentRound: next.currentRound,
    categoryPickerId: next.categoryPickerId,
    currentCategoryId: next.currentCategoryId,
    currentQuestionId: next.currentQuestionId,
    activeBuzzerId: next.activeBuzzerId,
    blockedPlayerIds: next.blockedPlayerIds,
    lastOutcome: next.lastOutcome,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function adjustScoreInRoom(
  room: RoomDoc,
  playerId: string,
  delta: number,
): Promise<void> {
  const next = adjustPlayerScore(room, playerId, delta, Date.now());
  if (!next.players[playerId]) return;
  await updateDoc(getRoomRef(room.code), {
    [`players.${playerId}.score`]: next.players[playerId].score,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}

export async function restartGameInRoom(room: RoomDoc): Promise<void> {
  const next = resetGameForReplay(room, Date.now());
  await updateDoc(getRoomRef(room.code), {
    status: next.status,
    players: next.players,
    currentRound: next.currentRound,
    usedQuestionIds: next.usedQuestionIds,
    currentCategoryId: next.currentCategoryId,
    currentQuestionId: next.currentQuestionId,
    categoryPickerId: next.categoryPickerId,
    activeBuzzerId: next.activeBuzzerId,
    blockedPlayerIds: next.blockedPlayerIds,
    lastOutcome: next.lastOutcome,
    wrongAnswerNonce: next.wrongAnswerNonce,
    gameVersion: next.gameVersion,
    revision: increment(1),
    updatedAt: next.updatedAt,
  });
}
