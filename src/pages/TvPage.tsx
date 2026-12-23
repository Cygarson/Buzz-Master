import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  Crown,
  Flame,
  Loader2,
  Lock,
  Medal,
  Mic,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Target,
  Trophy,
  Unlock,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { AiCategoryModal } from '../components/AiCategoryModal';
import { CategoryIcon } from '../components/CategoryIcon';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { LifeLamps } from '../components/LifeLamps';
import { RoomLoadingScreen } from '../components/RoomLoadingScreen';
import { RoomNotFound } from '../components/RoomNotFound';
import { TvSettingsModal } from '../components/TvSettingsModal';
import { useAdminAuth } from '../hooks/useAdminAuth';
import { useQuestionBank } from '../hooks/useQuestionBank';
import { useWakeLock } from '../hooks/useWakeLock';
import { generatePodiumAwards } from '../services/geminiService';
import { recordPlayedQuestionInHistory } from '../services/questionBankService';
import {
  closeRoom,
  restartGameInRoom,
  resyncRoom,
  savePodiumAwardsInRoom,
  subscribeToRoom,
  updateLobbySettings,
  type ConnectionStatus,
} from '../services/roomService';
import { APP_VERSION } from '../version';
import type { CategoryId, GameMode, PlayerAward, RoomDoc } from '../types/game';
import {
  POINTS_WRONG,
  ROUND_OPTIONS,
  getAlivePlayers,
  getPlayerLives,
  getRankedPlayersForRoom,
  getRemainingCountsByCategory,
  getTotalCountsByCategory,
  isOneOfTenMode,
  isPlayerEliminated,
  isRoomExpired,
  isUnlimitedRounds,
  validateLobbyStart,
} from '../utils/gameLogic';
import { mergeUniqueStrings } from '../utils/questionPool';
import { checkForAppUpdateAndReload, getEstimatedServerNow } from '../utils/appUpdate';
import {
  isAudioUnlocked,
  isSoundEnabled,
  playAnswerReveal,
  playBuzzerPress,
  playBuzzersOpen,
  playCategoryQuestion,
  playCorrectAnswer,
  playPlayerJoin,
  playPodiumFinale,
  playWrongAnswer,
  startAudioKeepAlive,
  stopAudioKeepAlive,
  subscribeAudioUnlock,
  toggleSound,
  unlockAudio,
} from '../utils/soundEffects';

