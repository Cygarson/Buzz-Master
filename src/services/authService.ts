import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import { ADMIN_EMAIL, auth, isAdminUser } from '../lib/firebase';

export interface AdminAuthState {
  user: User | null;
  isAdmin: boolean;
  ready: boolean;
}

export function getCurrentAuthUser(): User | null {
  return auth?.currentUser ?? null;
}

export function isCurrentUserAdmin(): boolean {
  return isAdminUser(auth?.currentUser);
}

export function subscribeToAdminAuth(
  callback: (state: AdminAuthState) => void,
): Unsubscribe {
  if (!auth) {
    callback({ user: null, isAdmin: false, ready: true });
    return () => {};
  }

  return onAuthStateChanged(auth, (user) => {
    callback({
      user,
      isAdmin: isAdminUser(user),
      ready: true,
    });
  });
}

export async function signInAdminWithGoogle(): Promise<User> {
  if (!auth) {
    throw new Error('Brak konfiguracji Firebase Auth.');
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: 'select_account',
    login_hint: ADMIN_EMAIL,
  });

  try {
    const result = await signInWithPopup(auth, provider);
    if (!isAdminUser(result.user)) {
      const signedEmail = result.user.email ?? 'nieznane konto';
      await signOut(auth).catch(() => {});
      throw new Error(
        `Konto ${signedEmail} nie ma uprawnień administratora AI. Zaloguj się na ${ADMIN_EMAIL}.`,
      );
    }
    return result.user;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Okno logowania Google zostało zamknięte.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Przeglądarka zablokowała okno logowania. Zezwól na wyskakujące okna i spróbuj ponownie.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error('Ta domena nie jest autoryzowana w Firebase Auth (sprawdź Authorized Domains).');
    }
    if (err instanceof Error) throw err;
    throw new Error('Nie udało się zalogować kontem Google.');
  }
}

export async function signOutAdmin(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}
