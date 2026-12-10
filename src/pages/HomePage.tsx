import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Tv, Users, Zap } from 'lucide-react';
import { FirebaseConfigBanner } from '../components/FirebaseConfigBanner';
import { isFirebaseConfigured } from '../lib/firebase';
import { checkRoomExists, createRoom } from '../services/roomService';
import { APP_VERSION } from '../version';

export function HomePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [joinCode, setJoinCode] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);

  useEffect(() => {
    const roomParam = searchParams.get('room');
    if (!roomParam) return;

    const cleaned = roomParam.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (!cleaned) return;

    setJoinCode(cleaned);
    if (!isFirebaseConfigured || cleaned.length !== 4) return;

    let cancelled = false;
    void checkRoomExists(cleaned)
      .then((exists) => {
        if (cancelled || exists) return;
        setJoinCode('');
        setStaleNotice(
          `Poprzedni pokój „${cleaned}” już wygasł lub nie istnieje. Wpisz nowy kod lub utwórz nowy pokój.`,
        );
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('room');
        setSearchParams(nextParams, { replace: true });
      })
      .catch(() => {
        // Przy błędzie sieci pozostaw wpisany kod
      });

    return () => {
      cancelled = true;
    };
  }, [searchParams, setSearchParams]);

  async function handleCreateRoom() {
    if (!isFirebaseConfigured) {
      setError('Skonfiguruj Firebase w pliku .env, aby utworzyć pokój.');
      return;
    }
    setError(null);
    setStaleNotice(null);
    setIsCreating(true);
    try {
      const code = await createRoom();
      navigate(`/room/${code}/tv`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się utworzyć pokoju.');
    } finally {
      setIsCreating(false);
    }
  }

  async function handleJoinSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length !== 4) {
      setError('Wpisz poprawny 4-znakowy kod pokoju.');
      return;
    }
    if (!isFirebaseConfigured) {
      setError('Skonfiguruj Firebase w pliku .env, aby dołączyć do pokoju.');
      return;
    }

    setError(null);
    setStaleNotice(null);
    setIsJoining(true);
    try {
      const exists = await checkRoomExists(cleaned);
      if (!exists) {
        setError(`Pokój „${cleaned}” nie istnieje lub wygasł. Sprawdź kod na ekranie TV.`);
        return;
      }
      navigate(`/room/${cleaned}/join`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd połączenia z serwerem.');
    } finally {
      setIsJoining(false);
    }
  }

  return (
    <div className="studio-bg flex min-h-[100dvh] flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-4xl">
        <FirebaseConfigBanner />

        <div className="mb-10 text-center">
          <div className="mx-auto mb-4 inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-amber-300">
            <Zap className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
            Teleturniej na żywo
          </div>
          <h1 className="font-display text-5xl font-bold tracking-tight text-white sm:text-6xl">
            BUZZ <span className="text-amber-400">MASTER</span>
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-base text-slate-300 sm:text-lg">
            Rodzinny teleturniej imprezowy z buzzerami. Ekran TV na laptopie, telefony w dłoń i kto pierwszy, ten lepszy!
          </p>
        </div>

        {staleNotice && (
          <div className="mx-auto mb-6 max-w-xl rounded-2xl border border-amber-400/40 bg-amber-500/15 px-4 py-3 text-center text-sm font-medium text-amber-200">
            {staleNotice}
          </div>
        )}

        {error && (
          <div className="mx-auto mb-6 max-w-xl rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-center text-sm font-medium text-rose-200">
            {error}
          </div>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          <div className="studio-card-gold flex flex-col justify-between rounded-3xl p-7">
            <div>
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-300">
                <Tv className="h-6 w-6" />
              </div>
              <h2 className="font-display text-2xl font-bold text-white">Nowa rozgrywka</h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                Otwórz główny ekran na telewizorze lub laptopie. Wygenerujesz kod pokoju i kod QR dla wszystkich graczy.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCreateRoom}
              disabled={isCreating || isJoining}
              className="mt-6 flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-amber-400 px-6 py-4 text-base font-bold text-slate-950 shadow-lg shadow-amber-500/25 transition hover:bg-amber-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Tv className="h-5 w-5" />
              {isCreating ? 'Tworzenie pokoju...' : 'Utwórz pokój (Ekran TV)'}
            </button>
          </div>

          <form
            onSubmit={handleJoinSubmit}
            className="studio-card flex flex-col justify-between rounded-3xl p-7"
          >
            <div>
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-400/15 text-cyan-300">
                <Users className="h-6 w-6" />
              </div>
              <h2 className="font-display text-2xl font-bold text-white">Dołącz do pokoju</h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                Grasz na telefonie jako Uczestnik albo Prowadzący? Wpisz 4-znakowy kod z ekranu TV.
              </p>

              <div className="mt-5">
                <label
                  htmlFor="room-code-input"
                  className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400"
                >
                  Kod pokoju
                </label>
                <input
                  id="room-code-input"
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  maxLength={4}
                  placeholder="ABCD"
                  value={joinCode}
                  onChange={(e) => {
                    setError(null);
                    setStaleNotice(null);
                    setJoinCode(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4),
                    );
                  }}
                  className="font-display w-full rounded-2xl border border-slate-700 bg-slate-950/75 px-4 py-3.5 text-center text-3xl font-bold tracking-[0.35em] text-white placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isJoining || isCreating || joinCode.length !== 4}
              className="mt-6 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-cyan-400 px-6 py-4 text-base font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isJoining ? 'Sprawdzanie...' : 'Dalej'}
              <ArrowRight className="h-5 w-5" />
            </button>
          </form>
        </div>

        <p className="mt-8 text-center text-xs font-semibold tracking-wider text-slate-500">
          Buzz Master {APP_VERSION}
        </p>
      </div>
    </div>
  );
}
