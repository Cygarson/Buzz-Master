import { ALL_CATEGORY_IDS } from '../data/questionsLoader';
import type {
  CategoryId,
  GameMode,
  Player,
  PlayerMatchStats,
  Question,
  RoomDoc,
} from '../types/game';

export const UNLIMITED_ROUNDS = 0;
export const ROUND_OPTIONS = [5, 10, 20, 30, 50, UNLIMITED_ROUNDS] as const;
export const DEFAULT_ROUNDS = 20;
export const POINTS_CORRECT = 1;
export const POINTS_WRONG = -1;
export const POINTS_1Z10_WRONG = 0;
export const DEFAULT_LIVES = 3;
export const ROOM_INACTIVE_TTL_MS = 2 * 60 * 60 * 1000;

export function isUnlimitedRounds(totalRounds: number): boolean {
  return totalRounds === UNLIMITED_ROUNDS;
}

export function createEmptyPlayerStats(): PlayerMatchStats {
  return {
    correct: 0,
    wrong: 0,
    currentStreak: 0,
    bestStreak: 0,
    buzzes: 0,
    selfPicks: 0,
    selfPickHits: 0,
    selfPickMisses: 0,
    lastChanceSaves: 0,
  };
}

export function normalizePlayerStats(raw?: Partial<PlayerMatchStats> | null): PlayerMatchStats {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);
  return {
    correct: num(raw?.correct),
    wrong: num(raw?.wrong),
    currentStreak: num(raw?.currentStreak),
    bestStreak: num(raw?.bestStreak),
    buzzes: num(raw?.buzzes),
    selfPicks: num(raw?.selfPicks),
    selfPickHits: num(raw?.selfPickHits),
    selfPickMisses: num(raw?.selfPickMisses),
    lastChanceSaves: num(raw?.lastChanceSaves),
  };
}

export function getRoomGameMode(room: Pick<RoomDoc, 'gameMode'>): GameMode {
  return room.gameMode === 'jeden_z_dziesieciu' ? 'jeden_z_dziesieciu' : 'va_banque';
}

export function isOneOfTenMode(room: Pick<RoomDoc, 'gameMode'>): boolean {
  return getRoomGameMode(room) === 'jeden_z_dziesieciu';
}

export function getPlayerLives(player: Pick<Player, 'lives'>): number {
  return typeof player.lives === 'number' && Number.isFinite(player.lives)
    ? Math.max(0, Math.floor(player.lives))
    : DEFAULT_LIVES;
}

export function isPlayerEliminated(
  player: Pick<Player, 'lives'>,
  room: Pick<RoomDoc, 'gameMode' | 'threeLives'>,
): boolean {
  return isOneOfTenMode(room) && Boolean(room.threeLives) && getPlayerLives(player) <= 0;
}

export function getAlivePlayers(
  room: Pick<RoomDoc, 'players' | 'gameMode' | 'threeLives'>,
): Player[] {
  const all = Object.values(room.players);
  if (!isOneOfTenMode(room) || !room.threeLives) return all;
  return all.filter((p) => getPlayerLives(p) > 0);
}

export function pickRandomAlivePlayerId(
  room: Pick<RoomDoc, 'players' | 'gameMode' | 'threeLives'>,
  excludeIds: string[] = [],
  rng: () => number = Math.random,
): string | null {
  const aliveIds = getAlivePlayers(room)
    .map((p) => p.id)
    .sort();
  if (aliveIds.length === 0) return null;

  const excludeSet = new Set(excludeIds);
  const eligible = aliveIds.filter((id) => !excludeSet.has(id));
  const pool = eligible.length > 0 ? eligible : aliveIds;

  const idx = Math.floor(rng() * pool.length);
  return pool[Math.min(idx, pool.length - 1)];
}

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

