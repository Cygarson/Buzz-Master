import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dices,
  Eye,
  Lock,
  Mic,
  Minus,
  Plus,
  RefreshCw,
  Unlock,
  Users,
  XCircle,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { RoomNotFound } from '../components/RoomNotFound';
import { getCategoryMeta, getQuestionById } from '../data/questionsLoader';
import {
  adjustScoreInRoom,
  joinAsHost,
  markCorrectInRoom,
  markWrongInRoom,
  nextRoundInRoom,
  releaseHostRole,
  revealNoWinnerInRoom,
  selectRandomCategoryByHost,
  subscribeToRoom,
  unlockBuzzersInRoom,
} from '../services/roomService';
import type { RoomDoc } from '../types/game';
import { areAllPlayersBlocked, getRankedPlayers } from '../utils/gameLogic';
import { getRoomSession } from '../utils/session';

export function HostPage() {
  const { code = '' } = useParams();
  const roomCode = code.toUpperCase();
  const navigate = useNavigate();

  const session = useMemo(() => getRoomSession(roomCode), [roomCode]);
  const [room, setRoom] = useState<RoomDoc | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playersOpen, setPlayersOpen] = useState(false);
  const leavingRef = useRef(false);

  useEffect(() => {
    if (!session || session.role !== 'host') {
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

    if (room.hostId && room.hostId !== session.sessionId) {
      navigate(`/room/${roomCode}/join`, { replace: true });
      return;
    }

    if (room.hostId === null) {
      void joinAsHost(roomCode, session.sessionId, session.nick).catch(() => {
        navigate(`/room/${roomCode}/join`, { replace: true });
      });
    }
  }, [room, session, roomCode, navigate]);

  if (!session || session.role !== 'host') {
    return null;
  }

  if (room === undefined) {
    return (
      <div className="studio-bg flex min-h-[100dvh] items-center justify-center p-6 text-slate-300">
        Łączenie z panelem Prowadzącego...
      </div>
    );
  }

  if (room === null) {
    return <RoomNotFound code={roomCode} />;
  }

  const currentCategory = getCategoryMeta(room.currentCategoryId);
  const currentQuestion = getQuestionById(room.currentQuestionId);
  const pickerPlayer = room.categoryPickerId ? room.players[room.categoryPickerId] : null;
  const activeBuzzerPlayer = room.activeBuzzerId ? room.players[room.activeBuzzerId] : null;
  const rankedPlayers = getRankedPlayers(room.players);
  const allBlocked = areAllPlayersBlocked(room);

  async function runAction(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wystąpił błąd.');
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeRole() {
    if (!session) return;
    leavingRef.current = true;
    try {
      await releaseHostRole(roomCode, session.sessionId);
    } finally {
      navigate(`/room/${roomCode}/join`);
    }
  }

  return (
    <div className="studio-bg flex min-h-[100dvh] select-none touch-manipulation flex-col px-4 py-4">
      {/* Górny pasek telefonu Prowadzącego */}
      <header className="mb-4 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
            <Mic className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-white">{session.nick}</p>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              Prowadzący • {room.code}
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
        <div className="mb-3 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm font-medium text-rose-200">
          {error}
        </div>
      )}

      {/* Główna zawartość według stanu gry */}
      <main className="flex flex-1 flex-col gap-4">
        {room.status === 'LOBBY' && (
          <div className="studio-card flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
            <Mic className="mb-3 h-12 w-12 text-amber-400" />
            <h1 className="font-display text-2xl font-bold text-white">Lobby pokoju {room.code}</h1>
            <p className="mt-2 text-sm text-slate-300">
              Dołączono uczestników: <strong className="text-white">{rankedPlayers.length}</strong>.
              <br />
              Wybrano rund: <strong className="text-amber-300">{room.totalRounds}</strong>.
            </p>
            <p className="mt-4 rounded-2xl border border-slate-700 bg-slate-900/70 px-4 py-3 text-xs text-slate-300">
              Gdy wszyscy gracze pojawią się w pokoju, kliknij{' '}
              <strong className="text-amber-300">„Rozpocznij grę”</strong> na ekranie TV.
            </p>
          </div>
        )}

        {room.status === 'CATEGORY_SELECT' && (
          <div className="studio-card flex flex-1 flex-col justify-between rounded-3xl p-6 text-center">
            <div className="my-auto">
              <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-3.5 py-1 text-xs font-bold uppercase tracking-widest text-cyan-300">
                Runda {room.currentRound} / {room.totalRounds}
              </span>
              <h2 className="font-display mt-4 text-2xl font-bold text-white">
                Kategorię wybiera teraz:
              </h2>
              <p className="font-display mt-2 text-4xl font-black text-amber-400">
                {pickerPlayer?.name ?? 'Gracz'}
              </p>
              <p className="mt-3 text-sm text-slate-400">
                Jeśli gracz zwleka, możesz wylosować kategorię za niego.
              </p>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(() => selectRandomCategoryByHost(room.code))}
              className="mt-6 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-amber-400/50 bg-amber-500/20 px-5 py-4 text-base font-bold text-amber-200 transition active:scale-[0.98] disabled:opacity-50"
            >
              <Dices className="h-5 w-5" />
              Wylosuj kategorię za gracza
            </button>
          </div>
        )}

        {(room.status === 'LOCKED' ||
          room.status === 'OPEN' ||
          room.status === 'BUZZED' ||
          room.status === 'REVEAL') && (
          <div className="flex flex-1 flex-col gap-3.5">
            {/* Pasek kategorii i rundy */}
            <div className="flex items-center justify-between gap-2">
              {currentCategory && (
                <span
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold ${currentCategory.badgeClass}`}
                >
                  <CategoryIcon categoryId={currentCategory.id} className="h-4 w-4" />
                  {currentCategory.name}
                </span>
              )}
              <span className="rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs font-bold text-slate-200">
                Runda {room.currentRound} / {room.totalRounds}
              </span>
            </div>

            {/* Karta pytania + odpowiedzi (odpowiedź widoczna tylko u Prowadzącego) */}
            <div className="studio-card rounded-3xl p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Pytanie do przeczytania
              </p>
              <p className="mt-2 text-lg font-bold leading-snug text-white">
                {currentQuestion?.question}
              </p>

              <div className="mt-4 rounded-2xl border border-emerald-400/45 bg-emerald-500/15 p-4">
                <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-300">
                  Poprawna odpowiedź (tylko dla Ciebie)
                </p>
                <p className="font-display mt-1 text-xl font-black text-white">
                  {currentQuestion?.answer}
                </p>
              </div>
            </div>

            {/* Akcje sterowania rundą */}
            {room.status === 'LOCKED' && (
              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction(() => unlockBuzzersInRoom(room.code))}
                  className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-emerald-500 px-6 py-5 text-lg font-black text-slate-950 shadow-lg shadow-emerald-500/25 transition active:scale-[0.98] disabled:opacity-50"
                >
                  <Unlock className="h-6 w-6" />
                  Odblokuj buzzery
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction(() => revealNoWinnerInRoom(room.code))}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm font-semibold text-slate-300 active:scale-[0.98] disabled:opacity-50"
                >
                  <Eye className="h-4 w-4" />
                  Pokaż odpowiedź (nikt nie trafił)
                </button>
              </div>
            )}

            {room.status === 'OPEN' && (
              <div className="flex flex-col gap-3">
                <div
                  className={`rounded-2xl border px-4 py-4 text-center ${
                    allBlocked
                      ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                      : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200'
                  }`}
                >
                  {allBlocked ? (
                    <p className="text-sm font-bold">
                      Wszyscy gracze byli już zablokowani na tym pytaniu!
                    </p>
                  ) : (
                    <p className="flex items-center justify-center gap-2 text-sm font-bold">
                      <Lock className="h-4 w-4 text-emerald-300" />
                      Buzzery otwarte — czekam na zgłoszenie gracza...
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction(() => revealNoWinnerInRoom(room.code))}
                  className={`flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-5 py-4 text-base font-bold transition active:scale-[0.98] disabled:opacity-50 ${
                    allBlocked
                      ? 'bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/20'
                      : 'border border-slate-700 bg-slate-900/80 text-slate-200'
                  }`}
                >
                  <Eye className="h-5 w-5" />
                  Pokaż odpowiedź (nikt nie trafił)
                </button>
              </div>
            )}

            {room.status === 'BUZZED' && (
              <div className="flex flex-col gap-3">
                <div className="studio-card-gold rounded-2xl px-4 py-4 text-center">
                  <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
                    Zgłosił się
                  </p>
                  <p className="font-display mt-1 text-3xl font-black text-white">
                    {activeBuzzerPlayer?.name ?? 'Gracz'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(() => markCorrectInRoom(room.code))}
                    className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl bg-emerald-500 px-4 py-5 text-center font-black text-slate-950 shadow-lg shadow-emerald-500/25 active:scale-[0.97] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-7 w-7" />
                    <span className="text-base">Dobrze</span>
                    <span className="text-xs font-bold opacity-85">+10 pkt</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(() => markWrongInRoom(room.code))}
                    className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl bg-rose-500 px-4 py-5 text-center font-black text-white shadow-lg shadow-rose-500/25 active:scale-[0.97] disabled:opacity-50"
                  >
                    <XCircle className="h-7 w-7" />
                    <span className="text-base">Źle</span>
                    <span className="text-xs font-bold opacity-90">-5 pkt</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction(() => revealNoWinnerInRoom(room.code))}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-xs font-semibold text-slate-300 active:scale-[0.98] disabled:opacity-50"
                >
                  <Eye className="h-4 w-4" />
                  Pokaż odpowiedź (nikt nie trafił)
                </button>
              </div>
            )}

            {room.status === 'REVEAL' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction(() => nextRoundInRoom(room.code))}
                className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-amber-400 px-6 py-5 text-lg font-black text-slate-950 shadow-lg shadow-amber-500/25 active:scale-[0.98] disabled:opacity-50"
              >
                {room.currentRound >= room.totalRounds ? 'Zobacz podium' : 'Dalej'}
                <ArrowRight className="h-6 w-6" />
              </button>
            )}
          </div>
        )}

        {room.status === 'FINISHED' && (
          <div className="studio-card flex flex-1 flex-col items-center justify-center rounded-3xl p-6 text-center">
            <h2 className="font-display text-3xl font-black text-amber-400">Gra zakończona!</h2>
            <p className="mt-2 text-sm text-slate-300">
              Spójrz na podium na ekranie TV. Możesz rozpocząć rewanż przyciskiem{' '}
              <strong>„Zagraj ponownie”</strong> na ekranie TV.
            </p>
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
              Gracze i ręczna korekta punktów ({rankedPlayers.length})
            </span>
            {playersOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {playersOpen && (
            <div className="flex flex-col gap-2 border-t border-slate-800 px-4 py-3">
              {rankedPlayers.length === 0 ? (
                <p className="text-xs text-slate-400">Brak uczestników w pokoju.</p>
              ) : (
                rankedPlayers.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">{p.name}</p>
                      <p className="text-xs tabular-nums text-slate-400">{p.score} pkt</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runAction(() => adjustScoreInRoom(room.code, p.id, -5))}
                        className="cursor-pointer rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1.5 text-xs font-bold text-rose-200 active:scale-95"
                      >
                        -5
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runAction(() => adjustScoreInRoom(room.code, p.id, -1))}
                        aria-label={`Odejmij 1 punkt graczowi ${p.name}`}
                        className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 active:scale-95"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runAction(() => adjustScoreInRoom(room.code, p.id, 1))}
                        aria-label={`Dodaj 1 punkt graczowi ${p.name}`}
                        className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 active:scale-95"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runAction(() => adjustScoreInRoom(room.code, p.id, 5))}
                        className="cursor-pointer rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-bold text-emerald-200 active:scale-95"
                      >
                        +5
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
