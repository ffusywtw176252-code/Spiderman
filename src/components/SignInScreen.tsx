import React from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import brandMarkImg from '../assets/images/spiderman_brand_mark_1797947431196.jpg';
import heroBannerImg from '../assets/images/spiderman_hero_banner_1797947433109.jpg';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export const SignInScreen: React.FC = () => {
  const {
    isAuthConfigured,
    authBusy,
    authError,
    signInWithGoogle,
    clearAuthError,
    enterApp,
  } = useLocalApp();

  return (
    <div className="min-h-dvh bg-black text-white flex flex-col">
      {/* Minimal app header */}
      <header className="h-14 px-5 border-b border-neutral-900 bg-black flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={brandMarkImg}
            alt="SPIDERMAN"
            className="w-7 h-7 rounded-lg border border-neutral-800 object-cover shrink-0"
          />
          <span className="font-display text-sm sm:text-base font-bold tracking-[0.14em] text-white whitespace-nowrap shrink-0">
            SPIDERMAN
          </span>
        </div>

        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          disabled={authBusy}
          className="min-h-[36px] px-4 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
        >
          {authBusy ? 'Connecting…' : 'Sign in'}
        </button>
      </header>

      {/* Main Sign-In Layout */}
      <main className="flex-1 grid lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 px-6 py-12 lg:py-20 lg:px-14 flex flex-col justify-center gap-7 max-w-xl">
          <div className="space-y-3.5">
            <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight leading-[1.08] text-white">
              Share photos and stay close to friends.
            </h1>
            <p className="text-base text-neutral-400 leading-relaxed max-w-md">
              A clean, dark-mode social space for posts, photos, friends, and private messaging on Android and desktop.
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="border border-neutral-700 bg-neutral-950 rounded-xl px-4 py-3 text-xs text-neutral-200 leading-relaxed flex items-start justify-between gap-3"
            >
              <span>{authError}</span>
              <button
                type="button"
                onClick={clearAuthError}
                className="text-neutral-400 hover:text-white underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={authBusy}
                className="min-h-[48px] inline-flex items-center justify-center gap-3 px-6 py-3 text-sm font-semibold bg-white text-black rounded-xl hover:bg-neutral-200 active:scale-[0.99] disabled:opacity-60 transition-all whitespace-nowrap shrink-0"
              >
                {authBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#111111"
                      d="M21.35 11.1h-9.18v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                    />
                  </svg>
                )}
                <span>{authBusy ? 'Signing in…' : 'Continue with Google'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              <PWAInstallButton compact />
            </div>

            {!isAuthConfigured && (
              <p className="text-xs text-neutral-500 leading-relaxed max-w-md">
                Connect your Firebase project configuration in <code className="text-neutral-300">.env</code> to finish enabling Google Sign-In.
              </p>
            )}
          </div>

          <div className="pt-4 border-t border-neutral-900">
            <button
              type="button"
              onClick={enterApp}
              className="text-xs font-medium text-neutral-400 hover:text-white transition-colors underline underline-offset-4"
            >
              Continue without signing in
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 relative min-h-[240px] lg:min-h-full bg-black border-t lg:border-t-0 lg:border-l border-neutral-900">
          <img
            src={heroBannerImg}
            alt="Obsidian skyline at night"
            className="absolute inset-0 w-full h-full object-cover opacity-85"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-black via-black/40 to-transparent hidden lg:block" />
          <div className="absolute inset-0 bg-gradient-to-t from-black via-transparent to-black/30 lg:hidden" />
        </div>
      </main>
    </div>
  );
};
