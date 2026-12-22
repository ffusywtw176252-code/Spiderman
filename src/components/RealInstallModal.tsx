import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  MoreVertical,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWA } from '../contexts/PWAContext.tsx';

interface RealInstallModalProps {
  open: boolean;
  onClose: () => void;
}

function formatFileSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const RealInstallModal: React.FC<RealInstallModalProps> = ({ open, onClose }) => {
  const {
    currentVersion,
    isInstallable,
    isInstalled,
    isIOS,
    isHTTPS,
    isNativeAndroid,
    apkRelease,
    apkAvailable,
    apkChecking,
    apkUpdateAvailable,
    install,
  } = usePWA();
  const [installing, setInstalling] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [downloadStarted, setDownloadStarted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setDownloadStarted(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const apkSizeLabel = formatFileSize(apkRelease?.sizeBytes);

  const handleInstallClick = async () => {
    setInstalling(true);
    setFeedback(null);
    try {
      const outcome = await install();
      if (outcome === 'accepted') {
        setFeedback('SPIDERMAN has been installed on your device.');
      } else if (outcome === 'dismissed') {
        setFeedback('Installation cancelled. You can install anytime from here.');
      } else {
        setFeedback('Use your browser menu below to add SPIDERMAN to your home screen.');
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="real-install-title"
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto bg-neutral-950 border-t sm:border border-neutral-800 rounded-t-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-neutral-950 px-5 py-4 border-b border-neutral-900 flex items-center justify-between">
          <div className="flex items-center gap-2 text-white">
            <Smartphone className="w-4 h-4 text-neutral-400" />
            <h2 id="real-install-title" className="text-sm font-semibold">
              Real Install Web
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Real Install Web"
            className="p-1.5 -mr-1 text-neutral-400 hover:text-white rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5">
          {/* App Identity */}
          <div className="flex flex-col items-center text-center space-y-3">
            <img
              src="./pwa-192x192.png"
              alt="SPIDERMAN"
              className="w-20 h-20 rounded-2xl border border-neutral-800 bg-black object-cover"
            />
            <div className="space-y-1">
              <h3 className="text-lg font-bold tracking-[0.12em] text-white">SPIDERMAN</h3>
              <p className="text-xs text-neutral-400">
                Android App · com.spiderman.social · v{currentVersion}
              </p>
            </div>
          </div>

          {/* Android APK Section — NEVER shows a fake download button */}
          <div className="rounded-xl border border-neutral-800 bg-black p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white">Android APK</div>
              {apkAvailable && apkRelease && (
                <span className="text-[11px] text-neutral-400">
                  v{apkRelease.version}
                  {apkSizeLabel ? ` · ${apkSizeLabel}` : ''}
                </span>
              )}
            </div>

            {apkAvailable && apkRelease ? (
              <div className="space-y-3">
                <a
                  href={apkRelease.apkUrl}
                  download
                  onClick={() => setDownloadStarted(true)}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {apkUpdateAvailable
                      ? `Download Update APK (v${apkRelease.version})`
                      : 'Download Android APK'}
                  </span>
                </a>

                {downloadStarted && (
                  <p className="text-xs text-emerald-300">
                    Download started. Follow the steps below once it finishes.
                  </p>
                )}

                <div className="space-y-2 pt-1 border-t border-neutral-900">
                  <div className="text-[11px] font-semibold text-neutral-200">
                    How to install on Android
                  </div>
                  <ol className="text-xs text-neutral-300 space-y-1.5 list-decimal list-inside leading-relaxed">
                    <li>Open the downloaded SPIDERMAN APK file from your notifications or Files app.</li>
                    <li>If Android asks, allow &ldquo;Install unknown apps&rdquo; for your browser.</li>
                    <li>Tap Install, then open SPIDERMAN from your app drawer.</li>
                  </ol>
                  <p className="text-[11px] text-neutral-500 leading-relaxed pt-1">
                    Updates are installed manually by downloading and installing a newer APK. Your saved data is kept when upgrading.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-xs text-neutral-300 leading-relaxed">
                  {apkChecking
                    ? 'Checking for a published Android APK…'
                    : 'No Android APK release is currently published for download.'}
                </p>
                {!apkChecking && (
                  <p className="text-[11px] text-neutral-500 leading-relaxed">
                    Once a signed APK is published for com.spiderman.social, the real download button will appear here automatically.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Browser / Home Screen Install Fallback */}
          {!isNativeAndroid && (
            <div className="space-y-3">
              {isInstalled ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-3.5 flex items-center gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white">Installed</div>
                    <p className="text-xs text-neutral-400 mt-0.5">
                      SPIDERMAN is already installed on this device.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-[11px] font-medium text-neutral-500 px-0.5">
                    Or install directly from your browser
                  </div>

                  {!isHTTPS && (
                    <div className="rounded-xl border border-neutral-800 bg-black px-3.5 py-2.5 text-xs text-neutral-300 leading-relaxed">
                      Browser installation requires opening this app over HTTPS.
                    </div>
                  )}

                  {isInstallable ? (
                    <button
                      type="button"
                      disabled={installing}
                      onClick={() => void handleInstallClick()}
                      className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-700 bg-neutral-900 text-white text-xs font-semibold hover:bg-neutral-800 disabled:opacity-60 transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>{installing ? 'Opening installer…' : 'Install Web App'}</span>
                    </button>
                  ) : isIOS ? (
                    <div className="rounded-xl border border-neutral-800 bg-black p-4 space-y-2.5">
                      <div className="text-xs font-semibold text-white flex items-center gap-2">
                        <Share className="w-3.5 h-3.5 text-neutral-400" />
                        <span>Install on iPhone or iPad (Safari)</span>
                      </div>
                      <ol className="text-xs text-neutral-300 space-y-1.5 list-decimal list-inside leading-relaxed">
                        <li>Tap the Share button in the Safari toolbar.</li>
                        <li>Scroll down and tap Add to Home Screen.</li>
                        <li>Tap Add to launch SPIDERMAN full screen.</li>
                      </ol>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-neutral-800 bg-black p-4 space-y-2.5">
                      <div className="text-xs font-semibold text-white flex items-center gap-2">
                        <MoreVertical className="w-3.5 h-3.5 text-neutral-400" />
                        <span>Install on Android Chrome</span>
                      </div>
                      <ol className="text-xs text-neutral-300 space-y-1.5 list-decimal list-inside leading-relaxed">
                        <li>Tap the menu button (⋮) in the top-right corner of Chrome.</li>
                        <li>Tap Install app or Add to Home screen.</li>
                        <li>Confirm Install to add SPIDERMAN to your home screen.</li>
                      </ol>
                    </div>
                  )}

                  {feedback && (
                    <p className="text-xs text-neutral-300 text-center">{feedback}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {isNativeAndroid && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-3.5 flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">Installed</div>
                <p className="text-xs text-neutral-400 mt-0.5">
                  You are running the SPIDERMAN Android app.
                </p>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[42px] rounded-xl border border-neutral-800 text-xs font-medium text-neutral-200 hover:bg-neutral-900 transition-colors"
          >
            {isInstalled ? 'Done' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
