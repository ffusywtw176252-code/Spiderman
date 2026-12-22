import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import {
  getMissingFirebaseEnvVars,
  isFirebaseAuthConfigured,
  signInWithFirebaseGoogle,
  signOutFromFirebase,
  subscribeToAuthState,
} from '../lib/firebaseAuth.ts';
import {
  clearAllLocalData,
  ensureLocalInitialized,
  listFriendEntries,
  updateSelfProfile,
  updateSettings,
} from '../lib/localDb.ts';
import type { AuthUserSession, LocalProfile, LocalSettings } from '../lib/types.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface LocalAppContextValue {
  profile: LocalProfile | null;
  settings: LocalSettings | null;
  authUser: AuthUserSession | null;
  isAuthConfigured: boolean;
  missingEnvVars: string[];
  authBusy: boolean;
  authError: string | null;
  enteredApp: boolean;
  ready: boolean;
  initError: string | null;
  incomingCount: number;
  setIncomingCount: (count: number) => void;
  refreshIncomingCount: () => Promise<void>;
  refreshLocalState: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
  enterApp: () => void;
  saveProfile: (updates: {
    displayName?: string;
    username?: string;
    bio?: string;
    location?: string;
    avatarMediaId?: string | null;
    coverMediaId?: string | null;
  }) => Promise<LocalProfile>;
  saveSettings: (
    partial: Partial<Omit<LocalSettings, 'key' | 'selfProfileId' | 'seeded'>>,
  ) => Promise<LocalSettings>;
  resetAllLocalData: () => Promise<void>;
}

const LocalAppContext = createContext<LocalAppContextValue | null>(null);

