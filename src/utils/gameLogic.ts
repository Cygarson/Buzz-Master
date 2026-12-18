import { ALL_CATEGORY_IDS } from '../data/questionsLoader';
import type { CategoryId, Player, Question, RoomDoc } from '../types/game';

export const ROUND_OPTIONS = [5, 10, 20, 30, 50] as const;
export const DEFAULT_ROUNDS = 20;
export const POINTS_CORRECT = 1;
export const POINTS_WRONG = -1;
export const ROOM_INACTIVE_TTL_MS = 2 * 60 * 60 * 1000;

export function isRoomExpired(
  room: Pick<RoomDoc, 'closed' | 'updatedAt'> | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!room) return true;
  if (room.closed === true) return true;
  return now - room.updatedAt > ROOM_INACTIVE_TTL_MS;
}

/**
 * Zwraca true, gdy przychodzący snapshot należy do tej samej instancji pokoju,
 * ale ma starszą rewizję niż ostatni potwierdzony przez serwer stan.
 */
export function isStaleRoomSnapshot(
  incoming: Pick<RoomDoc, 'revision' | 'createdAt'>,
  lastServerRevision: number,
  lastServerCreatedAt: number,
): boolean {
  if (lastServerRevision < 0 || lastServerCreatedAt <= 0) return false;
  const sameRoomInstance = Math.abs(incoming.createdAt - lastServerCreatedAt) < 60_000;
  if (!sameRoomInstance) return false;
  const incomingRev = incoming.revision ?? 0;
  return incomingRev < lastServerRevision;
}

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface LobbyValidationResult {
  canStart: boolean;
  reason: string | null;
  availableQuestions: number;
}

export function generateRoomCode(rng: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    const idx = Math.floor(rng() * ROOM_CODE_CHARS.length);
    code += ROOM_CODE_CHARS[Math.min(idx, ROOM_CODE_CHARS.length - 1)];
  }
  return code;
}

