import { usePWA } from '../contexts/PWAContext.tsx';

export function usePWAInstall() {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWA();
  return {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    install: async () => (await install()) === 'accepted',
  };
}