export function TvPage() {
  const { code = '' } = useParams();
  const roomCode = code.toUpperCase();
  const navigate = useNavigate();

  const [room, setRoom] = useState<RoomDoc | null | undefined>(undefined);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('syncing');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());
  const [audioUnlocked, setAudioUnlocked] = useState(() => isAudioUnlocked());
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [drawRollName, setDrawRollName] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiModalState, setAiModalState] = useState<{
    open: boolean;
    mode: 'new' | 'extend';
    categoryId: CategoryId | null;
  }>({ open: false, mode: 'new', categoryId: null });
  const [awardsLoading, setAwardsLoading] = useState(false);
  const [confirmReturnLobby, setConfirmReturnLobby] = useState(false);

  const { aiPools, bank, history, poolsLoaded } = useQuestionBank();
  const { user: adminUser, isAdmin } = useAdminAuth();

  const prevRoomRef = useRef<RoomDoc | null>(null);
  const latestRoomRef = useRef<RoomDoc | null>(null);
  latestRoomRef.current = room ?? null;
  const missingQuestionCheckedRef = useRef<string | null>(null);
  const hasSeenRoomForRollRef = useRef(false);
  const lastRolledKeyRef = useRef<string | null>(null);
  const recordedHistoryIdsRef = useRef<Set<string>>(new Set());
  const awardsRequestedKeyRef = useRef<string | null>(null);
  const autoLobbyKeyRef = useRef<string | null>(null);

  const isExpired = Boolean(room && isRoomExpired(room, getEstimatedServerNow()));
  useWakeLock(Boolean(room && !isExpired));

  useEffect(() => {
    const unsub = subscribeToRoom(
      roomCode,
      (data) => setRoom(data),
      (status) => setConnectionStatus(status),
      (err) => setSyncError(err ? err.message : null),
    );
    return unsub;
  }, [roomCode]);

  // Stałe odblokowywanie i podtrzymywanie AudioContext (obsługuje też Safari/HDMI po uśpieniu)
  useEffect(() => {
    const unsubAudio = subscribeAudioUnlock(setAudioUnlocked);
    startAudioKeepAlive();

    const handleInteraction = (e: Event) => {
      // Nie odblokowuj z window przed obsługą kliknięcia na samym przycisku głośnika
      // (w przeciwnym razie pointerdown odblokowuje, a click natychmiast wycisza dźwięk).
      const target = e.target as HTMLElement | null;
      if (target && typeof target.closest === 'function' && target.closest('[data-sound-toggle]')) {
        return;
      }
      if (isSoundEnabled() && !isAudioUnlocked()) {
        void unlockAudio(false);
      }
    };
    const handleWake = () => {
      if (document.visibilityState === 'visible' && isSoundEnabled()) {
        void unlockAudio(false);
      }
    };

    window.addEventListener('pointerdown', handleInteraction, { passive: true });
    window.addEventListener('touchstart', handleInteraction, { passive: true });
    window.addEventListener('click', handleInteraction, { passive: true });
    window.addEventListener('keydown', handleInteraction);
    window.addEventListener('pageshow', handleWake);
    window.addEventListener('focus', handleWake);
    document.addEventListener('visibilitychange', handleWake);

    return () => {
      unsubAudio();
      stopAudioKeepAlive();
      window.removeEventListener('pointerdown', handleInteraction);
      window.removeEventListener('touchstart', handleInteraction);
      window.removeEventListener('click', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
      window.removeEventListener('pageshow', handleWake);
      window.removeEventListener('focus', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, []);

  // Jeśli Prowadzący wylosował nowsze pytanie spoza starego bundle'a, sprawdź aktualizację
  useEffect(() => {
    if (!poolsLoaded) return;
    const qId = room?.currentQuestionId;
    if (!qId || bank.questionsById[qId] || missingQuestionCheckedRef.current === qId) return;
    missingQuestionCheckedRef.current = qId;
    console.error(`[TvPage] Brak pytania o ID "${qId}" w lokalnej bazie — sprawdzam aktualizację.`);
    void checkForAppUpdateAndReload(true);
  }, [room?.currentQuestionId, bank.questionsById, poolsLoaded]);

  // Zapisuj każde rozegrane pytanie w chmurowej i lokalnej historii bez powtórek
  useEffect(() => {
    if (!room || room.closed) return;
    const qId = room.currentQuestionId;
    if (!qId || recordedHistoryIdsRef.current.has(qId)) return;
    const question = bank.questionsById[qId];
    if (!question) return;
    recordedHistoryIdsRef.current.add(qId);
    void recordPlayedQuestionInHistory(question);
  }, [room, bank.questionsById]);

  // Automatyczne czyszczenie komunikatu informacyjnego po 5 sekundach
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(id);
  }, [notice]);

  // Automatyczne anulowanie potwierdzenia „Wróć do lobby” na ekranie TV po 4 sekundach
  useEffect(() => {
    if (!confirmReturnLobby) return;
    const id = window.setTimeout(() => setConfirmReturnLobby(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmReturnLobby]);

  useEffect(() => {
    if (room?.status === 'LOBBY' || room?.status === 'FINISHED') {
      setConfirmReturnLobby(false);
    }
  }, [room?.status]);

  // Zabezpieczenie: jeśli w trakcie gry pokój stracił Prowadzącego (np. ze starszej wersji klienta),
  // automatycznie przywróć go do LOBBY, aby gra nie utknęła.
  useEffect(() => {
    if (
      !room ||
      room.closed ||
      room.hostId !== null ||
      room.status === 'LOBBY' ||
      room.status === 'FINISHED'
    ) {
      return;
    }
    const key = `${room.code}:${room.gameVersion}:${room.status}`;
    if (autoLobbyKeyRef.current === key) return;
    autoLobbyKeyRef.current = key;
    void restartGameInRoom(room, history.usedIds)
      .then(() => {
        setNotice('Prowadzący opuścił grę — pokój wrócił do lobby.');
      })
      .catch((err) => {
        console.error('[TvPage] Błąd automatycznego powrotu do lobby:', err);
      });
  }, [room, history.usedIds]);

  // Gala nagród AI na ekranie Podium (1 wywołanie na zakończoną grę)
  const roomStatus = room?.status ?? null;
  const roomClosed = room?.closed === true;
  const roomGameVersion = room?.gameVersion ?? 0;
  const roomAwardsVersion = room?.podiumAwardsGameVersion ?? 0;
  const roomAwardsCount = room?.podiumAwards?.length ?? 0;

  useEffect(() => {
    const currentRoom = latestRoomRef.current;
    if (!currentRoom || roomClosed || roomStatus !== 'FINISHED') {
      setAwardsLoading(false);
      return;
    }
    if (roomAwardsVersion === roomGameVersion && roomAwardsCount > 0) {
      setAwardsLoading(false);
      return;
    }
    if (!isAdmin || !history.galaAwardsEnabled || Object.keys(currentRoom.players).length === 0) {
      setAwardsLoading(false);
      return;
    }

    const requestKey = `${currentRoom.code}:${roomGameVersion}`;
    if (awardsRequestedKeyRef.current === requestKey) return;
    awardsRequestedKeyRef.current = requestKey;

    setAwardsLoading(true);
    void generatePodiumAwards(currentRoom)
      .then((awards) => {
        if (awards.length === 0) return;
        return savePodiumAwardsInRoom(currentRoom.code, roomGameVersion, awards);
      })
      .catch((err) => {
        console.error('[TvPage] Błąd generowania Gali Nagród AI:', err);
      })
      .finally(() => {
        setAwardsLoading(false);
      });
  }, [
    roomCode,
    roomClosed,
    roomStatus,
    roomGameVersion,
    roomAwardsVersion,
    roomAwardsCount,
    isAdmin,
    history.galaAwardsEnabled,
  ]);

  // Odtwarzanie efektów dźwiękowych na podstawie przejść stanów w Firestore
  useEffect(() => {
    if (!room || room.closed) return;
    const prev = prevRoomRef.current;
    prevRoomRef.current = room;

    if (!prev) return; // Pomiń pierwszy snapshot przy załadowaniu strony

    if (prev.hostId && !room.hostId && prev.status !== 'LOBBY' && room.status === 'LOBBY') {
      setNotice('Prowadzący opuścił grę — pokój wrócił do lobby.');
    }

    if (prev.gameVersion !== room.gameVersion) return;

    const prevPlayerCount = Object.keys(prev.players).length;
    const nextPlayerCount = Object.keys(room.players).length;
    if (nextPlayerCount > prevPlayerCount) {
      playPlayerJoin();
    }

    if (room.wrongAnswerNonce > prev.wrongAnswerNonce) {
      playWrongAnswer();
    }

    const is1z10 = isOneOfTenMode(room);
    if (
      room.status === 'LOCKED' &&
      (prev.status !== 'LOCKED' || prev.currentQuestionId !== room.currentQuestionId)
    ) {
      playCategoryQuestion();
    } else if (room.status === 'OPEN' && prev.status !== 'OPEN' && prev.status !== 'BUZZED') {
      playBuzzersOpen();
    } else if (
      room.status === 'BUZZED' &&
      (prev.status !== 'BUZZED' ||
        prev.currentQuestionId !== room.currentQuestionId ||
        (room.activeBuzzerId && room.activeBuzzerId !== prev.activeBuzzerId))
    ) {
      if (is1z10) {
        playCategoryQuestion();
      } else {
        playBuzzerPress();
      }
    } else if (room.status === 'REVEAL' && prev.status !== 'REVEAL') {
      if (room.lastOutcome.type === 'CORRECT') {
        playCorrectAnswer();
      } else if (room.lastOutcome.type === 'NO_ONE') {
        playAnswerReveal();
      }
    } else if (room.status === 'FINISHED' && prev.status !== 'FINISHED') {
      playPodiumFinale();
    }
  }, [room]);

  // Krótka lokalna animacja losowania gracza na TV w trybie 1 z 10 (bez dodatkowych zapisów w Firestore)
  useEffect(() => {
    if (!room || room.closed) {
      setDrawRollName(null);
      return;
    }
    if (!hasSeenRoomForRollRef.current) {
      hasSeenRoomForRollRef.current = true;
      lastRolledKeyRef.current = `${room.gameVersion}:${room.currentRound}:${room.currentQuestionId ?? ''}`;
      return;
    }
    if (
      !isOneOfTenMode(room) ||
      room.status !== 'BUZZED' ||
      room.turnAssignedBy !== 'draw' ||
      !room.currentQuestionId
    ) {
      setDrawRollName(null);
      return;
    }
    const rollKey = `${room.gameVersion}:${room.currentRound}:${room.currentQuestionId}`;
    if (lastRolledKeyRef.current === rollKey) return;
    lastRolledKeyRef.current = rollKey;

    const alive = getAlivePlayers(room);
    if (alive.length <= 1) {
      setDrawRollName(null);
      return;
    }

    let tick = 0;
    setDrawRollName(alive[0].name);
    const intervalId = window.setInterval(() => {
      tick += 1;
      if (tick >= 5) {
        window.clearInterval(intervalId);
        setDrawRollName(null);
        return;
      }
      setDrawRollName(alive[tick % alive.length].name);
    }, 140);

    return () => {
      window.clearInterval(intervalId);
      setDrawRollName(null);
    };
  }, [room]);

  const totalCounts = useMemo(() => getTotalCountsByCategory(bank.questions), [bank.questions]);

  const effectiveUsedIds = useMemo(() => {
    if (!room) return history.usedIds;
    return mergeUniqueStrings(room.usedQuestionIds, history.usedIds);
  }, [room, history.usedIds]);

  const remainingCounts = useMemo(() => {
    if (!room) return totalCounts;
    return getRemainingCountsByCategory(
      room.activeCategories,
      effectiveUsedIds,
      bank.questions,
    );
  }, [room, effectiveUsedIds, bank.questions, totalCounts]);

  const remainingAllCategories = useMemo(
    () =>
      getRemainingCountsByCategory(
        bank.categories.map((c) => c.id),
        effectiveUsedIds,
        bank.questions,
      ),
    [bank.categories, effectiveUsedIds, bank.questions],
  );

  const usedInCurrentBankCount = useMemo(() => {
    const usedSet = new Set(effectiveUsedIds);
    let count = 0;
    for (const q of bank.questions) {
      if (usedSet.has(q.id)) count += 1;
    }
    return count;
  }, [effectiveUsedIds, bank.questions]);

  const rankedPlayers = useMemo(
    () => (room ? getRankedPlayersForRoom(room) : []),
    [room],
  );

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

  async function handleRefresh() {
    setRefreshing(true);
    setActionError(null);
    setSyncError(null);
    try {
      const reloaded = await checkForAppUpdateAndReload(true);
      if (reloaded) return;
      await resyncRoom(roomCode);
    } catch (err) {
      console.error('[TvPage] Błąd odświeżania stanu pokoju:', err);
      setSyncError(err instanceof Error ? err.message : 'Nie udało się odświeżyć stanu pokoju.');
    } finally {
      setRefreshing(false);
    }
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

  const joinUrl = `${window.location.origin}/?room=${room.code}&v=${APP_VERSION}`;
  const currentCategory = room.currentCategoryId
    ? bank.categoriesById[room.currentCategoryId] ?? null
    : null;
  const currentQuestion = room.currentQuestionId
    ? bank.questionsById[room.currentQuestionId] ?? null
    : null;
  const isMissingQuestion = Boolean(poolsLoaded && room.currentQuestionId && !currentQuestion);
  const awardsByPlayerId = Object.fromEntries(
    (room.podiumAwards ?? []).map((a) => [a.playerId, a]),
  ) as Record<string, PlayerAward>;
  const pickerPlayer = room.categoryPickerId ? room.players[room.categoryPickerId] : null;
  const activeBuzzerPlayer = room.activeBuzzerId ? room.players[room.activeBuzzerId] : null;
  const participantsList = Object.values(room.players).sort((a, b) => a.joinedAt - b.joinedAt);
  const is1z10 = isOneOfTenMode(room);
  const isThreeLives = is1z10 && Boolean(room.threeLives);
  const isDoubleStake =
    is1z10 &&
    (room.status === 'BUZZED' || room.status === 'REVEAL') &&
    room.questionMultiplier === 2 &&
    !drawRollName;
  const otherAlivePlayers =
    is1z10 && pickerPlayer
      ? getAlivePlayers(room)
          .filter((p) => p.id !== pickerPlayer.id)
          .sort((a, b) => a.joinedAt - b.joinedAt)
      : [];
  const wrongOutcomePlayer =
    room.lastOutcome.type === 'WRONG' && room.lastOutcome.playerId
      ? room.players[room.lastOutcome.playerId]
      : null;

  async function handleModeChange(mode: GameMode) {
    if (!room || room.status !== 'LOBBY') return;
    setActionError(null);
    try {
      await updateLobbySettings(room.code, { gameMode: mode });
    } catch (err) {
      console.error('[TvPage] Błąd zmiany trybu gry:', err);
      setActionError(err instanceof Error ? err.message : 'Nie udało się zmienić trybu gry.');
    }
  }

  async function handleToggleThreeLives() {
    if (!room || room.status !== 'LOBBY') return;
    setActionError(null);
    try {
      await updateLobbySettings(room.code, { threeLives: !room.threeLives });
    } catch (err) {
      console.error('[TvPage] Błąd zmiany opcji 3 szanse:', err);
      setActionError(err instanceof Error ? err.message : 'Nie udało się zapisać ustawienia.');
    }
  }

  function handleToggleSound() {
    if (soundOn && !audioUnlocked) {
      void unlockAudio(true);
      return;
    }
    const next = toggleSound();
    setSoundOn(next);
  }

  async function handleRoundsChange(rounds: number) {
    if (!room || room.status !== 'LOBBY') return;
    setActionError(null);
    try {
      await updateLobbySettings(room.code, { totalRounds: rounds });
    } catch (err) {
      console.error('[TvPage] Błąd zmiany liczby rund:', err);
      setActionError(err instanceof Error ? err.message : 'Nie udało się zmienić liczby rund.');
    }
  }

  async function handleToggleCategory(catId: CategoryId) {
    if (!room || room.status !== 'LOBBY') return;
    setActionError(null);
    const exists = room.activeCategories.includes(catId);
    const next = exists
      ? room.activeCategories.filter((id) => id !== catId)
      : [...room.activeCategories, catId];
    try {
      await updateLobbySettings(room.code, { activeCategories: next });
    } catch (err) {
      console.error('[TvPage] Błąd przełączania kategorii:', err);
      setActionError(err instanceof Error ? err.message : 'Nie udało się zapisać kategorii.');
    }
  }

  async function handleCloseRoom() {
    if (!room) return;
    setBusy(true);
    try {
      await closeRoom(room.code);
      navigate('/');
    } catch (err) {
      console.error('[TvPage] Błąd zamykania pokoju:', err);
      setActionError(err instanceof Error ? err.message : 'Nie udało się zamknąć pokoju.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestart() {
    if (!room) return;
    setActionError(null);
    setBusy(true);
    try {
      await restartGameInRoom(room, history.usedIds);
    } catch (err) {
      console.error('[TvPage] Błąd resetowania gry:', err);
      setActionError(err instanceof Error ? err.message : 'Nie udało się zresetować gry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`${
        isDoubleStake ? 'studio-bg-2x' : 'studio-bg'
      } flex min-h-[100dvh] flex-col px-6 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] transition-colors lg:h-[100dvh] lg:overflow-hidden lg:px-10 lg:py-5`}
    >
      {/* Pasek nagłówka TV */}
      <header className="mb-4 flex shrink-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/"
            className="font-display flex items-center gap-2 whitespace-nowrap text-2xl font-bold tracking-tight text-white hover:opacity-90"
          >
            <Zap className="h-7 w-7 fill-[#F5C563] text-[#F5C563] drop-shadow-[0_0_12px_rgba(245,197,99,0.45)]" />
            BUZZ <span className="text-[#F5C563]">MASTER</span>
          </Link>
          <span
            title={
              connectionStatus === 'live'
                ? 'Połączono na żywo'
                : connectionStatus === 'offline'
                  ? 'Offline'
                  : 'Synchronizacja...'
            }
            className="font-display inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-amber-300/35 bg-amber-300/10 px-3.5 py-1 text-base font-bold tracking-[0.22em] text-[#FCE39D] shadow-[0_0_20px_rgba(245,197,99,0.12)]"
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                connectionStatus === 'live'
                  ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                  : connectionStatus === 'offline'
                    ? 'bg-rose-400'
                    : 'animate-pulse bg-[#F5C563]'
              }`}
            />
            {room.code}
          </span>
          {room.status !== 'LOBBY' && room.status !== 'FINISHED' && (
            <>
              <span className="whitespace-nowrap rounded-xl border border-amber-300/25 bg-slate-950/80 px-3.5 py-1 text-base font-bold text-slate-200">
                <span className="text-[#F5C563]">{room.currentRound}</span> /{' '}
                {isUnlimitedRounds(room.totalRounds) ? '∞' : room.totalRounds}
              </span>
              {is1z10 && (
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/35 bg-amber-300/15 px-3 py-1 text-sm font-bold text-[#FCE39D]">
                  <Target className="h-4 w-4 text-[#F5C563]" />
                  1 z 10
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {room.hostName && (
            <div className="hidden items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-sm font-semibold text-white md:flex">
              <Mic className="h-4 w-4 text-[#F5C563]" />
              {room.hostName}
            </div>
          )}
          <button
            type="button"
            data-sound-toggle="true"
            onClick={handleToggleSound}
            aria-label={soundOn ? (audioUnlocked ? 'Dźwięk: WŁ' : 'Odblokuj dźwięk') : 'Dźwięk: WYŁ'}
            title={
              soundOn && !audioUnlocked
                ? 'Kliknij, aby odblokować dźwięk'
                : soundOn
                  ? 'Dźwięk: WŁ'
                  : 'Dźwięk: WYŁ'
            }
            className={`flex cursor-pointer touch-manipulation select-none items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-sm font-bold transition ${
              soundOn && audioUnlocked
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : soundOn
                  ? 'border-amber-300/50 bg-amber-300/15 text-[#FCE39D] hover:bg-amber-300/25'
                  : 'border-amber-300/15 bg-slate-950/80 text-slate-400 hover:text-slate-200'
            }`}
          >
            {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            {soundOn && !audioUnlocked && <span className="text-xs">Odblokuj dźwięk</span>}
          </button>
          {room.status !== 'LOBBY' && room.status !== 'FINISHED' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!confirmReturnLobby) {
                  setConfirmReturnLobby(true);
                  return;
                }
                setConfirmReturnLobby(false);
                void handleRestart();
              }}
              aria-label="Wróć do lobby"
              title={confirmReturnLobby ? 'Kliknij ponownie, aby wrócić do lobby' : 'Wróć do lobby'}
              className={`flex cursor-pointer touch-manipulation select-none items-center gap-1.5 whitespace-nowrap rounded-xl border p-2 text-xs font-bold transition disabled:opacity-50 ${
                confirmReturnLobby
                  ? 'border-cyan-300/60 bg-cyan-400/20 px-2.5 text-cyan-100'
                  : 'border-amber-300/20 bg-slate-950/80 text-slate-200 hover:border-cyan-400/45 hover:text-cyan-200'
              }`}
            >
              <RotateCcw className="h-4 w-4" />
              {confirmReturnLobby && <span>Lobby?</span>}
            </button>
          )}
          {room.status === 'LOBBY' && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Ustawienia"
              title="Ustawienia (konto AI, historia pytań, baza AI)"
              className="relative flex cursor-pointer touch-manipulation select-none items-center justify-center rounded-xl border border-amber-300/25 bg-slate-950/80 p-2 text-slate-200 transition hover:border-amber-300/50 hover:text-[#FCE39D]"
            >
              <Settings className="h-4 w-4" />
              {isAdmin && (
                <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-[#050814] bg-emerald-400" />
              )}
            </button>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            aria-label="Odśwież stan pokoju"
            title="Odśwież stan pokoju"
            className="flex cursor-pointer touch-manipulation select-none items-center justify-center rounded-xl border border-amber-300/20 bg-slate-950/80 p-2 text-slate-200 transition hover:border-amber-300/40 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleCloseRoom}
            aria-label="Zakończ pokój"
            title="Zakończ pokój"
            className="flex cursor-pointer touch-manipulation select-none items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 p-2 text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Power className="h-4 w-4" />
          </button>
        </div>
      </header>

      <ConnectionBanner
        status={connectionStatus}
        error={syncError}
        refreshing={refreshing}
        onRefresh={() => void handleRefresh()}
        className="mb-3 shrink-0"
      />

      {actionError && (
        <div className="mb-3 shrink-0 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-center text-sm font-semibold text-rose-200">
          {actionError}
        </div>
      )}

      {notice && (
        <div className="animate-pop-in mb-3 shrink-0 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-center text-sm font-semibold text-emerald-200">
          {notice}
        </div>
      )}

      {/* STAN 1: LOBBY */}
      {room.status === 'LOBBY' && (
        <main className="grid min-h-0 flex-1 grid-cols-12 gap-6">
          {/* Lewa kolumna: QR + Kod + Prowadzący + Gracze */}
          <div className="col-span-12 flex min-h-0 flex-col gap-4 lg:col-span-5">
            <div className="prime-stage flex items-center gap-6 rounded-3xl p-5">
              <div className="shrink-0 rounded-2xl border-2 border-amber-200/80 bg-white p-3 shadow-[0_12px_36px_rgba(245,197,99,0.22)]">
                <QRCodeSVG value={joinUrl} size={156} level="M" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm text-slate-400">
                  {window.location.host}
                </p>
                <div className="font-display mt-1 text-5xl font-black tracking-[0.22em] text-white drop-shadow-[0_4px_20px_rgba(245,197,99,0.28)] xl:text-6xl">
                  {room.code}
                </div>
                <p className="mt-2 text-xs font-semibold tracking-wider text-slate-500">
                  {APP_VERSION}
                </p>
              </div>
            </div>

            {/* Prowadzący */}
            <div className="studio-card flex items-center justify-between rounded-2xl px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    room.hostId
                      ? 'bg-gradient-to-br from-[#FCE39D] to-[#D99B26] text-[#050814] shadow-[0_0_18px_rgba(245,197,99,0.3)]'
                      : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  <Mic className="h-5 w-5" />
                </div>
                <p className="truncate text-lg font-bold text-white">
                  {room.hostName ?? 'Brak prowadzącego'}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
                  room.hostId
                    ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                    : 'border border-amber-300/35 bg-amber-300/15 text-[#FCE39D]'
                }`}
              >
                {room.hostId ? 'Gotowy' : 'Wymagany'}
              </span>
            </div>

            {/* Lista uczestników */}
            <div className="studio-card flex min-h-0 flex-1 flex-col rounded-3xl p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-lg font-bold text-white">
                  <Users className="h-5 w-5 text-cyan-400" />
                  Gracze
                </div>
                <span className="rounded-full border border-cyan-400/30 bg-cyan-500/15 px-3 py-0.5 text-sm font-bold text-cyan-300">
                  {participantsList.length}
                </span>
              </div>

              {participantsList.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-2xl border border-dashed border-amber-300/20 bg-slate-950/40 p-4 text-center text-sm text-slate-400">
                  Zeskanuj QR
                </div>
              ) : (
                <div className="grid auto-rows-max grid-cols-2 gap-2.5 overflow-y-auto pr-1">
                  {participantsList.map((player) => (
                    <div
                      key={player.id}
                      className="animate-pop-in flex items-center gap-2.5 rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-2.5 shadow-sm"
                    >
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                      <span className="truncate text-base font-semibold text-white">
                        {player.name}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Prawa kolumna: Tryb + Liczba rund + Kategorie */}
          <div className="col-span-12 flex min-h-0 flex-col gap-4 lg:col-span-7">
            <div className="studio-card flex min-h-0 flex-1 flex-col justify-between rounded-3xl p-5">
              <div className="min-h-0 overflow-y-auto pr-0.5">
                <div className="mb-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-bold uppercase tracking-wider text-slate-300">
                      Tryb
                    </span>
                    {is1z10 && (
                      <button
                        type="button"
                        onClick={() => void handleToggleThreeLives()}
                        className={`cursor-pointer rounded-xl border px-3 py-1 text-xs font-bold transition ${
                          isThreeLives
                            ? 'border-amber-300/60 bg-amber-300/20 text-[#FCE39D]'
                            : 'border-white/10 bg-slate-950/75 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        3 szanse: {isThreeLives ? 'WŁ' : 'WYŁ'}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleModeChange('va_banque')}
                      className={`font-display flex cursor-pointer items-center justify-center gap-2 rounded-2xl border py-2.5 text-lg font-bold transition ${
                        !is1z10
                          ? 'prime-btn-gold'
                          : 'border-white/10 bg-slate-950/75 text-slate-200 hover:border-amber-300/40'
                      }`}
                    >
                      <Zap className="h-5 w-5" />
                      Va Banque
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleModeChange('jeden_z_dziesieciu')}
                      className={`font-display flex cursor-pointer items-center justify-center gap-2 rounded-2xl border py-2.5 text-lg font-bold transition ${
                        is1z10
                          ? 'prime-btn-gold'
                          : 'border-white/10 bg-slate-950/75 text-slate-200 hover:border-amber-300/40'
                      }`}
                    >
                      <Target className="h-5 w-5" />
                      1 z 10
                    </button>
                  </div>
                </div>

                <div className="mb-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-bold uppercase tracking-wider text-slate-300">
                      Rundy
                      {isUnlimitedRounds(room.totalRounds) && (
                        <span className="ml-2 text-xs font-bold normal-case text-[#FCE39D]">
                          · Bez limitu
                        </span>
                      )}
                    </span>
                    <span
                      className={`text-sm font-bold ${
                        lobbyValidation &&
                        (isUnlimitedRounds(room.totalRounds)
                          ? lobbyValidation.availableQuestions < 1
                          : lobbyValidation.availableQuestions < room.totalRounds)
                          ? 'text-rose-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {lobbyValidation?.availableQuestions ?? 0} pytań
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {ROUND_OPTIONS.map((count) => {
                      const active = room.totalRounds === count;
                      const unlimited = isUnlimitedRounds(count);
                      return (
                        <button
                          key={count}
                          type="button"
                          title={unlimited ? 'Bez limitu rund' : `${count} rund`}
                          aria-label={unlimited ? 'Bez limitu rund' : `${count} rund`}
                          onClick={() => handleRoundsChange(count)}
                          className={`font-display cursor-pointer rounded-2xl border py-2.5 text-xl font-bold transition ${
                            active
                              ? 'prime-btn-gold'
                              : 'border-white/10 bg-slate-950/75 text-slate-200 hover:border-amber-300/40'
                          }`}
                        >
                          {unlimited ? '∞' : count}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-sm font-bold uppercase tracking-wider text-slate-300">
                      Kategorie · {room.activeCategories.length}/{bank.categories.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAiModalState({ open: true, mode: 'extend', categoryId: null })
                      }
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-violet-400/35 bg-violet-500/15 px-2.5 py-1 text-xs font-bold text-violet-200 transition hover:border-violet-300/60 hover:bg-violet-500/25"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Rozszerz AI
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {bank.categories.map((cat) => {
                      const enabled = room.activeCategories.includes(cat.id);
                      const total = totalCounts[cat.id] ?? 0;
                      const remaining = remainingAllCategories[cat.id] ?? total;
                      const aiExtra = bank.aiCountByCategory[cat.id] ?? 0;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          title={
                            cat.isCustom
                              ? `${cat.name} (AI) — pozostało ${remaining} z ${total}`
                              : `${cat.name} — pozostało ${remaining} z ${total}`
                          }
                          onClick={() => handleToggleCategory(cat.id)}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition ${
                            enabled
                              ? cat.isCustom
                                ? 'border-violet-400/50 bg-violet-500/10 text-white shadow-[0_0_20px_rgba(167,139,250,0.14)]'
                                : 'border-cyan-400/50 bg-slate-950/85 text-white shadow-[0_0_20px_rgba(34,211,238,0.1)]'
                              : 'border-white/5 bg-slate-950/45 text-slate-500'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                              style={{
                                backgroundColor: enabled
                                  ? `${cat.accentColor}22`
                                  : 'rgba(30,41,59,0.5)',
                                color: enabled ? cat.accentColor : '#64748b',
                              }}
                            >
                              <CategoryIcon categoryId={cat.id} className="h-4 w-4" />
                            </span>
                            <span className="truncate text-base font-bold">{cat.shortName}</span>
                            {!cat.isCustom && aiExtra > 0 && enabled && (
                              <span
                                title={`Zawiera +${aiExtra} pytań AI`}
                                className="shrink-0 text-violet-300"
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="text-xs font-bold tabular-nums text-slate-400">
                              {remaining < total ? `${remaining}/${total}` : total}
                            </span>
                            <div
                              className={`flex h-6 w-6 items-center justify-center rounded-lg border ${
                                enabled
                                  ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                                  : 'border-slate-700 bg-slate-900'
                              }`}
                            >
                              {enabled && <Check className="h-4 w-4 stroke-[3]" />}
                            </div>
                          </div>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() =>
                        setAiModalState({ open: true, mode: 'new', categoryId: null })
                      }
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-dashed border-amber-300/45 bg-slate-950/55 px-3.5 py-2.5 text-left text-[#FCE39D] transition hover:border-amber-300/80 hover:bg-amber-300/10"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-300/15 text-[#FCE39D]">
                          <Sparkles className="h-4 w-4" />
                        </span>
                        <span className="truncate text-base font-bold">+ Własna (AI)</span>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-slate-400">Gemini</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-3 pt-1">
                {lobbyValidation && !lobbyValidation.canStart ? (
                  <div className="rounded-2xl border border-amber-300/35 bg-amber-300/10 px-5 py-3 text-center text-base font-semibold text-[#FCE39D]">
                    {lobbyValidation.reason}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-emerald-400/45 bg-emerald-500/15 px-5 py-3 text-center text-base font-bold text-emerald-200 shadow-[0_0_28px_rgba(16,185,129,0.16)]">
                    Gotowe — start u prowadzącego
                  </div>
                )}
              </div>
            </div>
          </div>
        </main>
      )}

      {/* STAN 2–6: ROZGRYWKA */}
      {room.status !== 'LOBBY' && room.status !== 'FINISHED' && (
        <main className="grid min-h-0 flex-1 grid-cols-12 gap-6">
          {/* Scena główna pytania / wyboru kategorii */}
          <section className="col-span-12 flex min-h-0 flex-col lg:col-span-8">
            {room.status === 'CATEGORY_SELECT' && is1z10 && (
              <div className="prime-stage animate-pop-in flex min-h-0 flex-1 flex-col justify-center gap-6 rounded-3xl p-8">
                <h2 className="font-display text-center text-4xl font-black text-white xl:text-5xl">
                  <span className="text-[#F5C563]">{pickerPlayer?.name ?? 'Gracz'}</span> wybiera
                </h2>

                <div className="prime-stage-2x mx-auto flex w-full max-w-2xl items-center justify-between rounded-2xl px-6 py-5">
                  <span className="font-display inline-flex items-center gap-3 text-3xl font-black text-white">
                    <Flame className="h-8 w-8 fill-[#F5C563] text-[#F5C563]" />
                    Na siebie
                  </span>
                  <span className="prime-btn-gold font-display rounded-xl px-4 py-1.5 text-2xl font-black">
                    2×
                  </span>
                </div>

                {otherAlivePlayers.length > 0 && (
                  <div className="mx-auto grid w-full max-w-2xl grid-cols-2 gap-3 sm:grid-cols-3">
                    {otherAlivePlayers.map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-slate-950/80 px-4 py-4 text-center"
                      >
                        <span className="max-w-full truncate text-xl font-bold text-white">
                          {p.name}
                        </span>
                        {isThreeLives && <LifeLamps player={p} />}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {room.status === 'CATEGORY_SELECT' && !is1z10 && (
              <div className="prime-stage flex min-h-0 flex-1 flex-col justify-center gap-6 rounded-3xl p-7">
                <h2 className="font-display text-center text-4xl font-black text-white xl:text-5xl">
                  <span className="text-[#F5C563]">{pickerPlayer?.name ?? 'Gracz'}</span> wybiera
                </h2>

                <div className="grid max-h-full grid-cols-2 gap-3.5 overflow-y-auto pr-1">
                  {bank.categories
                    .filter((c) => room.activeCategories.includes(c.id))
                    .map((cat) => {
                      const rem = remainingCounts[cat.id] ?? 0;
                      const exhausted = rem === 0;
                      return (
                        <div
                          key={cat.id}
                          title={cat.name}
                          className={`flex items-center justify-between rounded-2xl border px-4 py-4 transition ${
                            exhausted
                              ? 'border-white/5 bg-slate-950/45 opacity-40'
                              : 'border-amber-300/20 bg-slate-950/75 shadow-[0_8px_24px_rgba(0,0,0,0.35)]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                              style={{
                                backgroundColor: `${cat.accentColor}22`,
                                color: cat.accentColor,
                              }}
                            >
                              <CategoryIcon categoryId={cat.id} className="h-5 w-5" />
                            </span>
                            <span className="truncate text-xl font-bold text-white">
                              {cat.shortName}
                            </span>
                          </div>
                          <span className="ml-2 shrink-0 rounded-xl border border-white/10 bg-slate-900/90 px-3 py-1 text-base font-bold text-slate-300">
                            {rem}
                          </span>
                        </div>
                      );
                    },
                  )}
                </div>
              </div>
            )}

            {room.status !== 'CATEGORY_SELECT' && drawRollName && (
              <div className="prime-stage animate-pop-in flex min-h-0 flex-1 flex-col items-center justify-center gap-4 rounded-3xl p-8 text-center">
                <span className="text-sm font-bold uppercase tracking-widest text-slate-400">
                  Losowanie
                </span>
                <p className="font-display animate-pulse text-6xl font-black text-[#F5C563] xl:text-7xl">
                  {drawRollName}
                </p>
              </div>
            )}

            {room.status !== 'CATEGORY_SELECT' && !drawRollName && (
              <div
                className={`${
                  isDoubleStake ? 'prime-stage-2x' : 'prime-stage'
                } flex min-h-0 flex-1 flex-col justify-between rounded-3xl p-8`}
              >
                {/* Górne pigułki: Kategoria + Status Buzzerów / Stawka 1 z 10 */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {currentCategory && (
                    <div
                      title={currentCategory.name}
                      className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2 text-lg font-bold ${currentCategory.badgeClass}`}
                    >
                      <CategoryIcon categoryId={currentCategory.id} className="h-5 w-5" />
                      {currentCategory.shortName}
                    </div>
                  )}

                  {room.status === 'LOCKED' && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-white/15 bg-slate-950/80 px-4 py-2 text-base font-bold text-slate-200">
                      <Lock className="h-5 w-5 text-slate-400" />
                      Czekaj
                    </div>
                  )}
                  {room.status === 'OPEN' && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-emerald-400/55 bg-emerald-500/20 px-4 py-2 text-base font-bold text-emerald-300 shadow-[0_0_28px_rgba(16,185,129,0.28)]">
                      <Unlock className="h-5 w-5" />
                      BUZZ!
                    </div>
                  )}
                  {room.status === 'BUZZED' && !is1z10 && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-amber-300/60 bg-amber-300/20 px-4 py-2 text-base font-bold text-[#FCE39D]">
                      <Zap className="h-5 w-5 fill-[#F5C563] text-[#F5C563]" />
                      Zgłoszenie
                    </div>
                  )}
                  {room.status === 'BUZZED' && is1z10 && (
                    <div
                      className={`inline-flex items-center gap-2 rounded-2xl border px-4 py-2 text-base font-black ${
                        room.questionMultiplier === 2
                          ? 'prime-btn-gold animate-buzzer-gold'
                          : 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200'
                      }`}
                    >
                      {room.questionMultiplier === 2 ? (
                        <>
                          <Flame className="h-5 w-5 fill-current" />
                          2×
                        </>
                      ) : (
                        '+1'
                      )}
                    </div>
                  )}
                  {room.status === 'REVEAL' && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-cyan-400/50 bg-cyan-500/15 px-4 py-2 text-base font-bold text-cyan-200">
                      Odpowiedź
                    </div>
                  )}
                </div>

                {/* Duża treść pytania czytelna z kanapy (skalowana przy dłuższych pytaniach, by nie ucinać dolnego banera) */}
                <div className="my-auto flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden py-3 text-center">
                  <p
                    className={`font-display max-w-4xl font-bold leading-snug text-white drop-shadow-[0_6px_28px_rgba(0,0,0,0.45)] ${
                      (currentQuestion?.question.length ?? 0) > 120
                        ? 'text-2xl lg:text-3xl xl:text-4xl'
                        : (currentQuestion?.question.length ?? 0) > 80
                          ? 'text-3xl lg:text-4xl xl:text-[2.75rem]'
                          : 'text-4xl xl:text-5xl 2xl:text-6xl'
                    }`}
                  >
                    {currentQuestion?.question ??
                      (isMissingQuestion
                        ? 'Brak pytania — odśwież ekran.'
                        : 'Ładowanie...')}
                  </p>
                </div>

                {/* Dolny baner stanu: Buzzer / Odsłonięcie / Zła odpowiedź */}
                <div className="shrink-0">
                  {room.status === 'BUZZED' && activeBuzzerPlayer && (
                    <div className="animate-pop-in animate-buzzer-gold studio-card-gold flex items-center justify-center gap-3 rounded-2xl px-6 py-5 text-center">
                      {is1z10 ? (
                        <Mic className="h-9 w-9 text-[#F5C563]" />
                      ) : (
                        <Zap className="h-9 w-9 fill-[#F5C563] text-[#F5C563]" />
                      )}
                      <p className="font-display text-4xl font-black text-white xl:text-5xl">
                        {activeBuzzerPlayer.name}
                      </p>
                      {isThreeLives && <LifeLamps player={activeBuzzerPlayer} size="md" />}
                    </div>
                  )}

                  {room.status === 'OPEN' && room.lastOutcome.type === 'WRONG' && (
                    <div className="animate-pop-in rounded-2xl border border-rose-400/45 bg-rose-500/15 px-6 py-4 text-center">
                      <p className="font-display text-2xl font-bold text-rose-200">
                        {room.lastOutcome.playerName} {POINTS_WRONG}
                      </p>
                    </div>
                  )}

                  {room.status === 'REVEAL' && (
                    <div
                      className={`animate-pop-in rounded-2xl border px-6 py-5 text-center ${
                        room.lastOutcome.type === 'WRONG'
                          ? 'border-rose-400/50 bg-rose-500/15 shadow-[0_0_34px_rgba(244,63,94,0.2)]'
                          : 'border-emerald-400/50 bg-emerald-500/15 shadow-[0_0_34px_rgba(16,185,129,0.22)]'
                      }`}
                    >
                      <p
                        className={`mb-1 text-base font-bold ${
                          room.lastOutcome.type === 'CORRECT'
                            ? 'text-emerald-300'
                            : room.lastOutcome.type === 'WRONG'
                              ? 'text-rose-300'
                              : 'text-slate-300'
                        }`}
                      >
                        {room.lastOutcome.type === 'CORRECT'
                          ? `${room.lastOutcome.playerName} +${room.lastOutcome.delta}`
                          : room.lastOutcome.type === 'WRONG'
                            ? `${room.lastOutcome.playerName} ${room.lastOutcome.delta}${
                                isThreeLives
                                  ? wrongOutcomePlayer && getPlayerLives(wrongOutcomePlayer) <= 0
                                    ? ' · odpada'
                                    : ' · -1 szansa'
                                  : ''
                              }`
                            : 'Nikt nie trafił'}
                      </p>
                      <p className="font-display text-3xl font-black text-white xl:text-4xl">
                        {currentQuestion?.answer}
                      </p>
                      {currentQuestion?.isAi && currentQuestion.funFact && (
                        <p className="mt-2.5 inline-flex max-w-2xl items-center justify-center gap-2 rounded-xl border border-white/10 bg-slate-950/70 px-4 py-1.5 text-sm font-medium text-slate-200">
                          <Sparkles className="h-4 w-4 shrink-0 text-[#F5C563]" />
                          <span>{currentQuestion.funFact}</span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Prawa kolumna: Tabela wyników na żywo */}
          <aside className="studio-card col-span-12 flex min-h-0 flex-col rounded-3xl p-6 lg:col-span-4">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display flex items-center gap-2 text-2xl font-bold text-white">
                <Trophy className="h-6 w-6 text-[#F5C563]" />
                Wyniki
              </h3>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
              {rankedPlayers.map((player, index) => {
                const isActiveBuzzer = is1z10
                  ? room.status === 'BUZZED' && !drawRollName && room.activeBuzzerId === player.id
                  : room.activeBuzzerId === player.id;
                const isBlocked = !is1z10 && room.blockedPlayerIds.includes(player.id);
                const isEliminated = isPlayerEliminated(player, room);
                const isPicker =
                  room.status === 'CATEGORY_SELECT' && room.categoryPickerId === player.id;

                return (
                  <div
                    key={player.id}
                    className={`flex items-center justify-between rounded-2xl border px-4 py-3 transition ${
                      isActiveBuzzer
                        ? 'border-[#F5C563] bg-amber-300/15 shadow-[0_0_22px_rgba(245,197,99,0.22)]'
                        : isPicker
                          ? 'border-cyan-400/60 bg-cyan-500/15'
                          : isEliminated
                            ? 'border-white/5 bg-slate-950/40 opacity-40'
                            : isBlocked
                              ? 'border-rose-500/35 bg-rose-500/10 opacity-70'
                              : 'border-white/10 bg-slate-950/70'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`font-display flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-bold ${
                          index === 0
                            ? 'bg-gradient-to-br from-[#FCE39D] to-[#D99B26] text-[#050814]'
                            : index === 1
                              ? 'bg-slate-200 text-[#050814]'
                              : index === 2
                                ? 'bg-amber-600/80 text-white'
                                : 'bg-slate-900 text-slate-300'
                        }`}
                      >
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p
                            className={`truncate text-lg font-bold ${
                              isEliminated ? 'text-slate-400 line-through' : 'text-white'
                            }`}
                          >
                            {player.name}
                          </p>
                          {isThreeLives && <LifeLamps player={player} />}
                        </div>
                        {isActiveBuzzer && (
                          <p className="text-xs font-bold text-[#FCE39D]">Odpowiada</p>
                        )}
                        {isPicker && (
                          <p className="text-xs font-bold text-cyan-300">Wybiera</p>
                        )}
                        {isEliminated && (
                          <p className="text-xs font-semibold text-slate-400">Brak szans</p>
                        )}
                        {isBlocked && !isActiveBuzzer && (
                          <p className="text-xs font-semibold text-rose-300">Zablokowany</p>
                        )}
                      </div>
                    </div>

                    <div className="font-display ml-3 shrink-0 text-2xl font-black tabular-nums text-white">
                      {player.score}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </main>
      )}

      {/* STAN 7: FINISHED (PODIUM) */}
      {room.status === 'FINISHED' && (
        <main className="prime-stage flex min-h-0 flex-1 flex-col justify-between overflow-y-auto rounded-3xl p-6 lg:p-8">
          <div className="flex flex-col items-center gap-1.5">
            <h1 className="font-display text-center text-4xl font-black text-white xl:text-5xl">
              Podium
            </h1>
            {awardsLoading && roomAwardsCount === 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/40 bg-violet-500/15 px-3 py-1 text-xs font-bold text-violet-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Gala nagród AI…
              </span>
            )}
          </div>

          {/* Podium TOP 3 */}
          <div className="mx-auto my-3 grid w-full max-w-5xl grid-cols-3 items-end gap-5">
            {/* 2. miejsce */}
            <div className="animate-pop-in flex flex-col items-center">
              {rankedPlayers[1] ? (
                <>
                  <Medal className="mb-1.5 h-8 w-8 text-slate-200" />
                  <p className="mb-1 max-w-full truncate text-2xl font-bold text-white">
                    {rankedPlayers[1].name}
                  </p>
                  {awardsByPlayerId[rankedPlayers[1].id] && (
                    <div className="mb-2 max-w-full rounded-xl border border-violet-400/35 bg-violet-500/15 px-3 py-1.5 text-center">
                      <p className="inline-flex items-center justify-center gap-1 text-xs font-black text-violet-100">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#F5C563]" />
                        {awardsByPlayerId[rankedPlayers[1].id].title}
                      </p>
                      {awardsByPlayerId[rankedPlayers[1].id].reason && (
                        <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
                          {awardsByPlayerId[rankedPlayers[1].id].reason}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex h-32 w-full flex-col items-center justify-center rounded-t-3xl border border-slate-300/35 bg-gradient-to-b from-slate-200/20 to-slate-900/80 p-4">
                    <span className="font-display text-4xl font-black text-slate-200">2</span>
                    <span className="mt-1 text-xl font-bold tabular-nums text-white">
                      {rankedPlayers[1].score} pkt
                    </span>
                  </div>
                </>
              ) : (
                <div className="h-24" />
              )}
            </div>

            {/* 1. miejsce */}
            <div className="animate-pop-in flex flex-col items-center">
              {rankedPlayers[0] && (
                <>
                  <Crown className="mb-1.5 h-10 w-10 fill-[#F5C563] text-[#FCE39D] drop-shadow-[0_0_14px_rgba(245,197,99,0.5)]" />
                  <p className="mb-1 max-w-full truncate text-3xl font-black text-[#FCE39D]">
                    {rankedPlayers[0].name}
                  </p>
                  {awardsByPlayerId[rankedPlayers[0].id] && (
                    <div className="mb-2 max-w-full rounded-xl border border-amber-300/45 bg-amber-300/15 px-3.5 py-1.5 text-center">
                      <p className="inline-flex items-center justify-center gap-1 text-xs font-black text-[#FCE39D]">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#F5C563]" />
                        {awardsByPlayerId[rankedPlayers[0].id].title}
                      </p>
                      {awardsByPlayerId[rankedPlayers[0].id].reason && (
                        <p className="mt-0.5 text-[11px] leading-snug text-amber-100/85">
                          {awardsByPlayerId[rankedPlayers[0].id].reason}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex h-44 w-full flex-col items-center justify-center rounded-t-3xl border border-amber-300/60 bg-gradient-to-b from-[#F5C563]/35 to-amber-950/60 p-4 shadow-[0_0_46px_rgba(245,197,99,0.28)]">
                    <span className="font-display text-5xl font-black text-[#FCE39D]">1</span>
                    <span className="mt-1 text-2xl font-black tabular-nums text-white">
                      {rankedPlayers[0].score} pkt
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* 3. miejsce */}
            <div className="animate-pop-in flex flex-col items-center">
              {rankedPlayers[2] ? (
                <>
                  <Medal className="mb-1.5 h-8 w-8 text-amber-500" />
                  <p className="mb-1 max-w-full truncate text-2xl font-bold text-white">
                    {rankedPlayers[2].name}
                  </p>
                  {awardsByPlayerId[rankedPlayers[2].id] && (
                    <div className="mb-2 max-w-full rounded-xl border border-violet-400/35 bg-violet-500/15 px-3 py-1.5 text-center">
                      <p className="inline-flex items-center justify-center gap-1 text-xs font-black text-violet-100">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#F5C563]" />
                        {awardsByPlayerId[rankedPlayers[2].id].title}
                      </p>
                      {awardsByPlayerId[rankedPlayers[2].id].reason && (
                        <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
                          {awardsByPlayerId[rankedPlayers[2].id].reason}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex h-24 w-full flex-col items-center justify-center rounded-t-3xl border border-amber-500/40 bg-gradient-to-b from-amber-600/25 to-slate-900/80 p-4">
                    <span className="font-display text-4xl font-black text-amber-400">3</span>
                    <span className="mt-1 text-xl font-bold tabular-nums text-white">
                      {rankedPlayers[2].score} pkt
                    </span>
                  </div>
                </>
              ) : (
                <div className="h-20" />
              )}
            </div>
          </div>

          {/* Pozostali gracze + przycisk Zagraj ponownie */}
          <div className="flex flex-col items-center gap-3.5">
            {rankedPlayers.length > 3 && (
              <div className="flex flex-wrap justify-center gap-2.5">
                {rankedPlayers.slice(3).map((p, idx) => {
                  const award = awardsByPlayerId[p.id];
                  return (
                    <div
                      key={p.id}
                      className="rounded-xl border border-white/10 bg-slate-950/80 px-4 py-2 text-sm font-semibold text-slate-200"
                    >
                      <span>
                        #{idx + 4} {p.name}: <strong className="text-white">{p.score} pkt</strong>
                      </span>
                      {award && (
                        <span className="ml-2 inline-flex items-center gap-1 rounded-md border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-xs font-bold text-violet-100">
                          <Sparkles className="h-3 w-3 text-[#F5C563]" />
                          {award.title}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleRestart}
              className="prime-btn-gold flex cursor-pointer items-center gap-2.5 rounded-2xl px-8 py-4 text-xl font-black transition active:scale-[0.98] disabled:opacity-50"
            >
              <RotateCcw className="h-6 w-6" />
              Zagraj ponownie
            </button>
          </div>
        </main>
      )}

      <AiCategoryModal
        open={aiModalState.open}
        initialMode={aiModalState.mode}
        initialCategoryId={aiModalState.categoryId}
        roomCode={room.code}
        isAdmin={isAdmin}
        categories={bank.categories}
        existingQuestions={bank.questions}
        historyUsedAnswers={history.usedAnswers}
        defaultGrounding={history.groundingEnabled}
        onClose={() => setAiModalState((prev) => ({ ...prev, open: false }))}
        onSuccess={(msg) => setNotice(msg)}
      />

      <TvSettingsModal
        open={settingsOpen}
        roomCode={room.code}
        canEditRoomHistory={room.status === 'LOBBY'}
        user={adminUser}
        isAdmin={isAdmin}
        totalQuestionsCount={bank.questions.length}
        usedQuestionsCount={usedInCurrentBankCount}
        history={history}
        aiPools={aiPools}
        soundOn={soundOn}
        onToggleSound={handleToggleSound}
        onOpenAiCreator={(mode, categoryId) =>
          setAiModalState({ open: true, mode, categoryId: categoryId ?? null })
        }
        onClose={() => setSettingsOpen(false)}
        onNotice={(msg) => setNotice(msg)}
      />
    </div>
  );
}
