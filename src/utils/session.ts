import type { SessionIdentity } from '../types/game';

const STORAGE_PREFIX = 'buzz-master:session:';

export function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Math.random().toString(36).slice(2, 11)}_${Date.now().toString(36)}`;
}

export function getRoomSession(roomCode: string): SessionIdentity | null {
  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${roomCode.toUpperCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionIdentity>;
    if (!parsed.sessionId || !parsed.nick || (parsed.role !== 'player' && parsed.role !== 'host')) {
      return null;
    }
    return parsed as SessionIdentity;
  } catch {
    return null;
  }
}

export function saveRoomSession(roomCode: string, identity: SessionIdentity): void {
  try {
    sessionStorage.setItem(
      `${STORAGE_PREFIX}${roomCode.toUpperCase()}`,
      JSON.stringify(identity),
    );
  } catch {
    // Ignorujemy błędy storage w trybie prywatnym
  }
}

export function clearRoomSessionRole(roomCode: string): SessionIdentity | null {
  const existing = getRoomSession(roomCode);
  if (!existing) return null;
  try {
    sessionStorage.removeItem(`${STORAGE_PREFIX}${roomCode.toUpperCase()}`);
  } catch {
    // Ignorujemy błędy storage
  }
  return existing;
}
