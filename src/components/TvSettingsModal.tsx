import { useState } from 'react';
import {
  Award,
  History,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { CategoryIcon } from './CategoryIcon';
import { ADMIN_EMAIL } from '../lib/firebase';
import { signInAdminWithGoogle, signOutAdmin } from '../services/authService';
import {
  deleteAiCategoryPool,
  resetGlobalQuestionHistory,
  updateAiPreferences,
} from '../services/questionBankService';
import { clearUsedQuestionsInRoom, removeCategoryFromRoom } from '../services/roomService';
import type { AiCategoryPoolDoc, CategoryId, QuestionHistoryDoc } from '../types/game';

export interface TvSettingsModalProps {
  open: boolean;
  roomCode: string;
  canEditRoomHistory: boolean;
  user: User | null;
  isAdmin: boolean;
  totalQuestionsCount: number;
  usedQuestionsCount: number;
  history: QuestionHistoryDoc;
  aiPools: AiCategoryPoolDoc[];
  soundOn: boolean;
  onToggleSound: () => void;
  onOpenAiCreator: (mode: 'new' | 'extend', categoryId?: CategoryId) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
}

export function TvSettingsModal({
  open,
  roomCode,
  canEditRoomHistory,
  user,
  isAdmin,
  totalQuestionsCount,
  usedQuestionsCount,
  history,
  aiPools,
  soundOn,
  onToggleSound,
  onOpenAiCreator,
  onClose,
  onNotice,
}: TvSettingsModalProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSignIn() {
    setError(null);
    setBusyKey('auth');
    try {
      await signInAdminWithGoogle();
      onNotice('Zalogowano konto gospodarza AI.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zalogować przez Google.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSignOut() {
    setError(null);
    setBusyKey('auth');
    try {
      await signOutAdmin();
      setConfirmReset(false);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wylogować.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleResetHistory() {
    setError(null);
    setBusyKey('reset');
    try {
      await resetGlobalQuestionHistory();
      if (canEditRoomHistory) {
        await clearUsedQuestionsInRoom(roomCode);
      }
      setConfirmReset(false);
      onNotice('Historia pytań została wyzerowana — cała baza znów dostępna.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zresetować historii.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeletePool(pool: AiCategoryPoolDoc) {
    setError(null);
    setBusyKey(`del:${pool.id}`);
    try {
      await deleteAiCategoryPool(pool.id);
      if (pool.isCustom) {
        await removeCategoryFromRoom(roomCode, pool.id);
      }
      setConfirmDeleteId(null);
      onNotice(
        pool.isCustom
          ? `Usunięto własną kategorię AI: ${pool.shortName}.`
          : `Usunięto rozszerzenia AI z kategorii: ${pool.shortName}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się usunąć puli AI.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleTogglePreference(key: 'groundingEnabled' | 'galaAwardsEnabled') {
    setError(null);
    setBusyKey(`pref:${key}`);
    try {
      await updateAiPreferences({ [key]: !history[key] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zapisać ustawienia.');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Ustawienia"
    >
      <div className="prime-stage animate-pop-in relative flex max-h-[90dvh] w-full max-w-xl flex-col rounded-3xl p-6 text-white">
        <div className="mb-4 flex shrink-0 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-300/15 text-[#FCE39D]">
              <Settings className="h-5 w-5" />
            </span>
            <h2 className="font-display text-xl font-black text-white">Ustawienia</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij"
            className="cursor-pointer rounded-xl p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mb-3 shrink-0 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
            {error}
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {/* 1. Konto gospodarza Google */}
          <section className="rounded-2xl border border-white/10 bg-slate-950/75 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Konto gospodarza (AI)
                </p>
                <p className="mt-1 truncate text-sm font-bold text-white">
                  {isAdmin
                    ? user?.displayName || user?.email || ADMIN_EMAIL
                    : 'Niezalogowany'}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-400">
                  {isAdmin
                    ? 'Pełny dostęp do Gemini i chmurowej historii'
                    : `Wymagane do generowania AI i resetu chmury`}
                </p>
              </div>
              {isAdmin ? (
                <button
                  type="button"
                  disabled={busyKey === 'auth'}
                  onClick={() => void handleSignOut()}
                  className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-200 transition hover:border-rose-400/50 hover:text-rose-200 disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Wyloguj
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyKey === 'auth'}
                  onClick={() => void handleSignIn()}
                  className="prime-btn-gold flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black transition active:scale-[0.98] disabled:opacity-50"
                >
                  {busyKey === 'auth' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <LogIn className="h-3.5 w-3.5" />
                  )}
                  Zaloguj Google
                </button>
              )}
            </div>
          </section>

          {/* 2. Historia rozegranych pytań */}
          <section className="rounded-2xl border border-white/10 bg-slate-950/75 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <History className="h-5 w-5 text-cyan-300" />
                <div>
                  <p className="text-sm font-bold text-white">Historia pytań (bez powtórek)</p>
                  <p className="text-xs text-slate-400">
                    Rozegrane: <strong className="text-cyan-200">{usedQuestionsCount}</strong> /{' '}
                    {totalQuestionsCount} · synchronizacja w chmurze
                  </p>
                </div>
              </div>

              {!confirmReset ? (
                <button
                  type="button"
                  disabled={!isAdmin || usedQuestionsCount === 0 || busyKey === 'reset'}
                  onClick={() => setConfirmReset(true)}
                  className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Resetuj
                </button>
              ) : (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyKey === 'reset'}
                    onClick={() => void handleResetHistory()}
                    className="cursor-pointer rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-black text-white transition hover:bg-rose-400 disabled:opacity-50"
                  >
                    {busyKey === 'reset' ? '...' : 'Tak, wyzeruj'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="cursor-pointer rounded-xl border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-300"
                  >
                    Anuluj
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* 3. Opcje AI i dźwięku */}
          <section className="space-y-2 rounded-2xl border border-white/10 bg-slate-950/75 p-4 text-xs">
            <p className="mb-1 font-bold uppercase tracking-wider text-slate-400">Preferencje</p>

            <button
              type="button"
              disabled={busyKey === 'pref:galaAwardsEnabled'}
              onClick={() => void handleTogglePreference('galaAwardsEnabled')}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-slate-900/70 px-3.5 py-2.5 font-semibold text-white transition hover:border-amber-300/35"
            >
              <span className="inline-flex items-center gap-2">
                <Award className="h-4 w-4 text-[#F5C563]" />
                Gala nagród AI na Podium
              </span>
              <span
                className={`rounded-lg px-2 py-0.5 font-bold ${
                  history.galaAwardsEnabled
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {history.galaAwardsEnabled ? 'WŁ' : 'WYŁ'}
              </span>
            </button>

            <button
              type="button"
              disabled={busyKey === 'pref:groundingEnabled'}
              onClick={() => void handleTogglePreference('groundingEnabled')}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-slate-900/70 px-3.5 py-2.5 font-semibold text-white transition hover:border-amber-300/35"
            >
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-300" />
                Weryfikacja faktów w Google (domyślnie)
              </span>
              <span
                className={`rounded-lg px-2 py-0.5 font-bold ${
                  history.groundingEnabled
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {history.groundingEnabled ? 'WŁ' : 'WYŁ'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleSound}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-slate-900/70 px-3.5 py-2.5 font-semibold text-white transition hover:border-amber-300/35"
            >
              <span className="inline-flex items-center gap-2">
                {soundOn ? (
                  <Volume2 className="h-4 w-4 text-emerald-300" />
                ) : (
                  <VolumeX className="h-4 w-4 text-slate-400" />
                )}
                Dźwięki na ekranie TV
              </span>
              <span
                className={`rounded-lg px-2 py-0.5 font-bold ${
                  soundOn ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {soundOn ? 'WŁ' : 'WYŁ'}
              </span>
            </button>
          </section>

          {/* 4. Zarządzanie bazą AI */}
          <section className="space-y-2.5 rounded-2xl border border-white/10 bg-slate-950/75 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold uppercase tracking-wider text-slate-400">
                Baza AI ({aiPools.reduce((sum, p) => sum + p.questions.length, 0)} pytań)
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAiCreator('extend');
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 font-bold text-cyan-200 transition hover:bg-cyan-500/25"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Rozszerz obecną
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAiCreator('new');
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300/45 bg-amber-300/15 px-2.5 py-1 font-bold text-[#FCE39D] transition hover:bg-amber-300/25"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Nowa kategoria
                </button>
              </div>
            </div>

            {aiPools.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/10 bg-slate-900/40 px-3 py-3 text-center text-slate-400">
                Brak dodanych kategorii i rozszerzeń AI.
              </p>
            ) : (
              <div className="space-y-1.5">
                {aiPools.map((pool) => (
                  <div
                    key={pool.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900/75 px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          backgroundColor: `${pool.accentColor}22`,
                          color: pool.accentColor,
                        }}
                      >
                        <CategoryIcon categoryId={pool.id} className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-bold text-white">{pool.shortName}</p>
                        <p className="text-[11px] text-slate-400">
                          {pool.isCustom ? 'Nowa kategoria AI' : 'Rozszerzenie bazy'} ·{' '}
                          <strong className="text-violet-200">{pool.questions.length}</strong> pytań
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenAiCreator('extend', pool.id);
                        }}
                        className="cursor-pointer rounded-lg border border-white/15 bg-slate-950 px-2 py-1 font-bold text-slate-200 transition hover:border-amber-300/50 hover:text-[#FCE39D]"
                      >
                        + AI
                      </button>

                      {confirmDeleteId === pool.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!isAdmin || busyKey === `del:${pool.id}`}
                            onClick={() => void handleDeletePool(pool)}
                            className="cursor-pointer rounded-lg bg-rose-500 px-2 py-1 font-bold text-white"
                          >
                            Usuń
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="cursor-pointer rounded-lg border border-white/15 px-2 py-1 text-slate-300"
                          >
                            Nie
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={!isAdmin}
                          title={
                            pool.isCustom
                              ? 'Usuń kategorię AI'
                              : 'Usuń dopisane pytania AI (zostawi 100 bazowych)'
                          }
                          onClick={() => setConfirmDeleteId(pool.id)}
                          className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