export function createInitialRoom(code: string, now: number = Date.now()): RoomDoc {
  return {
    code: code.toUpperCase(),
    status: 'LOBBY',
    hostId: null,
    hostName: null,
    players: {},
    totalRounds: DEFAULT_ROUNDS,
    currentRound: 0,
    activeCategories: [...ALL_CATEGORY_IDS],
    usedQuestionIds: [],
    currentCategoryId: null,
    currentQuestionId: null,
    categoryPickerId: null,
    activeBuzzerId: null,
    blockedPlayerIds: [],
    lastOutcome: {
      type: null,
      playerId: null,
      playerName: null,
      delta: 0,
      timestamp: now,
    },
    wrongAnswerNonce: 0,
    gameVersion: 1,
    revision: 0,
    closed: false,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function countAvailableQuestions(
  activeCategories: CategoryId[],
  usedQuestionIds: string[],
  allQuestions: Question[],
): number {
  const activeSet = new Set(activeCategories);
  const usedSet = new Set(usedQuestionIds);
  let count = 0;
  for (const q of allQuestions) {
    if (activeSet.has(q.categoryId) && !usedSet.has(q.id)) {
      count += 1;
    }
  }
  return count;
}

export function getRemainingCountsByCategory(
  activeCategories: CategoryId[],
  usedQuestionIds: string[],
  allQuestions: Question[],
): Record<CategoryId, number> {
  const counts = Object.fromEntries(
    ALL_CATEGORY_IDS.map((id) => [id, 0]),
  ) as Record<CategoryId, number>;
  const activeSet = new Set(activeCategories);
  const usedSet = new Set(usedQuestionIds);

  for (const q of allQuestions) {
    if (activeSet.has(q.categoryId) && !usedSet.has(q.id)) {
      counts[q.categoryId] += 1;
    }
  }

  return counts;
}

export function getTotalCountsByCategory(allQuestions: Question[]): Record<CategoryId, number> {
  const counts = Object.fromEntries(
    ALL_CATEGORY_IDS.map((id) => [id, 0]),
  ) as Record<CategoryId, number>;

  for (const q of allQuestions) {
    counts[q.categoryId] = (counts[q.categoryId] ?? 0) + 1;
  }

  return counts;
}

export function validateLobbyStart(room: RoomDoc, allQuestions: Question[]): LobbyValidationResult {
  const hasHost = Boolean(room.hostId);
  const playerCount = Object.keys(room.players).length;
  const availableQuestions = countAvailableQuestions(
    room.activeCategories,
    room.usedQuestionIds,
    allQuestions,
  );

  if (!hasHost && playerCount === 0) {
    return {
      canStart: false,
      reason: 'Aby rozpocząć grę, potrzebny jest Prowadzący oraz co najmniej 1 uczestnik.',
      availableQuestions,
    };
  }

  if (!hasHost) {
    return {
      canStart: false,
      reason: 'Aby rozpocząć grę, do pokoju musi dołączyć Prowadzący.',
      availableQuestions,
    };
  }

  if (playerCount === 0) {
    return {
      canStart: false,
      reason: 'Do gry potrzebny jest co najmniej 1 uczestnik.',
      availableQuestions,
    };
  }

  if (room.activeCategories.length === 0) {
    return {
      canStart: false,
      reason: 'Wybierz co najmniej 1 aktywną kategorię pytań.',
      availableQuestions,
    };
  }

  if (availableQuestions < room.totalRounds) {
    return {
      canStart: false,
      reason: `Za mało pytań w wybranych kategoriach (${availableQuestions} dostępnych, wybrano ${room.totalRounds} rund).`,
      availableQuestions,
    };
  }

  return {
    canStart: true,
    reason: null,
    availableQuestions,
  };
}

export function pickRandomPlayerId(
  players: Record<string, Player>,
  excludeIds: string[] = [],
  rng: () => number = Math.random,
): string | null {
  const allIds = Object.keys(players).sort();
  if (allIds.length === 0) return null;

  const excludeSet = new Set(excludeIds);
  const eligible = allIds.filter((id) => !excludeSet.has(id));
  const pool = eligible.length > 0 ? eligible : allIds;

  const idx = Math.floor(rng() * pool.length);
  return pool[Math.min(idx, pool.length - 1)];
}

export function drawQuestionFromCategory(
  categoryId: CategoryId,
  usedQuestionIds: string[],
  allQuestions: Question[],
  rng: () => number = Math.random,
): Question {
  const usedSet = new Set(usedQuestionIds);
  const candidates = allQuestions.filter(
    (q) => q.categoryId === categoryId && !usedSet.has(q.id),
  );

  if (candidates.length === 0) {
    throw new Error(`Brak dostępnych pytań w kategorii "${categoryId}".`);
  }

  const idx = Math.floor(rng() * candidates.length);
  return candidates[Math.min(idx, candidates.length - 1)];
}

export function drawRandomAvailableCategory(
  activeCategories: CategoryId[],
  usedQuestionIds: string[],
  allQuestions: Question[],
  rng: () => number = Math.random,
): CategoryId | null {
  const remaining = getRemainingCountsByCategory(activeCategories, usedQuestionIds, allQuestions);
  const availableCats = activeCategories.filter((catId) => remaining[catId] > 0);
  if (availableCats.length === 0) return null;

  const idx = Math.floor(rng() * availableCats.length);
  return availableCats[Math.min(idx, availableCats.length - 1)];
}

export function startGame(
  room: RoomDoc,
  allQuestions: Question[],
  rng: () => number = Math.random,
  now: number = Date.now(),
): RoomDoc {
  if (room.status !== 'LOBBY') {
    throw new Error('Grę można rozpocząć tylko ze stanu LOBBY.');
  }

  const validation = validateLobbyStart(room, allQuestions);
  if (!validation.canStart) {
    throw new Error(validation.reason ?? 'Nie można rozpocząć gry.');
  }

  const pickerId = pickRandomPlayerId(room.players, [], rng);

  return {
    ...room,
    status: 'CATEGORY_SELECT',
    currentRound: 1,
    categoryPickerId: pickerId,
    currentCategoryId: null,
    currentQuestionId: null,
    activeBuzzerId: null,
    blockedPlayerIds: [],
    lastOutcome: {
      type: null,
      playerId: null,
      playerName: null,
      delta: 0,
      timestamp: now,
    },
    updatedAt: now,
  };
}

export function selectCategory(
  room: RoomDoc,
  categoryId: CategoryId,
  allQuestions: Question[],
  rng: () => number = Math.random,
  now: number = Date.now(),
): RoomDoc {
  if (room.status !== 'CATEGORY_SELECT') {
    throw new Error('Wybór kategorii jest możliwy tylko w stanie CATEGORY_SELECT.');
  }
  if (!room.activeCategories.includes(categoryId)) {
    throw new Error(`Kategoria "${categoryId}" nie jest aktywna w tym pokoju.`);
  }

  const question = drawQuestionFromCategory(
    categoryId,
    room.usedQuestionIds,
    allQuestions,
    rng,
  );

  return {
    ...room,
    status: 'LOCKED',
    currentCategoryId: categoryId,
    currentQuestionId: question.id,
    usedQuestionIds: [...room.usedQuestionIds, question.id],
    activeBuzzerId: null,
    blockedPlayerIds: [],
    lastOutcome: {
      type: null,
      playerId: null,
      playerName: null,
      delta: 0,
      timestamp: now,
    },
    updatedAt: now,
  };
}

export function unlockBuzzers(room: RoomDoc, now: number = Date.now()): RoomDoc {
  if (room.status !== 'LOCKED') {
    throw new Error('Buzzery można odblokować tylko ze stanu LOCKED.');
  }

  return {
    ...room,
    status: 'OPEN',
    activeBuzzerId: null,
    updatedAt: now,
  };
}

export function triggerBuzzer(
  room: RoomDoc,
  playerId: string,
  now: number = Date.now(),
): RoomDoc {
  if (room.status !== 'OPEN') {
    throw new Error('Buzzery nie są teraz otwarte.');
  }
  if (room.activeBuzzerId !== null) {
    throw new Error('Ktoś inny zgłosił się jako pierwszy.');
  }
  if (!room.players[playerId]) {
    throw new Error('Gracz nie znajduje się w pokoju.');
  }
  if (room.blockedPlayerIds.includes(playerId)) {
    throw new Error('Ten gracz jest zablokowany w bieżącym pytaniu.');
  }

  return {
    ...room,
    status: 'BUZZED',
    activeBuzzerId: playerId,
    updatedAt: now,
  };
}

export function markAnswerCorrect(room: RoomDoc, now: number = Date.now()): RoomDoc {
  if (room.status !== 'BUZZED' || !room.activeBuzzerId) {
    throw new Error('Brak aktywnego gracza odpowiadającego na pytanie.');
  }

  const winnerId = room.activeBuzzerId;
  const winner = room.players[winnerId];
  if (!winner) {
    throw new Error('Aktywny gracz nie istnieje w liście graczy.');
  }

  return {
    ...room,
    status: 'REVEAL',
    categoryPickerId: winnerId,
    players: {
      ...room.players,
      [winnerId]: {
        ...winner,
        score: winner.score + POINTS_CORRECT,
      },
    },
    lastOutcome: {
      type: 'CORRECT',
      playerId: winnerId,
      playerName: winner.name,
      delta: POINTS_CORRECT,
      timestamp: now,
    },
    updatedAt: now,
  };
}

export function markAnswerWrong(room: RoomDoc, now: number = Date.now()): RoomDoc {
  if (room.status !== 'BUZZED' || !room.activeBuzzerId) {
    throw new Error('Brak aktywnego gracza odpowiadającego na pytanie.');
  }

  const playerId = room.activeBuzzerId;
  const player = room.players[playerId];
  if (!player) {
    throw new Error('Aktywny gracz nie istnieje w liście graczy.');
  }

  const blockedPlayerIds = room.blockedPlayerIds.includes(playerId)
    ? room.blockedPlayerIds
    : [...room.blockedPlayerIds, playerId];

  return {
    ...room,
    status: 'OPEN',
    activeBuzzerId: null,
    blockedPlayerIds,
    wrongAnswerNonce: room.wrongAnswerNonce + 1,
    players: {
      ...room.players,
      [playerId]: {
        ...player,
        score: player.score + POINTS_WRONG,
      },
    },
    lastOutcome: {
      type: 'WRONG',
      playerId,
      playerName: player.name,
      delta: POINTS_WRONG,
      timestamp: now,
    },
    updatedAt: now,
  };
}

export function revealNoWinner(
  room: RoomDoc,
  rng: () => number = Math.random,
  now: number = Date.now(),
): RoomDoc {
  if (room.status !== 'LOCKED' && room.status !== 'OPEN' && room.status !== 'BUZZED') {
    throw new Error('Odsłonięcie odpowiedzi bez punktu jest możliwe tylko podczas pytania.');
  }

  const nextPickerId =
    room.categoryPickerId && room.players[room.categoryPickerId]
      ? room.categoryPickerId
      : pickRandomPlayerId(room.players, [], rng);

  return {
    ...room,
    status: 'REVEAL',
    activeBuzzerId: null,
    categoryPickerId: nextPickerId,
    lastOutcome: {
      type: 'NO_ONE',
      playerId: null,
      playerName: null,
      delta: 0,
      timestamp: now,
    },
    updatedAt: now,
  };
}

export function advanceFromReveal(
  room: RoomDoc,
  allQuestions: Question[],
  rng: () => number = Math.random,
  now: number = Date.now(),
): RoomDoc {
  if (room.status !== 'REVEAL') {
    throw new Error('Przejście do kolejnej rundy możliwe jest tylko ze stanu REVEAL.');
  }

  const availableAfterRound = countAvailableQuestions(
    room.activeCategories,
    room.usedQuestionIds,
    allQuestions,
  );

  if (room.currentRound >= room.totalRounds || availableAfterRound === 0) {
    return {
      ...room,
      status: 'FINISHED',
      currentCategoryId: null,
      currentQuestionId: null,
      activeBuzzerId: null,
      blockedPlayerIds: [],
      updatedAt: now,
    };
  }

  const validPickerId =
    room.categoryPickerId && room.players[room.categoryPickerId]
      ? room.categoryPickerId
      : pickRandomPlayerId(room.players, [], rng);

  return {
    ...room,
    status: 'CATEGORY_SELECT',
    currentRound: room.currentRound + 1,
    categoryPickerId: validPickerId,
    currentCategoryId: null,
    currentQuestionId: null,
    activeBuzzerId: null,
    blockedPlayerIds: [],
    lastOutcome: {
      type: null,
      playerId: null,
      playerName: null,
      delta: 0,
      timestamp: now,
    },
    updatedAt: now,
  };
}

export function adjustPlayerScore(
  room: RoomDoc,
  playerId: string,
  delta: number,
  now: number = Date.now(),
): RoomDoc {
  const player = room.players[playerId];
  if (!player) return room;

  return {
    ...room,
    players: {
      ...room.players,
      [playerId]: {
        ...player,
        score: player.score + delta,
      },
    },
    updatedAt: now,
  };
}

export function resetGameForReplay(room: RoomDoc, now: number = Date.now()): RoomDoc {
  const resetPlayers: Record<string, Player> = {};
  for (const [id, player] of Object.entries(room.players)) {
    resetPlayers[id] = {
      ...player,
      score: 0,
    };
  }

  return {
    ...room,
    status: 'LOBBY',
    players: resetPlayers,
    currentRound: 0,
    usedQuestionIds: [],
    currentCategoryId: null,
    currentQuestionId: null,
    categoryPickerId: null,
    activeBuzzerId: null,
    blockedPlayerIds: [],
    lastOutcome: {
      type: null,
      playerId: null,
      playerName: null,
      delta: 0,
      timestamp: now,
    },
    wrongAnswerNonce: 0,
    gameVersion: room.gameVersion + 1,
    updatedAt: now,
  };
}

export function getRankedPlayers(players: Record<string, Player>): Player[] {
  return Object.values(players).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
    return a.name.localeCompare(b.name, 'pl');
  });
}

