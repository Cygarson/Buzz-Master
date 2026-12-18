import { describe, expect, it } from 'vitest';
import { ALL_QUESTIONS } from '../../data/questionsLoader';
import type { RoomDoc } from '../../types/game';
import {
  POINTS_CORRECT,
  POINTS_WRONG,
  ROOM_INACTIVE_TTL_MS,
  adjustPlayerScore,
  advanceFromReveal,
  areAllPlayersBlocked,
  countAvailableQuestions,
  createInitialRoom,
  drawQuestionFromCategory,
  drawRandomAvailableCategory,
  generateRoomCode,
  getRankedPlayers,
  getRemainingCountsByCategory,
  isRoomExpired,
  isStaleRoomSnapshot,
  markAnswerCorrect,
  markAnswerWrong,
  removePlayerFromRoom,
  resetGameForReplay,
  revealNoWinner,
  selectCategory,
  startGame,
  triggerBuzzer,
  unlockBuzzers,
  validateLobbyStart,
} from '../gameLogic';

function makeRoomWithPlayers(totalRounds = 5): RoomDoc {
  const base = createInitialRoom('ABCD', 1000);
  return {
    ...base,
    totalRounds,
    hostId: 'host-1',
    hostName: 'Marek',
    players: {
      p1: { id: 'p1', name: 'Ania', score: 0, joinedAt: 1001 },
      p2: { id: 'p2', name: 'Tomek', score: 0, joinedAt: 1002 },
      p3: { id: 'p3', name: 'Zosia', score: 0, joinedAt: 1003 },
    },
  };
}

describe('gameLogic — room creation & lobby validation', () => {
  it('generates valid 4-character room codes', () => {
    const code = generateRoomCode(() => 0.25);
    expect(code).toMatch(/^[A-Z0-9]{4}$/);
  });

  it('blocks starting when host is missing, there are 0 players, 0 categories, or too few questions', () => {
    const emptyRoom = createInitialRoom('WXYZ', 1000);
    const emptyRes = validateLobbyStart(emptyRoom, ALL_QUESTIONS);
    expect(emptyRes.canStart).toBe(false);
    expect(emptyRes.reason).toContain('Prowadzący');

    const playersWithoutHost: RoomDoc = {
      ...makeRoomWithPlayers(5),
      hostId: null,
      hostName: null,
    };
    const noHostRes = validateLobbyStart(playersWithoutHost, ALL_QUESTIONS);
    expect(noHostRes.canStart).toBe(false);
    expect(noHostRes.reason).toContain('Prowadzący');
    expect(() => startGame(playersWithoutHost, ALL_QUESTIONS, () => 0, 1000)).toThrowError(
      /Prowadzący/,
    );

    const hostWithoutPlayers: RoomDoc = {
      ...createInitialRoom('HOST', 1000),
      totalRounds: 5,
      hostId: 'host-1',
      hostName: 'Marek',
      players: {},
    };
    const noPlayersRes = validateLobbyStart(hostWithoutPlayers, ALL_QUESTIONS);
    expect(noPlayersRes.canStart).toBe(false);
    expect(noPlayersRes.reason).toContain('uczestnik');
    expect(() => startGame(hostWithoutPlayers, ALL_QUESTIONS, () => 0, 1000)).toThrowError(
      /uczestnik/,
    );

    const noCatsRoom: RoomDoc = {
      ...makeRoomWithPlayers(5),
      activeCategories: [],
    };
    expect(validateLobbyStart(noCatsRoom, ALL_QUESTIONS).canStart).toBe(false);

    const tooManyRoundsRoom: RoomDoc = {
      ...makeRoomWithPlayers(101),
      activeCategories: ['kino'], // 100 questions
    };
    const res = validateLobbyStart(tooManyRoundsRoom, ALL_QUESTIONS);
    expect(res.canStart).toBe(false);
    expect(res.availableQuestions).toBe(100);

    const validRoom = makeRoomWithPlayers(20);
    expect(validateLobbyStart(validRoom, ALL_QUESTIONS).canStart).toBe(true);
  });
});

