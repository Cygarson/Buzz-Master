import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  type AppCheck,
} from 'firebase/app-check';
import { getAuth, type Auth, type User } from 'firebase/auth';
import {
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';

export const ADMIN_EMAIL = 'kacperlewicz122@gmail.com';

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

export function isAdminUser(user: User | null | undefined): boolean {
  if (!user || !user.email) return false;
  return user.email.toLowerCase() === ADMIN_EMAIL && user.emailVerified === true;
}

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

const recaptchaEnterpriseSiteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;

export const isAppCheckConfigured = Boolean(
  recaptchaEnterpriseSiteKey && !String(recaptchaEnterpriseSiteKey).includes('your_'),
);

let app: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let appCheckInstance: AppCheck | null = null;
let aiInstance: AI | null = null;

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
  authInstance = getAuth(app);
  if (isAppCheckConfigured && typeof window !== 'undefined') {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(String(recaptchaEnterpriseSiteKey)),
      isTokenAutoRefreshEnabled: true,
    });
  }
  aiInstance = getAI(app, { backend: new GoogleAIBackend() });
}

export const db = dbInstance;
export const auth = authInstance;
export const appCheck = appCheckInstance;
export const ai = aiInstance;
