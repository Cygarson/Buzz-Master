import { APP_VERSION } from '../version';

const CHUNK_RELOAD_KEY = 'buzz-master:chunk-reloaded';
const VERSION_FETCH_TIMEOUT_MS = 4500;

let serverTimeOffsetMs = 0;

function safeSessionGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Ignoruj w trybie prywatnym z zablokowanym storage
  }
}

function safeSessionRemove(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignoruj
  }
}

export function getEstimatedServerNow(): number {
  return Date.now() + serverTimeOffsetMs;
}

export function syncServerTimeFromHeader(dateHeader: string | null): void {
  if (!dateHeader) return;
  const parsed = Date.parse(dateHeader);
  if (Number.isFinite(parsed)) {
    serverTimeOffsetMs = parsed - Date.now();
  }
}

async function clearBrowserCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(keys.map((key) => window.caches.delete(key)));
  } catch (err) {
    console.error('[appUpdate] Nie udało się wyczyścić CacheStorage:', err);
  }
}

export async function unregisterLegacyServiceWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    if (registrations.length === 0) return;
    await Promise.all(registrations.map((reg) => reg.unregister()));
    await clearBrowserCaches();
    console.warn(`[appUpdate] Wyrejestrowano ${registrations.length} starych Service Workerów.`);
  } catch (err) {
    console.error('[appUpdate] Błąd podczas czyszczenia Service Workera:', err);
  }
}

function triggerOneTimeHardReload(reason: string): boolean {
  if (typeof window === 'undefined') return false;
  if (safeSessionGet(CHUNK_RELOAD_KEY) === '1') {
    console.error(`[appUpdate] Pominięto kolejne przeładowanie (${reason}), aby uniknąć pętli.`);
    return false;
  }
  safeSessionSet(CHUNK_RELOAD_KEY, '1');
  void clearBrowserCaches().finally(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('r', String(Date.now()));
    window.location.replace(url.toString());
  });
  return true;
}

function isChunkLoadError(reason: unknown): boolean {
  if (!reason) return false;
  const message =
    typeof reason === 'string'
      ? reason
      : reason instanceof Error
        ? reason.message
        : String((reason as { message?: unknown }).message ?? '');
  return (
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('Importing a module script failed') ||
    message.includes('Unable to preload CSS') ||
    message.includes('Loading chunk') ||
    message.includes('Loading CSS chunk')
  );
}

export function setupStaleChunkRecovery(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('vite:preloadError', (event) => {
    console.error('[appUpdate] Wykryto vite:preloadError (nieaktualny plik JS/CSS):', event);
    event.preventDefault();
    triggerOneTimeHardReload('vite:preloadError');
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkLoadError(event.reason)) {
      console.error('[appUpdate] Błąd ładowania chunku po wdrożeniu:', event.reason);
      event.preventDefault();
      triggerOneTimeHardReload('chunk-import-error');
    }
  });

  // Jeśli aplikacja uruchomiła się poprawnie, usuń flagę po krótkiej chwili
  window.setTimeout(() => {
    safeSessionRemove(CHUNK_RELOAD_KEY);
  }, 15_000);
}

export async function checkForAppUpdateAndReload(force = false): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), VERSION_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(`/version.json?ts=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    syncServerTimeFromHeader(res.headers.get('date'));
    if (!res.ok) {
      console.error(`[appUpdate] Nie udało się pobrać version.json (HTTP ${res.status}).`);
      return false;
    }
    const data = (await res.json()) as { version?: string } | null;
    if (!data?.version || data.version === APP_VERSION) {
      return false;
    }

    const reloadKey = `buzz-master:reloaded:${data.version}`;
    if (!force && safeSessionGet(reloadKey)) {
      return false;
    }

    safeSessionSet(reloadKey, '1');
    await clearBrowserCaches();
    const url = new URL(window.location.href);
    url.searchParams.set('v', data.version);
    window.location.replace(url.toString());
    return true;
  } catch (err) {
    console.error('[appUpdate] Błąd sprawdzania nowej wersji aplikacji:', err);
    return false;
  } finally {
    window.clearTimeout(timeoutId);
  }
}
