import { AlertCircle, ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

interface RoomNotFoundProps {
  code: string;
  expired?: boolean;
}

export function RoomNotFound({ code, expired = false }: RoomNotFoundProps) {
  return (
    <div className="studio-bg flex min-h-[100dvh] items-center justify-center p-6">
      <div className="studio-card w-full max-w-md rounded-3xl p-8 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400">
          <AlertCircle className="h-8 w-8" />
        </div>
        <h1 className="font-display text-2xl font-bold text-white">
          {expired ? (
            <>
              Pokój <span className="text-amber-400">{code}</span> został zakończony
            </>
          ) : (
            <>
              Nie znaleziono pokoju <span className="text-amber-400">{code}</span>
            </>
          )}
        </h1>
        <p className="mt-2 text-sm text-slate-300">
          {expired
            ? 'Ta rozgrywka już się zakończyła lub wygasła z powodu braku aktywności. Wróć na stronę główną, aby utworzyć nowy pokój lub dołączyć do aktualnej gry.'
            : 'Sprawdź, czy kod pokoju jest poprawny, lub utwórz nowy pokój na ekranie TV.'}
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 px-5 py-3.5 font-semibold text-slate-950 transition hover:bg-amber-400"
        >
          <ArrowLeft className="h-5 w-5" />
          Wróć na stronę główną
        </Link>
      </div>
    </div>
  );
}
