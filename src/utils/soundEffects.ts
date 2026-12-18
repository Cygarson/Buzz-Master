// Syntetyzator efektów dźwiękowych teleturnieju oparty wyłącznie na Web Audio API.
// Pakiet: „Energiczny Show” (jasny, dynamiczny i wyraźny także na głośnikach TV i laptopa).
// Dźwięki odtwarzane są wyłącznie na ekranie TV (/tv).

let audioCtx: AudioContext | null = null;
let masterOut: GainNode | null = null;
let silentBuffer: AudioBuffer | null = null;
let soundEnabled = true;
let keepAliveTimer: number | null = null;
const unlockListeners = new Set<(unlocked: boolean) => void>();

const MAX_RESUME_DELAY_MS = 450;
const SCHEDULE_LOOKAHEAD_SEC = 0.008;
const MASTER_GAIN = 0.85;

type ExtendedAudioState = AudioContextState | 'interrupted';

interface AudioPipeline {
  ctx: AudioContext;
  out: AudioNode;
}

interface ToneOptions {
  freq: number;
  endFreq?: number;
  offset?: number;
  dur?: number;
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  filterHz?: number;
  q?: number;
}

interface NoiseOptions {
  offset?: number;
  dur?: number;
  gain?: number;
  filterType?: BiquadFilterType;
  freq?: number;
  endFreq?: number;
  q?: number;
}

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

function ensurePipeline(): AudioPipeline | null {
  if (audioCtx && masterOut && getAudioState(audioCtx) !== 'closed') {
    return { ctx: audioCtx, out: masterOut };
  }
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;

  let ctx: AudioContext;
  try {
    ctx = new Ctor({ latencyHint: 'interactive' });
  } catch {
    ctx = new Ctor();
  }

  const gain = ctx.createGain();
  gain.gain.value = MASTER_GAIN;

  if (typeof ctx.createDynamicsCompressor === 'function') {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.16;
    gain.connect(comp);
    comp.connect(ctx.destination);
  } else {
    gain.connect(ctx.destination);
  }

  audioCtx = ctx;
  masterOut = gain;
  silentBuffer = null;
  ctx.onstatechange = () => {
    notifyUnlockListeners();
  };
  return { ctx, out: gain };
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
  const pipe = ensurePipeline();
  if (!pipe) return false;
  const state = getAudioState(pipe.ctx);
  if (state === 'suspended' || state === 'interrupted') {
    try {
      await pipe.ctx.resume();
    } catch (err) {
      console.error('[soundEffects] Nie udało się odblokować AudioContext:', err);
      notifyUnlockListeners();
      return false;
    }
  }
  const running = getAudioState(pipe.ctx) === 'running';
  if (running) {
    playSilentPulse(pipe.ctx);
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

function playTone(pipe: AudioPipeline, opts: ToneOptions): void {
  const {
    freq,
    endFreq,
    offset = 0,
    dur = 0.2,
    type = 'sine',
    gain = 0.25,
    attack = 0.006,
    filterHz,
    q = 1,
  } = opts;
  const t = pipe.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC + offset;
  const osc = pipe.ctx.createOscillator();
  const g = pipe.ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(endFreq, 20), t + dur);
  }

  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  if (filterHz) {
    const flt = pipe.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(filterHz, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(filterHz * 0.35, 180), t + dur);
    flt.Q.value = q;
    osc.connect(flt);
    flt.connect(g);
    osc.onended = () => {
      osc.disconnect();
      flt.disconnect();
      g.disconnect();
    };
  } else {
    osc.connect(g);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
  }

  g.connect(pipe.out);
  osc.start(t);
  osc.stop(t + dur + 0.03);
}

function playNoiseBurst(pipe: AudioPipeline, opts: NoiseOptions): void {
  const {
    offset = 0,
    dur = 0.08,
    gain = 0.14,
    filterType = 'bandpass',
    freq = 2200,
    endFreq,
    q = 1.2,
  } = opts;
  const t = pipe.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC + offset;
  const len = Math.max(1, Math.floor(pipe.ctx.sampleRate * dur));
  const buf = pipe.ctx.createBuffer(1, len, pipe.ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }

  const src = pipe.ctx.createBufferSource();
  src.buffer = buf;

  const flt = pipe.ctx.createBiquadFilter();
  flt.type = filterType;
  flt.frequency.setValueAtTime(freq, t);
  if (endFreq !== undefined) {
    flt.frequency.exponentialRampToValueAtTime(Math.max(endFreq, 60), t + dur);
  }
  flt.Q.value = q;

  const g = pipe.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  src.connect(flt);
  flt.connect(g);
  g.connect(pipe.out);

  src.onended = () => {
    src.disconnect();
    flt.disconnect();
    g.disconnect();
  };
  src.start(t);
}

function playBellNote(
  pipe: AudioPipeline,
  freq: number,
  offset: number,
  dur: number,
  gain = 0.28,
): void {
  playTone(pipe, { freq, offset, dur, type: 'triangle', gain, attack: 0.004 });
  playTone(pipe, { freq: freq * 2, offset, dur: dur * 0.6, type: 'sine', gain: gain * 0.45, attack: 0.003 });
  playTone(pipe, { freq: freq * 3, offset, dur: dur * 0.3, type: 'sine', gain: gain * 0.2, attack: 0.002 });
}

