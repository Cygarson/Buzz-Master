import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Crown, Lock, RefreshCw, Sparkles, Trophy, Zap } from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { RoomNotFound } from '../components/RoomNotFound';
import { ALL_QUESTIONS, CATEGORIES } from '../data/questionsLoader';
import {
  joinAsPlayer,
  pressBuzzerInRoom,
  selectCategoryInRoom,
  subscribeToRoom,
} from '../services/roomService';
import type { CategoryId, RoomDoc } from '../types/game';
import { getRankedPlayers, getRemainingCountsByCategory } from '../utils/gameLogic';
import { getRoomSession } from '../utils/session';

export function PlayPage() {
  const { code = '' } = useParams();
  const roomCode = code.toUpperCase();
  const navigate = useNavigate();

  const session = useMemo(() => getRoomSession(roomCode), [roomCode]);
  const [room, setRoom] = useState<RoomDoc | null | undefined>(undefined);
  const [isBuzzing, setIsBuzzing] = useState(false);
  const [isPickingCategory, setIsPickingCategory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prevActiveBuzzerRef = useRef<string | null>(null);
  const leavingRef = useRef(false);

  useEffect(() => {
    if (!session || session.role !== 'player') {
      navigate(`/room/${roomCode}/join`, { replace: true });
      return;
    }

    const unsub = subscribeToRoom(
      roomCode,
      (data) => setRoom(data),
      () => setRoom(null),
    );
    return unsub;
  }, [roomCode, session, navigate]);

  useEffect(() => {
    if (!room || !session || leavingRef.current) return;
    if (!room.players[session.sessionId]) {
      void joinAsPlayer(roomCode, session.sessionId, session.nick).catch(() => {
        navigate(`/room/${roomCode}/join`, { replace: true });
      });
    }
  }, [room, session, roomCode, navigate]);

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

  const remainingCounts = useMemo(() => {
    if (!room) return null;
    return getRemainingCountsByCategory(
      room.activeCategories,
      room.usedQuestionIds,
      ALL_QUESTIONS,
    );
  }, [room]);

  if (!session || session.role !== 'player') {
    return null;
  }

  if (room === undefined) {
    return (
      <div className="studio-bg flex h-[100dvh] items-center justify-center p-6 text-slate-300">
        Łączenie z pokojem {roomCode}...
      </div>
    );
  }

  if (room === null) {
    return <RoomNotFound code={roomCode} />;
  }

  const me = room.players[session.sessionId];
  const myScore = me?.score ?? 0;
  const myNick = me?.name ?? session.nick;
  const isPicker = room.categoryPickerId === session.sessionId;
  const pickerName = room.categoryPickerId ? room.players[room.categoryPickerId]?.name : null;
  const activeCategoriesMeta = CATEGORIES.filter((c) => room.activeCategories.includes(c.id));
  const rankedPlayers = getRankedPlayers(room.players);
  const myRank = rankedPlayers.findIndex((p) => p.id === session.sessionId) + 1;

  async function handleSelectCategory(catId: CategoryId) {
    if (!room || isPickingCategory) return;
    setError(null);
    setIsPickingCategory(true);
    try {
      await selectCategoryInRoom(room.code, catId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wybrać kategorii.');
    } finally {
      setIsPickingCategory(false);
    }
  }

  async function handleBuzz() {
    if (!room || !session || isBuzzing) return;
    const isBlocked = room.blockedPlayerIds.includes(session.sessionId);
    if (room.status !== 'OPEN' || isBlocked) return;

    setIsBuzzing(true);
    setError(null);
    try {
      await pressBuzzerInRoom(room.code, session.sessionId);
    } catch {
      // Transakcja rozstrzygnie wyścig atomowo
    } finally {
      setIsBuzzing(false);
    }
  }

  function handleChangeRole() {
    leavingRef.current = true;
    navigate(`/room/${roomCode}/join`);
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
    buzzTitle = 'BUZZ!';
    buzzSubtitle = 'KLIKNIJ JAK NAJSZYBCIEJ!';
  } else if (room.status === 'REVEAL') {
    buzzTheme = 'gray';
    buzzTitle = 'ODPOWIEDŹ NA TV';
    buzzSubtitle = 'Zaraz kolejna runda...';
  }

  const buzzButtonStyles: Record<typeof buzzTheme, string> = {
    gray: 'border-slate-700 bg-slate-800/80 text-slate-300 cursor-not-allowed',
    green:
      'border-emerald-300 bg-gradient-to-b from-emerald-400 to-emerald-600 text-slate-950 animate-buzzer-ready cursor-pointer active:scale-[0.97]',
    gold: 'border-amber-200 bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 animate-buzzer-gold cursor-default',
    red: 'border-rose-400/60 bg-gradient-to-b from-rose-600/80 to-rose-800/90 text-white cursor-not-allowed',
  };

  return (
    <div className="studio-bg flex h-[100dvh] select-none touch-manipulation flex-col overflow-hidden px-4 py-3.5">
      {/* Górny pasek gracza */}
      <header className="mb-3 flex shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3 text-sm font-black tabular-nums text-amber-300">
            <Trophy className="h-4 w-4 text-amber-400" />
            {myScore} pkt
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-white">{myNick}</p>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
              Pokój {room.code}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleChangeRole}
          className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-semibold text-slate-200 active:scale-95"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Zmień rolę / nazwę
        </button>
      </header>

      {error && (
        <div className="mb-2 shrink-0 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-center text-xs font-semibold text-rose-200">
          {error}
        </div>
      )}

      {/* LOBBY */}
      {room.status === 'LOBBY' && (
        <main className="studio-card flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-300">
            <Zap className="h-8 w-8" />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">Jesteś w grze!</h1>
          <p className="mt-2 max-w-xs text-sm text-slate-300">
            Spójrz na ekran TV. Rozgrywka rozpocznie się, gdy wszyscy dołączą.
          </p>
          <div className="mt-5 rounded-full border border-slate-700 bg-slate-900/80 px-4 py-1.5 text-xs font-semibold text-slate-300">
            Uczestników w pokoju: <strong className="text-white">{rankedPlayers.length}</strong>
          </div>
        </main>
      )}

      {/* WYBÓR KATEGORII */}
      {room.status === 'CATEGORY_SELECT' && isPicker && (
        <main className="flex min-h-0 flex-1 flex-col">
          <div className="mb-2.5 shrink-0 text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              Runda {room.currentRound} / {room.totalRounds}
            </span>
            <h1 className="font-display mt-1 text-xl font-bold text-white">Wybierz kategorię!</h1>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-2 auto-rows-fr gap-2.5">
            {activeCategoriesMeta.map((cat) => {
              const remaining = remainingCounts?.[cat.id] ?? 0;
              const exhausted = remaining === 0;
              return (
                <button
                  key={cat.id}
                  type="button"
                  disabled={exhausted || isPickingCategory}
                  onClick={() => handleSelectCategory(cat.id)}
                  className={`flex flex-col justify-between rounded-2xl border p-3 text-left transition ${
                    exhausted
                      ? 'cursor-not-allowed border-slate-800 bg-slate-950/50 opacity-35'
                      : 'cursor-pointer border-slate-700/80 bg-slate-900/85 active:scale-[0.97]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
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
                    <span className="rounded-lg bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-300">
                      {remaining}
                    </span>
                  </div>
                  <span className="mt-1.5 line-clamp-2 text-xs font-bold leading-tight text-white">
                    {cat.name}
                  </span>
                </button>
              );
            })}
          </div>
        </main>
      )}

      {room.status === 'CATEGORY_SELECT' && !isPicker && (
        <main className="studio-card flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
          <Lock className="mb-3 h-12 w-12 text-amber-400" />
          <p className="text-xs font-bold uppercase tracking-widest text-slate-400">
            Runda {room.currentRound} / {room.totalRounds}
          </p>
          <h2 className="font-display mt-2 text-2xl font-bold text-white">
            Kategorię wybiera teraz:
          </h2>
          <p className="font-display mt-2 text-3xl font-black text-amber-400">
            {pickerName ?? 'Gracz'}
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
              Runda {room.currentRound} / {room.totalRounds}
            </span>
            <span>Pozycja: #{myRank > 0 ? myRank : '-'}</span>
          </div>

          <button
            type="button"
            disabled={buzzTheme !== 'green' || isBuzzing}
            onPointerDown={(e) => {
              if (buzzTheme === 'green') {
                e.preventDefault();
                void handleBuzz();
              }
            }}
            className={`flex flex-1 flex-col items-center justify-center rounded-[2rem] border-2 p-6 text-center shadow-2xl transition ${buzzButtonStyles[buzzTheme]}`}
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
        </main>
      )}

      {/* KONIEC GRY */}
      {room.status === 'FINISHED' && (
        <main className="studio-card-gold flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
          <Crown className="mb-3 h-14 w-14 fill-amber-400 text-amber-300" />
          <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
            Koniec rozgrywki
          </p>
          <h2 className="font-display mt-2 text-4xl font-black text-white">
            #{myRank > 0 ? myRank : '-'} miejsce
          </h2>
          <p className="font-display mt-2 text-2xl font-bold text-amber-300">{myScore} pkt</p>
          <p className="mt-4 text-sm text-slate-300">
            Sprawdź pełne podium na ekranie TV!
          </p>
        </main>
      )}
    </div>
  );
}
