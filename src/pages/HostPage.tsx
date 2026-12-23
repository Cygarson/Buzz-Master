import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Dices,
  Eye,
  Flag,
  Flame,
  LogOut,
  Mic,
  Minus,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  Target,
  Unlock,
  Users,
  UserX,
  XCircle,
  Zap,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { HostAiBankModal } from '../components/HostAiBankModal';
import { LifeLamps } from '../components/LifeLamps';
import { RoomLoadingScreen } from '../components/RoomLoadingScreen';
import { RoomNotFound } from '../components/RoomNotFound';
import { useAdminAuth } from '../hooks/useAdminAuth';
import { useQuestionBank } from '../hooks/useQuestionBank';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  adjustScoreInRoom,
  finishGameInRoom,
  isPermanentRoomError,
  joinAsHost,
  markCorrectInRoom,
  markWrongInRoom,
  nextRoundInRoom,
  releaseHostRole,
  removePlayerInRoom,
  restartGameInRoom,
  resyncRoom,
  revealNoWinnerInRoom,
  selectCategoryInRoom,
  selectRandomCategoryByHost,
  selectRandomTargetByHost,
  selectTargetPlayerInRoom,
  skipQuestionInRoom,
  startGameInRoom,
  subscribeToRoom,
  unlockBuzzersInRoom,
  type ConnectionStatus,
} from '../services/roomService';
import type { CategoryId, GameStatus, RoomDoc } from '../types/game';
import {
  POINTS_1Z10_WRONG,
  POINTS_CORRECT,
  POINTS_WRONG,
  areAllPlayersBlocked,
  getAlivePlayers,
  getRankedPlayersForRoom,
  getRemainingCountsByCategory,
  isOneOfTenMode,
  isRoomExpired,
  isUnlimitedRounds,
  validateLobbyStart,
  willFinishAfterReveal,
} from '../utils/gameLogic';
import { isQuestionFreshInRoom, mergeUniqueStrings } from '../utils/questionPool';
import { checkForAppUpdateAndReload, getEstimatedServerNow } from '../utils/appUpdate';
import {
  clearAllRoomSessions,
  getRoomSession,
  restoreSessionFromLocalStorage,
} from '../utils/session';
import { APP_VERSION } from '../version';

