import React, { useEffect, useState } from 'react';
import { Home, Loader2, MessageCircle, Settings, Users } from 'lucide-react';
import brandMarkImg from './assets/images/spiderman_brand_mark_1797947431196.jpg';
import { LocalAppProvider, useLocalApp } from './contexts/LocalAppContext.tsx';
import { PlatformProvider, usePlatform } from './contexts/PlatformContext.tsx';
import { UserDirectoryProvider } from './contexts/UserDirectoryContext.tsx';
import { ScreenshotProtectionProvider } from './contexts/ScreenshotProtectionContext.tsx';
import { CallProvider } from './contexts/CallContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AudioCallOverlay } from './components/AudioCallOverlay.tsx';
import { SignInScreen } from './components/SignInScreen.tsx';
import { FeedView } from './components/FeedView.tsx';
import { FriendsView } from './components/FriendsView.tsx';
import { MessagesView } from './components/MessagesView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { UserProfileModal } from './components/UserProfileModal.tsx';
import { UserBadges } from './components/UserBadges.tsx';
import { Avatar } from './components/Avatar.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PWAUpdateBanner } from './components/PWAUpdateBanner.tsx';
import type { AppTab } from './lib/types.ts';

const AppShell: React.FC = () => {
  const {
    profile,
    authUser,
    enteredApp,
    ready,
    initError,
    incomingCount,
    setIncomingCount,
    refreshIncomingCount,
    refreshLocalState,
    signOut,
  } = useLocalApp();
  const { isSuperAdmin, getBadge, mySuspension } = usePlatform();
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [settingsInitialSection, setSettingsInitialSection] = useState<string | null>(null);
  const [viewingProfileId, setViewingProfileId] = useState<string | null>(null);
  const [chatPeerId, setChatPeerId] = useState<string | null>(null);

  // Handle deep-links from Web Push / browser notifications (chat open or call accept/reject)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const chatParam = params.get('chat');
    const tabParam = params.get('tab');
    const callParam = params.get('call');
    const actionParam = params.get('action');

    let touched = false;
    if (tabParam === 'message' && chatParam) {
      setChatPeerId(chatParam);
      setActiveTab('message');
      touched = true;
    }
    if (callParam && (actionParam === 'accept' || actionParam === 'reject')) {
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('spiderman:exec-call-action', {
            detail: { callId: callParam, action: actionParam },
          }),
        );
      }, 200);
      touched = true;
    } else if (callParam) {
      touched = true;
    }
    if (touched) {
      params.delete('tab');
      params.delete('chat');
      params.delete('call');
      params.delete('caller');
      params.delete('action');
      const nextSearch = params.toString();
      const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', cleanUrl);
    }

    const onOpenChat = (e: Event) => {
      const peerUid = (e as CustomEvent<{ peerUid?: string }>).detail?.peerUid;
      if (peerUid) {
        setChatPeerId(peerUid);
        setActiveTab('message');
      }
    };
    window.addEventListener('spiderman:open-chat', onOpenChat);

    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        action?: string;
        data?: { type?: string; peerUid?: string; callId?: string };
      } | null;
      if (!msg || msg.type !== 'SPIDERMAN_NOTIFICATION_ACTION' || !msg.data) return;
      if (msg.data.type === 'incoming_call' && msg.data.callId) {
        if (msg.action === 'accept' || msg.action === 'reject') {
          window.dispatchEvent(
            new CustomEvent('spiderman:exec-call-action', {
              detail: { callId: msg.data.callId, action: msg.action },
            }),
          );
        }
      } else if (msg.data.peerUid) {
        setChatPeerId(msg.data.peerUid);
        setActiveTab('message');
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      window.removeEventListener('spiderman:open-chat', onOpenChat);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, []);

  if (!ready) {
    return (
      <div className="min-h-dvh bg-black flex items-center justify-center text-neutral-400 text-sm">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        Loading…
      </div>
    );
  }

  if (initError || !profile) {
    return (
      <div className="min-h-dvh bg-black text-white flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-neutral-800 bg-neutral-950 rounded-2xl p-6 space-y-4">
          <h1 className="text-lg font-semibold">Unable to open SPIDERMAN</h1>
          <p className="text-sm text-neutral-400 leading-relaxed">
            {initError || 'Please enable browser site data and reload the page.'}
          </p>
          <button
            type="button"
            onClick={() => void refreshLocalState()}
            className="min-h-[42px] px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!authUser && !enteredApp) {
    return <SignInScreen />;
  }

  if (authUser && mySuspension?.suspended && !isSuperAdmin) {
    return (
      <div className="min-h-dvh bg-black text-white flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-rose-500/40 bg-neutral-950 rounded-2xl p-6 space-y-4 text-center">
          <h1 className="text-lg font-semibold text-white">Account Suspended</h1>
          <p className="text-sm text-neutral-300 leading-relaxed">
            Your SPIDERMAN account has been suspended by the Super Admin.
          </p>
          {mySuspension.reason && (
            <p className="text-xs text-rose-200 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
              Reason: {mySuspension.reason}
            </p>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            className="min-h-[42px] px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const openMessageWithPeer = (peerId: string) => {
    setChatPeerId(peerId);
    setActiveTab('message');
  };

  // Strictly four main navigation buttons in exact requested order
  const navItems: Array<{ id: AppTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'home', label: 'Home', icon: <Home className="w-5 h-5" /> },
    {
      id: 'friend',
      label: 'Friend',
      icon: <Users className="w-5 h-5" />,
      badge: incomingCount,
    },
    { id: 'message', label: 'Message', icon: <MessageCircle className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  const isMessageTab = activeTab === 'message';

  return (
    <div className="min-h-dvh bg-black text-white">
      <div className={`${isMessageTab ? 'max-w-6xl' : 'max-w-5xl'} mx-auto flex min-h-dvh`}>
        {/* Desktop Left Rail — 4 main navigation buttons */}
        <aside className="hidden lg:flex flex-col justify-between w-60 shrink-0 border-r border-neutral-900 sticky top-0 h-dvh p-4">
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="flex items-center gap-2.5 px-2.5 py-1.5 text-left"
            >
              <img
                src={brandMarkImg}
                alt="SPIDERMAN"
                className="w-8 h-8 rounded-lg border border-neutral-800 object-cover shrink-0"
              />
              <span className="font-display text-base font-bold tracking-[0.14em] text-white whitespace-nowrap shrink-0">
                SPIDERMAN
              </span>
            </button>

            <nav aria-label="Main navigation" className="space-y-1">
              {navItems.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-neutral-900 text-white'
                        : 'text-neutral-400 hover:text-white hover:bg-neutral-950'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    {item.badge && item.badge > 0 ? (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-white text-black text-[11px] font-semibold flex items-center justify-center tabular-nums">
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>

            <div className="pt-2">
              <PWAInstallButton />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className="w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-xl hover:bg-neutral-950 border-t border-neutral-900 transition-colors text-left"
          >
            <Avatar
              userId={authUser?.uid}
              mediaId={profile.avatarMediaId}
              remoteUrl={profile.avatarRemoteUrl}
              name={profile.displayName}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white truncate flex items-center gap-1">
                <span className="truncate">{profile.displayName}</span>
                <UserBadges badge={getBadge(authUser?.uid)} compact />
              </div>
              <div className="text-[11px] text-neutral-500 truncate">@{profile.username}</div>
            </div>
          </button>
        </aside>

        {/* Main App Content */}
        <main
          className={`flex-1 min-w-0 ${
            isMessageTab ? 'pb-16 lg:pb-0' : 'pb-20 lg:pb-8 lg:border-r border-neutral-900'
          }`}
        >
          {/* Compact mobile header */}
          <header className="lg:hidden sticky top-0 z-30 h-13 px-4 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center gap-2.5">
            <img
              src={brandMarkImg}
              alt="SPIDERMAN"
              className="w-7 h-7 rounded-lg border border-neutral-800 object-cover shrink-0"
            />
            <span className="font-display text-sm font-bold tracking-[0.14em] text-white whitespace-nowrap shrink-0">
              SPIDERMAN
            </span>
          </header>

          {activeTab === 'home' && (
            <FeedView
              profile={profile}
              onOpenProfile={(id) => setViewingProfileId(id)}
            />
          )}

          {activeTab === 'friend' && (
            <FriendsView
              onOpenProfile={(id) => setViewingProfileId(id)}
              onMessagePeer={openMessageWithPeer}
              onIncomingCountChange={setIncomingCount}
            />
          )}

          {activeTab === 'message' && (
            <MessagesView
              currentProfile={profile}
              initialPeerId={chatPeerId}
              onClearInitialPeer={() => setChatPeerId(null)}
              onOpenProfile={(id) => setViewingProfileId(id)}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              initialSection={settingsInitialSection}
              onConsumedInitialSection={() => setSettingsInitialSection(null)}
              onOpenProfile={(id) => setViewingProfileId(id)}
              onGoHome={() => setActiveTab('home')}
            />
          )}
        </main>
      </div>

      {/* Fixed Android Mobile Bottom Navigation — 4 buttons */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe border-t border-neutral-900 bg-black/95 backdrop-blur-md grid grid-cols-4 items-center"
      >
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative min-h-[48px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                isActive ? 'text-white' : 'text-neutral-500'
              }`}
            >
              <span className="relative">
                {item.icon}
                {item.badge && item.badge > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-white text-black text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {viewingProfileId && (
        <UserProfileModal
          targetId={viewingProfileId}
          currentProfile={profile}
          onClose={() => setViewingProfileId(null)}
          onMessagePeer={openMessageWithPeer}
          onOpenProfile={(id) => setViewingProfileId(id)}
          onEditProfile={() => {
            setViewingProfileId(null);
            setSettingsInitialSection('profile_edit');
            setActiveTab('settings');
          }}
          onChanged={() => {
            void refreshIncomingCount();
          }}
        />
      )}
      <PWAUpdateBanner />
      <AudioCallOverlay />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <LocalAppProvider>
        <PlatformProvider>
          <UserDirectoryProvider>
            <ScreenshotProtectionProvider>
              <CallProvider>
                <AppShell />
              </CallProvider>
            </ScreenshotProtectionProvider>
          </UserDirectoryProvider>
        </PlatformProvider>
      </LocalAppProvider>
    </ErrorBoundary>
  );
}
