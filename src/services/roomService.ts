import {
  doc,
  getDoc,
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
  markAnswerCorrect,
  markAnswerWrong,
  resetGameForReplay,
  revealNoWinner,
  selectCategory,
  startGame,
  triggerBuzzer,
  unlockBuzzers,
} from '../utils/gameLogic';

function requireDb(): Firestore {
  if (!db) {
    throw new Error('Brak konfiguracji Firebase (.env). Skonfiguruj zmienne środowiskowe VITE_FIREBASE_*.');
  }
  return db;
}

function getRoomRef(code: string) {
  return doc(requireDb(), 'rooms', code.toUpperCase());
}

export async function createRoom(): Promise<string> {
  const firestore = requireDb();

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateRoomCode();
    const ref = doc(firestore, 'rooms', code);
    const existing = await getDoc(ref);
    if (!existing.exists()) {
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
  const snap = await getDoc(getRoomRef(normalized));
  return snap.exists();
}

export function subscribeToRoom(
  code: string,
  onData: (room: RoomDoc | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized) || !db) {
    onData(null);
    return () => {};
  }

  return onSnapshot(
    getRoomRef(normalized),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      onData(snapshot.data() as RoomDoc);
    },
    (error) => {
      onError?.(error);
    },
  );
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
    if (room.hostId && room.hostId !== sessionId) {
      throw new Error(`Rola Prowadzącego jest już zajęta przez: ${room.hostName ?? 'innego gracza'}.`);
    }

    const updatedPlayers = { ...room.players };
    delete updatedPlayers[sessionId];

    tx.update(ref, {
      hostId: sessionId,
      hostName: trimmedNick,
      players: updatedPlayers,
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

    tx.update(ref, {
      players: updatedPlayers,
      hostId: nextHostId,
      hostName: nextHostName,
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
    updatedAt: Date.now(),
  });
}

export async function startGameInRoom(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = startGame(room, ALL_QUESTIONS, Math.random, Date.now());
    tx.set(ref, next);
  });
}

export async function selectCategoryInRoom(
  code: string,
  categoryId: CategoryId,
): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = selectCategory(room, categoryId, ALL_QUESTIONS, Math.random, Date.now());
    tx.set(ref, next);
  });
}

export async function selectRandomCategoryByHost(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const categoryId = drawRandomAvailableCategory(
      room.activeCategories,
      room.usedQuestionIds,
      ALL_QUESTIONS,
      Math.random,
    );
    if (!categoryId) {
      throw new Error('Brak dostępnych pytań w aktywnych kategoriach.');
    }
    const next = selectCategory(room, categoryId, ALL_QUESTIONS, Math.random, Date.now());
    tx.set(ref, next);
  });
}

export async function unlockBuzzersInRoom(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = unlockBuzzers(room, Date.now());
    tx.set(ref, next);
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

    const next = triggerBuzzer(room, playerId, Date.now());
    tx.set(ref, next);
    return true;
  });
}

export async function markCorrectInRoom(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = markAnswerCorrect(room, Date.now());
    tx.set(ref, next);
  });
}

export async function markWrongInRoom(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = markAnswerWrong(room, Date.now());
    tx.set(ref, next);
  });
}

export async function revealNoWinnerInRoom(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = revealNoWinner(room, Math.random, Date.now());
    tx.set(ref, next);
  });
}

export async function nextRoundInRoom(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = advanceFromReveal(room, ALL_QUESTIONS, Math.random, Date.now());
    tx.set(ref, next);
  });
}

export async function adjustScoreInRoom(
  code: string,
  playerId: string,
  delta: number,
): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const room = snap.data() as RoomDoc;
    const next = adjustPlayerScore(room, playerId, delta, Date.now());
    tx.set(ref, next);
  });
}

export async function restartGameInRoom(code: string): Promise<void> {
  const firestore = requireDb();
  const ref = getRoomRef(code);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pokój nie istnieje.');
    const room = snap.data() as RoomDoc;
    const next = resetGameForReplay(room, Date.now());
    tx.set(ref, next);
  });
}
