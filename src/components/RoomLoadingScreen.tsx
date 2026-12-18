import { AlertCircle, ArrowLeft, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';

interface RoomLoadingScreenProps {
  title: string;
  roomCode: string;
  error?: string | null;
  retrying?: boolean;
  onRetry: () => void;
}

export function RoomLoadingScreen({
  title,
  roomCode,
  error,
  retrying = false,
  onRetry,
}: RoomLoadingScreenProps) {
  return (
    <div className="studio-bg flex min-h-[100dvh] items-center justify-center p-6">
      <div className="prime-stage w-full max-w-md rounded-3xl p-7 text-center">
        {error ? (
          <>
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/35 bg-rose-500/15 text-rose-300">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h1 className="font-display text-xl font-bold text-white">
              Problem z połączeniem ({roomCode})
            </h1>
            <p className="mt-2 text-sm text-slate-300">{error}</p>
            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                disabled={retrying}
                onClick={onRetry}
                className="prime-btn-gold inline-flex w-full cursor-pointer touch-manipulation select-none items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-sm font-bold active:scale-[0.98] disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? 'Ponawianie...' : 'Odśwież stan pokoju'}
              </button>
              <Link
                to="/"
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-slate-950/75 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:text-white"
              >
                <ArrowLeft className="h-4 w-4" />
                Wróć na stronę główną
              </Link>
            </div>
          </>
        ) : (
          <>
            <RefreshCw className="mx-auto mb-3 h-8 w-8 animate-spin text-[#F5C563]" />
            <p className="text-lg font-semibold text-slate-200">
              {title} <span className="font-bold text-[#FCE39D]">{roomCode}</span>...
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Jeśli ekran nie ładuje się po kilku sekundach, sprawdź połączenie z internetem.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
