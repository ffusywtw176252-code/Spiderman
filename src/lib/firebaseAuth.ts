import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { firebaseConfig } from './firebaseConfig.ts';
import type { AuthUserSession } from './types.ts';

// Authentication-only Firebase setup (NO Firestore, NO Realtime Database, NO Storage)
export function getMissingFirebaseEnvVars(): string[] {
  const missing: string[] = [];
  if (!firebaseConfig.apiKey) missing.push('VITE_FIREBASE_API_KEY');
  if (!firebaseConfig.authDomain) missing.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!firebaseConfig.projectId) missing.push('VITE_FIREBASE_PROJECT_ID');
  if (!firebaseConfig.storageBucket) missing.push('VITE_FIREBASE_STORAGE_BUCKET');
  if (!firebaseConfig.messagingSenderId) missing.push('VITE_FIREBASE_MESSAGING_SENDER_ID');
  if (!firebaseConfig.appId) missing.push('VITE_FIREBASE_APP_ID');
  return missing;
}

export function isFirebaseAuthConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId,
  );
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let persistencePromise: Promise<void> | null = null;

function ensurePersistence(auth: Auth): Promise<void> {
  if (!persistencePromise) {
    persistencePromise = setPersistence(auth, browserLocalPersistence).catch(() => {
      // Fallback to Firebase default persistence in restricted contexts
    });
  }
  return persistencePromise;
}

function getFirebaseAuthInstance(): Auth | null {
  if (!isFirebaseAuthConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }
  void ensurePersistence(cachedAuth);
  return cachedAuth;
}

function mapFirebaseUser(user: User): AuthUserSession {
  const providerWithPhoto = user.providerData?.find((p) => Boolean(p?.photoURL));
  const providerWithName = user.providerData?.find((p) => Boolean(p?.displayName));
  return {
    uid: user.uid,
    displayName:
      user.displayName || providerWithName?.displayName || user.email?.split('@')[0] || 'Member',
    email: user.email || '',
    photoURL: user.photoURL || providerWithPhoto?.photoURL || '',
    emailVerified: user.emailVerified,
  };
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before finishing.';
    case 'auth/cancelled-popup-request':
      return 'Sign-in was cancelled. Please try again.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by the browser. Redirecting to Google Sign-In…';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized yet in Firebase Console (Authentication → Settings → Authorized domains).';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled in Firebase Console (Authentication → Sign-in method → Google).';
    case 'auth/network-request-failed':
      return 'Network error. Check your internet connection and try again.';
    case 'auth/invalid-api-key':
      return 'The Firebase API key appears invalid. Verify it in Firebase Console → Project Settings.';
    case 'auth/configuration-not-found':
      return 'Firebase Authentication is not enabled yet in Firebase Console.';
    default:
      if (err instanceof Error && err.message) return err.message;
      return 'Unable to sign in with Google right now. Please try again.';
  }
}

export function subscribeToAuthState(
  onUser: (user: AuthUserSession | null) => void,
  onError?: (message: string) => void,
): () => void {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    onUser(null);
    return () => {};
  }

  void getRedirectResult(auth)
    .then((result) => {
      if (result?.user) {
        onUser(mapFirebaseUser(result.user));
      }
    })
    .catch((err) => {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code && code !== 'auth/popup-closed-by-user') {
        onError?.(formatFirebaseAuthError(err));
      }
    });

  return onAuthStateChanged(
    auth,
    (user) => {
      onUser(user ? mapFirebaseUser(user) : null);
    },
    (err) => {
      onError?.(formatFirebaseAuthError(err));
      onUser(null);
    },
  );
}

function shouldPreferRedirect(): boolean {
  if (typeof window === 'undefined') return false;
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const isMobileUA = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  return isStandalone && isMobileUA && !inIframe;
}

export async function signInWithFirebaseGoogle(): Promise<AuthUserSession | null> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }

  await ensurePersistence(auth);

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  if (shouldPreferRedirect()) {
    await signInWithRedirect(auth, provider);
    return null;
  }

  try {
    const result = await signInWithPopup(auth, provider);
    return mapFirebaseUser(result.user);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';

    const inIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    if (
      !inIframe &&
      (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, provider);
      return null;
    }

    if (inIframe && code === 'auth/popup-blocked') {
      throw new Error('Popup was blocked by the browser. Allow popups for this site and try again.');
    }

    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function signOutFromFirebase(): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (!auth) return;
  await signOut(auth);
}