export const LocalAppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [profile, setProfile] = useState<LocalProfile | null>(null);
  const [settings, setSettings] = useState<LocalSettings | null>(null);
  const [authUser, setAuthUser] = useState<AuthUserSession | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [dbReady, setDbReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [enteredApp, setEnteredApp] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [incomingCount, setIncomingCount] = useState(0);

  const isAuthConfigured = isFirebaseAuthConfigured();
  const missingEnvVars = getMissingFirebaseEnvVars();

  const refreshIncomingCount = useCallback(async () => {
    try {
      const entries = await listFriendEntries();
      const count = entries.filter((e) => e.friendship.status === 'pending_in').length;
      setIncomingCount(count);
    } catch {
      // silent
    }
  }, []);

  const refreshLocalState = useCallback(async () => {
    setInitError(null);
    try {
      const data = await ensureLocalInitialized();
      setProfile(data.profile);
      setSettings(data.settings);
      await refreshIncomingCount();
    } catch (err) {
      setInitError(extractErrorMessage(err));
    } finally {
      setDbReady(true);
    }
  }, [refreshIncomingCount]);

  useEffect(() => {
    void refreshLocalState();
  }, [refreshLocalState]);

  // Maintain Firebase Auth session across reloads and browser restarts
  useEffect(() => {
    const unsub = subscribeToAuthState(
      (user) => {
        setAuthUser(user);
        if (user) {
          setEnteredApp(true);
        }
        setAuthReady(true);
      },
      (errMessage) => {
        setAuthError(errMessage);
        setAuthReady(true);
      },
    );
    return unsub;
  }, []);

  // Sync signed-in Firebase Google profile info onto local display profile
  // Never overwrite a manually uploaded avatarMediaId with the Google photo.
  useEffect(() => {
    if (!authUser || !profile) return;
    const needsName = profile.displayName === 'You' || !profile.displayName;
    const canSyncGooglePhoto =
      !profile.avatarMediaId &&
      Boolean(authUser.photoURL) &&
      profile.avatarRemoteUrl !== authUser.photoURL;

    if (!needsName && !canSyncGooglePhoto) return;

    const cleanUsername = authUser.email
      .split('@')[0]
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 24);

    const updates: {
      displayName?: string;
      username?: string;
      avatarRemoteUrl?: string;
    } = {};

    if (needsName) {
      updates.displayName = authUser.displayName;
      if (cleanUsername.length >= 3) {
        updates.username = cleanUsername;
      }
    }

    if (canSyncGooglePhoto) {
      updates.avatarRemoteUrl = authUser.photoURL;
    }

    void updateSelfProfile(updates)
      .then((updated) => setProfile(updated))
      .catch(() => {});
  }, [authUser, profile]);

  // Publish authenticated user's profile to Firebase Realtime Database directory
  useEffect(() => {
    if (!authUser || !profile) return;
    if (profile.displayName === 'You' && authUser.displayName && authUser.displayName !== 'You') {
      return;
    }
    let cancelled = false;
    void import('../lib/realtimeDb.ts')
      .then(({ isRealtimeDbConfigured, upsertRealtimeUserProfile }) => {
        if (cancelled || !isRealtimeDbConfigured()) return;
        return upsertRealtimeUserProfile({
          uid: authUser.uid,
          displayName: profile.displayName || authUser.displayName,
          username: profile.username || authUser.email.split('@')[0] || 'member',
          bio: profile.bio || '',
          photoURL: authUser.photoURL || profile.avatarRemoteUrl || '',
        });
      })
      .catch(() => {
        // Silent if Realtime Database isn't created/enabled yet
      });
    return () => {
      cancelled = true;
    };
  }, [authUser, profile?.displayName, profile?.username, profile?.bio, profile?.avatarRemoteUrl]);

  // Keep Friend badge in sync with real-time incoming requests when signed in
  useEffect(() => {
    if (!authUser) return;
    let unsub: (() => void) | null = null;
    let active = true;

    void import('../lib/realtimeDb.ts').then(({ isRealtimeDbConfigured, subscribeIncomingRequests }) => {
      if (!active || !isRealtimeDbConfigured()) return;
      unsub = subscribeIncomingRequests(
        authUser.uid,
        (requests) => setIncomingCount(requests.length),
        () => {
          // Silent fallback if Realtime Database isn't ready
        },
      );
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, [authUser]);

  // Deliver pending offline inbox messages & retry unsynced outgoing queue on reconnect
  useEffect(() => {
    if (!authUser) return;
    let active = true;
    let unsubInbox: (() => void) | null = null;
    let unsubConn: (() => void) | null = null;

    const triggerFlush = () => {
      void import('../lib/messageSync.ts')
        .then(({ flushPendingOutgoingQueue }) => flushPendingOutgoingQueue(authUser.uid))
        .catch(() => {});
    };

    void Promise.all([import('../lib/realtimeDb.ts'), import('../lib/messageSync.ts')]).then(
      ([rtdb, sync]) => {
        if (!active || !rtdb.isRealtimeDbConfigured()) return;

        unsubInbox = rtdb.subscribePendingInbox(
          authUser.uid,
          (items) => {
            for (const item of items) {
              void sync
                .processPendingInboxItem(item.conversationId, item.msgId, authUser.uid)
                .catch(() => {
                  // Keep item in pending inbox until successfully fetched & saved
                });
            }
          },
          () => {},
        );

        unsubConn = rtdb.subscribeConnectionState((connected) => {
          if (connected) triggerFlush();
        });
      },
    );

    const onOnline = () => triggerFlush();
    window.addEventListener('online', onOnline);

    return () => {
      active = false;
      unsubInbox?.();
      unsubConn?.();
      window.removeEventListener('online', onOnline);
    };
  }, [authUser]);

  // Silent background tab sync
  useEffect(() => {
    return subscribeUpdates((topic) => {
      if (topic === 'friends' && !authUser) {
        void refreshIncomingCount();
      } else if (topic === 'profile' || topic === 'settings') {
        void refreshLocalState();
      }
    });
  }, [authUser, refreshIncomingCount, refreshLocalState]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const user = await signInWithFirebaseGoogle();
      if (user) {
        setAuthUser(user);
        setEnteredApp(true);
      }
    } catch (err) {
      setAuthError(extractErrorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    try {
      await signOutFromFirebase();
    } catch (err) {
      setAuthError(extractErrorMessage(err));
    } finally {
      setAuthUser(null);
      setEnteredApp(false);
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const enterApp = useCallback(() => setEnteredApp(true), []);

  const saveProfile = useCallback(
    async (updates: {
      displayName?: string;
      username?: string;
      bio?: string;
      location?: string;
      avatarMediaId?: string | null;
      coverMediaId?: string | null;
    }) => {
      const updated = await updateSelfProfile(updates);
      setProfile(updated);
      return updated;
    },
    [],
  );

  const saveSettings = useCallback(
    async (partial: Partial<Omit<LocalSettings, 'key' | 'selfProfileId' | 'seeded'>>) => {
      const next = await updateSettings(partial);
      setSettings(next);
      return next;
    },
    [],
  );

  const resetAllLocalData = useCallback(async () => {
    const fresh = await clearAllLocalData();
    setProfile(fresh.profile);
    setSettings(fresh.settings);
    setIncomingCount(0);
  }, []);

  return (
    <LocalAppContext.Provider
      value={{
        profile,
        settings,
        authUser,
        isAuthConfigured,
        missingEnvVars,
        authBusy,
        authError,
        enteredApp,
        ready: dbReady && authReady,
        initError,
        incomingCount,
        setIncomingCount,
        refreshIncomingCount,
        refreshLocalState,
        signInWithGoogle,
        signOut,
        clearAuthError,
        enterApp,
        saveProfile,
        saveSettings,
        resetAllLocalData,
      }}
    >
      {children}
    </LocalAppContext.Provider>
  );
};

export function useLocalApp(): LocalAppContextValue {
  const ctx = useContext(LocalAppContext);
  if (!ctx) throw new Error('useLocalApp must be used inside LocalAppProvider');
  return ctx;
}
