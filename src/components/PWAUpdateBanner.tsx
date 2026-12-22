import React from 'react';
import { Download, Loader2, RefreshCw, X } from 'lucide-react';
import { usePWA } from '../contexts/PWAContext.tsx';

export const PWAUpdateBanner: React.FC = () => {
  const {
    updateAvailable,
    latestVersion,
    updating,
    bannerDismissed,
    apkRelease,
    apkAvailable,
    apkUpdateAvailable,
    applyUpdate,
    dismissBanner,
  } = usePWA();

  const hasApkUpdate = apkUpdateAvailable && apkAvailable && Boolean(apkRelease);
  if ((!updateAvailable && !hasApkUpdate) || bannerDismissed) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 lg:bottom-5 left-3 right-3 sm:left-auto sm:right-5 sm:max-w-sm z-50 rounded-2xl border border-neutral-700 bg-neutral-950/95 backdrop-blur-md p-3.5 shadow-2xl flex items-center gap-3"
    >
      <div className="w-9 h-9 rounded-xl bg-white/10 border border-neutral-800 flex items-center justify-center shrink-0">
        {hasApkUpdate ? (
          <Download className="w-4 h-4 text-white" />
        ) : (
          <RefreshCw className={`w-4 h-4 text-white ${updating ? 'animate-spin' : ''}`} />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-white">Update available</div>
        <div className="text-[11px] text-neutral-400 truncate">
          {hasApkUpdate && apkRelease
            ? `Version ${apkRelease.version} APK is ready.`
            : latestVersion
              ? `Version ${latestVersion} is ready.`
              : 'A new version is ready.'}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {hasApkUpdate && apkRelease ? (
          <a
            href={apkRelease.apkUrl}
            download
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
          >
            <span>Update App</span>
          </a>
        ) : (
          <button
            type="button"
            disabled={updating}
            onClick={() => void applyUpdate()}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
          >
            {updating ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
            <span>Update App</span>
          </button>
        )}
        <button
          type="button"
          onClick={dismissBanner}
          aria-label="Later"
          className="p-1.5 text-neutral-400 hover:text-white rounded-lg transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
