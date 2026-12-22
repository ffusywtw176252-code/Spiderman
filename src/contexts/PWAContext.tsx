import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface VersionPayload {
  version?: string;
  buildId?: string;
  builtAt?: string;
}

export interface AndroidApkRelease {
  version: string;
  versionCode?: number;
  apkUrl: string;
  sizeBytes?: number;
  releasedAt?: string;
  sha256?: string;
  signed?: boolean;
}

interface PWAContextValue {
  currentVersion: string;
  currentBuildId: string;
  latestVersion: string | null;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isHTTPS: boolean;
  isNativeAndroid: boolean;
  updateAvailable: boolean;
  updating: boolean;
  checkingUpdate: boolean;
  updateCheckMessage: string | null;
  bannerDismissed: boolean;
  apkRelease: AndroidApkRelease | null;
  apkAvailable: boolean;
  apkChecking: boolean;
  apkUpdateAvailable: boolean;
  install: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  checkForUpdates: (manual?: boolean) => Promise<boolean>;
  applyUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.1.0';
const APP_BUILD_ID = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : APP_VERSION;

const PWAContext = createContext<PWAContextValue | null>(null);

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function detectNativeAndroid(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  if (!cap) return false;
  try {
    return Boolean(cap.isNativePlatform?.() && cap.getPlatform?.() === 'android');
  } catch {
    return false;
  }
}

function isSafeApkUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  // Allow relative ./ paths ending with .apk
  if (trimmed.startsWith('./') && !trimmed.includes('..') && /\.apk(\?.*)?$/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && /\.apk(\?.*)?$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function compareSemver(a: string, b: string): number {
  const partsA = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const partsB = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (partsA[i] || 0) - (partsB[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function fetchVerifiedApkRelease(): Promise<AndroidApkRelease | null> {
  try {
    const res = await fetch(`./android-release.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html')) return null;

    const data = (await res.json()) as Partial<AndroidApkRelease>;
    if (!data || typeof data.version !== 'string' || !data.version.trim()) return null;
    if (!isSafeApkUrl(data.apkUrl)) return null;

    const apkUrl = data.apkUrl.trim();
    const isSameOriginRelative = apkUrl.startsWith('./');

    // For same-origin APK links, strictly confirm the file actually exists and is not an HTML fallback.
    // For cross-origin HTTPS links (e.g., GitHub Releases where CORS blocks HEAD), only trust HTTPS if HEAD succeeds or CORS blocks reading status cleanly.
    if (isSameOriginRelative) {
      const headRes = await fetch(apkUrl, { method: 'HEAD', cache: 'no-store' });
      if (!headRes.ok) return null;
      const apkType = (headRes.headers.get('content-type') || '').toLowerCase();
      if (apkType.includes('text/html') || apkType.includes('application/json')) return null;
      const lenHeader = headRes.headers.get('content-length');
      const sizeBytes =
        typeof data.sizeBytes === 'number' && data.sizeBytes > 0
          ? data.sizeBytes
          : lenHeader
            ? parseInt(lenHeader, 10) || undefined
            : undefined;

      return {
        version: data.version.trim(),
        versionCode: typeof data.versionCode === 'number' ? data.versionCode : undefined,
        apkUrl,
        sizeBytes,
        releasedAt: typeof data.releasedAt === 'string' ? data.releasedAt : undefined,
        sha256: typeof data.sha256 === 'string' ? data.sha256 : undefined,
        signed: typeof data.signed === 'boolean' ? data.signed : undefined,
      };
    }

    // External HTTPS release URL — verify reachability when CORS allows it
    try {
      const headRes = await fetch(apkUrl, { method: 'HEAD', cache: 'no-store' });
      if (!headRes.ok) return null;
      const apkType = (headRes.headers.get('content-type') || '').toLowerCase();
      if (apkType.includes('text/html')) return null;
    } catch {
      // Cross-origin hosts like GitHub Releases often block browser HEAD via CORS/redirect.
      // Only proceed if the release manifest declares a non-zero file size and valid sha256.
      const hasValidSize = typeof data.sizeBytes === 'number' && data.sizeBytes > 100_000;
      const hasValidHash = typeof data.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(data.sha256);
      if (!hasValidSize || !hasValidHash) return null;
    }

    return {
      version: data.version.trim(),
      versionCode: typeof data.versionCode === 'number' ? data.versionCode : undefined,
      apkUrl,
      sizeBytes: typeof data.sizeBytes === 'number' && data.sizeBytes > 0 ? data.sizeBytes : undefined,
      releasedAt: typeof data.releasedAt === 'string' ? data.releasedAt : undefined,
      sha256: typeof data.sha256 === 'string' ? data.sha256 : undefined,
      signed: typeof data.signed === 'boolean' ? data.signed : undefined,
    };
  } catch {
    return null;
  }
}

export const PWAProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isNativeAndroid] = useState<boolean>(() => detectNativeAndroid());
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone() || detectNativeAndroid());
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isHTTPS, setIsHTTPS] = useState(true);

  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [swNeedRefresh, setSwNeedRefresh] = useState(false);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckMessage, setUpdateCheckMessage] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const [apkRelease, setApkRelease] = useState<AndroidApkRelease | null>(null);
  const [apkChecking, setApkChecking] = useState<boolean>(true);
  const [apkUpdateAvailable, setApkUpdateAvailable] = useState<boolean>(false);

  const updateSWRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const reloadingRef = useRef(false);
  const updatingRef = useRef(false);

  useEffect(() => {
    updatingRef.current = updating;
  }, [updating]);

  // Detect platform & standalone install state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const ua = window.navigator.userAgent || '';
    setIsIOS(/iphone|ipad|ipod/i.test(ua));
    setIsAndroid(/android/i.test(ua));
    setIsHTTPS(
      window.location.protocol === 'https:' ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1' ||
        isNativeAndroid,
    );
    setIsInstalled(detectStandalone() || isNativeAndroid);

    const mq = window.matchMedia?.('(display-mode: standalone)');
    const onModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };
    mq?.addEventListener?.('change', onModeChange);

    // Best-effort check for already-installed related apps on supported Android browsers
    const navWithApps = window.navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string }>>;
    };
    if (typeof navWithApps.getInstalledRelatedApps === 'function') {
      void navWithApps
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            setIsInstalled(true);
          }
        })
        .catch(() => {});
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      mq?.removeEventListener?.('change', onModeChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [isNativeAndroid]);

  const checkForUpdates = useCallback(async (manual = false): Promise<boolean> => {
    if (manual) {
      setCheckingUpdate(true);
      setUpdateCheckMessage(null);
    }

    let foundUpdate = false;

    try {
      // 1. Check real published Android APK manifest
      setApkChecking(true);
      const release = await fetchVerifiedApkRelease();
      setApkRelease(release);
      if (release && compareSemver(release.version, APP_VERSION) > 0) {
        setApkUpdateAvailable(true);
        setLatestVersion(release.version);
        setBannerDismissed(false);
        foundUpdate = true;
      } else {
        setApkUpdateAvailable(false);
      }
      setApkChecking(false);

      // 2. Trigger browser Service Worker script check (web / PWA only)
      if (!isNativeAndroid && registrationRef.current) {
        await registrationRef.current.update().catch(() => {});
        if (registrationRef.current.waiting) {
          setSwNeedRefresh(true);
          setUpdateAvailable(true);
          foundUpdate = true;
        }
      }

      // 3. Compare live version.json (bypassing HTTP & SW caches)
      if (!isNativeAndroid) {
        const res = await fetch(`./version.json?t=${Date.now()}`, {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
          const data = (await res.json()) as VersionPayload;
          if (data?.buildId && data.buildId !== APP_BUILD_ID) {
            setLatestVersion(data.version || null);
            setUpdateAvailable(true);
            setBannerDismissed(false);
            foundUpdate = true;
            await registrationRef.current?.update().catch(() => {});
          }
        }
      }

      if (manual) {
        setUpdateCheckMessage(
          foundUpdate ? 'A new version is ready to install.' : "You're on the latest version.",
        );
      }
    } catch {
      setApkChecking(false);
      if (manual) {
        setUpdateCheckMessage('Could not check right now. Try again when online.');
      }
    } finally {
      if (manual) {
        setCheckingUpdate(false);
      }
    }

    return foundUpdate;
  }, [isNativeAndroid]);

  // Initial Android release check even when SW isn't supported
  useEffect(() => {
    void fetchVerifiedApkRelease().then((release) => {
      setApkRelease(release);
      if (release && compareSemver(release.version, APP_VERSION) > 0) {
        setApkUpdateAvailable(true);
        setLatestVersion(release.version);
      } else {
        setApkUpdateAvailable(false);
      }
      setApkChecking(false);
    });
  }, []);

  // Register Service Worker in prompt mode so updates never interrupt unsaved work
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || isNativeAndroid) return;

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setSwNeedRefresh(true);
        setUpdateAvailable(true);
        setBannerDismissed(false);
      },
      onRegisteredSW(_swUrl, registration) {
        registrationRef.current = registration || null;
        if (registration?.waiting) {
          setSwNeedRefresh(true);
          setUpdateAvailable(true);
        }
        window.setTimeout(() => {
          void checkForUpdates(false);
        }, 4000);
      },
      onRegisterError() {
        // Silent
      },
    });
    updateSWRef.current = updateSW;

    const onControllerChange = () => {
      if (reloadingRef.current) return;
      if (updatingRef.current) {
        reloadingRef.current = true;
        window.location.reload();
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    const interval = window.setInterval(() => {
      void checkForUpdates(false);
    }, 30 * 60 * 1000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkForUpdates, isNativeAndroid]);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  }, [deferredPrompt]);

  const applyUpdate = useCallback(async () => {
    if (updating || reloadingRef.current) return;
    setUpdating(true);
    setUpdateCheckMessage(null);

    try {
      // Activates the waiting app version only — never clears local user data
      if (swNeedRefresh && updateSWRef.current) {
        await updateSWRef.current(true);
        window.setTimeout(() => {
          if (!reloadingRef.current) {
            reloadingRef.current = true;
            window.location.reload();
          }
        }, 2500);
        return;
      }

      if (registrationRef.current?.waiting) {
        registrationRef.current.waiting.postMessage({ type: 'SKIP_WAITING' });
        window.setTimeout(() => {
          if (!reloadingRef.current) {
            reloadingRef.current = true;
            window.location.reload();
          }
        }, 2000);
        return;
      }

      reloadingRef.current = true;
      window.location.reload();
    } catch {
      setUpdating(false);
      setUpdateCheckMessage('Update could not be applied right now. Please try again.');
    }
  }, [swNeedRefresh, updating]);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
  }, []);

  return (
    <PWAContext.Provider
      value={{
        currentVersion: APP_VERSION,
        currentBuildId: APP_BUILD_ID,
        latestVersion,
        isInstallable: Boolean(deferredPrompt),
        isInstalled,
        isIOS,
        isAndroid,
        isHTTPS,
        isNativeAndroid,
        updateAvailable,
        updating,
        checkingUpdate,
        updateCheckMessage,
        bannerDismissed,
        apkRelease,
        apkAvailable: Boolean(apkRelease),
        apkChecking,
        apkUpdateAvailable,
        install,
        checkForUpdates,
        applyUpdate,
        dismissBanner,
      }}
    >
      {children}
    </PWAContext.Provider>
  );
};

export function usePWA(): PWAContextValue {
  const ctx = useContext(PWAContext);
  if (!ctx) {
    throw new Error('usePWA must be used inside PWAProvider');
  }
  return ctx;
}
