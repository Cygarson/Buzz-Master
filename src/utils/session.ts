import type { SessionIdentity, UserRole } from '../types/game';

const STORAGE_PREFIX = 'buzz-master:session:';
const LAST_SESSION_KEY = 'buzz-master:last-session';

export interface LastRoomSession extends SessionIdentity {
  roomCode: string;
  savedAt: number;
}

export function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Math.random().toString(36).slice(2, 11)}_${Date.now().toString(36)}`;
}

function isValidIdentity(parsed: unknown): parsed is SessionIdentity {
  if (!parsed || typeof parsed !== 'object') return false;
  const candidate = parsed as Partial<SessionIdentity>;
  return Boolean(
    candidate.sessionId &&
      candidate.nick &&
      (candidate.role === 'player' || candidate.role === 'host'),
  );
}

export function getRoomSession(roomCode: string): SessionIdentity | null {
  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${roomCode.toUpperCase()}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidIdentity(parsed) ? parsed : null;
  } catch (err) {
    console.error('[session] Nie udało się odczytać sesji z sessionStorage:', err);
    return null;
  }
}

export function getLastSavedSession(): LastRoomSession | null {
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastRoomSession> | null;
    const rawCode = typeof parsed?.roomCode === 'string' ? parsed.roomCode.toUpperCase() : '';
    const savedAt = typeof parsed?.savedAt === 'number' ? parsed.savedAt : 0;
    if (!/^[A-Z0-9]{4}$/.test(rawCode) || !isValidIdentity(parsed)) {
      return null;
    }
    return {
      roomCode: rawCode,
      sessionId: parsed.sessionId,
      nick: parsed.nick,
      role: parsed.role,
      savedAt,
    };
  } catch (err) {
    console.error('[session] Nie udało się odczytać ostatniej sesji z localStorage:', err);
    return null;
  }
}

export function saveRoomSession(roomCode: string, identity: SessionIdentity): void {
  const normalized = roomCode.toUpperCase();
  try {
    sessionStorage.setItem(`${STORAGE_PREFIX}${normalized}`, JSON.stringify(identity));
  } catch (err) {
    console.error('[session] Nie udało się zapisać sesji w sessionStorage:', err);
  }

  try {
    const last: LastRoomSession = {
      ...identity,
      roomCode: normalized,
      savedAt: Date.now(),
    };
    localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(last));
    localStorage.setItem(`${STORAGE_PREFIX}${normalized}`, JSON.stringify(identity));
  } catch (err) {
    console.error('[session] Nie udało się zapisać sesji w localStorage:', err);
  }
}

/**
 * Przywraca sesję z localStorage wyłącznie po bezpośrednim ponownym otwarciu
 * /room/:code/play lub /room/:code/host (np. po zabiciu karty PWA w tle na telefonie),
 * gdy sessionStorage zostało wyczyszczone. Nie jest używane na /join, aby nowe karty
 * w tej samej przeglądarce nadal zachowywały niezależne ID.
 */
export function restoreSessionFromLocalStorage(
  roomCode: string,
  expectedRole: UserRole,
): SessionIdentity | null {
  const existing = getRoomSession(roomCode);
  if (existing) return existing;

  const normalized = roomCode.toUpperCase();
  const last = getLastSavedSession();
  if (last && last.roomCode === normalized && last.role === expectedRole) {
    const restored: SessionIdentity = {
      sessionId: last.sessionId,
      nick: last.nick,
      role: last.role,
    };
    try {
      sessionStorage.setItem(`${STORAGE_PREFIX}${normalized}`, JSON.stringify(restored));
    } catch {
      // Ignoruj brak sessionStorage
    }
    return restored;
  }
  return null;
}

export function clearRoomSessionRole(roomCode: string): SessionIdentity | null {
  const normalized = roomCode.toUpperCase();
  const existing = getRoomSession(normalized);
  try {
    sessionStorage.removeItem(`${STORAGE_PREFIX}${normalized}`);
  } catch (err) {
    console.error('[session] Nie udało się usunąć sesji z sessionStorage:', err);
  }

  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${normalized}`);
    const last = getLastSavedSession();
    if (last && last.roomCode === normalized) {
      localStorage.removeItem(LAST_SESSION_KEY);
    }
  } catch (err) {
    console.error('[session] Nie udało się usunąć sesji z localStorage:', err);
  }

  return existing;
}

export function clearAllRoomSessions(roomCode: string): void {
  clearRoomSessionRole(roomCode);
}

export function listStoredLocalSessionRoomCodes(): string[] {
  const codes = new Set<string>();
  try {
    const last = getLastSavedSession();
    if (last) codes.add(last.roomCode);

    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) {
        const code = key.slice(STORAGE_PREFIX.length).toUpperCase();
        if (/^[A-Z0-9]{4}$/.test(code)) {
          codes.add(code);
        }
      }
    }
  } catch (err) {
    console.error('[session] Nie udało się przeskanować zapisanych sesji w localStorage:', err);
  }
  return Array.from(codes);
}
