import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Crown, Lock, Mic, UserCheck, Users } from 'lucide-react';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { RoomLoadingScreen } from '../components/RoomLoadingScreen';
import { RoomNotFound } from '../components/RoomNotFound';
import {
  joinAsHost,
  joinAsPlayer,
  leaveRoom,
  resyncRoom,
  subscribeToRoom,
  type ConnectionStatus,
} from '../services/roomService';
import type { RoomDoc, UserRole } from '../types/game';
import { getEstimatedServerNow } from '../utils/appUpdate';
import { isRoomExpired } from '../utils/gameLogic';
import {
  clearAllRoomSessions,
  generateSessionId,
  getRoomSession,
  saveRoomSession,
} from '../utils/session';

export function JoinPage() {
  const { code = '' } = useParams();
  const roomCode = code.toUpperCase();
  const navigate = useNavigate();

  const existingSession = useMemo(() => getRoomSession(roomCode), [roomCode]);
  const [sessionId] = useState(() => existingSession?.sessionId ?? generateSessionId());
  const [nick, setNick] = useState(() => existingSession?.nick ?? '');
  const [role, setRole] = useState<UserRole>(() => existingSession?.role ?? 'player');

  const [room, setRoom] = useState<RoomDoc | null | undefined>(undefined);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('syncing');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeToRoom(
      roomCode,
      (data) => setRoom(data),
      (status) => setConnectionStatus(status),
      (err) => setSyncError(err ? err.message : null),
    );
    return unsub;
  }, [roomCode]);

  const isHostTakenByOther = Boolean(room?.hostId && room.hostId !== sessionId);

  useEffect(() => {
    if (isHostTakenByOther && role === 'host') {
      setRole('player');
    }
  }, [isHostTakenByOther, role]);

  const isExpiredRoom = Boolean(room && isRoomExpired(room, getEstimatedServerNow()));

  useEffect(() => {
    if (room === null || isExpiredRoom) {
      clearAllRoomSessions(roomCode);
    }
  }, [room, isExpiredRoom, roomCode]);

  async function handleRefresh() {
    setRefreshing(true);
    setSyncError(null);
    try {
      await resyncRoom(roomCode);
    } catch (err) {
      console.error('[JoinPage] Błąd odświeżania pokoju:', err);
      setSyncError(err instanceof Error ? err.message : 'Nie udało się odświeżyć stanu pokoju.');
    } finally {
      setRefreshing(false);
    }
  }

  if (room === undefined) {
    return (
      <RoomLoadingScreen
        title="Ładowanie pokoju"
        roomCode={roomCode}
        error={syncError}
        retrying={refreshing}
        onRetry={() => void handleRefresh()}
      />
    );
  }

  if (room === null) {
    return <RoomNotFound code={roomCode} />;
  }

  if (isExpiredRoom) {
    return <RoomNotFound code={roomCode} expired />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = nick.trim();
    if (trimmed.length < 2) {
      setError('Nick musi mieć co najmniej 2 znaki.');
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      if (role === 'host') {
        await joinAsHost(roomCode, sessionId, trimmed);
        saveRoomSession(roomCode, { sessionId, nick: trimmed, role: 'host' });
        navigate(`/room/${roomCode}/host`);
      } else {
        await joinAsPlayer(roomCode, sessionId, trimmed);
        saveRoomSession(roomCode, { sessionId, nick: trimmed, role: 'player' });
        navigate(`/room/${roomCode}/play`);
      }
    } catch (err) {
      console.error('[JoinPage] Błąd dołączania do pokoju:', err);
      setError(err instanceof Error ? err.message : 'Nie udało się dołączyć do pokoju.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleLeaveToHome() {
    setIsSubmitting(true);
    clearAllRoomSessions(roomCode);
    try {
      await leaveRoom(roomCode, sessionId);
    } catch (err) {
      console.error('[JoinPage] Błąd podczas opuszczania pokoju:', err);
    } finally {
      setIsSubmitting(false);
      navigate('/');
    }
  }

  return (
    <div className="studio-bg flex min-h-[100dvh] select-none touch-manipulation flex-col items-center justify-center px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
      <div className="w-full max-w-md">
        <ConnectionBanner
          status={connectionStatus}
          error={syncError}
          refreshing={refreshing}
          onRefresh={() => void handleRefresh()}
          className="mb-4"
        />
        <div className="mb-5 flex items-center justify-between">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleLeaveToHome}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300/20 bg-slate-950/70 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-amber-300/40 hover:text-white disabled:opacity-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Zmień pokój
          </button>
          <span className="font-display rounded-xl border border-amber-300/35 bg-amber-300/10 px-3 py-1.5 text-sm font-bold tracking-[0.2em] text-[#FCE39D]">
            POKÓJ {roomCode}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="prime-stage rounded-3xl p-6">
          <h1 className="font-display text-2xl font-bold text-white">Wejdź do gry</h1>
          <p className="mt-1 text-sm text-slate-400">
            Podaj swój nick i wybierz rolę na tym urządzeniu.
          </p>

          {error && (
            <div className="mt-4 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
              {error}
            </div>
          )}

          <div className="mt-5">
            <label
              htmlFor="nick-input"
              className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400"
            >
              Twój Nick
            </label>
            <input
              id="nick-input"
              type="text"
              maxLength={18}
              autoComplete="off"
              placeholder="np. Kasia"
              value={nick}
              onChange={(e) => {
                setError(null);
                setNick(e.target.value);
              }}
              className="w-full select-text rounded-2xl border border-amber-300/20 bg-slate-950/80 px-4 py-3.5 text-lg font-semibold text-white placeholder:text-slate-600 focus:border-[#F5C563] focus:outline-none focus:ring-2 focus:ring-[#F5C563]/20"
            />
          </div>

          <div className="mt-6">
            <span className="mb-2.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
              Wybierz rolę
            </span>
            <div className="grid grid-cols-1 gap-3">
              <button
                type="button"
                onClick={() => setRole('player')}
                className={`flex w-full cursor-pointer items-center gap-4 rounded-2xl border p-4 text-left transition ${
                  role === 'player'
                    ? 'border-cyan-400/75 bg-cyan-500/15 shadow-[0_0_26px_rgba(34,211,238,0.2)]'
                    : 'border-white/10 bg-slate-950/60 hover:border-amber-300/30'
                }`}
              >
                <div
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                    role === 'player'
                      ? 'bg-cyan-400 text-slate-950'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  <Users className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-bold text-white">
                    Uczestnik
                    {role === 'player' && <UserCheck className="h-4 w-4 text-cyan-300" />}
                  </div>
                  <p className="text-xs text-slate-300">
                    Buzzer w telefonie, słowny wybór kategorii i walka o punkty.
                  </p>
                </div>
              </button>

              <button
                type="button"
                disabled={isHostTakenByOther}
                onClick={() => {
                  if (!isHostTakenByOther) setRole('host');
                }}
                className={`flex w-full items-center gap-4 rounded-2xl border p-4 text-left transition ${
                  isHostTakenByOther
                    ? 'cursor-not-allowed border-white/5 bg-slate-950/40 opacity-60'
                    : role === 'host'
                      ? 'cursor-pointer border-[#F5C563] bg-amber-300/15 shadow-[0_0_28px_rgba(245,197,99,0.22)]'
                      : 'cursor-pointer border-white/10 bg-slate-950/60 hover:border-amber-300/30'
                }`}
              >
                <div
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                    isHostTakenByOther
                      ? 'bg-slate-800 text-slate-500'
                      : role === 'host'
                        ? 'bg-[#F5C563] text-[#050814]'
                        : 'bg-slate-900 text-[#F5C563]'
                  }`}
                >
                  {isHostTakenByOther ? <Lock className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-bold text-white">
                    Prowadzący
                    {!isHostTakenByOther && role === 'host' && (
                      <Crown className="h-4 w-4 text-[#F5C563]" />
                    )}
                  </div>
                  {isHostTakenByOther ? (
                    <p className="truncate text-xs font-semibold text-rose-300">
                      Zajęte przez: {room.hostName ?? 'inny gracz'}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-300">
                      Wybiera kategorie z listy, czyta pytania, widzi odpowiedzi i steruje grą.
                    </p>
                  )}
                </div>
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || nick.trim().length < 2}
            className="prime-btn-gold mt-6 w-full cursor-pointer rounded-2xl px-6 py-4 text-base font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting ? 'Dołączanie...' : 'Wejdź do pokoju'}
          </button>
        </form>
      </div>
    </div>
  );
}
