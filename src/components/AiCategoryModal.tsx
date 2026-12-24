import { useEffect, useState } from 'react';
import { Check, Loader2, LogIn, ShieldCheck, Sparkles, X } from 'lucide-react';
import { CategoryIcon } from './CategoryIcon';
import { ADMIN_EMAIL } from '../lib/firebase';
import { signInAdminWithGoogle } from '../services/authService';
import { generateAiQuestions } from '../services/geminiService';
import { saveAiQuestionsToPool, updateAiPreferences } from '../services/questionBankService';
import { addActiveCategoryToRoom } from '../services/roomService';
import type { AiDifficulty, CategoryId, CategoryMeta, Question } from '../types/game';
import {
  createCustomCategoryId,
  formatShortCategoryName,
  pickCustomTheme,
} from '../utils/questionPool';

const TOPIC_PRESETS = ['Wiedźmin', 'Polskie komedie', 'Formuła 1', 'Lata 90.'] as const;
const QUESTION_COUNTS = [10, 15, 20] as const;

export interface AiCategoryModalProps {
  open: boolean;
  initialMode?: 'new' | 'extend';
  initialCategoryId?: CategoryId | null;
  roomCode: string;
  isAdmin: boolean;
  categories: CategoryMeta[];
  existingQuestions: Question[];
  historyUsedAnswers: string[];
  defaultGrounding: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function AiCategoryModal({
  open,
  initialMode = 'new',
  initialCategoryId = null,
  roomCode,
  isAdmin,
  categories,
  existingQuestions,
  historyUsedAnswers,
  defaultGrounding,
  onClose,
  onSuccess,
}: AiCategoryModalProps) {
  const [mode, setMode] = useState<'new' | 'extend'>(initialMode);
  const [topic, setTopic] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<CategoryId>(
    initialCategoryId ?? categories[0]?.id ?? 'kino',
  );
  const [count, setCount] = useState<number>(15);
  const [difficulty, setDifficulty] = useState<AiDifficulty>('mixed');
  const [useGoogleSearch, setUseGoogleSearch] = useState<boolean>(defaultGrounding);
  const [stage, setStage] = useState<
    'idle' | 'generating' | 'verifying' | 'filtering' | 'topup' | 'saving'
  >('idle');
  const [topUpProgress, setTopUpProgress] = useState<{ current: number; target: number } | null>(
    null,
  );
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    if (initialCategoryId) {
      setSelectedCategoryId(initialCategoryId);
    } else if (categories.length > 0 && !categories.some((c) => c.id === selectedCategoryId)) {
      setSelectedCategoryId(categories[0].id);
    }
    setUseGoogleSearch(defaultGrounding);
    setStage('idle');
    setTopUpProgress(null);
    setError(null);
  }, [open, initialMode, initialCategoryId, defaultGrounding, categories, selectedCategoryId]);

  if (!open) return null;

  const isBusy = stage !== 'idle';
  const targetCategory = categories.find((c) => c.id === selectedCategoryId) ?? categories[0];

  async function handleSignIn() {
    setError(null);
    setSigningIn(true);
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zalogować przez Google.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleToggleGrounding() {
    const next = !useGoogleSearch;
    setUseGoogleSearch(next);
    try {
      await updateAiPreferences({ groundingEnabled: next });
    } catch {
      // Lokalna preferencja zapisana nawet bez synchronizacji
    }
  }

  async function handleGenerate() {
    if (isBusy) return;
    setError(null);

    const isExtension = mode === 'extend';
    const topicName = isExtension ? targetCategory?.name ?? '' : topic.trim();

    if (!isExtension && topicName.length < 2) {
      setError('Wpisz nazwę tematu (co najmniej 2 znaki).');
      return;
    }

    const categoryId = isExtension
      ? targetCategory.id
      : createCustomCategoryId(topicName);

    setStage(useGoogleSearch ? 'verifying' : 'generating');
    setTopUpProgress(null);

    try {
      const result = await generateAiQuestions({
        topicName,
        categoryId,
        isExtension,
        requestedCount: count,
        difficulty,
        useGoogleSearch,
        existingQuestions,
        historyUsedAnswers,
        onStageChange: (nextStage, progress) => {
          setStage(nextStage);
          if (progress) setTopUpProgress(progress);
        },
      });

      setStage('saving');
      const theme = pickCustomTheme(categoryId);
      const shortName = isExtension
        ? targetCategory.shortName
        : formatShortCategoryName(topicName);
      const fullName = isExtension ? targetCategory.name : topicName;
      const accentColor = isExtension ? targetCategory.accentColor : theme.accentColor;

      await saveAiQuestionsToPool({
        categoryId,
        isCustom: !isExtension || Boolean(targetCategory.isCustom),
        name: fullName,
        shortName,
        accentColor,
        grounded: result.grounded,
        newQuestions: result.questions,
      });

      // Nowa kategoria ląduje w aktywnych kategoriach pokoju obok całej reszty bazy (bez odznaczania innych)
      if (!isExtension) {
        await addActiveCategoryToRoom(roomCode, categoryId);
      }

      const added = result.questions.length;
      const fallbackNote = result.groundingFallback
        ? ' (bez weryfikacji Google — limit darmowego planu)'
        : '';
      const msg = isExtension
        ? `Dopisano ${added} nowych pytań AI do: ${shortName}${fallbackNote}`
        : `Dodano kategorię „${shortName}” (${added} pytań) do wspólnej bazy${fallbackNote}`;

      setTopic('');
      setStage('idle');
      onSuccess(msg);
      onClose();
    } catch (err) {
      console.error('[AiCategoryModal] Błąd generowania pytań AI:', err);
      setStage('idle');
      setError(err instanceof Error ? err.message : 'Nie udało się wygenerować pytań.');
    }
  }

  const stageSteps = [
    {
      key: 'generating',
      label: useGoogleSearch ? 'Generuję i weryfikuję fakty (Google)…' : 'Układam pytania otwarte…',
      done: stage === 'filtering' || stage === 'topup' || stage === 'saving',
      active: stage === 'generating' || stage === 'verifying',
    },
    {
      key: 'filtering',
      label:
        stage === 'topup' && topUpProgress
          ? `Odsiano duplikaty — dobieram brakujące pytania (${topUpProgress.current}/${topUpProgress.target})…`
          : 'Odsiewam duplikaty względem bazy i historii…',
      done: stage === 'saving',
      active: stage === 'filtering' || stage === 'topup',
    },
    {
      key: 'saving',
      label: 'Zapisuję we wspólnej bazie Firestore…',
      done: false,
      active: stage === 'saving',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Kreator pytań AI"
    >
      <div className="prime-stage animate-pop-in relative w-full max-w-lg rounded-3xl p-6 text-white">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/20 text-violet-200">
              <Sparkles className="h-5 w-5" />
            </span>
            <h2 className="font-display text-xl font-black text-white">Pytania AI (Gemini)</h2>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Zamknij"
            className="cursor-pointer rounded-xl p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!isAdmin ? (
          <div className="space-y-4 py-3 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-300/35 bg-amber-300/15 text-[#FCE39D]">
              <ShieldCheck className="h-7 w-7" />
            </div>
            <div>
              <p className="text-base font-bold text-white">Wymagane konto gospodarza</p>
              <p className="mt-1 text-xs text-slate-400">
                Tworzenie i rozszerzanie bazy AI jest zabezpieczone kontem {ADMIN_EMAIL}.
              </p>
            </div>
            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
                {error}
              </div>
            )}
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void handleSignIn()}
              className="prime-btn-gold flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-sm font-black transition active:scale-[0.98] disabled:opacity-50"
            >
              {signingIn ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogIn className="h-4 w-4" />
              )}
              {signingIn ? 'Logowanie...' : 'Zaloguj przez Google'}
            </button>
          </div>
        ) : isBusy ? (
          <div className="space-y-4 py-5">
            <div className="flex items-center gap-3">
              <Loader2 className="h-6 w-6 animate-spin text-[#F5C563]" />
              <p className="text-sm font-bold text-white">
                Gemini przygotowuje {count} pytań…
              </p>
            </div>
            <div className="space-y-2 text-xs">
              {stageSteps.map((step) => (
                <div
                  key={step.key}
                  className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 font-semibold transition ${
                    step.done
                      ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                      : step.active
                        ? 'border-amber-300/45 bg-amber-300/10 text-[#FCE39D]'
                        : 'border-white/5 bg-slate-950/60 text-slate-500'
                  }`}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    {step.done ? (
                      <Check className="h-4 w-4" />
                    ) : step.active ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      '○'
                    )}
                  </span>
                  <span>{step.label}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Przełącznik: Nowa kategoria vs Rozszerz istniejącą */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-slate-950/80 p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setMode('new');
                  setError(null);
                }}
                className={`cursor-pointer rounded-lg py-2 transition ${
                  mode === 'new'
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Nowa kategoria
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('extend');
                  setError(null);
                }}
                className={`cursor-pointer rounded-lg py-2 transition ${
                  mode === 'extend'
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Rozszerz obecną
              </button>
            </div>

            {mode === 'new' ? (
              <div className="space-y-2">
                <input
                  type="text"
                  maxLength={60}
                  value={topic}
                  onChange={(e) => {
                    setTopic(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleGenerate();
                  }}
                  placeholder="Np. Wiedźmin, Lata 90., Formuła 1…"
                  className="w-full rounded-xl border border-white/15 bg-slate-950/90 px-4 py-3 text-sm font-semibold text-white placeholder:text-slate-500 focus:border-[#F5C563] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {TOPIC_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setTopic(preset);
                        setError(null);
                      }}
                      className={`cursor-pointer rounded-lg border px-2.5 py-1 font-semibold transition ${
                        topic === preset
                          ? 'border-violet-400/60 bg-violet-500/20 text-violet-100'
                          : 'border-white/10 bg-slate-950/75 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto pr-1 text-xs">
                {categories.map((cat) => {
                  const selected = cat.id === selectedCategoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left font-bold transition ${
                        selected
                          ? 'border-amber-300/60 bg-amber-300/15 text-[#FCE39D]'
                          : 'border-white/10 bg-slate-950/75 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          backgroundColor: `${cat.accentColor}22`,
                          color: cat.accentColor,
                        }}
                      >
                        <CategoryIcon categoryId={cat.id} className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate">{cat.shortName}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Liczba pytań i poziom trudności */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="mb-1.5 font-bold uppercase tracking-wider text-slate-400">Pytań</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {QUESTION_COUNTS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setCount(n)}
                      className={`cursor-pointer rounded-xl border py-2 font-bold transition ${
                        count === n
                          ? 'prime-btn-gold'
                          : 'border-white/10 bg-slate-950/80 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 font-bold uppercase tracking-wider text-slate-400">Poziom</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'easy', label: 'Łatwy' },
                      { id: 'mixed', label: 'Mix' },
                      { id: 'hard', label: 'Trudny' },
                    ] as const
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDifficulty(d.id)}
                      className={`cursor-pointer rounded-xl border py-2 font-bold transition ${
                        difficulty === d.id
                          ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                          : 'border-white/10 bg-slate-950/80 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Weryfikacja faktów w Google */}
            <button
              type="button"
              onClick={() => void handleToggleGrounding()}
              className={`flex w-full cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition ${
                useGoogleSearch
                  ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-white/10 bg-slate-950/75 text-slate-400'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4" />
                Weryfikacja faktów w Google
              </span>
              <span className="font-bold">{useGoogleSearch ? 'WŁ' : 'WYŁ'}</span>
            </button>

            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleGenerate()}
              className="prime-btn-gold flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-sm font-black transition active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4" />
              {mode === 'new'
                ? `Generuj ${count} pytań i dodaj do bazy`
                : `Dopisz ${count} pytań do: ${targetCategory?.shortName ?? ''}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
