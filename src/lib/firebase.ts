import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    firebaseConfig.appId &&
    !String(firebaseConfig.apiKey).includes('your_'),
);

export const firebaseRestConfig = isFirebaseConfigured
  ? {
      projectId: String(firebaseConfig.projectId),
      apiKey: String(firebaseConfig.apiKey),
    }
  : null;

/**
 * Wykrywa wszystkie środowiska Apple WebKit: Safari na macOS (w tym aplikacje „Dodaj do Docka”),
 * Safari na iOS/iPadOS, PWA dodane do ekranu głównego iPhone'a oraz przeglądarki iOS (CriOS/FxiOS).
 */
export function isAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari =
    (/Safari/i.test(ua) || /AppleWebKit/i.test(ua)) &&
    !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android|Firefox/i.test(ua);
  return isIOS || isSafari;
}

let app: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig);
  const useForceLongPolling = isAppleWebKit();
  // Na Safari/WebKit (macOS + iOS + PWA) strumieniowanie XHR WebChannel potrafi się po cichu zawieszać.
  // Wymuszenie HTTP long-polling z 10 s limitem (bez experimentalAutoDetectLongPolling — opcje się wykluczają)
  // daje natychmiastowy push serwera bez buforowania strumienia chunked.
  dbInstance = initializeFirestore(
    app,
    useForceLongPolling
      ? {
          localCache: memoryLocalCache(),
          experimentalForceLongPolling: true,
          experimentalLongPollingOptions: { timeoutSeconds: 10 },
        }
      : {
          localCache: memoryLocalCache(),
          experimentalAutoDetectLongPolling: true,
        },
  );
}

export const db = dbInstance;
