import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getRawMediaBlob, saveDeterministicMediaBlob } from '../lib/localDb.ts';
import {
  downloadUserAvatarBlob,
  isRealtimeDbConfigured,
  subscribeRealtimeUser,
} from '../lib/realtimeDb.ts';
import type { RealtimeUserProfile } from '../lib/types.ts';

interface UserDirectoryContextValue {
  ensureSubscribed: (uid: string | null | undefined) => void;
  getUser: (uid: string | null | undefined) => RealtimeUserProfile | null;
  getAvatarUrl: (uid: string | null | undefined) => string | null;
  isUserLoaded: (uid: string | null | undefined) => boolean;
  setLocalAvatarOverride: (uid: string, url: string | null, version?: number) => void;
  version: number;
}

const UserDirectoryContext = createContext<UserDirectoryContextValue>({
  ensureSubscribed: () => {},
  getUser: () => null,
  getAvatarUrl: () => null,
  isUserLoaded: () => false,
  setLocalAvatarOverride: () => {},
  version: 0,
});

export function UserDirectoryProvider({ children }: { children: ReactNode }) {
  const usersRef = useRef<Map<string, RealtimeUserProfile | null>>(new Map());
  const avatarUrlRef = useRef<Map<string, string | null>>(new Map());
  const avatarVersionRef = useRef<Map<string, number>>(new Map());
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const loadingAvatarKeyRef = useRef<Set<string>>(new Set());
  const unsubscribesRef = useRef<Map<string, () => void>>(new Map());
  const pendingNotifyRef = useRef(false);

  const [version, setVersion] = useState(0);

  const scheduleNotify = useCallback(() => {
    if (pendingNotifyRef.current) return;
    pendingNotifyRef.current = true;
    queueMicrotask(() => {
      pendingNotifyRef.current = false;
      setVersion((v) => v + 1);
    });
  }, []);

  const loadAvatarForUser = useCallback(
    async (uid: string, avatarVersion: number) => {
      const loadKey = `${uid}_${avatarVersion}`;
      if (loadingAvatarKeyRef.current.has(loadKey)) return;
      if (avatarVersionRef.current.get(uid) === avatarVersion && avatarUrlRef.current.has(uid)) {
        return;
      }

      loadingAvatarKeyRef.current.add(loadKey);
      const cacheKey = `rt_avatar_${uid}_${avatarVersion}`;
      try {
        const cached = await getRawMediaBlob(cacheKey);
        if (cached?.blob) {
          // Ensure user hasn't switched to a newer version while reading cache
          const latestUser = usersRef.current.get(uid);
          if (
            latestUser &&
            latestUser.hasAvatar !== false &&
            Number(latestUser.avatarVersion || 0) === avatarVersion
          ) {
            const url = URL.createObjectURL(cached.blob);
            const prevUrl = objectUrlsRef.current.get(uid);
            if (prevUrl && prevUrl !== url && prevUrl.startsWith('blob:')) {
              URL.revokeObjectURL(prevUrl);
            }
            objectUrlsRef.current.set(uid, url);
            avatarUrlRef.current.set(uid, url);
            avatarVersionRef.current.set(uid, avatarVersion);
            scheduleNotify();
          }
          return;
        }

        const downloaded = await downloadUserAvatarBlob(uid);
        if (!downloaded) {
          return;
        }
        const effectiveVersion = downloaded.version || avatarVersion;
        const effectiveCacheKey = `rt_avatar_${uid}_${effectiveVersion}`;
        await saveDeterministicMediaBlob(effectiveCacheKey, downloaded.blob, 'avatar').catch(
          () => {},
        );

        const latestUser = usersRef.current.get(uid);
        if (latestUser && latestUser.hasAvatar === false) {
          return;
        }
        const url = URL.createObjectURL(downloaded.blob);
        const prevUrl = objectUrlsRef.current.get(uid);
        if (prevUrl && prevUrl !== url && prevUrl.startsWith('blob:')) {
          URL.revokeObjectURL(prevUrl);
        }
        objectUrlsRef.current.set(uid, url);
        avatarUrlRef.current.set(uid, url);
        avatarVersionRef.current.set(uid, avatarVersion);
        scheduleNotify();
      } catch {
        // Leave existing avatar or fallback initials intact if transient fetch fails
      } finally {
        loadingAvatarKeyRef.current.delete(loadKey);
      }
    },
    [scheduleNotify],
  );

  const ensureSubscribed = useCallback(
    (uid: string | null | undefined) => {
      if (!uid || !isRealtimeDbConfigured()) return;
      if (uid.startsWith('local_') || uid === 'local') return;
      if (unsubscribesRef.current.has(uid)) return;

      const unsub = subscribeRealtimeUser(uid, (user) => {
        const prev = usersRef.current.get(uid);
        usersRef.current.set(uid, user);

        if (!user) {
          const prevObjUrl = objectUrlsRef.current.get(uid);
          if (prevObjUrl && prevObjUrl.startsWith('blob:')) {
            URL.revokeObjectURL(prevObjUrl);
          }
          objectUrlsRef.current.delete(uid);
          avatarUrlRef.current.set(uid, null);
          avatarVersionRef.current.delete(uid);
          scheduleNotify();
          return;
        }

        const hasUploaded = Boolean(user.hasAvatar);
        const nextAvatarVersion = Number(user.avatarVersion || 0);

        if (hasUploaded && nextAvatarVersion > 0) {
          if (
            avatarVersionRef.current.get(uid) !== nextAvatarVersion ||
            !avatarUrlRef.current.get(uid)
          ) {
            void loadAvatarForUser(uid, nextAvatarVersion);
          }
        } else {
          // User explicitly removed uploaded photo or only has optional https photoURL
          if (avatarUrlRef.current.has(uid) || prev?.hasAvatar) {
            const prevObjUrl = objectUrlsRef.current.get(uid);
            if (prevObjUrl && prevObjUrl.startsWith('blob:')) {
              URL.revokeObjectURL(prevObjUrl);
            }
            objectUrlsRef.current.delete(uid);
            avatarUrlRef.current.set(uid, user.photoURL || null);
            avatarVersionRef.current.set(uid, nextAvatarVersion);
          } else if (user.photoURL) {
            avatarUrlRef.current.set(uid, user.photoURL);
          } else {
            avatarUrlRef.current.set(uid, null);
          }
        }

        scheduleNotify();
      });

      unsubscribesRef.current.set(uid, unsub);
    },
    [loadAvatarForUser, scheduleNotify],
  );

  const setLocalAvatarOverride = useCallback(
    (uid: string, url: string | null, nextVersion?: number) => {
      if (!uid) return;
      const existing = usersRef.current.get(uid);
      if (existing) {
        usersRef.current.set(uid, {
          ...existing,
          hasAvatar: Boolean(url),
          avatarVersion: nextVersion ?? Date.now(),
          ...(url ? {} : { photoURL: '' }),
        });
      }
      avatarUrlRef.current.set(uid, url);
      if (nextVersion !== undefined) {
        avatarVersionRef.current.set(uid, nextVersion);
      }
      scheduleNotify();
    },
    [scheduleNotify],
  );

  useEffect(() => {
    const unsubs = unsubscribesRef.current;
    const objUrls = objectUrlsRef.current;
    return () => {
      unsubs.forEach((fn) => fn());
      unsubs.clear();
      objUrls.forEach((url) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      });
      objUrls.clear();
    };
  }, []);

  const getUser = useCallback((uid: string | null | undefined) => {
    if (!uid) return null;
    return usersRef.current.get(uid) ?? null;
  }, []);

  const getAvatarUrl = useCallback((uid: string | null | undefined) => {
    if (!uid) return null;
    return avatarUrlRef.current.get(uid) ?? null;
  }, []);

  const isUserLoaded = useCallback((uid: string | null | undefined) => {
    if (!uid) return false;
    return usersRef.current.has(uid);
  }, []);

  const value = useMemo<UserDirectoryContextValue>(
    () => ({
      ensureSubscribed,
      getUser,
      getAvatarUrl,
      isUserLoaded,
      setLocalAvatarOverride,
      version,
    }),
    [ensureSubscribed, getAvatarUrl, getUser, isUserLoaded, setLocalAvatarOverride, version],
  );

  return (
    <UserDirectoryContext.Provider value={value}>{children}</UserDirectoryContext.Provider>
  );
}

export function useUserDirectory(): UserDirectoryContextValue {
  return useContext(UserDirectoryContext);
}

export function useLiveUser(uid: string | null | undefined): {
  user: RealtimeUserProfile | null;
  avatarUrl: string | null;
  isLoaded: boolean;
} {
  const { ensureSubscribed, getUser, getAvatarUrl, isUserLoaded, version } = useUserDirectory();

  useEffect(() => {
    if (uid) ensureSubscribed(uid);
  }, [uid, ensureSubscribed]);

  return useMemo(
    () => ({
      user: getUser(uid),
      avatarUrl: getAvatarUrl(uid),
      isLoaded: isUserLoaded(uid),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [uid, getUser, getAvatarUrl, isUserLoaded, version],
  );
}
