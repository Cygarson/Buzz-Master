import { describe, expect, it } from 'vitest';
import { ALL_QUESTIONS } from '../../data/questionsLoader';
import type { RoomDoc } from '../../types/game';
import {
  DEFAULT_LIVES,
  POINTS_CORRECT,
  POINTS_WRONG,
  ROOM_INACTIVE_TTL_MS,
  UNLIMITED_ROUNDS,
  adjustPlayerScore,
  advanceFromReveal,
  areAllPlayersBlocked,
  countAvailableQuestions,
  createInitialRoom,
  drawQuestionFromCategory,
  drawRandomAvailableCategory,
  finishGameEarly,
  generateRoomCode,
  getRankedPlayers,
  getRankedPlayersForRoom,
  getRemainingCountsByCategory,
  isRoomExpired,
  isStaleRoomSnapshot,
  markAnswerCorrect,
  markAnswerWrong,
  releaseHostFromRoom,
  removePlayerFromRoom,
  resetGameForReplay,
  revealNoWinner,
  selectCategory,
  selectTargetPlayer,
  skipCurrentQuestion,
  startGame,
  triggerBuzzer,
  unlockBuzzers,
  validateLobbyStart,
  willFinishAfterReveal,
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

describe('gameLogic — tryb 1 z 10', () => {
  it('runs draw -> correct (+1) -> self 2x (+2) -> pass -> wrong (0, redraw) -> finished', () => {
    let room: RoomDoc = {
      ...makeRoomWithPlayers(4),
      gameMode: 'jeden_z_dziesieciu',
      threeLives: false,
    };

    // Start draws first player and random question directly (no buzzer step)
    room = startGame(room, ALL_QUESTIONS, () => 0, 1000);
    expect(room.status).toBe('BUZZED');
    expect(room.currentRound).toBe(1);
    expect(room.activeBuzzerId).toBe('p1');
    expect(room.questionMultiplier).toBe(1);
    expect(room.turnAssignedBy).toBe('draw');
    expect(room.currentQuestionId).toBeTruthy();
    expect(room.usedQuestionIds).toHaveLength(1);

    // Buzzers are disabled in 1 z 10
    expect(() => unlockBuzzers(room)).toThrow();
    expect(() => triggerBuzzer(room, 'p2')).toThrow();

    // Round 1 correct -> +1, REVEAL -> advance to target selection (CATEGORY_SELECT)
    room = markAnswerCorrect(room, 1100);
    expect(room.status).toBe('REVEAL');
    expect(room.players.p1.score).toBe(1);
    expect(room.lastOutcome.delta).toBe(1);
    expect(room.categoryPickerId).toBe('p1');

    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1200);
    expect(room.status).toBe('CATEGORY_SELECT');
    expect(room.currentRound).toBe(2);
    expect(room.categoryPickerId).toBe('p1');

    // Round 2: p1 takes question on self -> 2x (+2)
    room = selectTargetPlayer(room, 'p1', ALL_QUESTIONS, () => 0, 1300);
    expect(room.status).toBe('BUZZED');
    expect(room.activeBuzzerId).toBe('p1');
    expect(room.questionMultiplier).toBe(2);
    expect(room.turnAssignedBy).toBe('self');
    expect(room.usedQuestionIds).toHaveLength(2);

    room = markAnswerCorrect(room, 1400);
    expect(room.players.p1.score).toBe(3);
    expect(room.lastOutcome.delta).toBe(2);

    // Round 3: p1 passes to p2 -> 1x, p2 answers wrong -> 0 pts, REVEAL (not OPEN)
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1500);
    room = selectTargetPlayer(room, 'p2', ALL_QUESTIONS, () => 0, 1600);
    expect(room.activeBuzzerId).toBe('p2');
    expect(room.questionMultiplier).toBe(1);
    expect(room.turnAssignedBy).toBe('pass');

    room = markAnswerWrong(room, 1700);
    expect(room.status).toBe('REVEAL');
    expect(room.players.p2.score).toBe(0);
    expect(room.lastOutcome).toMatchObject({ type: 'WRONG', playerId: 'p2', delta: 0 });
    expect(room.wrongAnswerNonce).toBe(1);

    // Round 4: after wrong answer, draws another player (excluding p2) directly into BUZZED
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1800);
    expect(room.status).toBe('BUZZED');
    expect(room.currentRound).toBe(4);
    expect(room.activeBuzzerId).toBe('p1');
    expect(room.turnAssignedBy).toBe('draw');
    expect(room.questionMultiplier).toBe(1);

    room = markAnswerWrong(room, 1900);
    expect(willFinishAfterReveal(room, ALL_QUESTIONS)).toBe(true);
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 2000);
    expect(room.status).toBe('FINISHED');
  });

  it('handles 3-lives elimination, blocks targeting eliminated players, and preserves mode on replay', () => {
    const base = createInitialRoom('LIFE', 1000);
    let room: RoomDoc = {
      ...base,
      totalRounds: 20,
      gameMode: 'jeden_z_dziesieciu',
      threeLives: true,
      hostId: 'host-1',
      hostName: 'Marek',
      players: {
        p1: { id: 'p1', name: 'Ania', score: 0, joinedAt: 1001 },
        p2: { id: 'p2', name: 'Tomek', score: 0, joinedAt: 1002 },
      },
    };

    room = startGame(room, ALL_QUESTIONS, () => 0, 1000);
    expect(room.players.p1.lives).toBe(DEFAULT_LIVES);
    expect(room.players.p2.lives).toBe(DEFAULT_LIVES);

    // p1 gets 1 correct so we can pass to p2 and verify p1 misses 3 times
    room = markAnswerCorrect(room, 1100);
    expect(room.players.p1.score).toBe(1);
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1150);

    // p1 passes to p2; p2 misses 3 times (loses all 3 lives)
    room = selectTargetPlayer(room, 'p2', ALL_QUESTIONS, () => 0, 1200);
    room = markAnswerWrong(room, 1250);
    expect(room.players.p2.lives).toBe(2);

    // After wrong, redraw picks p1 (excluding p2); p1 gets right and passes to p2 again
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1300);
    expect(room.activeBuzzerId).toBe('p1');
    room = markAnswerCorrect(room, 1350);
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1400);
    room = selectTargetPlayer(room, 'p2', ALL_QUESTIONS, () => 0, 1450);
    room = markAnswerWrong(room, 1500);
    expect(room.players.p2.lives).toBe(1);

    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1550);
    room = markAnswerCorrect(room, 1600);
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1650);
    room = selectTargetPlayer(room, 'p2', ALL_QUESTIONS, () => 0, 1700);
    room = markAnswerWrong(room, 1750);
    expect(room.players.p2.lives).toBe(0);

    // Only 1 alive player out of 2 -> finishes early
    expect(willFinishAfterReveal(room, ALL_QUESTIONS)).toBe(true);
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1800);
    expect(room.status).toBe('FINISHED');

    // Ranking puts alive player ahead even if eliminated player had higher score
    const ranked = getRankedPlayersForRoom({
      ...room,
      players: {
        p1: { ...room.players.p1, score: 1, lives: 3 },
        p2: { ...room.players.p2, score: 9, lives: 0 },
      },
    });
    expect(ranked.map((p) => p.id)).toEqual(['p1', 'p2']);

    // Replay resets lives & scores, keeps gameMode & threeLives
    const replayed = resetGameForReplay(room, 2000);
    expect(replayed.status).toBe('LOBBY');
    expect(replayed.gameMode).toBe('jeden_z_dziesieciu');
    expect(replayed.threeLives).toBe(true);
    expect(replayed.players.p1.lives).toBe(3);
    expect(replayed.players.p2.lives).toBe(3);
    expect(replayed.players.p1.score).toBe(0);
  });

  it('rejects targeting an eliminated player and reassigns cleanly when active player leaves in 1 z 10', () => {
    let room: RoomDoc = {
      ...makeRoomWithPlayers(10),
      gameMode: 'jeden_z_dziesieciu',
      threeLives: true,
    };
    room = startGame(room, ALL_QUESTIONS, () => 0, 1000);
    // Mark p3 as eliminated
    room = {
      ...room,
      players: { ...room.players, p3: { ...room.players.p3, lives: 0 } },
    };
    room = markAnswerCorrect(room, 1100);
    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1200);
    expect(() => selectTargetPlayer(room, 'p3', ALL_QUESTIONS)).toThrow();

    // Removing picker p1 reassigns picker to alive p2 (not eliminated p3)
    room = removePlayerFromRoom(room, 'p1', () => 0, 1300);
    expect(room.categoryPickerId).toBe('p2');

    // Moving to BUZZED with p2 on 2x and removing p2 finishes because no alive players left
    room = selectTargetPlayer(room, 'p2', ALL_QUESTIONS, () => 0, 1400);
    expect(room.status).toBe('BUZZED');
    expect(room.questionMultiplier).toBe(2);
    room = removePlayerFromRoom(room, 'p2', () => 0, 1500);
    expect(room.status).toBe('FINISHED');
  });
});

