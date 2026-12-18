export type CategoryId =
  | 'kino'
  | 'muzyka'
  | 'wiedza'
  | 'geografia'
  | 'kuchnia'
  | 'sport'
  | 'przyroda'
  | 'popkultura'
  | 'absurdy';

export interface CategoryMeta {
  id: CategoryId;
  name: string;
  shortName: string;
  accentColor: string;
  badgeClass: string;
  glowClass: string;
}

export interface Question {
  id: string;
  categoryId: CategoryId;
  question: string;
  answer: string;
}

export type GameMode = 'va_banque' | 'jeden_z_dziesieciu';

export type TurnAssignedBy = 'draw' | 'self' | 'pass';

export type GameStatus =
  | 'LOBBY'
  | 'CATEGORY_SELECT'
  | 'LOCKED'
  | 'OPEN'
  | 'BUZZED'
  | 'REVEAL'
  | 'FINISHED';

export interface Player {
  id: string;
  name: string;
  score: number;
  joinedAt: number;
  lives?: number;
}

export type OutcomeType = 'CORRECT' | 'WRONG' | 'NO_ONE' | null;

export interface LastOutcome {
  type: OutcomeType;
  playerId: string | null;
  playerName: string | null;
  delta: number;
  timestamp: number;
}

export interface RoomDoc {
  code: string;
  status: GameStatus;
  gameMode?: GameMode;
  threeLives?: boolean;
  questionMultiplier?: 1 | 2;
  turnAssignedBy?: TurnAssignedBy;
  hostId: string | null;
  hostName: string | null;
  players: Record<string, Player>;
  totalRounds: number;
  currentRound: number;
  activeCategories: CategoryId[];
  usedQuestionIds: string[];
  currentCategoryId: CategoryId | null;
  currentQuestionId: string | null;
  categoryPickerId: string | null;
  activeBuzzerId: string | null;
  blockedPlayerIds: string[];
  lastOutcome: LastOutcome;
  wrongAnswerNonce: number;
  gameVersion: number;
  revision?: number;
  closed?: boolean;
  closedAt?: number | null;
  buzzersOpenedAt?: number | null;
  buzzedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export type UserRole = 'player' | 'host';

export interface SessionIdentity {
  sessionId: string;
  nick: string;
  role: UserRole;
}