export function createInitialRoom(
  code: string,
  now: number = Date.now(),
  options?: {
    activeCategories?: CategoryId[];
    usedQuestionIds?: string[];
  },
): RoomDoc {
  return {
    code: code.toUpperCase(),
    status: 'LOBBY',
    gameMode: 'va_banque',
    threeLives: false,
    questionMultiplier: 1,
    turnAssignedBy: 'draw',
    hostId: null,
    hostName: null,
    players: {},
    totalRounds: DEFAULT_ROUNDS,
    currentRound: 0,
    activeCategories: options?.activeCategories
      ? [...options.activeCategories]
      : [...ALL_CATEGORY_IDS],
    usedQuestionIds: options?.usedQuestionIds ? [...options.usedQuestionIds] : [],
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
    podiumAwards: [],
    podiumAwardsGameVersion: 0,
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
  const counts: Record<CategoryId, number> = Object.fromEntries(
    ALL_CATEGORY_IDS.map((id) => [id, 0]),
  );
  for (const catId of activeCategories) {
    if (!(catId in counts)) counts[catId] = 0;
  }
  const activeSet = new Set(activeCategories);
  const usedSet = new Set(usedQuestionIds);

  for (const q of allQuestions) {
    if (activeSet.has(q.categoryId) && !usedSet.has(q.id)) {
      counts[q.categoryId] = (counts[q.categoryId] ?? 0) + 1;
    }
  }

  return counts;
}

export function getTotalCountsByCategory(allQuestions: Question[]): Record<CategoryId, number> {
  const counts: Record<CategoryId, number> = Object.fromEntries(
    ALL_CATEGORY_IDS.map((id) => [id, 0]),
  );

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

  if (isUnlimitedRounds(room.totalRounds)) {
    if (availableQuestions < 1) {
      return {
        canStart: false,
        reason: 'Brak dostępnych nieużytych pytań w wybranych kategoriach.',
        availableQuestions,
      };
    }
  } else if (availableQuestions < room.totalRounds) {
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

function drawRandomQuestion(
  activeCategories: CategoryId[],
  usedQuestionIds: string[],
  allQuestions: Question[],
  rng: () => number = Math.random,
): { categoryId: CategoryId; question: Question } | null {
  const categoryId = drawRandomAvailableCategory(
    activeCategories,
    usedQuestionIds,
    allQuestions,
    rng,
  );
  if (!categoryId) return null;
  const question = drawQuestionFromCategory(categoryId, usedQuestionIds, allQuestions, rng);
  return { categoryId, question };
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

  const emptyOutcome = {
    type: null,
    playerId: null,
    playerName: null,
    delta: 0,
    timestamp: now,
  } as const;

  const resetPlayers: Record<string, Player> = {};
  for (const [id, player] of Object.entries(room.players)) {
    resetPlayers[id] = {
      ...player,
      lives: DEFAULT_LIVES,
      stats: createEmptyPlayerStats(),
    };
  }

  if (isOneOfTenMode(room)) {
    const firstPlayerId = pickRandomPlayerId(resetPlayers, [], rng);
    const drawn = drawRandomQuestion(room.activeCategories, room.usedQuestionIds, allQuestions, rng);
    if (!firstPlayerId || !drawn) {
      throw new Error('Nie można rozpocząć gry — brak dostępnych pytań lub graczy.');
    }

    return {
      ...room,
      status: 'BUZZED',
      players: resetPlayers,
      currentRound: 1,
      categoryPickerId: firstPlayerId,
      currentCategoryId: drawn.categoryId,
      currentQuestionId: drawn.question.id,
      usedQuestionIds: [...room.usedQuestionIds, drawn.question.id],
      activeBuzzerId: firstPlayerId,
      blockedPlayerIds: [],
      questionMultiplier: 1,
      turnAssignedBy: 'draw',
      podiumAwards: [],
      podiumAwardsGameVersion: 0,
      lastOutcome: { ...emptyOutcome },
      updatedAt: now,
    };
  }

  const pickerId = pickRandomPlayerId(resetPlayers, [], rng);

  return {
    ...room,
    status: 'CATEGORY_SELECT',
    players: resetPlayers,
    currentRound: 1,
    categoryPickerId: pickerId,
    currentCategoryId: null,
    currentQuestionId: null,
    activeBuzzerId: null,
    blockedPlayerIds: [],
    questionMultiplier: 1,
    turnAssignedBy: 'draw',
    podiumAwards: [],
    podiumAwardsGameVersion: 0,
    lastOutcome: { ...emptyOutcome },
    updatedAt: now,
  };
}

export function selectTargetPlayer(
  room: RoomDoc,
  targetPlayerId: string,
  allQuestions: Question[],
  rng: () => number = Math.random,
  now: number = Date.now(),
): RoomDoc {
  if (!isOneOfTenMode(room)) {
    throw new Error('Wybór kolejnego gracza dotyczy tylko trybu 1 z 10.');
  }
  if (room.status !== 'CATEGORY_SELECT') {
    throw new Error('Wskazanie gracza jest możliwe tylko w trakcie wyboru.');
  }
  const target = room.players[targetPlayerId];
  if (!target || isPlayerEliminated(target, room)) {
    throw new Error('Wybrany gracz nie może teraz odpowiadać.');
  }

  const drawn = drawRandomQuestion(room.activeCategories, room.usedQuestionIds, allQuestions, rng);
  if (!drawn) {
    return {
      ...room,
      status: 'FINISHED',
      currentCategoryId: null,
      currentQuestionId: null,
      activeBuzzerId: null,
      blockedPlayerIds: [],
      questionMultiplier: 1,
      updatedAt: now,
    };
  }

  const isSelf = targetPlayerId === room.categoryPickerId;
  const targetStats = normalizePlayerStats(target.stats);
  const nextPlayers = isSelf
    ? {
        ...room.players,
        [targetPlayerId]: {
          ...target,
          stats: {
            ...targetStats,
            selfPicks: targetStats.selfPicks + 1,
          },
        },
      }
    : room.players;

  return {
    ...room,
    status: 'BUZZED',
    players: nextPlayers,
    currentCategoryId: drawn.categoryId,
    currentQuestionId: drawn.question.id,
    usedQuestionIds: [...room.usedQuestionIds, drawn.question.id],
    activeBuzzerId: targetPlayerId,
    blockedPlayerIds: [],
    questionMultiplier: isSelf ? 2 : 1,
    turnAssignedBy: isSelf ? 'self' : 'pass',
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
  if (isOneOfTenMode(room)) {
    throw new Error('W trybie 1 z 10 nie używa się buzzerów.');
  }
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
  if (isOneOfTenMode(room)) {
    throw new Error('W trybie 1 z 10 nie używa się buzzerów.');
  }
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

  const buzzerPlayer = room.players[playerId];
  const stats = normalizePlayerStats(buzzerPlayer.stats);

  return {
    ...room,
    status: 'BUZZED',
    activeBuzzerId: playerId,
    players: {
      ...room.players,
      [playerId]: {
        ...buzzerPlayer,
        stats: {
          ...stats,
          buzzes: stats.buzzes + 1,
        },
      },
    },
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

  const is1z10 = isOneOfTenMode(room);
  const isDouble = is1z10 && room.questionMultiplier === 2;
  const points = isDouble ? POINTS_CORRECT * 2 : POINTS_CORRECT;
  const prevStats = normalizePlayerStats(winner.stats);
  const nextStreak = prevStats.currentStreak + 1;
  const nextStats: PlayerMatchStats = {
    ...prevStats,
    correct: prevStats.correct + 1,
    currentStreak: nextStreak,
    bestStreak: Math.max(prevStats.bestStreak, nextStreak),
    selfPickHits: prevStats.selfPickHits + (isDouble ? 1 : 0),
    lastChanceSaves:
      prevStats.lastChanceSaves + (is1z10 && room.threeLives && getPlayerLives(winner) === 1 ? 1 : 0),
  };

  return {
    ...room,
    status: 'REVEAL',
    categoryPickerId: winnerId,
    players: {
      ...room.players,
      [winnerId]: {
        ...winner,
        score: winner.score + points,
        stats: nextStats,
      },
    },
    lastOutcome: {
      type: 'CORRECT',
      playerId: winnerId,
      playerName: winner.name,
      delta: points,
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

  const prevStats = normalizePlayerStats(player.stats);

  if (isOneOfTenMode(room)) {
    const isDouble = room.questionMultiplier === 2;
    const nextStats: PlayerMatchStats = {
      ...prevStats,
      wrong: prevStats.wrong + 1,
      currentStreak: 0,
      selfPickMisses: prevStats.selfPickMisses + (isDouble ? 1 : 0),
    };
    const updatedPlayer: Player = room.threeLives
      ? {
          ...player,
          score: player.score + POINTS_1Z10_WRONG,
          lives: Math.max(0, getPlayerLives(player) - 1),
          stats: nextStats,
        }
      : {
          ...player,
          score: player.score + POINTS_1Z10_WRONG,
          stats: nextStats,
        };

    return {
      ...room,
      status: 'REVEAL',
      activeBuzzerId: null,
      blockedPlayerIds: [],
      wrongAnswerNonce: room.wrongAnswerNonce + 1,
      players: {
        ...room.players,
        [playerId]: updatedPlayer,
      },
      lastOutcome: {
        type: 'WRONG',
        playerId,
        playerName: player.name,
        delta: POINTS_1Z10_WRONG,
        timestamp: now,
      },
      updatedAt: now,
    };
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
        stats: {
          ...prevStats,
          wrong: prevStats.wrong + 1,
          currentStreak: 0,
        },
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

  const reachedRoundLimit =
    !isUnlimitedRounds(room.totalRounds) && room.currentRound >= room.totalRounds;

  if (reachedRoundLimit || availableAfterRound === 0) {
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

  if (isOneOfTenMode(room)) {
    const totalPlayers = Object.keys(room.players).length;
    const alive = getAlivePlayers(room);
    if (alive.length === 0 || (room.threeLives && totalPlayers >= 2 && alive.length <= 1)) {
      return {
        ...room,
        status: 'FINISHED',
        currentCategoryId: null,
        currentQuestionId: null,
        activeBuzzerId: null,
        blockedPlayerIds: [],
        questionMultiplier: 1,
        updatedAt: now,
      };
    }

    const emptyOutcome = {
      type: null,
      playerId: null,
      playerName: null,
      delta: 0,
      timestamp: now,
    } as const;

    if (
      room.lastOutcome.type === 'CORRECT' &&
      room.categoryPickerId &&
      room.players[room.categoryPickerId] &&
      !isPlayerEliminated(room.players[room.categoryPickerId], room)
    ) {
      return {
        ...room,
        status: 'CATEGORY_SELECT',
        currentRound: room.currentRound + 1,
        categoryPickerId: room.categoryPickerId,
        currentCategoryId: null,
        currentQuestionId: null,
        activeBuzzerId: null,
        blockedPlayerIds: [],
        questionMultiplier: 1,
        lastOutcome: { ...emptyOutcome },
        updatedAt: now,
      };
    }

    const excludeIds = room.lastOutcome.playerId ? [room.lastOutcome.playerId] : [];
    const nextPlayerId = pickRandomAlivePlayerId(room, excludeIds, rng);
    const drawn = drawRandomQuestion(room.activeCategories, room.usedQuestionIds, allQuestions, rng);
    if (!nextPlayerId || !drawn) {
      return {
        ...room,
        status: 'FINISHED',
        currentCategoryId: null,
        currentQuestionId: null,
        activeBuzzerId: null,
        blockedPlayerIds: [],
        questionMultiplier: 1,
        updatedAt: now,
      };
    }

    return {
      ...room,
      status: 'BUZZED',
      currentRound: room.currentRound + 1,
      categoryPickerId: nextPlayerId,
      currentCategoryId: drawn.categoryId,
      currentQuestionId: drawn.question.id,
      usedQuestionIds: [...room.usedQuestionIds, drawn.question.id],
      activeBuzzerId: nextPlayerId,
      blockedPlayerIds: [],
      questionMultiplier: 1,
      turnAssignedBy: 'draw',
      lastOutcome: { ...emptyOutcome },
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

export function skipCurrentQuestion(
  room: RoomDoc,
  allQuestions: Question[],
  rng: () => number = Math.random,
  now: number = Date.now(),
): RoomDoc {
  if (room.status !== 'LOCKED' && room.status !== 'OPEN' && room.status !== 'BUZZED') {
    throw new Error('Podmiana pytania jest możliwa tylko w trakcie aktywnej rundy.');
  }

  const usedIds = room.currentQuestionId && !room.usedQuestionIds.includes(room.currentQuestionId)
    ? [...room.usedQuestionIds, room.currentQuestionId]
    : [...room.usedQuestionIds];

  if (isOneOfTenMode(room)) {
    const drawn = drawRandomQuestion(room.activeCategories, usedIds, allQuestions, rng);
    if (!drawn) {
      throw new Error('Brak kolejnych nieużytych pytań do podmiany.');
    }
    return {
      ...room,
      status: 'BUZZED',
      currentCategoryId: drawn.categoryId,
      currentQuestionId: drawn.question.id,
      usedQuestionIds: [...usedIds, drawn.question.id],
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

  let nextCategoryId = room.currentCategoryId;
  let nextQuestion: Question | null = null;

  if (nextCategoryId && room.activeCategories.includes(nextCategoryId)) {
    try {
      nextQuestion = drawQuestionFromCategory(nextCategoryId, usedIds, allQuestions, rng);
    } catch {
      nextQuestion = null;
    }
  }

  if (!nextQuestion) {
    const fallback = drawRandomQuestion(room.activeCategories, usedIds, allQuestions, rng);
    if (!fallback) {
      throw new Error('Brak kolejnych nieużytych pytań do podmiany.');
    }
    nextCategoryId = fallback.categoryId;
    nextQuestion = fallback.question;
  }

  return {
    ...room,
    status: 'LOCKED',
    currentCategoryId: nextCategoryId,
    currentQuestionId: nextQuestion.id,
    usedQuestionIds: [...usedIds, nextQuestion.id],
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

export function finishGameEarly(room: RoomDoc, now: number = Date.now()): RoomDoc {
  if (room.status === 'LOBBY' || room.status === 'FINISHED') {
    throw new Error('Grę można zakończyć przed czasem tylko w trakcie rozgrywki.');
  }
  return {
    ...room,
    status: 'FINISHED',
    currentCategoryId: null,
    currentQuestionId: null,
    activeBuzzerId: null,
    blockedPlayerIds: [],
    questionMultiplier: 1,
    updatedAt: now,
  };
}

export function releaseHostFromRoom(
  room: RoomDoc,
  hostSessionId: string,
  now: number = Date.now(),
): RoomDoc {
  if (room.hostId !== hostSessionId) return room;
  if (room.status === 'LOBBY') {
    return {
      ...room,
      hostId: null,
      hostName: null,
      updatedAt: now,
    };
  }
  const lobbyRoom = resetGameForReplay(room, now, room.usedQuestionIds);
  return {
    ...lobbyRoom,
    hostId: null,
    hostName: null,
  };
}

export function resetGameForReplay(
  room: RoomDoc,
  now: number = Date.now(),
  initialUsedQuestionIds: string[] = [],
): RoomDoc {
  const resetPlayers: Record<string, Player> = {};
  for (const [id, player] of Object.entries(room.players)) {
    resetPlayers[id] = {
      ...player,
      score: 0,
      lives: DEFAULT_LIVES,
      stats: createEmptyPlayerStats(),
    };
  }

  return {
    ...room,
    status: 'LOBBY',
    players: resetPlayers,
    currentRound: 0,
    usedQuestionIds: [...initialUsedQuestionIds],
    currentCategoryId: null,
    currentQuestionId: null,
    categoryPickerId: null,
    activeBuzzerId: null,
    blockedPlayerIds: [],
    questionMultiplier: 1,
    turnAssignedBy: 'draw',
    podiumAwards: [],
    podiumAwardsGameVersion: 0,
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

export function getRankedPlayersForRoom(
  room: Pick<RoomDoc, 'players' | 'gameMode' | 'threeLives'>,
): Player[] {
  if (!isOneOfTenMode(room) || !room.threeLives) {
    return getRankedPlayers(room.players);
  }
  return Object.values(room.players).sort((a, b) => {
    const aAlive = getPlayerLives(a) > 0 ? 1 : 0;
    const bAlive = getPlayerLives(b) > 0 ? 1 : 0;
    if (bAlive !== aAlive) return bAlive - aAlive;
    if (b.score !== a.score) return b.score - a.score;
    const livesDiff = getPlayerLives(b) - getPlayerLives(a);
    if (livesDiff !== 0) return livesDiff;
    if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
    return a.name.localeCompare(b.name, 'pl');
  });
}

export function willFinishAfterReveal(room: RoomDoc, allQuestions: Question[]): boolean {
  if (room.status !== 'REVEAL') return false;
  const availableAfterRound = countAvailableQuestions(
    room.activeCategories,
    room.usedQuestionIds,
    allQuestions,
  );
  const reachedRoundLimit =
    !isUnlimitedRounds(room.totalRounds) && room.currentRound >= room.totalRounds;
  if (reachedRoundLimit || availableAfterRound === 0) return true;
  if (isOneOfTenMode(room)) {
    const totalPlayers = Object.keys(room.players).length;
    const alive = getAlivePlayers(room);
    if (alive.length === 0 || (room.threeLives && totalPlayers >= 2 && alive.length <= 1)) {
      return true;
    }
  }
  return false;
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

  if (isOneOfTenMode(room) && room.status !== 'LOBBY' && room.status !== 'FINISHED') {
    const candidateRoom = { ...room, players: nextPlayers };
    let nextStatus: RoomDoc['status'] = room.status;
    let nextActiveBuzzerId = room.activeBuzzerId;
    let nextCategoryPickerId = room.categoryPickerId;
    let nextMultiplier = room.questionMultiplier ?? 1;
    let nextAssignedBy = room.turnAssignedBy ?? 'draw';

    if (room.status === 'BUZZED' && room.activeBuzzerId === playerId) {
      const replacement = pickRandomAlivePlayerId(candidateRoom, [], rng);
      if (replacement) {
        nextActiveBuzzerId = replacement;
        nextCategoryPickerId = replacement;
        nextMultiplier = 1;
        nextAssignedBy = 'draw';
      } else {
        nextStatus = 'FINISHED';
        nextActiveBuzzerId = null;
        nextCategoryPickerId = null;
        nextMultiplier = 1;
      }
    } else if (room.status === 'CATEGORY_SELECT' && room.categoryPickerId === playerId) {
      const replacement = pickRandomAlivePlayerId(candidateRoom, [], rng);
      if (replacement) {
        nextCategoryPickerId = replacement;
      } else {
        nextStatus = 'FINISHED';
        nextCategoryPickerId = null;
      }
    } else if (room.categoryPickerId === playerId) {
      nextCategoryPickerId = pickRandomAlivePlayerId(candidateRoom, [], rng);
    }

    return {
      ...room,
      status: nextStatus,
      players: nextPlayers,
      activeBuzzerId: nextActiveBuzzerId,
      blockedPlayerIds: nextBlockedPlayerIds,
      categoryPickerId: nextCategoryPickerId,
      questionMultiplier: nextMultiplier,
      turnAssignedBy: nextAssignedBy,
      updatedAt: now,
    };
  }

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
