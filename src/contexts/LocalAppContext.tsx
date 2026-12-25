import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import {
  changeCurrentUserPassword,
  getMissingFirebaseEnvVars,
  isFirebaseAuthConfigured,
  linkEmailPasswordToCurrentUser,
  registerWithEmailPassword,
  reloadCurrentAuthUser,
  sendPasswordReset,
  sendVerificationEmail,
  signInWithEmailPassword,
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
import {
  getNotificationPrefsFromSettings,
  playMessageNotificationSound,
  showBrowserNotification,
  syncPushPreferencesToServer,
} from '../lib/notifications.ts';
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
  authNotice: string | null;
  enteredApp: boolean;
  ready: boolean;
  initError: string | null;
  incomingCount: number;
  setIncomingCount: (count: number) => void;
  refreshIncomingCount: () => Promise<void>;
  refreshLocalState: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  registerAccount: (params: {
    fullName: string;
    username: string;
    email: string;
    password: string;
  }) => Promise<{ ok: boolean; verificationSent?: boolean; warning?: string }>;
  requestPasswordReset: (email: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<boolean>;
  refreshAuthUser: () => Promise<AuthUserSession | null>;
  linkPasswordToAccount: (newPassword: string) => Promise<boolean>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
  clearAuthNotice: () => void;
  enterApp: () => void;
  saveProfile: (updates: {
    displayName?: string;
    username?: string;
    bio?: string;
    location?: string;
    avatarMediaId?: string | null;
    avatarRemoteUrl?: string;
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
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [enteredApp, setEnteredApp] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [incomingCount, setIncomingCount] = useState(0);
  const settingsRef = useRef<LocalSettings | null>(null);
  const notifiedMsgIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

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

  // Sync authenticated Firebase profile info onto local display profile.
  // Never overwrite a manually uploaded avatarMediaId or existing custom name.
  useEffect(() => {
    if (!authUser || !profile) return;
    const needsName = profile.displayName === 'You' || !profile.displayName;
    const canSyncRemotePhoto =
      !profile.avatarMediaId &&
      Boolean(authUser.photoURL) &&
      profile.avatarRemoteUrl !== authUser.photoURL;

    if (!needsName && !canSyncRemotePhoto) return;

    const cleanUsername = (authUser.email || '')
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
      if (profile.username === 'member' && cleanUsername.length >= 3) {
        updates.username = cleanUsername;
      }
    }

    if (canSyncRemotePhoto) {
      updates.avatarRemoteUrl = authUser.photoURL;
    }

    void updateSelfProfile(updates)
      .then((updated) => setProfile(updated))
      .catch(() => {});
  }, [authUser, profile]);

  // Publish authenticated user's profile to Firebase Realtime Database directory (NO passwords)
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
          email: authUser.email || '',
          bio: profile.bio || '',
          location: profile.location || '',
          photoURL: profile.avatarRemoteUrl || undefined,
        });
      })
      .catch(() => {
        // Silent if Realtime Database isn't created/enabled yet
      });
    return () => {
      cancelled = true;
    };
  }, [authUser, profile?.displayName, profile?.username, profile?.bio, profile?.location, profile?.avatarRemoteUrl]);

  // Hydrate the user's saved Privacy settings from Realtime Database across devices.
  // Never mutates any existing post's saved privacy.
  useEffect(() => {
    if (!authUser?.uid || !dbReady) return;
    let cancelled = false;
    void import('../lib/realtimeDb.ts')
      .then(
        async ({
          isRealtimeDbConfigured,
          fetchRealtimeUserPrivacySettings,
          fetchRealtimeNotificationSettings,
        }) => {
          if (cancelled || !isRealtimeDbConfigured()) return;
          const [remote, remoteNotif] = await Promise.all([
            fetchRealtimeUserPrivacySettings(authUser.uid),
            fetchRealtimeNotificationSettings(authUser.uid),
          ]);
          if (cancelled) return;
          const patch: Record<string, unknown> = {};
          if (remote.postPrivacy && settings?.postPrivacy !== remote.postPrivacy) {
            patch.postPrivacy = remote.postPrivacy;
          }
          if (remote.profileVisibility && settings?.profileVisibility !== remote.profileVisibility) {
            patch.profileVisibility = remote.profileVisibility;
          }
          if (
            typeof remote.allowFriendRequests === 'boolean' &&
            settings?.allowFriendRequests !== remote.allowFriendRequests
          ) {
            patch.allowFriendRequests = remote.allowFriendRequests;
          }
          if (
            typeof remote.screenshotProtection === 'boolean' &&
            Boolean(settings?.screenshotProtection) !== remote.screenshotProtection
          ) {
            patch.screenshotProtection = remote.screenshotProtection;
          }
          if (remoteNotif) {
            if (settings?.notificationsEnabled !== remoteNotif.pushEnabled) {
              patch.notificationsEnabled = remoteNotif.pushEnabled;
            }
            if (settings?.pushNotificationsEnabled !== remoteNotif.pushEnabled) {
              patch.pushNotificationsEnabled = remoteNotif.pushEnabled;
            }
            if (settings?.messageNotificationsEnabled !== remoteNotif.messageNotifications) {
              patch.messageNotificationsEnabled = remoteNotif.messageNotifications;
            }
            if (settings?.callNotificationsEnabled !== remoteNotif.callNotifications) {
              patch.callNotificationsEnabled = remoteNotif.callNotifications;
            }
            if (settings?.notificationSoundEnabled !== remoteNotif.soundEnabled) {
              patch.notificationSoundEnabled = remoteNotif.soundEnabled;
            }
            void syncPushPreferencesToServer(remoteNotif);
          }
          if (Object.keys(patch).length === 0) return;
          const updated = await updateSettings(patch);
          if (!cancelled) {
            setSettings(updated);
          }
        },
      )
      .catch(() => {
        // Silent if RTDB is unavailable
      });
    return () => {
      cancelled = true;
    };
    // Intentionally scoped to authUser?.uid and dbReady so local edits don't trigger a stale overwrite
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.uid, dbReady]);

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
        () => {},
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

        let firstSnapshot = true;
        unsubInbox = rtdb.subscribePendingInbox(
          authUser.uid,
          (items) => {
            const isInitial = firstSnapshot;
            firstSnapshot = false;
            for (const item of items) {
              const alreadyNotified = notifiedMsgIdsRef.current.has(item.msgId);
              if (!alreadyNotified) {
                notifiedMsgIdsRef.current.add(item.msgId);
              }
              void sync
                .processPendingInboxItem(item.conversationId, item.msgId, authUser.uid)
                .then(() => {
                  // Only alert for newly arriving messages (not historical backlog on initial login)
                  if (isInitial || alreadyNotified || item.senderId === authUser.uid) return;
                  const prefs = getNotificationPrefsFromSettings(settingsRef.current);
                  if (!prefs.pushEnabled || !prefs.messageNotifications) return;
                  if (prefs.soundEnabled) {
                    playMessageNotificationSound();
                  }
                  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
                    void Promise.all([
                      rtdb.getRealtimeUser(item.senderId),
                      rtdb.getRealtimeMessage(item.conversationId, item.msgId),
                    ])
                      .then(([sender, msg]) => {
                        const preview =
                          msg?.type === 'photo'
                            ? msg.text || 'Sent a photo'
                            : msg?.type === 'voice'
                              ? 'Sent a voice message'
                              : msg?.type === 'link'
                                ? msg.linkHost || msg.text || 'Shared a link'
                                : (msg?.text || 'Sent you a message').slice(0, 120);
                        showBrowserNotification(sender?.displayName || 'New Message', preview, {
                          tag: `event:${item.msgId}`,
                          icon: sender?.photoURL || undefined,
                          silent: !prefs.soundEnabled,
                          onClick: () => {
                            window.dispatchEvent(
                              new CustomEvent('spiderman:open-chat', {
                                detail: { peerUid: item.senderId },
                              }),
                            );
                          },
                        });
                      })
                      .catch(() => {});
                  }
                })
                .catch(() => {});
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

  const signInWithEmail = useCallback(async (email: string, password: string): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const user = await signInWithEmailPassword(email, password);
      setAuthUser(user);
      setEnteredApp(true);
      return true;
    } catch (err) {
      setAuthError(extractErrorMessage(err));
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const registerAccount = useCallback(
    async (params: {
      fullName: string;
      username: string;
      email: string;
      password: string;
    }): Promise<{ ok: boolean; verificationSent?: boolean; warning?: string }> => {
      setAuthBusy(true);
      setAuthError(null);
      setAuthNotice(null);
      try {
        const res = await registerWithEmailPassword(params);
        await updateSelfProfile({
          displayName: params.fullName.trim(),
          username: params.username.trim().toLowerCase(),
        })
          .then((updated) => setProfile(updated))
          .catch(() => {});
        setAuthUser(res.user);
        setEnteredApp(true);
        if (res.verificationSent) {
          setAuthNotice(
            `Account created. A verification link has been sent to ${res.user.email}.`,
          );
        }
        return { ok: true, verificationSent: res.verificationSent, warning: res.profileWarning };
      } catch (err) {
        setAuthError(extractErrorMessage(err));
        return { ok: false };
      } finally {
        setAuthBusy(false);
      }
    },
    [],
  );

  const requestPasswordReset = useCallback(async (email: string): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await sendPasswordReset(email);
      setAuthNotice(
        `If an account exists for ${email.trim()}, a password reset link has been sent.`,
      );
      return true;
    } catch (err) {
      setAuthError(extractErrorMessage(err));
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const resendVerificationEmail = useCallback(async (): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await sendVerificationEmail();
      setAuthNotice('Verification email sent. Please check your inbox.');
      return true;
    } catch (err) {
      setAuthError(extractErrorMessage(err));
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const refreshAuthUser = useCallback(async (): Promise<AuthUserSession | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const updated = await reloadCurrentAuthUser();
      if (updated) {
        setAuthUser(updated);
      }
      return updated;
    } catch (err) {
      setAuthError(extractErrorMessage(err));
      return null;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const linkPasswordToAccount = useCallback(async (newPassword: string): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const updated = await linkEmailPasswordToCurrentUser(newPassword);
      setAuthUser(updated);
      setAuthNotice('Email and password login has been linked to your account.');
      return true;
    } catch (err) {
      setAuthError(extractErrorMessage(err));
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<boolean> => {
      setAuthBusy(true);
      setAuthError(null);
      setAuthNotice(null);
      try {
        await changeCurrentUserPassword(currentPassword, newPassword);
        setAuthNotice('Your password has been updated.');
        return true;
      } catch (err) {
        setAuthError(extractErrorMessage(err));
        return false;
      } finally {
        setAuthBusy(false);
      }
    },
    [],
  );

  const signOut = useCallback(async () => {
    setAuthError(null);
    setAuthNotice(null);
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
  const clearAuthNotice = useCallback(() => setAuthNotice(null), []);
  const enterApp = useCallback(() => setEnteredApp(true), []);

  const saveProfile = useCallback(
    async (updates: {
      displayName?: string;
      username?: string;
      bio?: string;
      location?: string;
      avatarMediaId?: string | null;
      avatarRemoteUrl?: string;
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
        authNotice,
        enteredApp,
        ready: dbReady && authReady,
        initError,
        incomingCount,
        setIncomingCount,
        refreshIncomingCount,
        refreshLocalState,
        signInWithEmail,
        registerAccount,
        requestPasswordReset,
        resendVerificationEmail,
        refreshAuthUser,
        linkPasswordToAccount,
        changePassword,
        signOut,
        clearAuthError,
        clearAuthNotice,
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