export function areAllPlayersBlocked(room: RoomDoc): boolean {
  const playerIds = Object.keys(room.players);
  if (playerIds.length === 0) return false;
  const blockedSet = new Set(room.blockedPlayerIds);
  return playerIds.every((id) => blockedSet.has(id));
}

export function removePlayerFromRoom(
  room: RoomDoc,
  playerId: string,
  rng: () => number = Math.random,
  now: number = Date.now(),
): RoomDoc {
  if (!room.players[playerId]) return room;

  const nextPlayers = { ...room.players };
  delete nextPlayers[playerId];

  const nextBlockedPlayerIds = room.blockedPlayerIds.filter((id) => id !== playerId);
  const wasActiveBuzzer = room.status === 'BUZZED' && room.activeBuzzerId === playerId;
  const nextStatus = wasActiveBuzzer ? 'OPEN' : room.status;
  const nextActiveBuzzerId = wasActiveBuzzer ? null : room.activeBuzzerId;

  const nextCategoryPickerId =
    room.categoryPickerId === playerId
      ? pickRandomPlayerId(nextPlayers, [], rng)
      : room.categoryPickerId;

  return {
    ...room,
    status: nextStatus,
    players: nextPlayers,
    activeBuzzerId: nextActiveBuzzerId,
    blockedPlayerIds: nextBlockedPlayerIds,
    categoryPickerId: nextCategoryPickerId,
    updatedAt: now,
  };
}