export function HostPage() {
  const { code = '' } = useParams();
  const roomCode = code.toUpperCase();
  const navigate = useNavigate();

  const session = useMemo(
    () => getRoomSession(roomCode) ?? restoreSessionFromLocalStorage(roomCode, 'host'),
    [roomCode],
  );
  const [room, setRoom] = useState<RoomDoc | null | undefined>(undefined);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('syncing');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [pendingStatus, setPendingStatus] = useState<GameStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skipNotice, setSkipNotice] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);
  const [aiBankOpen, setAiBankOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'lobby' | 'podium' | null>(null);
  const leavingRef = useRef(false);
  const reclaimingRef = useRef(false);
  const missingQuestionCheckedRef = useRef<string | null>(null);

  const { aiPools, bank, history, poolsLoaded } = useQuestionBank();
  const { user: adminUser, isAdmin } = useAdminAuth();

  const isExpired = Boolean(room && isRoomExpired(room, getEstimatedServerNow()));
  useWakeLock(Boolean(room && !isExpired));

  useEffect(() => {
    if (!session || session.role !== 'host') {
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

    if (room.hostId && room.hostId !== session.sessionId) {
      clearAllRoomSessions(roomCode);
      navigate(`/room/${roomCode}/join`, { replace: true });
      return;
    }

    if (room.hostId === null && !reclaimingRef.current) {
      reclaimingRef.current = true;
      void joinAsHost(roomCode, session.sessionId, session.nick)
        .catch((err) => {
          console.error('[HostPage] Błąd odzyskiwania roli Prowadzącego:', err);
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

  useEffect(() => {
    if (room?.status === 'LOBBY' || room?.status === 'FINISHED') {
      setConfirmAction(null);
    }
  }, [room?.status]);

  useEffect(() => {
    if (!poolsLoaded) return;
    const qId = room?.currentQuestionId;
    if (!qId || bank.questionsById[qId] || missingQuestionCheckedRef.current === qId) return;
    missingQuestionCheckedRef.current = qId;
    console.error(`[HostPage] Brak pytania o ID "${qId}" w lokalnej bazie — sprawdzam aktualizację.`);
    void checkForAppUpdateAndReload(true);
  }, [room?.currentQuestionId, bank.questionsById, poolsLoaded]);

  const effectiveUsedIds = useMemo(() => {
    if (!room) return history.usedIds;
    return mergeUniqueStrings(room.usedQuestionIds, history.usedIds);
  }, [room, history.usedIds]);

  const remainingCounts = useMemo(() => {
    if (!room) return null;
    return getRemainingCountsByCategory(
      room.activeCategories,
      effectiveUsedIds,
      bank.questions,
    );
  }, [room, effectiveUsedIds, bank.questions]);

  const lobbyValidation = useMemo(
    () =>
      room
        ? validateLobbyStart(
            { ...room, usedQuestionIds: effectiveUsedIds },
            bank.questions,
          )
        : null,
    [room, effectiveUsedIds, bank.questions],
  );

  const aiBankSummary = useMemo(() => {
    let total = 0;
    let fresh = 0;
    const roomCreatedAt = room?.createdAt ?? 0;
    for (const pool of aiPools) {
      total += pool.questions.length;
      for (const q of pool.questions) {
        if (isQuestionFreshInRoom(q, roomCreatedAt)) {
          fresh += 1;
        }
      }
    }
    return { total, fresh };
  }, [aiPools, room?.createdAt]);

  async function handleRefresh() {
    setRefreshing(true);
    setError(null);
    setSyncError(null);
    try {
      const reloaded = await checkForAppUpdateAndReload(true);
      if (reloaded) return;
      await resyncRoom(roomCode);
    } catch (err) {
      console.error('[HostPage] Błąd odświeżania stanu pokoju:', err);
      setSyncError(err instanceof Error ? err.message : 'Nie udało się odświeżyć stanu pokoju.');
    } finally {
      setRefreshing(false);
    }
  }

  if (!session || session.role !== 'host') {
    return null;
  }

  if (room === undefined) {
    return (
      <RoomLoadingScreen
        title="Łączenie z panelem Prowadzącego"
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

  const currentCategory = room.currentCategoryId
    ? bank.categoriesById[room.currentCategoryId] ?? null
    : null;
  const currentQuestion = room.currentQuestionId
    ? bank.questionsById[room.currentQuestionId] ?? null
    : null;
  const pickerPlayer = room.categoryPickerId ? room.players[room.categoryPickerId] : null;
  const activeBuzzerPlayer = room.activeBuzzerId ? room.players[room.activeBuzzerId] : null;
  const activeCategoriesMeta = bank.categories.filter((c) =>
    room.activeCategories.includes(c.id),
  );
  const rankedPlayers = getRankedPlayersForRoom(room);
  const allBlocked = areAllPlayersBlocked(room);
  const busyForCurrentState = pendingStatus === room.status;
  const is1z10 = isOneOfTenMode(room);
  const isUnlimited = isUnlimitedRounds(room.totalRounds);
  const roundsLabel = isUnlimited ? '∞' : String(room.totalRounds);
  const isThreeLives = is1z10 && Boolean(room.threeLives);
  const isDoubleStake = is1z10 && room.questionMultiplier === 2;
  const correctPoints = isDoubleStake ? POINTS_CORRECT * 2 : POINTS_CORRECT;
  const otherAlivePlayers =
    is1z10 && pickerPlayer
      ? getAlivePlayers(room)
          .filter((p) => p.id !== pickerPlayer.id)
          .sort((a, b) => a.joinedAt - b.joinedAt)
      : [];
  const finishesAfterReveal = willFinishAfterReveal(room, bank.questions);
  const roomWithMergedHistory = { ...room, usedQuestionIds: effectiveUsedIds };

  async function runAction(expectedStatus: GameStatus | null, fn: () => Promise<void>) {
    setError(null);
    if (expectedStatus) {
      setPendingStatus(expectedStatus);
    }
    try {
      await fn();
    } catch (err) {
      console.error('[HostPage] Błąd wykonania akcji:', err);
      setError(err instanceof Error ? err.message : 'Wystąpił błąd.');
    } finally {
      setPendingStatus((curr) => (curr === expectedStatus ? null : curr));
    }
  }

  async function handleChangeRole() {
    if (!session) return;
    leavingRef.current = true;
    try {
      await releaseHostRole(roomCode, session.sessionId);
    } catch (err) {
      console.error('[HostPage] Błąd zwalniania roli Prowadzącego:', err);
    } finally {
      navigate(`/room/${roomCode}/join`);
    }
  }

  async function handleExitRoom() {
    if (!session) return;
    leavingRef.current = true;
    clearAllRoomSessions(roomCode);
    try {
      await releaseHostRole(roomCode, session.sessionId);
    } catch (err) {
      console.error('[HostPage] Błąd podczas wychodzenia z pokoju:', err);
    } finally {
      navigate('/');
    }
  }

  function handleSelectCategory(catId: CategoryId) {
    if (!room) return;
    void runAction('CATEGORY_SELECT', () =>
      selectCategoryInRoom(roomWithMergedHistory, catId, bank.questions),
    );
  }

  function handleSkipQuestion() {
    if (!room) return;
    void runAction(null, async () => {
      await skipQuestionInRoom(roomWithMergedHistory, bank.questions);
      setSkipNotice(true);
      window.setTimeout(() => setSkipNotice(false), 2000);
    });
  }

  return (
    <div className="studio-bg flex min-h-[100dvh] select-none touch-manipulation flex-col px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-[max(0.875rem,env(safe-area-inset-top))]">
      {/* Górny pasek telefonu Prowadzącego */}
      <header className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#FCE39D] to-[#D99B26] text-[#050814] shadow-[0_0_18px_rgba(245,197,99,0.28)]">
            <Mic className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-bold text-white">{session.nick}</p>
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
              className="text-xs font-semibold uppercase tracking-wider text-[#FCE39D]"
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
        className="mb-3"
      />

      {error && (
        <div className="mb-3 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm font-medium text-rose-200">
          {error}
        </div>
      )}

      {/* Główna zawartość według stanu gry */}
      <main className="flex flex-1 flex-col gap-3">
        {room.status === 'LOBBY' && (
          <div className="prime-stage flex flex-1 flex-col justify-between rounded-3xl p-6 text-center">
            <div className="my-auto">
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-300/35 bg-amber-300/15 text-[#F5C563]">
                <Mic className="h-7 w-7" />
              </div>
              <h1 className="font-display text-4xl font-black tracking-[0.2em] text-white">
                {room.code}
              </h1>
              <p className="mt-2 text-sm text-slate-300">
                <strong className="text-white">{rankedPlayers.length}</strong> graczy ·{' '}
                <strong className="text-[#FCE39D]">
                  {isUnlimited ? '∞ (bez limitu)' : `${room.totalRounds} rund`}
                </strong>
              </p>
              <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-xs font-bold text-[#FCE39D]">
                {is1z10 ? <Target className="h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
                {is1z10 ? '1 z 10' : 'Va Banque'}
                {isThreeLives ? ' · 3 szanse' : ''}
              </div>

              {rankedPlayers.length > 0 && (
                <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                  {rankedPlayers.map((p) => (
                    <span
                      key={p.id}
                      className="rounded-xl border border-white/10 bg-slate-950/75 px-3 py-1 text-xs font-semibold text-slate-200"
                    >
                      {p.name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-5 space-y-3">
              {aiBankSummary.total > 0 && (
                <button
                  type="button"
                  onClick={() => setAiBankOpen(true)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-2xl border border-violet-400/40 bg-violet-500/15 px-4 py-3 text-left transition hover:border-violet-300/60 hover:bg-violet-500/20 active:scale-[0.98]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/20 text-violet-200">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-white">
                          Baza AI ({aiBankSummary.total})
                        </span>
                        {aiBankSummary.fresh > 0 && (
                          <span className="rounded-md border border-amber-300/45 bg-amber-300/20 px-1.5 py-0.5 text-[11px] font-bold text-[#FCE39D]">
                            {aiBankSummary.fresh} świeże
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-violet-200/75">
                        Podgląd i usuwanie pytań · tylko u Ciebie
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-violet-200" />
                </button>
              )}

              {lobbyValidation && !lobbyValidation.canStart && (
                <p className="text-xs font-semibold text-[#FCE39D]">
                  {lobbyValidation.reason}
                </p>
              )}
              <button
                type="button"
                disabled={!lobbyValidation?.canStart || busyForCurrentState}
                onClick={() =>
                  void runAction('LOBBY', () =>
                    startGameInRoom(roomWithMergedHistory, bank.questions),
                  )
                }
                className="prime-btn-gold flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl px-6 py-4 text-lg font-black transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Play className="h-5 w-5 fill-[#050814]" />
                Start
              </button>
            </div>
          </div>
        )}

        {room.status === 'CATEGORY_SELECT' && is1z10 && (
          <div className="flex flex-1 flex-col gap-3">
            <div className="prime-stage rounded-2xl px-4 py-3 text-center">
              <p className="font-display text-base font-bold text-white">
                <span className="text-cyan-300">
                  {room.currentRound} / {roundsLabel}
                </span>{' '}
                · Wybiera{' '}
                <span className="text-[#F5C563]">{pickerPlayer?.name ?? 'Gracz'}</span>
              </p>
            </div>

            {pickerPlayer && (
              <button
                type="button"
                disabled={busyForCurrentState}
                onClick={() =>
                  void runAction('CATEGORY_SELECT', () =>
                    selectTargetPlayerInRoom(roomWithMergedHistory, pickerPlayer.id, bank.questions),
                  )
                }
                className="prime-btn-gold flex w-full cursor-pointer touch-manipulation select-none items-center justify-between rounded-2xl px-5 py-4 text-left font-black transition active:scale-[0.98] disabled:opacity-50"
              >
                <span className="font-display inline-flex items-center gap-2 text-lg">
                  <Flame className="h-5 w-5 fill-current" />
                  Na siebie
                </span>
                <span className="font-display text-xl">2×</span>
              </button>
            )}

            {otherAlivePlayers.length > 0 && (
              <div
                className={`grid gap-2 ${otherAlivePlayers.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}
              >
                {otherAlivePlayers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={busyForCurrentState}
                    onClick={() =>
                      void runAction('CATEGORY_SELECT', () =>
                        selectTargetPlayerInRoom(roomWithMergedHistory, p.id, bank.questions),
                      )
                    }
                    className="flex cursor-pointer touch-manipulation select-none items-center justify-between gap-2 rounded-2xl border border-white/10 bg-slate-950/80 px-3.5 py-3.5 text-left transition hover:border-amber-300/50 active:scale-[0.97] disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <span className="block truncate text-sm font-bold text-white">{p.name}</span>
                      {isThreeLives && <LifeLamps player={p} className="mt-1" />}
                    </div>
                    <span className="shrink-0 rounded-lg border border-white/10 bg-slate-900 px-2 py-0.5 text-xs font-bold tabular-nums text-slate-300">
                      {p.score}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={busyForCurrentState}
              onClick={() =>
                void runAction('CATEGORY_SELECT', () =>
                  selectRandomTargetByHost(roomWithMergedHistory, bank.questions),
                )
              }
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-amber-300/40 bg-amber-300/15 px-4 py-3 text-sm font-bold text-[#FCE39D] transition active:scale-[0.98] disabled:opacity-50"
            >
              <Dices className="h-4 w-4" />
              Losuj
            </button>
          </div>
        )}

        {room.status === 'CATEGORY_SELECT' && !is1z10 && (
          <div className="flex flex-1 flex-col gap-3">
            <div className="prime-stage rounded-2xl px-4 py-3 text-center">
              <p className="font-display text-base font-bold text-white">
                <span className="text-cyan-300">
                  {room.currentRound} / {roundsLabel}
                </span>{' '}
                · Wybiera{' '}
                <span className="text-[#F5C563]">{pickerPlayer?.name ?? 'Gracz'}</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {activeCategoriesMeta.map((cat) => {
                const remaining = remainingCounts?.[cat.id] ?? 0;
                const exhausted = remaining === 0;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    title={cat.name}
                    disabled={exhausted || busyForCurrentState}
                    onClick={() => handleSelectCategory(cat.id)}
                    className={`flex touch-manipulation select-none items-center justify-between gap-2 rounded-2xl border px-3 py-3 text-left transition ${
                      exhausted
                        ? 'cursor-not-allowed border-white/5 bg-slate-950/45 opacity-35'
                        : 'cursor-pointer border-white/10 bg-slate-950/80 hover:border-amber-300/50 active:scale-[0.97]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: exhausted
                            ? 'rgba(30,41,59,0.5)'
                            : `${cat.accentColor}25`,
                          color: exhausted ? '#64748b' : cat.accentColor,
                        }}
                      >
                        <CategoryIcon categoryId={cat.id} className="h-4 w-4" />
                      </span>
                      <span className="truncate text-sm font-bold text-white">
                        {cat.shortName}
                      </span>
                    </div>
                    <span className="shrink-0 rounded-lg border border-white/10 bg-slate-900 px-2 py-0.5 text-xs font-bold text-slate-300">
                      {remaining}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={busyForCurrentState}
              onClick={() =>
                void runAction('CATEGORY_SELECT', () =>
                  selectRandomCategoryByHost(roomWithMergedHistory, bank.questions),
                )
              }
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-amber-300/40 bg-amber-300/15 px-4 py-3 text-sm font-bold text-[#FCE39D] transition active:scale-[0.98] disabled:opacity-50"
            >
              <Dices className="h-4 w-4" />
              Losuj
            </button>
          </div>
        )}

        {(room.status === 'LOCKED' ||
          room.status === 'OPEN' ||
          room.status === 'BUZZED' ||
          room.status === 'REVEAL') && (
          <div className="flex flex-1 flex-col gap-3">
            {/* Pasek kategorii i rundy */}
            <div className="flex items-center justify-between gap-2">
              {currentCategory && (
                <span
                  title={currentCategory.name}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold ${currentCategory.badgeClass}`}
                >
                  <CategoryIcon categoryId={currentCategory.id} className="h-4 w-4" />
                  {currentCategory.shortName}
                </span>
              )}
              <div className="flex items-center gap-1.5">
                {isDoubleStake && room.status === 'BUZZED' && (
                  <span className="prime-btn-gold inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-black">
                    <Flame className="h-3.5 w-3.5 fill-current" />
                    2×
                  </span>
                )}
                <span className="rounded-xl border border-amber-300/20 bg-slate-950/80 px-3 py-1.5 text-xs font-bold text-[#FCE39D]">
                  {room.currentRound} / {roundsLabel}
                </span>
              </div>
            </div>

            {skipNotice && (
              <div className="animate-pop-in rounded-xl border border-amber-300/40 bg-amber-300/15 px-3.5 py-2 text-center text-xs font-bold text-[#FCE39D]">
                Wylosowano inne pytanie
              </div>
            )}

            {/* BUZZED: Zgłoszenie gracza i przyciski Dobrze/Źle od razu na samej górze */}
            {room.status === 'BUZZED' && (
              <div className="flex flex-col gap-2.5">
                <div
                  className={`${
                    isDoubleStake ? 'prime-stage-2x' : 'studio-card-gold'
                  } flex items-center justify-center gap-2.5 rounded-2xl px-4 py-3 text-center`}
                >
                  {is1z10 ? (
                    <Mic className="h-6 w-6 text-[#F5C563]" />
                  ) : (
                    <Zap className="h-6 w-6 fill-[#F5C563] text-[#F5C563]" />
                  )}
                  <p className="font-display text-3xl font-black text-white">
                    {activeBuzzerPlayer?.name ?? 'Gracz'}
                  </p>
                  {isThreeLives && activeBuzzerPlayer && <LifeLamps player={activeBuzzerPlayer} />}
                </div>

                <div className="rounded-2xl border border-emerald-400/45 bg-emerald-500/15 px-4 py-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                    Odpowiedź
                  </p>
                  <p className="font-display mt-0.5 text-lg font-black text-white">
                    {currentQuestion?.answer}
                  </p>
                  {currentQuestion?.aliases && currentQuestion.aliases.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-slate-300">Zaliczyć też:</span>
                      {currentQuestion.aliases.map((al) => (
                        <span
                          key={al}
                          className="rounded-md border border-white/10 bg-slate-950/75 px-2 py-0.5 font-semibold text-slate-100"
                        >
                          {al}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={busyForCurrentState}
                    onClick={() => void runAction('BUZZED', () => markCorrectInRoom(room))}
                    className="flex cursor-pointer touch-manipulation select-none flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-300/60 bg-gradient-to-b from-emerald-400 to-emerald-500 px-4 py-4 text-center font-black text-[#050814] shadow-lg shadow-emerald-500/25 active:scale-[0.97] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-7 w-7" />
                    <span className="text-base">Dobrze</span>
                    <span className="text-xs font-bold opacity-85">{`+${correctPoints} pkt`}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyForCurrentState}
                    onClick={() => void runAction('BUZZED', () => markWrongInRoom(room))}
                    className="flex cursor-pointer touch-manipulation select-none flex-col items-center justify-center gap-1 rounded-2xl border border-rose-400/60 bg-gradient-to-b from-rose-500 to-rose-600 px-4 py-4 text-center font-black text-white shadow-lg shadow-rose-500/25 active:scale-[0.97] disabled:opacity-50"
                  >
                    <XCircle className="h-7 w-7" />
                    <span className="text-base">Źle</span>
                    <span className="text-xs font-bold opacity-90">
                      {is1z10
                        ? isThreeLives
                          ? '-1 szansa'
                          : `${POINTS_1Z10_WRONG} pkt`
                        : `${POINTS_WRONG} pkt`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* REVEAL: Podsumowanie i przycisk DALEJ na samej górze */}
            {room.status === 'REVEAL' && (
              <div className="flex flex-col gap-2.5">
                <div
                  className={`rounded-2xl border px-4 py-2.5 text-center text-sm font-bold ${
                    room.lastOutcome.type === 'WRONG'
                      ? 'border-rose-400/45 bg-rose-500/15 text-rose-100'
                      : 'border-cyan-400/35 bg-cyan-500/10 text-cyan-100'
                  }`}
                >
                  {room.lastOutcome.type === 'CORRECT'
                    ? `${room.lastOutcome.playerName} +${room.lastOutcome.delta}`
                    : room.lastOutcome.type === 'WRONG'
                      ? `${room.lastOutcome.playerName} ${room.lastOutcome.delta}${
                          isThreeLives ? ' · -1 szansa' : ''
                        }`
                      : 'Nikt nie trafił'}
                </div>

                <button
                  type="button"
                  disabled={busyForCurrentState}
                  onClick={() =>
                    void runAction('REVEAL', () =>
                      nextRoundInRoom(roomWithMergedHistory, bank.questions),
                    )
                  }
                  className="prime-btn-gold flex w-full cursor-pointer touch-manipulation select-none flex-col items-center justify-center rounded-2xl px-6 py-4 active:scale-[0.98] disabled:opacity-50"
                >
                  <span className="flex items-center gap-2 text-xl font-black">
                    {finishesAfterReveal ? 'Podium' : 'Dalej'}
                    <ArrowRight className="h-6 w-6" />
                  </span>
                  {!finishesAfterReveal &&
                    (is1z10 ? (
                      <span className="mt-0.5 text-xs font-bold opacity-80">
                        {room.lastOutcome.type === 'CORRECT' && pickerPlayer
                          ? `Wybiera: ${pickerPlayer.name}`
                          : 'Losowanie'}
                      </span>
                    ) : (
                      pickerPlayer && (
                        <span className="mt-0.5 text-xs font-bold opacity-80">
                          Wybiera: {pickerPlayer.name}
                        </span>
                      )
                    ))}
                </button>
              </div>
            )}

            {/* Karta pytania + odpowiedzi (w BUZZED odpowiedź była już wyżej, więc pokazujemy kompaktowo pytanie) */}
            <div className="prime-stage rounded-3xl p-4">
              <p className="text-base font-bold leading-snug text-white">
                {currentQuestion?.question ??
                  (room.currentQuestionId
                    ? 'Brak pytania — odśwież ekran.'
                    : 'Ładowanie...')}
              </p>

              {room.status !== 'BUZZED' && (
                <div className="mt-3 rounded-2xl border border-emerald-400/45 bg-emerald-500/15 p-3.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                    Odpowiedź
                  </p>
                  <p className="font-display mt-0.5 text-lg font-black text-white">
                    {currentQuestion?.answer}
                  </p>
                  {currentQuestion?.aliases && currentQuestion.aliases.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-slate-300">Zaliczyć też:</span>
                      {currentQuestion.aliases.map((al) => (
                        <span
                          key={al}
                          className="rounded-md border border-white/10 bg-slate-950/75 px-2 py-0.5 font-semibold text-slate-100"
                        >
                          {al}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Akcje sterowania dla LOCKED, OPEN i przycisk awaryjny w BUZZED */}
            {room.status === 'LOCKED' && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={busyForCurrentState}
                  onClick={() => void runAction('LOCKED', () => unlockBuzzersInRoom(room))}
                  className="flex w-full cursor-pointer touch-manipulation select-none items-center justify-center gap-2.5 rounded-2xl border border-emerald-300/60 bg-gradient-to-b from-emerald-400 to-emerald-500 px-6 py-4 text-lg font-black text-[#050814] shadow-lg shadow-emerald-500/25 transition active:scale-[0.98] disabled:opacity-50"
                >
                  <Unlock className="h-6 w-6" />
                  Odblokuj buzzery
                </button>
                <button
                  type="button"
                  disabled={busyForCurrentState}
                  onClick={() => void runAction('LOCKED', () => revealNoWinnerInRoom(room))}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm font-semibold text-slate-300 active:scale-[0.98] disabled:opacity-50"
                >
                  <Eye className="h-4 w-4" />
                  Pokaż odpowiedź
                </button>
              </div>
            )}

            {room.status === 'OPEN' && (
              <div className="flex flex-col gap-2.5">
                <div
                  className={`rounded-2xl border px-4 py-3.5 text-center ${
                    allBlocked
                      ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                      : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200'
                  }`}
                >
                  {allBlocked ? (
                    <p className="text-sm font-bold">Wszyscy zablokowani</p>
                  ) : (
                    <p className="text-sm font-bold">Buzzery otwarte</p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busyForCurrentState}
                  onClick={() => void runAction('OPEN', () => revealNoWinnerInRoom(room))}
                  className={`flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-5 py-4 text-base font-bold transition active:scale-[0.98] disabled:opacity-50 ${
                    allBlocked
                      ? 'prime-btn-gold'
                      : 'border border-white/10 bg-slate-950/80 text-slate-200'
                  }`}
                >
                  <Eye className="h-5 w-5" />
                  Pokaż odpowiedź
                </button>
              </div>
            )}

            {room.status === 'BUZZED' && !is1z10 && (
              <button
                type="button"
                disabled={busyForCurrentState}
                onClick={() => void runAction('BUZZED', () => revealNoWinnerInRoom(room))}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-2.5 text-xs font-semibold text-slate-300 active:scale-[0.98] disabled:opacity-50"
              >
                <Eye className="h-4 w-4" />
                Pokaż odpowiedź na TV (nikt nie odpowiada)
              </button>
            )}

            {(room.status === 'LOCKED' || room.status === 'OPEN' || room.status === 'BUZZED') && (
              <button
                type="button"
                disabled={busyForCurrentState}
                onClick={handleSkipQuestion}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-950/75 px-4 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-amber-300/35 hover:text-[#FCE39D] active:scale-[0.98] disabled:opacity-50"
              >
                <SkipForward className="h-4 w-4" />
                Pomiń / podmień pytanie
              </button>
            )}
          </div>
        )}

        {room.status === 'FINISHED' && (
          <div className="prime-stage flex flex-1 flex-col justify-between rounded-3xl p-6 text-center">
            <div className="my-auto">
              <h2 className="font-display text-3xl font-black text-[#FCE39D]">Koniec gry</h2>
              {rankedPlayers.length > 0 && (
                <div className="mt-4 flex flex-col gap-1.5 text-left">
                  {rankedPlayers.slice(0, 3).map((p, idx) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-2 text-sm"
                    >
                      <span className="font-bold text-white">
                        #{idx + 1} {p.name}
                      </span>
                      <span className="font-bold tabular-nums text-[#FCE39D]">{p.score} pkt</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={busyForCurrentState}
              onClick={() =>
                void runAction('FINISHED', () => restartGameInRoom(room, history.usedIds))
              }
              className="prime-btn-gold mt-5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-6 py-4 text-base font-black active:scale-[0.98] disabled:opacity-50"
            >
              <RotateCcw className="h-5 w-5" />
              Zagraj ponownie
            </button>
          </div>
        )}

        {/* Powrót do lobby lub zakończenie gry przed czasem */}
        {room.status !== 'LOBBY' && room.status !== 'FINISHED' && (
          <div className="mt-1">
            {confirmAction === 'lobby' ? (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-cyan-400/35 bg-cyan-500/10 px-3.5 py-2.5 text-xs">
                <span className="font-bold text-cyan-100">Wrócić do lobby?</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyForCurrentState}
                    onClick={() =>
                      void runAction(null, async () => {
                        setConfirmAction(null);
                        await restartGameInRoom(room, history.usedIds);
                      })
                    }
                    className="cursor-pointer rounded-xl border border-cyan-300/60 bg-cyan-400 px-3 py-1.5 font-black text-slate-950 disabled:opacity-50"
                  >
                    Tak, lobby
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="cursor-pointer rounded-xl border border-white/15 bg-slate-950 px-2.5 py-1.5 font-semibold text-slate-300"
                  >
                    Anuluj
                  </button>
                </div>
              </div>
            ) : confirmAction === 'podium' ? (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-300/35 bg-amber-300/10 px-3.5 py-2.5 text-xs">
                <span className="font-bold text-[#FCE39D]">Przejść na Podium?</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyForCurrentState}
                    onClick={() =>
                      void runAction(null, async () => {
                        setConfirmAction(null);
                        await finishGameInRoom(room);
                      })
                    }
                    className="prime-btn-gold cursor-pointer rounded-xl px-3 py-1.5 font-black disabled:opacity-50"
                  >
                    Tak, Podium
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="cursor-pointer rounded-xl border border-white/15 bg-slate-950 px-2.5 py-1.5 font-semibold text-slate-300"
                  >
                    Anuluj
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmAction('lobby')}
                  className="flex cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-slate-950/65 px-3 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-cyan-400/40 hover:text-cyan-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Wróć do lobby
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction('podium')}
                  className="flex cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-slate-950/65 px-3 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-amber-300/35 hover:text-[#FCE39D]"
                >
                  <Flag className="h-3.5 w-3.5" />
                  Zakończ · Podium
                </button>
              </div>
            )}
          </div>
        )}

        {/* Rozwijana lista graczy z ręczną korektą punktów */}
        <section className="studio-card mt-auto rounded-2xl">
          <button
            type="button"
            onClick={() => setPlayersOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between px-4 py-3.5 text-left"
          >
            <span className="flex items-center gap-2 text-sm font-bold text-white">
              <Users className="h-4 w-4 text-cyan-400" />
              Gracze ({rankedPlayers.length})
            </span>
            {playersOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {playersOpen && (
            <div className="flex flex-col gap-2 border-t border-white/10 px-4 py-3">
              {rankedPlayers.length === 0 ? (
                <p className="text-xs text-slate-400">Brak uczestników w pokoju.</p>
              ) : (
                rankedPlayers.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/75 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">{p.name}</p>
                      <div className="flex items-center gap-2">
                        <p className="text-xs tabular-nums text-slate-400">{p.score} pkt</p>
                        {isThreeLives && <LifeLamps player={p} />}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void runAction(null, () => adjustScoreInRoom(room, p.id, -1))}
                        aria-label={`Odejmij 1 punkt graczowi ${p.name}`}
                        className="flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-200 active:scale-95"
                      >
                        <Minus className="h-3.5 w-3.5" />1
                      </button>
                      <button
                        type="button"
                        onClick={() => void runAction(null, () => adjustScoreInRoom(room, p.id, 1))}
                        aria-label={`Dodaj 1 punkt graczowi ${p.name}`}
                        className="flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-200 active:scale-95"
                      >
                        <Plus className="h-3.5 w-3.5" />1
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(null, () => removePlayerInRoom(room.code, p.id))
                        }
                        aria-label={`Usuń gracza ${p.name}`}
                        title={`Usuń gracza ${p.name} z pokoju`}
                        className="flex cursor-pointer items-center justify-center rounded-lg border border-rose-500/40 bg-rose-500/20 p-1.5 text-rose-200 active:scale-95"
                      >
                        <UserX className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      </main>

      <HostAiBankModal
        open={aiBankOpen}
        room={room}
        aiPools={aiPools}
        effectiveUsedIds={effectiveUsedIds}
        isAdmin={isAdmin}
        adminUser={adminUser}
        onClose={() => setAiBankOpen(false)}
      />
    </div>
  );
}
