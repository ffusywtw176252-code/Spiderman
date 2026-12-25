import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  applyNativeScreenshotProtection,
  isNativeAndroidScreenshotProtectionSupported,
} from '../lib/screenshotProtection.ts';

interface ScreenshotProtectionContextValue {
  acquireLock: (key: string) => void;
  releaseLock: (key: string) => void;
  isProtectedActive: boolean;
  isNativeAndroid: boolean;
}

const ScreenshotProtectionContext = createContext<ScreenshotProtectionContextValue>({
  acquireLock: () => {},
  releaseLock: () => {},
  isProtectedActive: false,
  isNativeAndroid: false,
});

export const ScreenshotProtectionProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const locksRef = useRef<Set<string>>(new Set());
  const appliedStateRef = useRef<boolean>(false);
  const [lockCount, setLockCount] = useState(0);
  const isNativeAndroid = useMemo(() => isNativeAndroidScreenshotProtectionSupported(), []);

  const syncNativeFlag = useCallback((active: boolean) => {
    if (appliedStateRef.current === active) return;
    appliedStateRef.current = active;
    void applyNativeScreenshotProtection(active);
  }, []);

  const acquireLock = useCallback(
    (key: string) => {
      if (!key) return;
      if (locksRef.current.has(key)) return;
      locksRef.current.add(key);
      const count = locksRef.current.size;
      setLockCount(count);
      syncNativeFlag(count > 0);
    },
    [syncNativeFlag],
  );

  const releaseLock = useCallback(
    (key: string) => {
      if (!key) return;
      if (!locksRef.current.delete(key)) return;
      const count = locksRef.current.size;
      setLockCount(count);
      syncNativeFlag(count > 0);
    },
    [syncNativeFlag],
  );

  useEffect(() => {
    return () => {
      locksRef.current.clear();
      if (appliedStateRef.current) {
        appliedStateRef.current = false;
        void applyNativeScreenshotProtection(false);
      }
    };
  }, []);

  const value = useMemo<ScreenshotProtectionContextValue>(
    () => ({
      acquireLock,
      releaseLock,
      isProtectedActive: lockCount > 0,
      isNativeAndroid,
    }),
    [acquireLock, releaseLock, lockCount, isNativeAndroid],
  );

  return (
    <ScreenshotProtectionContext.Provider value={value}>
      {children}
    </ScreenshotProtectionContext.Provider>
  );
};

export function useScreenshotProtection(): ScreenshotProtectionContextValue {
  return useContext(ScreenshotProtectionContext);
}

/**
 * Acquires a reference-counted screenshot protection lock while `active` is true
 * and automatically releases it when `active` turns false or the component unmounts.
 */
export function useScreenshotProtectionLock(lockKey: string, active: boolean): void {
  const { acquireLock, releaseLock } = useScreenshotProtection();

  useEffect(() => {
    if (!active || !lockKey) return;
    acquireLock(lockKey);
    return () => {
      releaseLock(lockKey);
    };
  }, [acquireLock, releaseLock, lockKey, active]);
}
