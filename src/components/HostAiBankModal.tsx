import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  LogIn,
  LogOut,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { CategoryIcon } from './CategoryIcon';
import { signInAdminWithGoogle, signOutAdmin } from '../services/authService';
import {
  deleteAiCategoryPool,
  removeSingleAiQuestionFromPool,
} from '../services/questionBankService';
import { excludeQuestionInRoom, removeCategoryFromRoom } from '../services/roomService';
import type { AiCategoryPoolDoc, CategoryId, RoomDoc } from '../types/game';
import { isQuestionFreshInRoom } from '../utils/questionPool';

export interface HostAiBankModalProps {
  open: boolean;
  room: RoomDoc;
  aiPools: AiCategoryPoolDoc[];
  effectiveUsedIds: string[];
  isAdmin: boolean;
  adminUser: User | null;
  onClose: () => void;
}

type QuestionFilter = 'all' | 'fresh' | 'unused';

export function HostAiBankModal({
  open,
  room,
  aiPools,
  effectiveUsedIds,
  isAdmin,
  adminUser,
  onClose,
}: HostAiBankModalProps) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<CategoryId | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<QuestionFilter>('all');
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<CategoryId | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setConfirmDeleteCatId(null);
  }, [open]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(id);
  }, [notice]);

  const usedSet = useMemo(() => new Set(effectiveUsedIds), [effectiveUsedIds]);

  const sortedPools = useMemo(() => {
    return [...aiPools]
      .filter((p) => p.questions.length > 0)
      .sort((a, b) => {
        const aFresh = a.questions.filter((q) => isQuestionFreshInRoom(q, room.createdAt)).length;
        const bFresh = b.questions.filter((q) => isQuestionFreshInRoom(q, room.createdAt)).length;
        if (bFresh !== aFresh) return bFresh - aFresh;
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      });
  }, [aiPools, room.createdAt]);

  const totalAiQuestions = useMemo(
    () => sortedPools.reduce((sum, p) => sum + p.questions.length, 0),
    [sortedPools],
  );

  const selectedPool = useMemo(
    () => (selectedCategoryId ? sortedPools.find((p) => p.id === selectedCategoryId) ?? null : null),
    [sortedPools, selectedCategoryId],
  );

  useEffect(() => {
    if (selectedCategoryId && !selectedPool) {
      setSelectedCategoryId(null);
    }
  }, [selectedCategoryId, selectedPool]);

  const selectedPoolQuestions = useMemo(() => {
    if (!selectedPool) return [];
    const term = search.trim().toLowerCase();
    return [...selectedPool.questions]
      .sort((a, b) => {
        const aFresh = isQuestionFreshInRoom(a, room.createdAt) ? 1 : 0;
        const bFresh = isQuestionFreshInRoom(b, room.createdAt) ? 1 : 0;
        if (bFresh !== aFresh) return bFresh - aFresh;
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
      })
      .filter((q) => {
        if (filter === 'fresh' && !isQuestionFreshInRoom(q, room.createdAt)) return false;
        if (filter === 'unused' && usedSet.has(q.id)) return false;
        if (term) {
          const hay = `${q.question} ${q.answer} ${(q.aliases ?? []).join(' ')}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      });
  }, [selectedPool, search, filter, room.createdAt, usedSet]);

  if (!open) return null;

  async function handleSignIn() {
    setError(null);
    setBusyKey('auth');
    try {
      await signInAdminWithGoogle();
      setNotice('Zalogowano — usuwanie zapisuje zmiany trwale w bazie AI.');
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
      setConfirmDeleteCatId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wylogować.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteCategory(pool: AiCategoryPoolDoc) {
    if (!isAdmin) return;
    setError(null);
    setBusyKey(`cat:${pool.id}`);
    try {
      await deleteAiCategoryPool(pool.id);
      if (pool.isCustom) {
        await removeCategoryFromRoom(room.code, pool.id);
      }
      setConfirmDeleteCatId(null);
      if (selectedCategoryId === pool.id) {
        setSelectedCategoryId(null);
      }
      setNotice(
        pool.isCustom
          ? `Usunięto kategorię AI: ${pool.shortName}.`
          : `Usunięto pytania AI z kategorii: ${pool.shortName}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się usunąć kategorii AI.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteQuestion(pool: AiCategoryPoolDoc, questionId: string) {
    setError(null);
    setBusyKey(`q:${questionId}`);
    try {
      if (isAdmin) {
        await removeSingleAiQuestionFromPool(pool.id, questionId);
        // Jeśli po usunięciu ostatniego pytania własna kategoria jest pusta, usuń ją też z aktywnych w pokoju
        if (pool.isCustom && pool.questions.length <= 1) {
          await deleteAiCategoryPool(pool.id);
          await removeCategoryFromRoom(room.code, pool.id);
        }
        setNotice('Usunięto pytanie z bazy AI.');
      } else {
        await excludeQuestionInRoom(room.code, questionId);
        setNotice('Wykluczono pytanie w tej grze.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się usunąć pytania.');
    } finally {
      setBusyKey(null);
    }
  }

  const selectedFreshCount = selectedPool
    ? selectedPool.questions.filter((q) => isQuestionFreshInRoom(q, room.createdAt)).length
    : 0;
  const selectedUnusedCount = selectedPool
    ? selectedPool.questions.filter((q) => !usedSet.has(q.id)).length
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#050814]/95 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Baza pytań AI"
    >
      <div className="studio-bg flex h-[100dvh] w-full flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        {/* Górny pasek nawigacji */}
        <header className="mb-3 flex shrink-0 items-center justify-between gap-2 border-b border-white/10 pb-3">
          {selectedPool ? (
            <button
              type="button"
              onClick={() => {
                setSelectedCategoryId(null);
                setSearch('');
                setFilter('all');
                setConfirmDeleteCatId(null);
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-xs font-bold text-[#FCE39D] active:scale-95"
            >
              <ChevronLeft className="h-4 w-4" />
              Kategorie
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/20 text-violet-200">
                <Sparkles className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="font-display truncate text-base font-black text-white">
                  Baza AI <span className="text-xs font-bold text-slate-400">({totalAiQuestions})</span>
                </h2>
              </div>
            </div>
          )}

          {selectedPool && (
            <h2 className="font-display min-w-0 flex-1 truncate text-center text-sm font-black text-white">
              {selectedPool.shortName} ({selectedPool.questions.length})
            </h2>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij bazę AI"
            className="flex shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-slate-950/80 p-2 text-slate-300 active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Pasek uprawnień usuwania (kompaktowy) */}
        <div className="mb-3 flex shrink-0 items-center justify-between gap-2 rounded-2xl border border-white/10 bg-slate-950/75 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <ShieldCheck
              className={`h-4 w-4 shrink-0 ${isAdmin ? 'text-emerald-300' : 'text-slate-400'}`}
            />
            <span className="truncate text-slate-300">
              {isAdmin
                ? `Trwałe usuwanie (${adminUser?.displayName || 'Admin'})`
                : 'Tryb podglądu (wykluczanie tylko w tej grze)'}
            </span>
          </div>
          {isAdmin ? (
            <button
              type="button"
              disabled={busyKey === 'auth'}
              onClick={() => void handleSignOut()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1 font-bold text-slate-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              Wyloguj
            </button>
          ) : (
            <button
              type="button"
              disabled={busyKey === 'auth'}
              onClick={() => void handleSignIn()}
              className="prime-btn-gold inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-black"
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

        {error && (
          <div className="mb-2.5 shrink-0 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200">
            {error}
          </div>
        )}

        {notice && (
          <div className="animate-pop-in mb-2.5 shrink-0 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200">
            {notice}
          </div>
        )}

        {/* POZIOM 1: LISTA KATEGORII AI */}
        {!selectedPool && (
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
            {sortedPools.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-slate-400">
                <Sparkles className="h-8 w-8 text-slate-600" />
                <p>Brak wygenerowanych pytań AI.</p>
              </div>
            ) : (
              sortedPools.map((pool) => {
                const freshCount = pool.questions.filter((q) =>
                  isQuestionFreshInRoom(q, room.createdAt),
                ).length;
                const unusedCount = pool.questions.filter((q) => !usedSet.has(q.id)).length;
                const isConfirming = confirmDeleteCatId === pool.id;

                return (
                  <div
                    key={pool.id}
                    className="studio-card animate-pop-in flex items-center justify-between gap-2 rounded-2xl p-3"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCategoryId(pool.id);
                        setSearch('');
                        setFilter('all');
                        setConfirmDeleteCatId(null);
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                    >
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: `${pool.accentColor}22`,
                          color: pool.accentColor,
                        }}
                      >
                        <CategoryIcon categoryId={pool.id} className="h-5 w-5" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-white">
                            {pool.shortName}
                          </span>
                          {!pool.isCustom && (
                            <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold text-slate-300">
                              +AI
                            </span>
                          )}
                          {freshCount > 0 && (
                            <span className="rounded-md border border-amber-300/45 bg-amber-300/20 px-1.5 py-0.5 text-[11px] font-bold text-[#FCE39D]">
                              {freshCount} świeże
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {unusedCount} nieużytych · {pool.questions.length} łącznie
                        </p>
                      </div>
                    </button>

                    {isAdmin && isConfirming ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busyKey === `cat:${pool.id}`}
                          onClick={() => void handleDeleteCategory(pool)}
                          className="cursor-pointer rounded-lg bg-rose-500 px-2.5 py-1.5 text-xs font-black text-white disabled:opacity-50"
                        >
                          {busyKey === `cat:${pool.id}` ? '...' : 'Usuń'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(null)}
                          className="cursor-pointer rounded-lg border border-white/15 px-2 py-1.5 text-xs font-semibold text-slate-300"
                        >
                          Nie
                        </button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-1">
                        {isAdmin && (
                          <button
                            type="button"
                            title={
                              pool.isCustom
                                ? `Usuń kategorię ${pool.shortName}`
                                : `Usuń dopisane pytania AI z ${pool.shortName}`
                            }
                            aria-label={`Usuń kategorię ${pool.shortName}`}
                            onClick={() => setConfirmDeleteCatId(pool.id)}
                            className="cursor-pointer rounded-xl p-2 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCategoryId(pool.id);
                            setSearch('');
                            setFilter('all');
                          }}
                          aria-label={`Otwórz ${pool.shortName}`}
                          className="cursor-pointer p-1.5 text-slate-400 hover:text-white"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* POZIOM 2: PYTANIA W WYBRANEJ KATEGORII */}
        {selectedPool && (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            {/* Wyszukiwarka + Filtry */}
            <div className="shrink-0 space-y-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Szukaj pytania lub odpowiedzi…"
                  className="w-full rounded-xl border border-white/15 bg-slate-950/90 py-2 pl-9 pr-3 text-xs font-medium text-white placeholder:text-slate-500 focus:border-[#F5C563] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 font-bold transition ${
                      filter === 'all'
                        ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                        : 'border-white/10 bg-slate-950/75 text-slate-400'
                    }`}
                  >
                    Wszystkie ({selectedPool.questions.length})
                  </button>
                  {selectedFreshCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilter('fresh')}
                      className={`cursor-pointer rounded-lg border px-2.5 py-1 font-bold transition ${
                        filter === 'fresh'
                          ? 'border-amber-300/60 bg-amber-300/20 text-[#FCE39D]'
                          : 'border-white/10 bg-slate-950/75 text-slate-400'
                      }`}
                    >
                      Świeże ({selectedFreshCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFilter('unused')}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 font-bold transition ${
                      filter === 'unused'
                        ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                        : 'border-white/10 bg-slate-950/75 text-slate-400'
                    }`}
                  >
                    Nieużyte ({selectedUnusedCount})
                  </button>
                </div>

                {isAdmin &&
                  (confirmDeleteCatId === selectedPool.id ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={busyKey === `cat:${selectedPool.id}`}
                        onClick={() => void handleDeleteCategory(selectedPool)}
                        className="cursor-pointer rounded-lg bg-rose-500 px-2 py-1 text-xs font-black text-white"
                      >
                        Usuń
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCatId(null)}
                        className="cursor-pointer rounded-lg border border-white/15 px-2 py-1 text-xs text-slate-300"
                      >
                        Nie
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCatId(selectedPool.id)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-bold text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Usuń kat.
                    </button>
                  ))}
              </div>
            </div>

            {/* Lista pytań wybranej kategorii */}
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
              {selectedPoolQuestions.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Brak pytań pasujących do filtra.
                </div>
              ) : (
                selectedPoolQuestions.map((q) => {
                  const fresh = isQuestionFreshInRoom(q, room.createdAt);
                  const used = usedSet.has(q.id);
                  const deleting = busyKey === `q:${q.id}`;
                  return (
                    <div
                      key={q.id}
                      className={`studio-card rounded-2xl p-3 text-xs ${used ? 'opacity-55' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          {(fresh || used) && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {fresh && (
                                <span className="rounded-md border border-amber-300/45 bg-amber-300/20 px-1.5 py-0.5 text-[11px] font-bold text-[#FCE39D]">
                                  Świeże
                                </span>
                              )}
                              {used && (
                                <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-slate-400">
                                  Rozegrane / wykluczone
                                </span>
                              )}
                            </div>
                          )}
                          <p className="font-semibold leading-snug text-slate-100">{q.question}</p>
                        </div>

                        {(!used || isAdmin) && (
                          <button
                            type="button"
                            disabled={deleting}
                            title={isAdmin ? 'Usuń trwale z bazy AI' : 'Wyklucz w tej grze'}
                            aria-label={isAdmin ? 'Usuń pytanie z bazy AI' : 'Wyklucz pytanie'}
                            onClick={() => void handleDeleteQuestion(selectedPool, q.id)}
                            className="shrink-0 cursor-pointer rounded-xl p-2 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                          >
                            {deleting ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </button>
                        )}
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-300">
                          {q.answer}
                        </span>
                        {q.aliases?.map((al) => (
                          <span
                            key={al}
                            className="rounded-md bg-white/5 px-2 py-0.5 text-slate-300"
                          >
                            lub: {al}
                          </span>
                        ))}
                      </div>

                      {q.funFact && (
                        <p className="mt-2 text-[11px] leading-snug text-slate-400">
                          <span className="text-[#F5C563]">✦</span> {q.funFact}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
