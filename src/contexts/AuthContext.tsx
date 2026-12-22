import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db, googleProvider } from '../lib/firebase.ts';
import { ensureUserProfiles, updatePresence } from '../lib/dataService.ts';
import type { PrivateUser, PublicProfile } from '../lib/types.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface AuthContextValue {
  user: User | null;
  profile: PublicProfile | null;
  privateUser: PrivateUser | null;
  authReady: boolean;
  authError: string | null;
  signingIn: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: (next: PublicProfile) => void;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [privateUser, setPrivateUser] = useState<PrivateUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let activeUid: string | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (nextUser) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      if (!nextUser) {
        activeUid = null;
        setUser(null);
        setProfile(null);
        setPrivateUser(null);
        setAuthReady(true);
        return;
      }

      activeUid = nextUser.uid;
      setUser(nextUser);

      try {
        const ensured = await ensureUserProfiles(nextUser);
        if (activeUid !== nextUser.uid) return;
        setProfile(ensured.profile);
        setPrivateUser(ensured.privateUser);
        setAuthError(null);

        unsubProfile = onSnapshot(
          doc(db, 'publicProfiles', nextUser.uid),
          (snap) => {
            if (snap.exists()) {
              setProfile(snap.data() as PublicProfile);
            }
          },
          () => {},
        );
      } catch (err) {
        setAuthError(extractErrorMessage(err));
      } finally {
        setAuthReady(true);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  // Online/offline presence tied to tab visibility
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;

    const handleVisibility = () => {
      void updatePresence(uid, document.visibilityState === 'visible');
    };
    const handleUnload = () => {
      void updatePresence(uid, false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [user?.uid]);

  const signInWithGoogle = useCallback(async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(extractErrorMessage(err));
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    const uid = user?.uid;
    try {
      if (uid) {
        await updatePresence(uid, false);
      }
      await firebaseSignOut(auth);
    } catch (err) {
      setAuthError(extractErrorMessage(err));
    }
  }, [user?.uid]);

  const refreshProfile = useCallback((next: PublicProfile) => {
    setProfile(next);
  }, []);

  const clearError = useCallback(() => {
    setAuthError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        privateUser,
        authReady,
        authError,
        signingIn,
        signInWithGoogle,
        signOut,
        refreshProfile,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
