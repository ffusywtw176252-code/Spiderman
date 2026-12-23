import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  getAuth,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';
import { firebaseConfig } from './firebaseConfig.ts';
import type { AuthUserSession } from './types.ts';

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
  const providerIds = Array.from(
    new Set((user.providerData || []).map((p) => p?.providerId).filter(Boolean) as string[]),
  );
  return {
    uid: user.uid,
    displayName:
      user.displayName || providerWithName?.displayName || user.email?.split('@')[0] || 'Member',
    email: user.email || '',
    photoURL: user.photoURL || providerWithPhoto?.photoURL || '',
    emailVerified: user.emailVerified,
    providerIds,
  };
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-email':
      return 'Please enter your email address.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email address or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try logging in or resetting your password.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with letters and numbers.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet in Firebase Console (Authentication → Sign-in method → Email/Password).';
    case 'auth/requires-recent-login':
      return 'Please sign out and sign back in to complete this security change.';
    case 'auth/provider-already-linked':
      return 'Email and password login is already set up on this account.';
    case 'auth/credential-already-in-use':
      return 'This email address is already linked to another account.';
    case 'auth/network-request-failed':
      return 'Network error. Check your internet connection and try again.';
    case 'auth/invalid-api-key':
      return 'The Firebase API key appears invalid. Verify it in Firebase Console → Project Settings.';
    case 'auth/configuration-not-found':
      return 'Firebase Authentication is not enabled yet in Firebase Console.';
    default:
      if (err instanceof Error && err.message) return err.message;
      return 'Authentication failed. Please try again.';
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

export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<AuthUserSession> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  await ensurePersistence(auth);
  try {
    const result = await signInWithEmailAndPassword(auth, email.trim(), password);
    return mapFirebaseUser(result.user);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function registerWithEmailPassword(params: {
  fullName: string;
  username: string;
  email: string;
  password: string;
}): Promise<{ user: AuthUserSession; verificationSent: boolean; profileWarning?: string }> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  await ensurePersistence(auth);

  const cleanName = params.fullName.trim();
  const cleanUsername = params.username.trim().toLowerCase();
  const cleanEmail = params.email.trim().toLowerCase();

  // Best-effort pre-check before creating the Auth user (works once usernames/$username read rule is published)
  try {
    const { isRealtimeDbConfigured, isUsernameAvailable } = await import('./realtimeDb.ts');
    if (isRealtimeDbConfigured()) {
      const available = await isUsernameAvailable(cleanUsername);
      if (available === false) {
        throw new Error('That username is already taken. Please choose another username.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already taken')) {
      throw err;
    }
  }

  let createdUser: User;
  try {
    const result = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
    createdUser = result.user;
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }

  // Strictly enforce unique username while authenticated; roll back new Auth user if taken
  let profileWarning: string | undefined;
  try {
    const { isRealtimeDbConfigured, upsertRealtimeUserProfile } = await import('./realtimeDb.ts');
    if (isRealtimeDbConfigured()) {
      await upsertRealtimeUserProfile({
        uid: createdUser.uid,
        displayName: cleanName,
        username: cleanUsername,
        email: cleanEmail,
        bio: '',
        photoURL: createdUser.photoURL || '',
        createdAt: Date.now(),
        strictUsername: true,
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('already taken')) {
      await deleteUser(createdUser).catch(() => {});
      throw new Error('That username is already taken. Please choose another username.');
    }
    profileWarning =
      'Account created, but your profile could not be saved to the database yet.';
  }

  await updateProfile(createdUser, { displayName: cleanName }).catch(() => {});

  let verificationSent = false;
  try {
    await sendEmailVerification(createdUser);
    verificationSent = true;
  } catch {
    verificationSent = false;
  }

  return {
    user: mapFirebaseUser(createdUser),
    verificationSent,
    profileWarning,
  };
}

export async function sendPasswordReset(email: string): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function sendVerificationEmail(): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (!auth?.currentUser) {
    throw new Error('You must be signed in to verify your email.');
  }
  try {
    await sendEmailVerification(auth.currentUser);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function reloadCurrentAuthUser(): Promise<AuthUserSession | null> {
  const auth = getFirebaseAuthInstance();
  if (!auth?.currentUser) return null;
  try {
    await reload(auth.currentUser);
    return mapFirebaseUser(auth.currentUser);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

/**
 * Allows existing Google-only signed-in users to securely add an Email/Password
 * sign-in method to their SAME Firebase account without losing any data.
 */
export async function linkEmailPasswordToCurrentUser(
  newPassword: string,
): Promise<AuthUserSession> {
  const auth = getFirebaseAuthInstance();
  const current = auth?.currentUser;
  if (!auth || !current || !current.email) {
    throw new Error('Sign in to your account with an email address first.');
  }
  try {
    const credential = EmailAuthProvider.credential(current.email, newPassword);
    const result = await linkWithCredential(current, credential);
    return mapFirebaseUser(result.user);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function changeCurrentUserPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const auth = getFirebaseAuthInstance();
  const current = auth?.currentUser;
  if (!auth || !current || !current.email) {
    throw new Error('You must be signed in with an email address to change your password.');
  }
  try {
    const credential = EmailAuthProvider.credential(current.email, currentPassword);
    await reauthenticateWithCredential(current, credential);
    await updatePassword(current, newPassword);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      throw new Error('Current password is incorrect.');
    }
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function signOutFromFirebase(): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (!auth) return;
  await signOut(auth);
}

export function getSharedFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseAuthConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  return cachedApp;
}

export async function getCurrentUserIdToken(forceRefresh = false): Promise<string | null> {
  const auth = getFirebaseAuthInstance();
  const current = auth?.currentUser;
  if (!current) return null;
  try {
    return await current.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