function withActiveAudio(fn: (pipe: AudioPipeline) => void): void {
  if (!soundEnabled) return;
  const pipe = ensurePipeline();
  if (!pipe) return;

  const state = getAudioState(pipe.ctx);
  if (state === 'running') {
    try {
      fn(pipe);
    } catch (err) {
      console.error('[soundEffects] Błąd odtwarzania dźwięku:', err);
    }
    return;
  }

  if (state === 'suspended' || state === 'interrupted') {
    const requestedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    void pipe.ctx
      .resume()
      .then(() => {
        notifyUnlockListeners();
        const elapsed =
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - requestedAt;
        // Nie odtwarzaj przestarzałych dźwięków, jeśli resume() czekało długo na kliknięcie użytkownika
        if (!soundEnabled || getAudioState(pipe.ctx) !== 'running' || elapsed > MAX_RESUME_DELAY_MS) {
          return;
        }
        fn(pipe);
      })
      .catch((err) => {
        console.error('[soundEffects] Przeglądarka zablokowała wznowienie dźwięku:', err);
        notifyUnlockListeners();
      });
  }
}

// 1. Dołączenie gracza do lobby
export function playPlayerJoin(): void {
  withActiveAudio((pipe) => {
    playBellNote(pipe, 659.25, 0, 0.14, 0.3); // E5
    playBellNote(pipe, 987.77, 0.06, 0.14, 0.3); // B5
    playBellNote(pipe, 1318.5, 0.12, 0.26, 0.32); // E6
  });
}

// 2. Wybór kategorii / pojawienie się pytania
export function playCategoryQuestion(): void {
  withActiveAudio((pipe) => {
    const freqs = [392, 493.88, 587.33, 783.99];
    freqs.forEach((f, i) => {
      playBellNote(pipe, f, i * 0.06, 0.26, 0.28);
    });
    playTone(pipe, { freq: 196, endFreq: 98, offset: 0, dur: 0.22, type: 'triangle', gain: 0.45, attack: 0.003 });
  });
}

// 3. Odblokowanie buzzerów
export function playBuzzersOpen(): void {
  withActiveAudio((pipe) => {
    playTone(pipe, { freq: 523.25, endFreq: 1567.98, offset: 0, dur: 0.18, type: 'triangle', gain: 0.38, attack: 0.003 });
    playBellNote(pipe, 1567.98, 0.14, 0.3, 0.35);
  });
}

// 4. Wciśnięcie buzzera przez gracza (ostry, błyskawiczny podwójny gong)
export function playBuzzerPress(): void {
  withActiveAudio((pipe) => {
    playNoiseBurst(pipe, { offset: 0, dur: 0.03, gain: 0.26, freq: 4600, q: 1.0 });
    playTone(pipe, { freq: 1046.5, offset: 0, dur: 0.14, type: 'square', gain: 0.24, attack: 0.002, filterHz: 3200 });
    playTone(pipe, { freq: 1567.98, offset: 0.06, dur: 0.34, type: 'square', gain: 0.22, attack: 0.002, filterHz: 3800 });
    playBellNote(pipe, 1567.98, 0.06, 0.45, 0.38);
    playTone(pipe, { freq: 220, endFreq: 90, offset: 0, dur: 0.14, type: 'triangle', gain: 0.5, attack: 0.002 });
  });
}

// 5. Dobra odpowiedź (jasne, szybkie arpeggio D-dur)
export function playCorrectAnswer(): void {
  withActiveAudio((pipe) => {
    const freqs = [587.33, 739.99, 880, 1174.66, 1479.98];
    freqs.forEach((f, i) => {
      playBellNote(pipe, f, i * 0.065, i === freqs.length - 1 ? 0.55 : 0.2, 0.32);
    });
    playTone(pipe, { freq: 293.66, offset: 0.26, dur: 0.55, type: 'triangle', gain: 0.36 });
  });
}

// 6. Zła odpowiedź (wyrazisty podwójny opadający buzzer)
export function playWrongAnswer(): void {
  withActiveAudio((pipe) => {
    playTone(pipe, { freq: 280, endFreq: 210, offset: 0, dur: 0.16, type: 'sawtooth', gain: 0.3, attack: 0.004, filterHz: 1500 });
    playTone(pipe, { freq: 195, endFreq: 115, offset: 0.16, dur: 0.38, type: 'sawtooth', gain: 0.34, attack: 0.004, filterHz: 1200 });
    playTone(pipe, { freq: 103.8, endFreq: 75, offset: 0.16, dur: 0.38, type: 'square', gain: 0.22, attack: 0.004, filterHz: 600 });
  });
}

// 7. Podium na koniec gry (melodia finałowa)
export function playPodiumFinale(): void {
  withActiveAudio((pipe) => {
    const run = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    run.forEach((f, i) => {
      playBellNote(pipe, f, i * 0.08, 0.35, 0.3);
    });
    const chord = [1046.5, 1318.5, 1567.98, 2093];
    chord.forEach((f) => {
      playBellNote(pipe, f, 0.56, 0.9, 0.24);
    });
    playTone(pipe, { freq: 261.63, offset: 0.56, dur: 0.9, type: 'triangle', gain: 0.42 });
    playNoiseBurst(pipe, { offset: 0.56, dur: 0.75, gain: 0.14, filterType: 'highpass', freq: 5200 });
  });
}