describe('gameLogic — skip question, custom AI categories, history & match stats', () => {
  it('tracks player stats for Gala Nagród and preserves cross-game history on replay', () => {
    let room: RoomDoc = {
      ...makeRoomWithPlayers(5),
      gameMode: 'jeden_z_dziesieciu',
      threeLives: true,
    };
    room = startGame(room, ALL_QUESTIONS, () => 0, 1000);
    // p1 gets correct (+1) -> streak 1
    room = markAnswerCorrect(room, 1100);
    expect(room.players.p1.stats?.correct).toBe(1);
    expect(room.players.p1.stats?.bestStreak).toBe(1);

    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1200);
    // p1 takes self 2x and hits
    room = selectTargetPlayer(room, 'p1', ALL_QUESTIONS, () => 0, 1300);
    expect(room.players.p1.stats?.selfPicks).toBe(1);
    room = markAnswerCorrect(room, 1400);
    expect(room.players.p1.stats?.selfPickHits).toBe(1);
    expect(room.players.p1.stats?.bestStreak).toBe(2);

    // Replay with cross-game persisted history preserves usedQuestionIds and resets stats
    const replayed = resetGameForReplay(room, 2000, room.usedQuestionIds);
    expect(replayed.usedQuestionIds).toEqual(room.usedQuestionIds);
    expect(replayed.players.p1.stats?.correct).toBe(0);
    expect(replayed.players.p1.stats?.selfPicks).toBe(0);
  });

  it('skips current question cleanly in both Va Banque and 1 z 10 and supports custom AI categories', () => {
    const customQuestions = [
      ...ALL_QUESTIONS,
      {
        id: 'ai-wiedzmin-01',
        categoryId: 'ai-wiedzmin-ab12',
        question: 'Jak nazywa się klacz Geralta z Rivii?',
        answer: 'Płotka',
        isAi: true,
      },
      {
        id: 'ai-wiedzmin-02',
        categoryId: 'ai-wiedzmin-ab12',
        question: 'Jak nazywa się warownia wiedźminów ze Szkoły Wilka?',
        answer: 'Kaer Morhen',
        isAi: true,
      },
    ];

    let vbRoom = createInitialRoom('AI01', 1000, {
      activeCategories: ['kino', 'ai-wiedzmin-ab12'],
      usedQuestionIds: ['kino-001'],
    });
    vbRoom = {
      ...vbRoom,
      totalRounds: 5,
      hostId: 'h1',
      hostName: 'Host',
      players: { p1: { id: 'p1', name: 'Ania', score: 0, joinedAt: 1001 } },
    };

    expect(
      getRemainingCountsByCategory(vbRoom.activeCategories, vbRoom.usedQuestionIds, customQuestions),
    ).toMatchObject({
      kino: 99,
      'ai-wiedzmin-ab12': 2,
    });

    vbRoom = startGame(vbRoom, customQuestions, () => 0, 1100);
    vbRoom = selectCategory(vbRoom, 'ai-wiedzmin-ab12', customQuestions, () => 0, 1200);
    expect(vbRoom.currentQuestionId).toBe('ai-wiedzmin-01');

    // Skip in Va Banque swaps to next unused question in same category and keeps skipped in usedQuestionIds
    vbRoom = skipCurrentQuestion(vbRoom, customQuestions, () => 0, 1300);
    expect(vbRoom.status).toBe('LOCKED');
    expect(vbRoom.currentQuestionId).toBe('ai-wiedzmin-02');
    expect(vbRoom.usedQuestionIds).toContain('ai-wiedzmin-01');
    expect(vbRoom.usedQuestionIds).toContain('ai-wiedzmin-02');

    // Skip in 1 z 10 preserves activeBuzzerId and multiplier
    let ootRoom: RoomDoc = {
      ...makeRoomWithPlayers(5),
      gameMode: 'jeden_z_dziesieciu',
    };
    ootRoom = startGame(ootRoom, customQuestions, () => 0, 2000);
    const firstQ = ootRoom.currentQuestionId;
    const firstPlayer = ootRoom.activeBuzzerId;
    ootRoom = skipCurrentQuestion(ootRoom, customQuestions, () => 0, 2100);
    expect(ootRoom.status).toBe('BUZZED');
    expect(ootRoom.activeBuzzerId).toBe(firstPlayer);
    expect(ootRoom.currentQuestionId).not.toBe(firstQ);
    expect(ootRoom.usedQuestionIds).toContain(firstQ);
  });

  it('supports unlimited rounds (UNLIMITED_ROUNDS = 0) and early finish to Podium', () => {
    let room = makeRoomWithPlayers(UNLIMITED_ROUNDS);
    expect(validateLobbyStart(room, ALL_QUESTIONS).canStart).toBe(true);

    // Exhausting all questions blocks unlimited start
    const allIds = ALL_QUESTIONS.map((q) => q.id);
    expect(
      validateLobbyStart({ ...room, usedQuestionIds: allIds }, ALL_QUESTIONS).canStart,
    ).toBe(false);

    // Play past round 1 -> does NOT finish automatically when questions remain
    room = startGame(room, ALL_QUESTIONS, () => 0, 1000);
    room = selectCategory(room, 'kino', ALL_QUESTIONS, () => 0, 1100);
    room = unlockBuzzers(room, 1200);
    room = triggerBuzzer(room, 'p1', 1300);
    room = markAnswerCorrect(room, 1400);
    expect(willFinishAfterReveal(room, ALL_QUESTIONS)).toBe(false);

    room = advanceFromReveal(room, ALL_QUESTIONS, () => 0, 1500);
    expect(room.status).toBe('CATEGORY_SELECT');
    expect(room.currentRound).toBe(2);

    // Host can finish early anytime to go straight to Podium
    room = finishGameEarly(room, 1600);
    expect(room.status).toBe('FINISHED');
    expect(room.activeBuzzerId).toBeNull();
  });

  it('automatically returns room to LOBBY when host leaves during a game', () => {
    // Leaving in LOBBY only clears hostId/hostName without bumping gameVersion
    const lobbyRoom = makeRoomWithPlayers(UNLIMITED_ROUNDS);
    const leftInLobby = releaseHostFromRoom(lobbyRoom, 'host-1', 1050);
    expect(leftInLobby.status).toBe('LOBBY');
    expect(leftInLobby.hostId).toBeNull();
    expect(leftInLobby.hostName).toBeNull();
    expect(leftInLobby.gameVersion).toBe(lobbyRoom.gameVersion);

    // Wrong host session ID is a no-op
    expect(releaseHostFromRoom(lobbyRoom, 'other-host', 1060)).toBe(lobbyRoom);

    // Leaving mid-game resets room back to LOBBY while keeping players and usedQuestionIds
    let activeRoom = startGame(lobbyRoom, ALL_QUESTIONS, () => 0, 1100);
    activeRoom = selectCategory(activeRoom, 'kino', ALL_QUESTIONS, () => 0, 1200);
    activeRoom = unlockBuzzers(activeRoom, 1300);
    activeRoom = triggerBuzzer(activeRoom, 'p1', 1400);
    activeRoom = markAnswerCorrect(activeRoom, 1500);
    const playedQuestionId = activeRoom.currentQuestionId!;

    const afterHostLeave = releaseHostFromRoom(activeRoom, 'host-1', 1600);
    expect(afterHostLeave.status).toBe('LOBBY');
    expect(afterHostLeave.hostId).toBeNull();
    expect(afterHostLeave.hostName).toBeNull();
    expect(afterHostLeave.currentRound).toBe(0);
    expect(afterHostLeave.currentQuestionId).toBeNull();
    expect(afterHostLeave.activeBuzzerId).toBeNull();
    expect(afterHostLeave.gameVersion).toBe(activeRoom.gameVersion + 1);
    expect(Object.keys(afterHostLeave.players)).toEqual(['p1', 'p2', 'p3']);
    expect(afterHostLeave.players.p1.score).toBe(0);
    expect(afterHostLeave.usedQuestionIds).toContain(playedQuestionId);
  });
});
