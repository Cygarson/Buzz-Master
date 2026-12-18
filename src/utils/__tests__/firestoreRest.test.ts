import { describe, expect, it } from 'vitest';
import { decodeFirestoreRestDocument } from '../firestoreRest';

describe('firestoreRest — REST document decoder', () => {
  it('decodes full Firestore REST room documents including empty arrays, negatives, maps, and timestamps', () => {
    const decoded = decodeFirestoreRestDocument({
      name: 'projects/demo/databases/(default)/documents/rooms/77JX',
      fields: {
        code: { stringValue: '77JX' },
        status: { stringValue: 'CATEGORY_SELECT' },
        revision: { integerValue: '16' },
        currentRound: { integerValue: '2' },
        totalRounds: { integerValue: '20' },
        closed: { booleanValue: false },
        activeBuzzerId: { nullValue: null },
        updatedAt: { timestampValue: '2026-12-18T16:35:54.873Z' },
        createdAt: { timestampValue: '2026-12-18T16:30:00.123456789Z' },
        blockedPlayerIds: { arrayValue: {} },
        activeCategories: {
          arrayValue: {
            values: [{ stringValue: 'kino' }, { stringValue: 'muzyka' }],
          },
        },
        players: {
          mapValue: {
            fields: {
              p1: {
                mapValue: {
                  fields: {
                    id: { stringValue: 'p1' },
                    name: { stringValue: 'Ania' },
                    score: { integerValue: '-2' },
                    joinedAt: { timestampValue: '2026-12-18T16:31:00.000Z' },
                  },
                },
              },
            },
          },
        },
        lastOutcome: {
          mapValue: {
            fields: {
              type: { stringValue: 'WRONG' },
              playerId: { stringValue: 'p1' },
              playerName: { stringValue: 'Ania' },
              delta: { integerValue: '-1' },
              timestamp: { timestampValue: '2026-12-18T16:35:50.000Z' },
            },
          },
        },
      },
    });

    expect(decoded).toEqual({
      code: '77JX',
      status: 'CATEGORY_SELECT',
      revision: 16,
      currentRound: 2,
      totalRounds: 20,
      closed: false,
      activeBuzzerId: null,
      updatedAt: Date.parse('2026-12-18T16:35:54.873Z'),
      createdAt: Date.parse('2026-12-18T16:30:00.123456789Z'),
      blockedPlayerIds: [],
      activeCategories: ['kino', 'muzyka'],
      players: {
        p1: {
          id: 'p1',
          name: 'Ania',
          score: -2,
          joinedAt: Date.parse('2026-12-18T16:31:00.000Z'),
        },
      },
      lastOutcome: {
        type: 'WRONG',
        playerId: 'p1',
        playerName: 'Ania',
        delta: -1,
        timestamp: Date.parse('2026-12-18T16:35:50.000Z'),
      },
    });
  });

  it('handles empty maps and missing fields safely', () => {
    expect(decodeFirestoreRestDocument(null)).toBeNull();
    expect(decodeFirestoreRestDocument({})).toBeNull();
    expect(
      decodeFirestoreRestDocument({
        fields: {
          players: { mapValue: {} },
          ratio: { doubleValue: 1.5 },
        },
      }),
    ).toEqual({ players: {}, ratio: 1.5 });
  });
});