describe('gameLogic — non-repeating question drawing & exhausted categories', () => {
  it('never draws already used question IDs and throws when a category is exhausted', () => {
    const kinoQuestions = ALL_QUESTIONS.filter((q) => q.categoryId === 'kino');
    const used: string[] = [];

    for (let i = 0; i < kinoQuestions.length; i += 1) {
      const drawn = drawQuestionFromCategory('kino', used, ALL_QUESTIONS, () => 0);
      expect(used).not.toContain(drawn.id);
      used.push(drawn.id);
    }

    expect(
      getRemainingCountsByCategory(['kino', 'muzyka'], used, ALL_QUESTIONS),
    ).toMatchObject({
      kino: 0,
      muzyka: 100,
    });

    expect(() =>
      drawQuestionFromCategory('kino', used, ALL_QUESTIONS, () => 0),
    ).toThrowError(/Brak dostępnych pytań/);

    const fallbackCat = drawRandomAvailableCategory(
      ['kino', 'muzyka'],
      used,
      ALL_QUESTIONS,
      () => 0,
    );
    expect(fallbackCat).toBe('muzyka');
    expect(countAvailableQuestions(['kino', 'muzyka'], used, ALL_QUESTIONS)).toBe(100);
  });
});

describe('gameLogic — full state machine, scoring, blocking & replay', () => {
  it('executes LOBBY -> CATEGORY_SELECT -> LOCKED -> OPEN -> BUZZED -> REVEAL -> FINISHED', () => {
    let room = makeRoomWithPlayers(2);

    // 1. Start game
    room = startGame(room, ALL_QUESTIONS, () => 0, 2000);
    expect(room.status).toBe('CATEGORY_SELECT');
    expect(room.currentRound).toBe(1);
    expect(room.categoryPickerId).toBe('p1');

    // 2. Select category
    room = selectCategory(room, 'kino', ALL_QUESTIONS, () => 0, 2100);
    expect(room.status).toBe('LOCKED');
    expect(room.currentCategoryId).toBe('kino');
    expect(room.currentQuestionId).toBe('kino-001');
    expect(room.usedQuestionIds).toEqual(['kino-001']);

    // 3. Unlock buzzers
    room = unlockBuzzers(room, 2200);
    expect(room.status).toBe('OPEN');

    // 4. First player buzzes
    room = triggerBuzzer(room, 'p2', 2300);
    expect(room.status).toBe('BUZZED');
    expect(room.activeBuzzerId).toBe('p2');

    // Second player cannot buzz while BUZZED
    expect(() => triggerBuzzer(room, 'p3', 2310)).toThrowError();

    // 5. Wrong answer (-1 pkt, blocked on current question, returns to OPEN)
    expect(POINTS_CORRECT).toBe(1);
    expect(POINTS_WRONG).toBe(-1);
    room = markAnswerWrong(room, 2400);
    expect(room.status).toBe('OPEN');
    expect(room.activeBuzzerId).toBeNull();
    expect(room.players.p2.score).toBe(-1);
    expect(room.blockedPlayerIds).toEqual(['p2']);
    expect(room.wrongAnswerNonce).toBe(1);
    expect(room.lastOutcome.type).toBe('WRONG');

    // Blocked player cannot buzz again on same question
    expect(() => triggerBuzzer(room, 'p2', 2450)).toThrowError();

    // 6. Another player buzzes and answers correctly (+1 pkt, becomes next categoryPickerId)
    room = triggerBuzzer(room, 'p3', 2500);
    room = markAnswerCorrect(room, 2600);
    expect(room.status).toBe('REVEAL');
    expect(room.players.p3.score).toBe(1);
    expect(room.categoryPickerId).toBe('p3');
    expect(room.lastOutcome.type).toBe('CORRECT');

    // 7. Advance to round 2 ("Dalej")
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 2700);
    expect(room.status).toBe('CATEGORY_SELECT');
    expect(room.currentRound).toBe(2);
    expect(room.categoryPickerId).toBe('p3');
    expect(room.blockedPlayerIds).toEqual([]);

    // 8. Round 2: nobody guesses -> revealNoWinner preserves last winner ('p3') as categoryPickerId
    room = selectCategory(room, 'muzyka', ALL_QUESTIONS, () => 0, 2800);
    room = unlockBuzzers(room, 2900);
    room = revealNoWinner(room, () => 0, 3000);
    expect(room.status).toBe('REVEAL');
    expect(room.lastOutcome.type).toBe('NO_ONE');
    expect(room.categoryPickerId).toBe('p3');

    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 3100);
    expect(room.status).toBe('FINISHED');

    const ranked = getRankedPlayers(room.players);
    expect(ranked.map((p) => p.id)).toEqual(['p3', 'p1', 'p2']);

    // 9. Replay preserves players & host, resets scores and used questions
    const replayed = resetGameForReplay(room, 4000);
    expect(replayed.status).toBe('LOBBY');
    expect(replayed.usedQuestionIds).toEqual([]);
    expect(replayed.currentRound).toBe(0);
    expect(replayed.gameVersion).toBe(2);
    expect(replayed.hostId).toBe('host-1');
    expect(Object.values(replayed.players).every((p) => p.score === 0)).toBe(true);
  });

  it('detects when all players are blocked and supports manual score adjustment', () => {
    let room = makeRoomWithPlayers(5);
    room = startGame(room, ALL_QUESTIONS, () => 0, 1000);
    room = selectCategory(room, 'wiedza', ALL_QUESTIONS, () => 0, 1100);
    room = unlockBuzzers(room, 1200);

    for (const pid of ['p1', 'p2', 'p3']) {
      room = triggerBuzzer(room, pid, 1300);
      room = markAnswerWrong(room, 1350);
    }

    expect(areAllPlayersBlocked(room)).toBe(true);

    room = adjustPlayerScore(room, 'p1', 5, 1400);
    expect(room.players.p1.score).toBe(4);
  });

  it('detects closed or TTL-expired rooms accurately', () => {
    const activeRoom = createInitialRoom('LIVE', 1_000_000);
    expect(isRoomExpired(null)).toBe(true);
    expect(isRoomExpired(activeRoom, 1_000_000 + ROOM_INACTIVE_TTL_MS - 1)).toBe(false);
    expect(isRoomExpired(activeRoom, 1_000_000 + ROOM_INACTIVE_TTL_MS + 1)).toBe(true);
    expect(isRoomExpired({ ...activeRoom, closed: true }, 1_000_000)).toBe(true);
  });

  it('removes players cleanly and reassigns active buzzer or category picker when needed', () => {
    let room = makeRoomWithPlayers(5);
    room = startGame(room, ALL_QUESTIONS, () => 0, 1000);
    expect(room.categoryPickerId).toBe('p1');

    // Removing the current categoryPickerId reassigns it to another remaining player
    room = removePlayerFromRoom(room, 'p1', () => 0, 1100);
    expect(room.players.p1).toBeUndefined();
    expect(['p2', 'p3']).toContain(room.categoryPickerId);

    // Removing the activeBuzzerId in BUZZED clears activeBuzzerId and returns to OPEN
    room = selectCategory(room, 'kino', ALL_QUESTIONS, () => 0, 1200);
    room = unlockBuzzers(room, 1300);
    room = triggerBuzzer(room, 'p2', 1400);
    expect(room.status).toBe('BUZZED');
    room = removePlayerFromRoom(room, 'p2', () => 0, 1500);
    expect(room.players.p2).toBeUndefined();
    expect(room.status).toBe('OPEN');
    expect(room.activeBuzzerId).toBeNull();

    // Removing the last remaining player sets categoryPickerId to null
    room = removePlayerFromRoom(room, 'p3', () => 0, 1600);
    expect(Object.keys(room.players)).toHaveLength(0);
    expect(room.categoryPickerId).toBeNull();
  });

  it('rejects stale room snapshots from the same room instance without blocking recreated rooms', () => {
    expect(isStaleRoomSnapshot({ revision: 14, createdAt: 1_000_000 }, 15, 1_000_000)).toBe(true);
    expect(isStaleRoomSnapshot({ revision: 15, createdAt: 1_000_000 }, 15, 1_000_000)).toBe(false);
    expect(isStaleRoomSnapshot({ revision: 16, createdAt: 1_000_000 }, 15, 1_000_000)).toBe(false);
    // Recreated room (e.g. 2+ hours later reusing same code) starts at revision 0 and must be accepted
    expect(isStaleRoomSnapshot({ revision: 0, createdAt: 9_000_000 }, 15, 1_000_000)).toBe(false);
    // Before any server snapshot, nothing is stale
    expect(isStaleRoomSnapshot({ revision: 0, createdAt: 1_000_000 }, -1, 0)).toBe(false);
  });
});
