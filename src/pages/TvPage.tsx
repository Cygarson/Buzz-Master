import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  Crown,
  Lock,
  Medal,
  Mic,
  Power,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trophy,
  Unlock,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { RoomLoadingScreen } from '../components/RoomLoadingScreen';
import { RoomNotFound } from '../components/RoomNotFound';
import {
  ALL_QUESTIONS,
  CATEGORIES,
  getCategoryMeta,
  getQuestionById,
} from '../data/questionsLoader';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  closeRoom,
  restartGameInRoom,
  resyncRoom,
  subscribeToRoom,
  updateLobbySettings,
  type ConnectionStatus,
} from '../services/roomService';
import { APP_VERSION } from '../version';
import type { CategoryId, RoomDoc } from '../types/game';
import {
  POINTS_CORRECT,
  POINTS_WRONG,
  ROUND_OPTIONS,
  getRankedPlayers,
  getRemainingCountsByCategory,
  getTotalCountsByCategory,
  isRoomExpired,
  validateLobbyStart,
} from '../utils/gameLogic';
import { checkForAppUpdateAndReload, getEstimatedServerNow } from '../utils/appUpdate';
import {
  isAudioUnlocked,
  isSoundEnabled,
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

  const prevRoomRef = useRef<RoomDoc | null>(null);
  const missingQuestionCheckedRef = useRef<string | null>(null);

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

    const handleInteraction = () => {
      if (isSoundEnabled() && !isAudioUnlocked()) {
        void unlockAudio();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && isSoundEnabled()) {
        void unlockAudio();
      }
    };

    window.addEventListener('pointerdown', handleInteraction, { passive: true });
    window.addEventListener('touchstart', handleInteraction, { passive: true });
    window.addEventListener('click', handleInteraction, { passive: true });
    window.addEventListener('keydown', handleInteraction);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      unsubAudio();
      stopAudioKeepAlive();
      window.removeEventListener('pointerdown', handleInteraction);
      window.removeEventListener('touchstart', handleInteraction);
      window.removeEventListener('click', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Jeśli Prowadzący wylosował nowsze pytanie spoza starego bundle'a, sprawdź aktualizację
  useEffect(() => {
    const qId = room?.currentQuestionId;
    if (!qId || getQuestionById(qId) || missingQuestionCheckedRef.current === qId) return;
    missingQuestionCheckedRef.current = qId;
    console.error(`[TvPage] Brak pytania o ID "${qId}" w lokalnej bazie — sprawdzam aktualizację.`);
    void checkForAppUpdateAndReload(true);
  }, [room?.currentQuestionId]);

  // Odtwarzanie efektów dźwiękowych na podstawie przejść stanów w Firestore
  useEffect(() => {
    if (!room || room.closed) return;
    const prev = prevRoomRef.current;
    prevRoomRef.current = room;

    if (!prev) return; // Pomiń pierwszy snapshot przy załadowaniu strony
    if (prev.gameVersion !== room.gameVersion) return;

    const prevPlayerCount = Object.keys(prev.players).length;
    const nextPlayerCount = Object.keys(room.players).length;
    if (nextPlayerCount > prevPlayerCount) {
      playPlayerJoin();
    }

    if (room.wrongAnswerNonce > prev.wrongAnswerNonce) {
      playWrongAnswer();
    }

    if (
      room.status === 'LOCKED' &&
      (prev.status !== 'LOCKED' || prev.currentQuestionId !== room.currentQuestionId)
    ) {
      playCategoryQuestion();
    } else if (room.status === 'OPEN' && prev.status === 'LOCKED') {
      playBuzzersOpen();
    } else if (
      room.status === 'BUZZED' &&
      (prev.status !== 'BUZZED' ||
        (room.activeBuzzerId && room.activeBuzzerId !== prev.activeBuzzerId))
    ) {
      playBuzzerPress();
    } else if (
      room.status === 'REVEAL' &&
      prev.status !== 'REVEAL' &&
      room.lastOutcome.type === 'CORRECT'
    ) {
      playCorrectAnswer();
    } else if (room.status === 'FINISHED' && prev.status !== 'FINISHED') {
      playPodiumFinale();
    }
  }, [room]);

  const totalCounts = useMemo(() => getTotalCountsByCategory(ALL_QUESTIONS), []);

  const remainingCounts = useMemo(() => {
    if (!room) return totalCounts;
    return getRemainingCountsByCategory(
      room.activeCategories,
      room.usedQuestionIds,
      ALL_QUESTIONS,
    );
  }, [room, totalCounts]);

  const rankedPlayers = useMemo(
    () => (room ? getRankedPlayers(room.players) : []),
    [room],
  );

  const lobbyValidation = useMemo(
    () => (room ? validateLobbyStart(room, ALL_QUESTIONS) : null),
    [room],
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
  const currentCategory = getCategoryMeta(room.currentCategoryId);
  const currentQuestion = getQuestionById(room.currentQuestionId);
  const isMissingQuestion = Boolean(room.currentQuestionId && !currentQuestion);
  const pickerPlayer = room.categoryPickerId ? room.players[room.categoryPickerId] : null;
  const activeBuzzerPlayer = room.activeBuzzerId ? room.players[room.activeBuzzerId] : null;
  const participantsList = Object.values(room.players).sort((a, b) => a.joinedAt - b.joinedAt);

  function handleToggleSound() {
    if (soundOn && !audioUnlocked) {
      void unlockAudio();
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
      await restartGameInRoom(room);
    } catch (err) {
      console.error('[TvPage] Błąd resetowania gry:', err);
      setActionError(err instanceof Error ? err.message : 'Nie udało się zresetować gry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-bg flex min-h-[100dvh] flex-col px-6 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] lg:h-[100dvh] lg:overflow-hidden lg:px-10 lg:py-5">
      {/* Pasek nagłówka TV */}
      <header className="mb-4 flex shrink-0 items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link
            to="/"
            className="font-display flex items-center gap-2 text-2xl font-bold tracking-tight text-white hover:opacity-90"
          >
            <Zap className="h-7 w-7 fill-[#F5C563] text-[#F5C563] drop-shadow-[0_0_12px_rgba(245,197,99,0.45)]" />
            BUZZ <span className="text-[#F5C563]">MASTER</span>
          </Link>
          <span className="font-display rounded-xl border border-amber-300/35 bg-amber-300/10 px-3.5 py-1 text-base font-bold tracking-[0.22em] text-[#FCE39D] shadow-[0_0_20px_rgba(245,197,99,0.12)]">
            {room.code}
          </span>
          <span
            className={`hidden items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1 text-xs font-semibold sm:inline-flex ${
              connectionStatus === 'live'
                ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300'
                : connectionStatus === 'offline'
                  ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                  : 'border-amber-300/35 bg-amber-300/10 text-[#FCE39D]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === 'live'
                  ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                  : connectionStatus === 'offline'
                    ? 'bg-rose-400'
                    : 'animate-pulse bg-[#F5C563]'
              }`}
            />
            {connectionStatus === 'live'
              ? 'Na żywo'
              : connectionStatus === 'offline'
                ? 'Offline'
                : 'Synchronizacja...'}
          </span>
          <span className="hidden whitespace-nowrap rounded-lg border border-amber-300/15 bg-slate-950/75 px-2 py-0.5 text-[11px] font-semibold text-slate-400 md:inline-block">
            {APP_VERSION}
          </span>
          {room.status !== 'LOBBY' && room.status !== 'FINISHED' && (
            <span className="whitespace-nowrap rounded-xl border border-amber-300/25 bg-slate-950/80 px-4 py-1 text-base font-semibold text-slate-200">
              Runda <span className="font-bold text-[#F5C563]">{room.currentRound}</span> /{' '}
              {room.totalRounds}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {room.hostName && (
            <div className="hidden items-center gap-2 whitespace-nowrap rounded-xl border border-amber-300/30 bg-amber-300/10 px-3.5 py-1.5 text-sm font-medium text-[#FCE39D] md:flex">
              <Mic className="h-4 w-4 text-[#F5C563]" />
              Prowadzący: <span className="font-bold text-white">{room.hostName}</span>
            </div>
          )}
          <button
            type="button"
            onClick={handleToggleSound}
            title={
              soundOn && !audioUnlocked
                ? 'Przeglądarka wstrzymała dźwięk — kliknij, aby odblokować'
                : undefined
            }
            className={`flex cursor-pointer touch-manipulation select-none items-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2 text-sm font-bold transition ${
              soundOn && audioUnlocked
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : soundOn
                  ? 'border-amber-300/50 bg-amber-300/15 text-[#FCE39D] hover:bg-amber-300/25'
                  : 'border-amber-300/15 bg-slate-950/80 text-slate-400 hover:text-slate-200'
            }`}
          >
            {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            {soundOn ? (audioUnlocked ? 'Dźwięk: WŁ' : 'Odblokuj dźwięk') : 'Dźwięk: WYŁ'}
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            title="Odśwież stan pokoju i sprawdź aktualizacje"
            className="flex cursor-pointer touch-manipulation select-none items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/20 bg-slate-950/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-amber-300/40 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden xl:inline">Odśwież stan pokoju</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleCloseRoom}
            title="Zakończ pokój i wróć na stronę główną"
            className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Power className="h-4 w-4" />
            <span className="hidden md:inline">Zakończ pokój</span>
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

      {/* STAN 1: LOBBY */}
      {room.status === 'LOBBY' && (
        <main className="grid min-h-0 flex-1 grid-cols-12 gap-6">
          {/* Lewa kolumna: QR + Kod + Prowadzący + Gracze */}
          <div className="col-span-12 flex min-h-0 flex-col gap-4 lg:col-span-5">
            <div className="prime-stage flex items-center gap-6 rounded-3xl p-5">
              <div className="shrink-0 rounded-2xl border-2 border-amber-200/80 bg-white p-3 shadow-[0_12px_36px_rgba(245,197,99,0.22)]">
                <QRCodeSVG value={joinUrl} size={148} level="M" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#FCE39D]">
                  Zeskanuj telefonem lub wejdź
                </p>
                <p className="mt-1 truncate text-sm text-slate-300">{window.location.origin}</p>
                <div className="mt-2">
                  <span className="text-xs uppercase tracking-wider text-slate-400">
                    Kod pokoju
                  </span>
                  <div className="font-display text-5xl font-black tracking-[0.22em] text-white drop-shadow-[0_4px_20px_rgba(245,197,99,0.28)]">
                    {room.code}
                  </div>
                </div>
              </div>
            </div>

            {/* Prowadzący */}
            <div className="studio-card flex items-center justify-between rounded-2xl px-5 py-3.5">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    room.hostId
                      ? 'bg-gradient-to-br from-[#FCE39D] to-[#D99B26] text-[#050814] shadow-[0_0_18px_rgba(245,197,99,0.3)]'
                      : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  <Mic className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Prowadzący
                  </p>
                  <p className="text-lg font-bold text-white">
                    {room.hostName ?? 'Oczekiwanie na dołączenie...'}
                  </p>
                </div>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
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
                  Uczestnicy
                </div>
                <span className="rounded-full border border-cyan-400/30 bg-cyan-500/15 px-3 py-0.5 text-sm font-bold text-cyan-300">
                  {participantsList.length}
                </span>
              </div>

              {participantsList.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-2xl border border-dashed border-amber-300/20 bg-slate-950/40 p-4 text-center text-sm text-slate-400">
                  Zeskanuj kod QR telefonami i wybierz rolę „Uczestnik”.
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

          {/* Prawa kolumna: Liczba rund + Kategorie + Start */}
          <div className="col-span-12 flex min-h-0 flex-col gap-4 lg:col-span-7">
            <div className="studio-card flex min-h-0 flex-1 flex-col justify-between rounded-3xl p-6">
              <div>
                <div className="mb-5">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-sm font-bold uppercase tracking-wider text-slate-300">
                      Liczba rund
                    </span>
                    <span className="text-sm text-slate-400">
                      Dostępne pytania:{' '}
                      <strong
                        className={
                          lobbyValidation &&
                          lobbyValidation.availableQuestions < room.totalRounds
                            ? 'text-rose-400'
                            : 'text-emerald-400'
                        }
                      >
                        {lobbyValidation?.availableQuestions ?? 0}
                      </strong>
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-2.5">
                    {ROUND_OPTIONS.map((count) => {
                      const active = room.totalRounds === count;
                      return (
                        <button
                          key={count}
                          type="button"
                          onClick={() => handleRoundsChange(count)}
                          className={`font-display cursor-pointer rounded-2xl border py-3 text-xl font-bold transition ${
                            active
                              ? 'prime-btn-gold'
                              : 'border-white/10 bg-slate-950/75 text-slate-200 hover:border-amber-300/40'
                          }`}
                        >
                          {count}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-sm font-bold uppercase tracking-wider text-slate-300">
                      Aktywne kategorie ({room.activeCategories.length} / {CATEGORIES.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {CATEGORIES.map((cat) => {
                      const enabled = room.activeCategories.includes(cat.id);
                      const count = totalCounts[cat.id] ?? 0;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => handleToggleCategory(cat.id)}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition ${
                            enabled
                              ? 'border-cyan-400/50 bg-slate-950/85 text-white shadow-[0_0_20px_rgba(34,211,238,0.1)]'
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
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold">{cat.name}</div>
                              <div className="text-xs text-slate-400">{count} pytań</div>
                            </div>
                          </div>
                          <div
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
                              enabled
                                ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                                : 'border-slate-700 bg-slate-900'
                            }`}
                          >
                            {enabled && <Check className="h-4 w-4 stroke-[3]" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-2">
                {lobbyValidation && !lobbyValidation.canStart ? (
                  <div className="rounded-2xl border border-amber-300/35 bg-amber-300/10 px-5 py-4 text-center text-base font-semibold text-[#FCE39D]">
                    {lobbyValidation.reason}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-emerald-400/45 bg-emerald-500/15 px-5 py-4 text-center text-base font-bold text-emerald-200 shadow-[0_0_28px_rgba(16,185,129,0.16)]">
                    Wszystko gotowe! Prowadzący może kliknąć{' '}
                    <span className="text-[#FCE39D]">„Rozpocznij grę”</span> na swoim telefonie.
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
            {room.status === 'CATEGORY_SELECT' && (
              <div className="prime-stage flex min-h-0 flex-1 flex-col justify-between rounded-3xl p-7">
                <div className="text-center">
                  <span className="inline-flex items-center gap-2 rounded-full border border-amber-300/35 bg-amber-300/10 px-4 py-1.5 text-sm font-bold uppercase tracking-widest text-[#FCE39D]">
                    <Sparkles className="h-4 w-4 text-[#F5C563]" />
                    Wybór kategorii
                  </span>
                  <h2 className="font-display mt-4 text-4xl font-bold text-white xl:text-5xl">
                    Kategorię wybiera teraz:{' '}
                    <span className="text-[#F5C563]">
                      {pickerPlayer?.name ?? 'Gracz'}
                    </span>
                  </h2>
                </div>

                <div className="my-auto grid grid-cols-2 gap-3.5 py-4">
                  {CATEGORIES.filter((c) => room.activeCategories.includes(c.id)).map(
                    (cat) => {
                      const rem = remainingCounts[cat.id] ?? 0;
                      const exhausted = rem === 0;
                      return (
                        <div
                          key={cat.id}
                          className={`flex items-center justify-between rounded-2xl border px-4 py-3.5 transition ${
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
                            <span className="truncate text-lg font-bold text-white">
                              {cat.name}
                            </span>
                          </div>
                          <span className="ml-2 shrink-0 rounded-xl border border-white/10 bg-slate-900/90 px-3 py-1 text-sm font-bold text-slate-300">
                            {rem} pyt.
                          </span>
                        </div>
                      );
                    },
                  )}
                </div>

                <p className="text-center text-base text-slate-300/80">
                  Wybór słowny — powiedz Prowadzącemu, którą kategorię z ekranu TV wybierasz!
                </p>
              </div>
            )}

            {room.status !== 'CATEGORY_SELECT' && (
              <div className="prime-stage flex min-h-0 flex-1 flex-col justify-between rounded-3xl p-8">
                {/* Górne pigułki: Kategoria + Status Buzzerów */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {currentCategory && (
                    <div
                      className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2 text-lg font-bold ${currentCategory.badgeClass}`}
                    >
                      <CategoryIcon categoryId={currentCategory.id} className="h-5 w-5" />
                      {currentCategory.name}
                    </div>
                  )}

                  {room.status === 'LOCKED' && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-white/15 bg-slate-950/80 px-4 py-2 text-base font-bold text-slate-200">
                      <Lock className="h-5 w-5 text-slate-400" />
                      Buzzery zablokowane — Prowadzący czyta pytanie
                    </div>
                  )}
                  {room.status === 'OPEN' && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-emerald-400/55 bg-emerald-500/20 px-4 py-2 text-base font-bold text-emerald-300 shadow-[0_0_28px_rgba(16,185,129,0.28)]">
                      <Unlock className="h-5 w-5" />
                      BUZZERY OTWARTE!
                    </div>
                  )}
                  {room.status === 'BUZZED' && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-amber-300/60 bg-amber-300/20 px-4 py-2 text-base font-bold text-[#FCE39D]">
                      <Zap className="h-5 w-5 fill-[#F5C563] text-[#F5C563]" />
                      ZGŁOSZENIE!
                    </div>
                  )}
                  {room.status === 'REVEAL' && (
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-cyan-400/50 bg-cyan-500/15 px-4 py-2 text-base font-bold text-cyan-200">
                      ODPOWIEDŹ
                    </div>
                  )}
                </div>

                {/* Duża treść pytania czytelna z kanapy */}
                <div className="my-auto flex flex-col items-center justify-center py-4 text-center">
                  <p className="font-display max-w-4xl text-4xl font-bold leading-tight text-white drop-shadow-[0_6px_28px_rgba(0,0,0,0.45)] xl:text-5xl">
                    {currentQuestion?.question ??
                      (isMissingQuestion
                        ? 'Nie znaleziono treści pytania w tej wersji aplikacji. Kliknij „Odśwież stan pokoju”.'
                        : 'Ładowanie pytania...')}
                  </p>
                </div>

                {/* Dolny baner stanu: Buzzer / Odsłonięcie / Zła odpowiedź */}
                <div className="shrink-0">
                  {room.status === 'BUZZED' && activeBuzzerPlayer && (
                    <div className="animate-pop-in animate-buzzer-gold studio-card-gold rounded-2xl px-6 py-5 text-center">
                      <p className="text-sm font-bold uppercase tracking-[0.22em] text-[#FCE39D]">
                        Najszybszy buzzer
                      </p>
                      <p className="font-display mt-1 text-4xl font-black text-white xl:text-5xl">
                        {activeBuzzerPlayer.name}
                      </p>
                    </div>
                  )}

                  {room.status === 'OPEN' && room.lastOutcome.type === 'WRONG' && (
                    <div className="animate-pop-in rounded-2xl border border-rose-400/45 bg-rose-500/15 px-6 py-4 text-center">
                      <p className="text-xl font-bold text-rose-200">
                        {room.lastOutcome.playerName} — zła odpowiedź ({POINTS_WRONG} pkt)! Buzzery nadal otwarte dla pozostałych!
                      </p>
                    </div>
                  )}

                  {room.status === 'REVEAL' && (
                    <div className="animate-pop-in rounded-2xl border border-emerald-400/50 bg-emerald-500/15 px-6 py-5 text-center shadow-[0_0_34px_rgba(16,185,129,0.22)]">
                      {room.lastOutcome.type === 'CORRECT' ? (
                        <p className="mb-1 text-base font-bold text-emerald-300">
                          Brawo {room.lastOutcome.playerName}! (+{POINTS_CORRECT} pkt)
                        </p>
                      ) : (
                        <p className="mb-1 text-base font-bold text-slate-300">
                          Nikt nie odgadł — poprawna odpowiedź:
                        </p>
                      )}
                      <p className="font-display text-3xl font-black text-white xl:text-4xl">
                        {currentQuestion?.answer}
                      </p>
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
              <span className="rounded-full border border-amber-300/20 bg-slate-950/80 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#FCE39D]">
                Na żywo
              </span>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
              {rankedPlayers.map((player, index) => {
                const isActiveBuzzer = room.activeBuzzerId === player.id;
                const isBlocked = room.blockedPlayerIds.includes(player.id);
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
                        <p className="truncate text-lg font-bold text-white">{player.name}</p>
                        {isActiveBuzzer && (
                          <p className="text-xs font-bold text-[#FCE39D]">Odpowiada</p>
                        )}
                        {isPicker && (
                          <p className="text-xs font-bold text-cyan-300">Wybiera kategorię</p>
                        )}
                        {isBlocked && !isActiveBuzzer && (
                          <p className="text-xs font-semibold text-rose-300">Zablokowany</p>
                        )}
                      </div>
                    </div>

                    <div className="font-display ml-3 shrink-0 text-2xl font-black tabular-nums text-white">
                      {player.score} <span className="text-sm font-semibold text-slate-400">pkt</span>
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
        <main className="prime-stage flex min-h-0 flex-1 flex-col justify-between rounded-3xl p-8">
          <div className="text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-300/40 bg-amber-300/10 px-4 py-1 text-sm font-bold uppercase tracking-widest text-[#FCE39D]">
              <Crown className="h-4 w-4 text-[#F5C563]" />
              Koniec gry
            </span>
            <h1 className="font-display mt-2 text-4xl font-black text-white xl:text-5xl">
              Podium Mistrzów
            </h1>
          </div>

          {/* Podium TOP 3 */}
          <div className="mx-auto my-4 grid w-full max-w-4xl grid-cols-3 items-end gap-5">
            {/* 2. miejsce */}
            <div className="animate-pop-in flex flex-col items-center">
              {rankedPlayers[1] ? (
                <>
                  <Medal className="mb-2 h-8 w-8 text-slate-200" />
                  <p className="mb-2 truncate text-2xl font-bold text-white">
                    {rankedPlayers[1].name}
                  </p>
                  <div className="flex h-36 w-full flex-col items-center justify-center rounded-t-3xl border border-slate-300/35 bg-gradient-to-b from-slate-200/20 to-slate-900/80 p-4">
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
                  <Crown className="mb-2 h-11 w-11 fill-[#F5C563] text-[#FCE39D] drop-shadow-[0_0_14px_rgba(245,197,99,0.5)]" />
                  <p className="mb-2 truncate text-3xl font-black text-[#FCE39D]">
                    {rankedPlayers[0].name}
                  </p>
                  <div className="flex h-48 w-full flex-col items-center justify-center rounded-t-3xl border border-amber-300/60 bg-gradient-to-b from-[#F5C563]/35 to-amber-950/60 p-4 shadow-[0_0_46px_rgba(245,197,99,0.28)]">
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
                  <Medal className="mb-2 h-8 w-8 text-amber-500" />
                  <p className="mb-2 truncate text-2xl font-bold text-white">
                    {rankedPlayers[2].name}
                  </p>
                  <div className="flex h-28 w-full flex-col items-center justify-center rounded-t-3xl border border-amber-500/40 bg-gradient-to-b from-amber-600/25 to-slate-900/80 p-4">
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
          <div className="flex flex-col items-center gap-4">
            {rankedPlayers.length > 3 && (
              <div className="flex flex-wrap justify-center gap-2.5">
                {rankedPlayers.slice(3).map((p, idx) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-white/10 bg-slate-950/80 px-4 py-2 text-sm font-semibold text-slate-200"
                  >
                    #{idx + 4} {p.name}: <strong className="text-white">{p.score} pkt</strong>
                  </div>
                ))}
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
    </div>
  );
}
