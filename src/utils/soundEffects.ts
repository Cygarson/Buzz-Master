// Syntetyzator efektów dźwiękowych teleturnieju oparty wyłącznie na Web Audio API.
// Dźwięki odtwarzane są wyłącznie na ekranie TV (/tv).

let audioCtx: AudioContext | null = null;
let silentBuffer: AudioBuffer | null = null;
let soundEnabled = true;
let keepAliveTimer: number | null = null;
const unlockListeners = new Set<(unlocked: boolean) => void>();

const MAX_RESUME_DELAY_MS = 450;
const SCHEDULE_LOOKAHEAD_SEC = 0.006;

type ExtendedAudioState = AudioContextState | 'interrupted';

function getAudioState(ctx: AudioContext): ExtendedAudioState {
  return ctx.state as ExtendedAudioState;
}

function notifyUnlockListeners(): void {
  const unlocked = isAudioUnlocked();
  for (const listener of unlockListeners) {
    listener(unlocked);
  }
}

export function subscribeAudioUnlock(listener: (unlocked: boolean) => void): () => void {
  unlockListeners.add(listener);
  listener(isAudioUnlocked());
  return () => {
    unlockListeners.delete(listener);
  };
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function ensureContext(): AudioContext | null {
  if (audioCtx && getAudioState(audioCtx) !== 'closed') {
    return audioCtx;
  }
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;

  try {
    audioCtx = new Ctor({ latencyHint: 'interactive' });
  } catch {
    audioCtx = new Ctor();
  }
  silentBuffer = null;
  audioCtx.onstatechange = () => {
    notifyUnlockListeners();
  };
  return audioCtx;
}

function playSilentPulse(ctx: AudioContext): void {
  try {
    if (!silentBuffer || silentBuffer.sampleRate !== ctx.sampleRate) {
      silentBuffer = ctx.createBuffer(1, 128, ctx.sampleRate);
    }
    const source = ctx.createBufferSource();
    source.buffer = silentBuffer;
    source.connect(ctx.destination);
    source.onended = () => {
      source.disconnect();
    };
    source.start();
  } catch {
    // Ignoruj drobne błędy impulsu wybudzającego
  }
}

export async function unlockAudio(): Promise<boolean> {
  const ctx = ensureContext();
  if (!ctx) return false;
  const state = getAudioState(ctx);
  if (state === 'suspended' || state === 'interrupted') {
    try {
      await ctx.resume();
    } catch (err) {
      console.error('[soundEffects] Nie udało się odblokować AudioContext:', err);
      notifyUnlockListeners();
      return false;
    }
  }
  const running = getAudioState(ctx) === 'running';
  if (running) {
    playSilentPulse(ctx);
  }
  notifyUnlockListeners();
  return running;
}

export function startAudioKeepAlive(): void {
  if (typeof window === 'undefined' || keepAliveTimer !== null) return;
  // Okresowy cichy impuls zapobiega usypianiu wyjścia audio (HDMI TV / Bluetooth)
  keepAliveTimer = window.setInterval(() => {
    if (!soundEnabled || document.visibilityState !== 'visible') return;
    if (audioCtx && getAudioState(audioCtx) === 'running') {
      playSilentPulse(audioCtx);
    }
  }, 10_000);
}

export function stopAudioKeepAlive(): void {
  if (typeof window === 'undefined' || keepAliveTimer === null) return;
  window.clearInterval(keepAliveTimer);
  keepAliveTimer = null;
}

export function isAudioUnlocked(): boolean {
  return audioCtx !== null && getAudioState(audioCtx) === 'running';
}

export function isSoundEnabled(): boolean {
  return soundEnabled;
}

export function setSoundEnabled(enabled: boolean): void {
  soundEnabled = enabled;
}

export function toggleSound(): boolean {
  soundEnabled = !soundEnabled;
  if (soundEnabled) {
    void unlockAudio();
  }
  return soundEnabled;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType = 'sine',
  peakGain = 0.2,
  endFreq?: number,
): void {
  const now = ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(endFreq, 20), now + duration);
  }

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };

  osc.start(now);
  osc.stop(now + duration + 0.025);
}

