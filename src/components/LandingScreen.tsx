import React from 'react';
import { ArrowRight, Lock, Radio, Send } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

const HERO_IMG = '/src/assets/images/spiderman_hero_banner_1797947433109.jpg';
const BRAND_IMG = '/src/assets/images/spiderman_brand_mark_1797947431196.jpg';

export const LandingScreen: React.FC = () => {
  const { signInWithGoogle, signingIn, authError, clearError } = useAuth();

  return (
    <div className="min-h-screen bg-black text-white flex flex-col">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-16 border-b border-neutral-900 bg-black/85 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-full px-6 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-[0.14em] text-white whitespace-nowrap shrink-0"
          >
            SPIDERMAN
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm text-neutral-400">
            <a href="#feed" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Feed
            </a>
            <a href="#messaging" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Messaging
            </a>
            <a href="#transfer" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Peer Sharing
            </a>
            <a href="#privacy" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Privacy
            </a>
          </nav>

          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            disabled={signingIn}
            className="px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {signingIn ? 'Connecting...' : 'Sign in'}
          </button>
        </div>
      </header>

      {/* Main Hero */}
      <main id="top" className="flex-1 flex flex-col">
        <section className="relative overflow-hidden border-b border-neutral-900">
          <div className="max-w-7xl mx-auto grid lg:grid-cols-12 items-stretch min-h-[580px]">
            <div className="lg:col-span-6 px-6 py-16 lg:py-24 flex flex-col justify-center gap-8 relative z-10">
              <img
                src={BRAND_IMG}
                alt="SPIDERMAN emblem"
                className="w-12 h-12 rounded-xl border border-neutral-800 object-cover"
              />

              <div className="space-y-4">
                <h1 className="font-display text-4xl sm:text-5xl lg:text-[3.5rem] font-semibold tracking-tight leading-[1.06] text-white">
                  Social connection stripped back to pure black.
                </h1>
                <p className="text-base text-neutral-400 max-w-lg leading-relaxed">
                  Publish photos, video links, and updates. Exchange private text, voice messages,
                  and direct peer-to-peer files — with zero calling clutter and fast offline caching.
                </p>
              </div>

              {authError && (
                <div className="max-w-md border border-rose-500/40 bg-rose-950/30 rounded-lg px-4 py-3 text-sm text-rose-200 flex items-start justify-between gap-3">
                  <span>{authError}</span>
                  <button
                    type="button"
                    onClick={clearError}
                    className="text-xs text-rose-300 hover:text-white underline shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  disabled={signingIn}
                  className="inline-flex items-center gap-3 px-6 py-3.5 text-sm font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 active:scale-[0.99] disabled:opacity-60 transition-all whitespace-nowrap shrink-0"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#111111"
                      d="M21.35 11.1h-9.18v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                    />
                  </svg>
                  <span>{signingIn ? 'Signing in with Google...' : 'Continue with Google'}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
                <div className="w-auto">
                  <PWAInstallButton compact />
                </div>
              </div>

              <p className="text-xs text-neutral-500">
                Google Sign-In · Profile auto-created · Free offline app support
              </p>
            </div>

            <div className="lg:col-span-6 relative min-h-[280px] lg:min-h-full bg-black">
              <img
                src={HERO_IMG}
                alt="Architectural obsidian glass skyline at night"
                className="absolute inset-0 w-full h-full object-cover opacity-90"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-black via-black/45 to-transparent lg:block hidden" />
              <div className="absolute inset-0 bg-gradient-to-t from-black via-transparent to-black/30 lg:hidden" />
            </div>
          </div>
        </section>

        {/* Feature Overview Strip */}
        <section className="max-w-7xl mx-auto w-full px-6 py-16 grid md:grid-cols-3 gap-10 border-b border-neutral-900">
          <div id="feed" className="space-y-3">
            <Radio className="w-5 h-5 text-neutral-200" />
            <h2 className="text-lg font-semibold text-white">Clean Media Feed</h2>
            <p className="text-sm text-neutral-400 leading-relaxed">
              Share text updates, compressed photos, and embedded YouTube, Vimeo, or direct MP4 video links with instant likes, comments, and reposting.
            </p>
          </div>

          <div id="messaging" className="space-y-3">
            <Send className="w-5 h-5 text-neutral-200" />
            <h2 className="text-lg font-semibold text-white">Text &amp; Voice Messenger</h2>
            <p className="text-sm text-neutral-400 leading-relaxed">
              Real-time private conversations with delivery and seen indicators, clickable link previews, photo sharing, and microphone voice messages. No audio or video calling.
            </p>
          </div>

          <div id="transfer" className="space-y-3">
            <Lock className="w-5 h-5 text-neutral-200" />
            <h2 className="text-lg font-semibold text-white">Direct P2P File Transfer</h2>
            <p className="text-sm text-neutral-400 leading-relaxed">
              Send files peer-to-peer using chunked WebRTC DataChannels with live progress and cancellation, backed by automatic cloud fallback when peers are offline.
            </p>
          </div>
        </section>

        {/* Privacy & Offline Summary */}
        <section id="privacy" className="max-w-7xl mx-auto w-full px-6 py-12 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-neutral-500">
          <span>SPIDERMAN — Private messaging, member-gated data access, and IndexedDB local caching.</span>
          <span className="tabular-nums">No audio calls · No video calls · Pure messaging</span>
        </section>
      </main>
    </div>
  );
};
