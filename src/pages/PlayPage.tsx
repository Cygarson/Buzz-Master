import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Crown, Lock, LogOut, RefreshCw, Sparkles, Trophy, Zap } from 'lucide-react';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { RoomLoadingScreen } from '../components/RoomLoadingScreen';
import { RoomNotFound } from '../components/RoomNotFound';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  isPermanentRoomError,
  joinAsPlayer,
  nudgeRoomSync,
  pressBuzzerInRoom,
  removePlayerInRoom,
  resyncRoom,
  subscribeToRoom,
  type ConnectionStatus,
} from '../services/roomService';
import type { RoomDoc } from '../types/game';
import { getEstimatedServerNow, checkForAppUpdateAndReload } from '../utils/appUpdate';
import { getRankedPlayers, isRoomExpired } from '../utils/gameLogic';
import {
  clearAllRoomSessions,
  getRoomSession,
  restoreSessionFromLocalStorage,
} from '../utils/session';
import { APP_VERSION } from '../version';

export function PlayPage() {
  const { code = '' } = useParams();
  const roomCode = code.toUpperCase();
  const navigate = useNavigate();

  const session = useMemo(
    () => getRoomSession(roomCode) ?? restoreSessionFromLocalStorage(roomCode, 'player'),
    [roomCode],
  );
  const [room, setRoom] = useState<RoomDoc | null | undefined>(undefined);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('syncing');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isBuzzing, setIsBuzzing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prevActiveBuzzerRef = useRef<string | null>(null);
  const leavingRef = useRef(false);
  const reclaimingRef = useRef(false);
  const wasJoinedRef = useRef(false);
  const buzzLockRef = useRef(false);
  const lastPointerBuzzAtRef = useRef(0);

  const isExpired = Boolean(room && isRoomExpired(room, getEstimatedServerNow()));
  useWakeLock(Boolean(room && !isExpired));

  useEffect(() => {
    if (!session || session.role !== 'player') {
      navigate(`/room/${roomCode}/join`, { replace: true });
      return;
    }

    const unsub = subscribeToRoom(
      roomCode,
      (data) => setRoom(data),
      (status) => setConnectionStatus(status),
      (err) => setSyncError(err ? err.message : null),
    );
    return unsub;
  }, [roomCode, session, navigate]);

  useEffect(() => {
    if (room === null || isExpired) {
      clearAllRoomSessions(roomCode);
      return;
    }
    if (!room || !session || leavingRef.current) return;
    const inRoom = Boolean(room.players[session.sessionId]);
    if (inRoom) {
      wasJoinedRef.current = true;
      return;
    }
    if (wasJoinedRef.current) {
      leavingRef.current = true;
      clearAllRoomSessions(roomCode);
      navigate(`/room/${roomCode}/join`, { replace: true });
      return;
    }
    if (!reclaimingRef.current) {
      reclaimingRef.current = true;
      void joinAsPlayer(roomCode, session.sessionId, session.nick)
        .catch((err) => {
          console.error('[PlayPage] Błąd przywracania gracza w pokoju:', err);
          if (isPermanentRoomError(err)) {
            clearAllRoomSessions(roomCode);
            navigate(`/room/${roomCode}/join`, { replace: true });
          } else {
            setError(
              err instanceof Error
                ? err.message
                : 'Chwilowy problem z połączeniem. Kliknij „Odśwież stan pokoju”.',
            );
          }
        })
        .finally(() => {
          reclaimingRef.current = false;
        });
    }
  }, [room, isExpired, session, roomCode, navigate]);

  // Wibracja telefonu w momencie wygrania buzzera
  useEffect(() => {
    if (!room || !session) return;
    const prevBuzzer = prevActiveBuzzerRef.current;
    prevActiveBuzzerRef.current = room.activeBuzzerId;

    if (
      room.status === 'BUZZED' &&
      room.activeBuzzerId === session.sessionId &&
      prevBuzzer !== session.sessionId
    ) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(200);
      }
    }
  }, [room, session]);

  async function handleRefresh() {
    setRefreshing(true);
    setError(null);
    setSyncError(null);
    try {
      const reloaded = await checkForAppUpdateAndReload(true);
      if (reloaded) return;
      await resyncRoom(roomCode);
    } catch (err) {
      console.error('[PlayPage] Błąd odświeżania stanu pokoju:', err);
      setSyncError(err instanceof Error ? err.message : 'Nie udało się odświeżyć stanu pokoju.');
    } finally {
      setRefreshing(false);
    }
  }

  if (!session || session.role !== 'player') {
    return null;
  }

  if (room === undefined) {
    return (
      <RoomLoadingScreen
        title="Łączenie z pokojem"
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

  if (isExpired) {
    return <RoomNotFound code={roomCode} expired />;
  }

  const me = room.players[session.sessionId];
  const myScore = me?.score ?? 0;
  const myNick = me?.name ?? session.nick;
  const isPicker = room.categoryPickerId === session.sessionId;
  const pickerName = room.categoryPickerId ? room.players[room.categoryPickerId]?.name : null;
  const rankedPlayers = getRankedPlayers(room.players);
  const myRank = rankedPlayers.findIndex((p) => p.id === session.sessionId) + 1;

  async function handleBuzz() {
    if (!room || !session || isBuzzing || buzzLockRef.current) return;
    const isBlocked = room.blockedPlayerIds.includes(session.sessionId);
    if (room.status !== 'OPEN' || isBlocked) return;

    buzzLockRef.current = true;
    setIsBuzzing(true);
    setError(null);
    try {
      await pressBuzzerInRoom(room.code, session.sessionId);
    } catch (err) {
      console.error('[PlayPage] Błąd zgłoszenia buzzera:', err);
      setError(err instanceof Error ? err.message : 'Nie udało się wysłać zgłoszenia buzzera.');
    } finally {
      buzzLockRef.current = false;
      setIsBuzzing(false);
    }
  }

  function handleChangeRole() {
    leavingRef.current = true;
    navigate(`/room/${roomCode}/join`);
  }

  async function handleExitRoom() {
    if (!session) return;
    leavingRef.current = true;
    clearAllRoomSessions(roomCode);
    try {
      await removePlayerInRoom(roomCode, session.sessionId);
    } catch (err) {
      console.error('[PlayPage] Błąd podczas opuszczania pokoju:', err);
    } finally {
      navigate('/');
    }
  }

  // Konfiguracja wizualna dużego przycisku BUZZ
  const isBlocked = room.blockedPlayerIds.includes(session.sessionId);
  const isMyBuzzer = room.status === 'BUZZED' && room.activeBuzzerId === session.sessionId;
  const isOtherBuzzer = room.status === 'BUZZED' && room.activeBuzzerId !== session.sessionId;
  const otherBuzzerName = room.activeBuzzerId
    ? room.players[room.activeBuzzerId]?.name ?? 'Ktoś'
    : '';

  let buzzTheme: 'gray' | 'green' | 'gold' | 'red' = 'gray';
  let buzzTitle = 'CZEKAJ';
  let buzzSubtitle = 'Prowadzący odczytuje pytanie...';

  if (isMyBuzzer) {
    buzzTheme = 'gold';
    buzzTitle = 'ODPOWIADASZ!';
    buzzSubtitle = 'Mów głośno odpowiedź do Prowadzącego';
  } else if (isBlocked) {
    buzzTheme = 'red';
    buzzTitle = 'ZABLOKOWANY';
    buzzSubtitle = 'Zła odpowiedź — czekaj na kolejne pytanie';
  } else if (isOtherBuzzer) {
    buzzTheme = 'red';
    buzzTitle = 'KTOŚ BYŁ SZYBSZY';
    buzzSubtitle = `${otherBuzzerName} zgłosił(a) się pierwszy(a)`;
  } else if (room.status === 'OPEN') {
    buzzTheme = 'green';
    buzzTitle = isBuzzing ? 'ZGŁASZANIE...' : 'BUZZ!';
    buzzSubtitle = 'KLIKNIJ JAK NAJSZYBCIEJ!';
  } else if (room.status === 'REVEAL') {
    buzzTheme = 'gray';
    buzzTitle = 'ODPOWIEDŹ NA TV';
    buzzSubtitle = 'Zaraz kolejna runda...';
  }

  const buzzButtonStyles: Record<typeof buzzTheme, string> = {
    gray: 'border-amber-300/15 bg-gradient-to-b from-slate-900/95 to-slate-950/95 text-slate-300 cursor-not-allowed shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]',
    green:
      'border-emerald-300/90 bg-gradient-to-b from-emerald-300 via-emerald-400 to-emerald-600 text-[#050814] animate-buzzer-ready cursor-pointer active:scale-[0.97]',
    gold: 'border-[#FCE39D] bg-gradient-to-b from-[#FCE39D] via-[#F5C563] to-[#D99B26] text-[#050814] animate-buzzer-gold cursor-default',
    red: 'border-rose-400/60 bg-gradient-to-b from-rose-600/85 to-rose-900/95 text-white cursor-not-allowed shadow-[0_0_30px_rgba(244,63,94,0.22)]',
  };

  return (
    <div className="studio-bg flex h-[100dvh] select-none touch-manipulation flex-col overflow-hidden px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-[max(0.875rem,env(safe-area-inset-top))]">
      {/* Górny pasek gracza */}
      <header className="mb-3 flex shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/35 bg-amber-300/10 px-3 text-sm font-black tabular-nums text-[#FCE39D] shadow-[0_0_18px_rgba(245,197,99,0.14)]">
            <Trophy className="h-4 w-4 text-[#F5C563]" />
            {myScore} pkt
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-sm font-bold text-white">{myNick}</p>
              <span
                title={
                  connectionStatus === 'live'
                    ? 'Połączono na żywo'
                    : connectionStatus === 'offline'
                      ? 'Brak połączenia z internetem'
                      : 'Synchronizacja...'
                }
                className={`h-2 w-2 shrink-0 rounded-full ${
                  connectionStatus === 'live'
                    ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                    : connectionStatus === 'offline'
                      ? 'bg-rose-400'
                      : 'animate-pulse bg-[#F5C563]'
                }`}
              />
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
              Pokój {room.code} • {APP_VERSION}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            aria-label="Odśwież stan pokoju"
            title="Odśwież stan pokoju"
            className="flex cursor-pointer items-center justify-center rounded-xl border border-amber-300/20 bg-slate-950/75 p-2 text-slate-200 active:scale-95 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleChangeRole}
            className="flex cursor-pointer items-center gap-1 rounded-xl border border-amber-300/20 bg-slate-950/75 px-2.5 py-2 text-xs font-semibold text-slate-200 active:scale-95"
          >
            Zmień rolę / nazwę
          </button>
          <button
            type="button"
            onClick={handleExitRoom}
            aria-label="Wyjdź na stronę główną"
            title="Wyjdź na stronę główną"
            className="flex cursor-pointer items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-xs font-semibold text-rose-200 active:scale-95"
          >
            <LogOut className="h-3.5 w-3.5" />
            Wyjdź
          </button>
        </div>
      </header>

      <ConnectionBanner
        status={connectionStatus}
        error={syncError}
        refreshing={refreshing}
        onRefresh={() => void handleRefresh()}
        className="mb-2 shrink-0"
      />

      {error && (
        <div className="mb-2 shrink-0 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-center text-xs font-semibold text-rose-200">
          {error}
        </div>
      )}

      {/* LOBBY */}
      {room.status === 'LOBBY' && (
        <main
          onPointerDown={() => nudgeRoomSync(roomCode)}
          className="prime-stage flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center"
        >
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-500/15 text-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.16)]">
            <Zap className="h-8 w-8" />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">Jesteś w grze!</h1>
          <p className="mt-2 max-w-xs text-sm text-slate-300">
            Czekamy aż Prowadzący rozpocznie grę na swoim telefonie.
          </p>
          <div className="mt-5 rounded-full border border-white/10 bg-slate-950/80 px-4 py-1.5 text-xs font-semibold text-slate-300">
            Uczestników w pokoju: <strong className="text-white">{rankedPlayers.length}</strong>
          </div>
        </main>
      )}

      {/* WYBÓR KATEGORII (wybór słowny — klika Prowadzący) */}
      {room.status === 'CATEGORY_SELECT' && isPicker && (
        <main
          onPointerDown={() => nudgeRoomSync(roomCode)}
          className="studio-card-gold flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center"
        >
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-300/35 bg-amber-300/20 text-[#FCE39D]">
            <Sparkles className="h-8 w-8" />
          </div>
          <span className="rounded-full border border-amber-300/40 bg-amber-300/15 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-[#FCE39D]">
            Runda {room.currentRound} / {room.totalRounds}
          </span>
          <h1 className="font-display mt-4 text-3xl font-black text-white">
            Twoja kolej na wybór kategorii!
          </h1>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-amber-100/90">
            Spójrz na listę kategorii na ekranie TV i powiedz głośno Prowadzącemu, którą wybierasz.
          </p>
        </main>
      )}

      {room.status === 'CATEGORY_SELECT' && !isPicker && (
        <main
          onPointerDown={() => nudgeRoomSync(roomCode)}
          className="prime-stage flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center"
        >
          <Lock className="mb-3 h-12 w-12 text-[#F5C563]" />
          <p className="text-xs font-bold uppercase tracking-widest text-slate-400">
            Runda {room.currentRound} / {room.totalRounds}
          </p>
          <h2 className="font-display mt-2 text-2xl font-bold text-white">
            Kategorię wybiera teraz:
          </h2>
          <p className="font-display mt-2 text-3xl font-black text-[#F5C563]">
            {pickerName ?? 'Gracz'}
          </p>
          <p className="mt-3 max-w-xs text-xs text-slate-400">
            Spójrz na ekran TV — zaraz zaczynamy rundę!
          </p>
        </main>
      )}

      {/* OGROMNY PRZYCISK BUZZ */}
      {(room.status === 'LOCKED' ||
        room.status === 'OPEN' ||
        room.status === 'BUZZED' ||
        room.status === 'REVEAL') && (
        <main className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 items-center justify-between px-1 text-xs font-semibold text-slate-400">
            <span>
              Runda <strong className="text-[#FCE39D]">{room.currentRound}</strong> / {room.totalRounds}
            </span>
            <span>Pozycja: #{myRank > 0 ? myRank : '-'}</span>
          </div>

          <div className="flex min-h-0 flex-1 flex-col rounded-[2.25rem] border border-amber-300/15 bg-slate-950/60 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <button
              type="button"
              disabled={isBuzzing}
              aria-disabled={buzzTheme !== 'green' || isBuzzing}
              onPointerDown={(e) => {
                if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
                if (buzzTheme === 'green') {
                  lastPointerBuzzAtRef.current = Date.now();
                  e.preventDefault();
                  void handleBuzz();
                } else if (buzzTheme === 'gray' || buzzTheme === 'red') {
                  nudgeRoomSync(roomCode);
                }
              }}
              onClick={() => {
                // Pomijaj syntetyczny click bezpośrednio po onPointerDown (klawiatura nie wywołuje pointerdown)
                if (Date.now() - lastPointerBuzzAtRef.current < 700) {
                  return;
                }
                if (buzzTheme === 'green') {
                  void handleBuzz();
                } else if (buzzTheme === 'gray' || buzzTheme === 'red') {
                  nudgeRoomSync(roomCode);
                }
              }}
              className={`prime-led-ring relative z-10 flex min-h-0 flex-1 touch-manipulation select-none flex-col items-center justify-center rounded-[1.85rem] border-2 p-6 text-center transition ${buzzButtonStyles[buzzTheme]}`}
            >
              <Zap
                className={`mb-4 h-20 w-20 ${
                  buzzTheme === 'green' || buzzTheme === 'gold' ? 'fill-current' : 'opacity-60'
                }`}
              />
              <span className="font-display text-4xl font-black tracking-tight sm:text-5xl">
                {buzzTitle}
              </span>
              <span className="mt-3 max-w-xs text-sm font-semibold opacity-90">
                {buzzSubtitle}
              </span>
            </button>
          </div>
        </main>
      )}

      {/* KONIEC GRY */}
      {room.status === 'FINISHED' && (
        <main className="studio-card-gold flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
          <Crown className="mb-3 h-14 w-14 fill-[#F5C563] text-[#FCE39D] drop-shadow-[0_0_14px_rgba(245,197,99,0.5)]" />
          <p className="text-xs font-bold uppercase tracking-widest text-[#FCE39D]">
            Koniec rozgrywki
          </p>
          <h2 className="font-display mt-2 text-4xl font-black text-white">
            #{myRank > 0 ? myRank : '-'} miejsce
          </h2>
          <p className="font-display mt-2 text-2xl font-bold text-[#FCE39D]">{myScore} pkt</p>
          <p className="mt-4 text-sm text-slate-300">
            Sprawdź pełne podium na ekranie TV!
          </p>
        </main>
      )}
    </div>
  );
}
