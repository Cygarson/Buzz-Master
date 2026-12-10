import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Crown, Lock, Mic, UserCheck, Users } from 'lucide-react';
import { RoomNotFound } from '../components/RoomNotFound';
import { joinAsHost, joinAsPlayer, leaveRoom, subscribeToRoom } from '../services/roomService';
import type { RoomDoc, UserRole } from '../types/game';
import { isRoomExpired } from '../utils/gameLogic';
import {
  clearRoomSessionRole,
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
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeToRoom(
      roomCode,
      (data) => setRoom(data),
    );
    return unsub;
  }, [roomCode]);

  const isHostTakenByOther = Boolean(room?.hostId && room.hostId !== sessionId);

  useEffect(() => {
    if (isHostTakenByOther && role === 'host') {
      setRole('player');
    }
  }, [isHostTakenByOther, role]);

  const isExpiredRoom = Boolean(room && isRoomExpired(room));

  useEffect(() => {
    if (isExpiredRoom) {
      clearRoomSessionRole(roomCode);
    }
  }, [isExpiredRoom, roomCode]);

  if (room === undefined) {
    return (
      <div className="studio-bg flex min-h-[100dvh] items-center justify-center p-6 text-slate-300">
        Ładowanie pokoju {roomCode}...
      </div>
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
      setError(err instanceof Error ? err.message : 'Nie udało się dołączyć do pokoju.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleLeaveToHome() {
    setIsSubmitting(true);
    clearRoomSessionRole(roomCode);
    try {
      await leaveRoom(roomCode, sessionId);
    } catch {
      // Ignoruj błędy przy wychodzeniu
    } finally {
      setIsSubmitting(false);
      navigate('/');
    }
  }

  return (
    <div className="studio-bg flex min-h-[100dvh] select-none touch-manipulation flex-col items-center justify-center px-4 py-6">
      <div className="w-full max-w-md">
        <div className="mb-5 flex items-center justify-between">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleLeaveToHome}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/70 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:text-white disabled:opacity-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Zmień pokój
          </button>
          <span className="font-display rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-1.5 text-sm font-bold tracking-[0.2em] text-amber-300">
            POKÓJ {roomCode}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="studio-card rounded-3xl p-6">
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
              className="w-full select-text rounded-2xl border border-slate-700 bg-slate-950/75 px-4 py-3.5 text-lg font-semibold text-white placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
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
                    ? 'border-cyan-400 bg-cyan-500/15 shadow-[0_0_24px_rgba(34,211,238,0.18)]'
                    : 'border-slate-700/80 bg-slate-900/60 hover:border-slate-600'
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
                    ? 'cursor-not-allowed border-slate-800 bg-slate-900/40 opacity-60'
                    : role === 'host'
                      ? 'cursor-pointer border-amber-400 bg-amber-500/15 shadow-[0_0_24px_rgba(245,158,11,0.2)]'
                      : 'cursor-pointer border-slate-700/80 bg-slate-900/60 hover:border-slate-600'
                }`}
              >
                <div
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                    isHostTakenByOther
                      ? 'bg-slate-800 text-slate-500'
                      : role === 'host'
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-800 text-amber-300'
                  }`}
                >
                  {isHostTakenByOther ? <Lock className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-bold text-white">
                    Prowadzący
                    {!isHostTakenByOther && role === 'host' && (
                      <Crown className="h-4 w-4 text-amber-300" />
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
            className="mt-6 w-full cursor-pointer rounded-2xl bg-amber-400 px-6 py-4 text-base font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting ? 'Dołączanie...' : 'Wejdź do pokoju'}
          </button>
        </form>
      </div>
    </div>
  );
}
