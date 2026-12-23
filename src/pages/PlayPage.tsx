import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  Crown,
  Flame,
  Lock,
  LogOut,
  Mic,
  RefreshCw,
  Sparkles,
  Target,
  Trophy,
  Tv,
  Zap,
} from 'lucide-react';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { LifeLamps } from '../components/LifeLamps';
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
import {
  getRankedPlayersForRoom,
  isOneOfTenMode,
  isPlayerEliminated,
  isRoomExpired,
  isUnlimitedRounds,
} from '../utils/gameLogic';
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
  const prevTurnKeyRef = useRef<string | null>(null);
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

  // Wibracja telefonu w momencie wygrania buzzera lub otrzymania pytania w 1 z 10
  useEffect(() => {
    if (!room || !session) return;
    const turnKey = `${room.status}:${room.currentRound}:${room.activeBuzzerId ?? ''}`;
    const prevKey = prevTurnKeyRef.current;
    prevTurnKeyRef.current = turnKey;

    if (
      room.status === 'BUZZED' &&
      room.activeBuzzerId === session.sessionId &&
      prevKey !== turnKey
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
  const myAward = (room.podiumAwards ?? []).find((a) => a.playerId === session.sessionId) ?? null;
  const isPicker = room.categoryPickerId === session.sessionId;
  const pickerName = room.categoryPickerId ? room.players[room.categoryPickerId]?.name : null;
  const rankedPlayers = getRankedPlayersForRoom(room);
  const myRank = rankedPlayers.findIndex((p) => p.id === session.sessionId) + 1;
  const is1z10 = isOneOfTenMode(room);
  const roundsLabel = isUnlimitedRounds(room.totalRounds) ? '∞' : String(room.totalRounds);
  const isThreeLives = is1z10 && Boolean(room.threeLives);
  const isDoubleStake = is1z10 && room.questionMultiplier === 2;
  const isEliminated = Boolean(me && isPlayerEliminated(me, room));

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
  let buzzSubtitle = '';

  if (isMyBuzzer) {
    buzzTheme = 'gold';
    buzzTitle = 'MÓW!';
  } else if (isBlocked) {
    buzzTheme = 'red';
    buzzTitle = 'ZABLOKOWANY';
  } else if (isOtherBuzzer) {
    buzzTheme = 'red';
    buzzTitle = otherBuzzerName.toUpperCase();
    buzzSubtitle = 'Był(a) szybszy(a)';
  } else if (room.status === 'OPEN') {
    buzzTheme = 'green';
    buzzTitle = isBuzzing ? '...' : 'BUZZ!';
  } else if (room.status === 'REVEAL') {
    buzzTheme = 'gray';
    buzzTitle = 'NA TV';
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
              {isThreeLives && me && <LifeLamps player={me} />}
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
            <p
              title={`Buzz Master ${APP_VERSION}`}
              className="text-xs font-semibold uppercase tracking-wider text-cyan-300"
            >
              {room.code}
              {is1z10 ? ' · 1 z 10' : ''}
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
            className="flex cursor-pointer touch-manipulation items-center justify-center rounded-xl border border-amber-300/20 bg-slate-950/75 p-2 text-slate-200 active:scale-95 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleChangeRole}
            aria-label="Zmień rolę / nazwę"
            title="Zmień rolę / nazwę"
            className="flex cursor-pointer touch-manipulation items-center justify-center rounded-xl border border-amber-300/20 bg-slate-950/75 p-2 text-slate-200 active:scale-95"
          >
            <ArrowLeftRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleExitRoom}
            aria-label="Wyjdź na stronę główną"
            title="Wyjdź na stronę główną"
            className="flex cursor-pointer touch-manipulation items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 p-2 text-rose-200 active:scale-95"
          >
            <LogOut className="h-4 w-4" />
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
            {is1z10 ? <Target className="h-8 w-8" /> : <Zap className="h-8 w-8" />}
          </div>
          <h1 className="font-display text-2xl font-black text-white">Czekaj na start</h1>
          <div className="mt-4 rounded-full border border-white/10 bg-slate-950/80 px-4 py-1.5 text-xs font-semibold text-slate-300">
            <strong className="text-white">{rankedPlayers.length}</strong> graczy
            {is1z10 ? ' · 1 z 10' : ''}
          </div>
          <p className="mt-6 text-xs text-slate-500">{APP_VERSION}</p>
        </main>
      )}

      {/* WYBÓR KATEGORII (Va Banque) LUB OSOBY (1 z 10) */}
      {room.status === 'CATEGORY_SELECT' && isPicker && (
        <main
          onPointerDown={() => nudgeRoomSync(roomCode)}
          className="studio-card-gold flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center"
        >
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-300/35 bg-amber-300/20 text-[#FCE39D]">
            {is1z10 ? <Target className="h-8 w-8" /> : <Sparkles className="h-8 w-8" />}
          </div>
          <span className="text-xs font-bold tracking-wider text-[#FCE39D]">
            {room.currentRound} / {roundsLabel}
          </span>
          <h1 className="font-display mt-3 text-3xl font-black text-white">
            {is1z10 ? 'Wskaż osobę' : 'Wybierz kategorię'}
          </h1>
          <p className="mt-2 text-sm text-amber-100/85">
            {is1z10 ? 'Na siebie 2× lub inny' : 'Powiedz na głos'}
          </p>
        </main>
      )}

      {room.status === 'CATEGORY_SELECT' && !isPicker && (
        <main
          onPointerDown={() => nudgeRoomSync(roomCode)}
          className="prime-stage flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center"
        >
          {isEliminated ? (
            <>
              <h2 className="font-display text-3xl font-black text-slate-300">Brak szans</h2>
              <p className="mt-2 text-sm text-slate-400">Oglądaj na TV</p>
            </>
          ) : (
            <>
              <Lock className="mb-3 h-12 w-12 text-[#F5C563]" />
              <p className="text-xs font-bold tracking-wider text-slate-400">
                {room.currentRound} / {roundsLabel}
              </p>
              <h2 className="font-display mt-3 text-3xl font-black text-white">
                <span className="text-[#F5C563]">{pickerName ?? 'Gracz'}</span> wybiera
              </h2>
            </>
          )}
        </main>
      )}

      {/* TRYB 1 Z 10 — BEZ BUZZERA */}
      {is1z10 && (room.status === 'BUZZED' || room.status === 'REVEAL') && (
        <main
          onPointerDown={() => nudgeRoomSync(roomCode)}
          className="flex min-h-0 flex-1 flex-col gap-3"
        >
          <div className="flex shrink-0 items-center justify-between px-1 text-xs font-semibold text-slate-400">
            <span>
              <strong className="text-[#FCE39D]">{room.currentRound}</strong> / {roundsLabel}
            </span>
            <span>#{myRank > 0 ? myRank : '-'}</span>
          </div>

          {isEliminated ? (
            <div className="prime-stage flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
              <h2 className="font-display text-3xl font-black text-slate-300">Brak szans</h2>
              <p className="mt-2 text-sm text-slate-400">Oglądaj na TV</p>
            </div>
          ) : room.status === 'BUZZED' && isMyBuzzer ? (
            <div
              className={`${
                isDoubleStake ? 'prime-stage-2x animate-buzzer-gold' : 'studio-card-gold animate-buzzer-gold'
              } flex flex-1 flex-col items-center justify-center gap-4 rounded-3xl p-6 text-center`}
            >
              {isDoubleStake && (
                <span className="prime-btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-lg font-black">
                  <Flame className="h-5 w-5 fill-current" />
                  2×
                </span>
              )}
              <Mic className="h-16 w-16 text-[#F5C563]" />
              <h2 className="font-display text-4xl font-black text-white">Odpowiadasz</h2>
            </div>
          ) : room.status === 'BUZZED' ? (
            <div className="prime-stage flex flex-1 flex-col items-center justify-center gap-2 rounded-3xl p-6 text-center">
              <h2 className="font-display text-4xl font-black text-white">{otherBuzzerName}</h2>
              <p className="text-sm font-semibold text-slate-400">
                odpowiada{isDoubleStake ? ' · 2×' : ''}
              </p>
            </div>
          ) : (
            <div className="prime-stage flex flex-1 flex-col items-center justify-center gap-3 rounded-3xl p-6 text-center">
              <Tv className="h-12 w-12 text-slate-400" />
              <h2 className="font-display text-2xl font-black text-slate-200">Odpowiedź na TV</h2>
            </div>
          )}
        </main>
      )}

      {/* OGROMNY PRZYCISK BUZZ (Va Banque) */}
      {!is1z10 &&
        (room.status === 'LOCKED' ||
          room.status === 'OPEN' ||
          room.status === 'BUZZED' ||
          room.status === 'REVEAL') && (
        <main className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 items-center justify-between px-1 text-xs font-semibold text-slate-400">
            <span>
              <strong className="text-[#FCE39D]">{room.currentRound}</strong> / {roundsLabel}
            </span>
            <span>#{myRank > 0 ? myRank : '-'}</span>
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
              {buzzSubtitle && (
                <span className="mt-3 max-w-xs text-sm font-semibold opacity-90">
                  {buzzSubtitle}
                </span>
              )}
            </button>
          </div>
        </main>
      )}

      {/* KONIEC GRY */}
      {room.status === 'FINISHED' && (
        <main className="studio-card-gold flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
          <Crown className="mb-3 h-14 w-14 fill-[#F5C563] text-[#FCE39D] drop-shadow-[0_0_14px_rgba(245,197,99,0.5)]" />
          <h2 className="font-display text-5xl font-black text-white">
            #{myRank > 0 ? myRank : '-'}
          </h2>
          <p className="font-display mt-2 text-2xl font-bold text-[#FCE39D]">{myScore} pkt</p>
          {myAward && (
            <div className="animate-pop-in mt-5 max-w-xs rounded-2xl border border-violet-400/45 bg-violet-500/15 px-4 py-3 text-center">
              <p className="inline-flex items-center gap-1.5 text-sm font-black text-violet-100">
                <Sparkles className="h-4 w-4 text-[#F5C563]" />
                {myAward.title}
              </p>
              {myAward.reason && (
                <p className="mt-1 text-xs leading-snug text-slate-200">{myAward.reason}</p>
              )}
            </div>
          )}
        </main>
      )}
    </div>
  );
}