function withActiveAudio(fn: (ctx: AudioContext) => void): void {
  if (!soundEnabled) return;
  const ctx = ensureContext();
  if (!ctx) return;

  const state = getAudioState(ctx);
  if (state === 'running') {
    try {
      fn(ctx);
    } catch (err) {
      console.error('[soundEffects] Błąd odtwarzania dźwięku:', err);
    }
    return;
  }

  if (state === 'suspended' || state === 'interrupted') {
    const requestedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    void ctx
      .resume()
      .then(() => {
        notifyUnlockListeners();
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - requestedAt;
        // Nie odtwarzaj przestarzałych dźwięków, jeśli resume() czekało długo na kliknięcie użytkownika
        if (!soundEnabled || getAudioState(ctx) !== 'running' || elapsed > MAX_RESUME_DELAY_MS) {
          return;
        }
        fn(ctx);
      })
      .catch((err) => {
        console.error('[soundEffects] Przeglądarka zablokowała wznowienie dźwięku:', err);
        notifyUnlockListeners();
      });
  }
}

// 1. Dołączenie gracza do lobby
export function playPlayerJoin(): void {
  withActiveAudio((ctx) => {
    playTone(ctx, 523.25, 0, 0.14, 'triangle', 0.16); // C5
    playTone(ctx, 659.25, 0.09, 0.22, 'triangle', 0.18); // E5
  });
}

// 2. Wybór kategorii / pojawienie się pytania
export function playCategoryQuestion(): void {
  withActiveAudio((ctx) => {
    playTone(ctx, 392.0, 0, 0.14, 'sine', 0.14); // G4
    playTone(ctx, 493.88, 0.08, 0.14, 'sine', 0.14); // B4
    playTone(ctx, 587.33, 0.16, 0.28, 'triangle', 0.18); // D5
  });
}

// 3. Odblokowanie buzzerów
export function playBuzzersOpen(): void {
  withActiveAudio((ctx) => {
    playTone(ctx, 659.25, 0, 0.1, 'sine', 0.18);
    playTone(ctx, 987.77, 0.06, 0.24, 'triangle', 0.2);
  });
}

// 4. Wciśnięcie buzzera przez gracza (wyrazisty dzwonek teleturniejowy)
export function playBuzzerPress(): void {
  withActiveAudio((ctx) => {
    playTone(ctx, 880, 0, 0.28, 'triangle', 0.26);
    playTone(ctx, 1318.5, 0, 0.34, 'sine', 0.22);
    playTone(ctx, 1760, 0.03, 0.38, 'sine', 0.14);
  });
}

// 5. Dobra odpowiedź (krótka fanfara durowa)
export function playCorrectAnswer(): void {
  withActiveAudio((ctx) => {
    playTone(ctx, 523.25, 0, 0.14, 'triangle', 0.2); // C5
    playTone(ctx, 659.25, 0.1, 0.14, 'triangle', 0.2); // E5
    playTone(ctx, 783.99, 0.2, 0.16, 'triangle', 0.22); // G5
    playTone(ctx, 1046.5, 0.31, 0.45, 'triangle', 0.24); // C6
  });
}

// 6. Zła odpowiedź (niski ton błędu)
export function playWrongAnswer(): void {
  withActiveAudio((ctx) => {
    playTone(ctx, 185, 0, 0.22, 'sawtooth', 0.16, 155);
    playTone(ctx, 146.83, 0.19, 0.36, 'sawtooth', 0.18, 110);
  });
}

// 7. Podium na koniec gry (melodia finałowa)
export function playPodiumFinale(): void {
  withActiveAudio((ctx) => {
    const notes: Array<[number, number, number]> = [
      [523.25, 0, 0.14], // C5
      [659.25, 0.13, 0.14], // E5
      [783.99, 0.26, 0.14], // G5
      [1046.5, 0.39, 0.22], // C6
      [783.99, 0.62, 0.14], // G5
      [1046.5, 0.78, 0.7], // C6
    ];
    for (const [freq, offset, dur] of notes) {
      playTone(ctx, freq, offset, dur, 'triangle', 0.2);
    }
    // Akord końcowy C-dur
    playTone(ctx, 523.25, 0.78, 0.7, 'sine', 0.12);
    playTone(ctx, 659.25, 0.78, 0.7, 'sine', 0.12);
  });
}
