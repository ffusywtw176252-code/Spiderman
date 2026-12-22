import React, { useEffect, useState } from 'react';
import {
  Bell,
  Home,
  Loader2,
  LogOut,
  MessageCircle,
  Search,
  User as UserIcon,
} from 'lucide-react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { AuthProvider, useAuth } from './contexts/AuthContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LandingScreen } from './components/LandingScreen.tsx';
import { FeedView } from './components/FeedView.tsx';
import { ExploreView } from './components/ExploreView.tsx';
import { MessengerView } from './components/MessengerView.tsx';
import { NotificationsView } from './components/NotificationsView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { Avatar } from './components/Avatar.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineBanner } from './components/OfflineBanner.tsx';
import { db } from './lib/firebase.ts';
import { fetchAllProfiles } from './lib/dataService.ts';
import { showBrowserNotification } from './lib/notifications.ts';
import type { AppNotification, AppTab, PublicProfile } from './lib/types.ts';

const BRAND_IMG = '/src/assets/images/spiderman_brand_mark_1797947431196.jpg';

const AuthenticatedApp: React.FC = () => {
  const { profile, signOut, refreshProfile } = useAuth();
  const [activeTab, setActiveTab] = useState<AppTab>('feed');
  const [viewingProfileUid, setViewingProfileUid] = useState<string | null>(null);
  const [chatPeer, setChatPeer] = useState<PublicProfile | null>(null);
  const [chatConvId, setChatConvId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [suggestedUsers, setSuggestedUsers] = useState<PublicProfile[]>([]);

  // Subscribe to real-time recipient notifications
  useEffect(() => {
    if (!profile?.uid) return;
    let firstLoad = true;
    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', profile.uid),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as AppNotification)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setNotifications(list);

        if (!firstLoad) {
          snap.docChanges().forEach((change) => {
            if (change.type === 'added') {
              const n = change.doc.data() as AppNotification;
              if (!n.isRead) {
                showBrowserNotification('SPIDERMAN', n.message, n.id);
              }
            }
          });
        }
        firstLoad = false;
      },
      () => {},
    );
    return unsub;
  }, [profile?.uid]);

  // Load discovery sidebar suggestions
  useEffect(() => {
    if (!profile?.uid) return;
    void fetchAllProfiles(8)
      .then((list) => {
        setSuggestedUsers(list.filter((p) => p.uid !== profile.uid).slice(0, 5));
      })
      .catch(() => {});
  }, [profile?.uid]);

  if (!profile) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center text-neutral-400 text-sm">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        Preparing your profile…
      </div>
    );
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const openProfile = (uid: string) => {
    setViewingProfileUid(uid);
    setActiveTab('profile');
  };

  const openChatWithPeer = (peer: PublicProfile) => {
    setChatPeer(peer);
    setChatConvId(null);
    setActiveTab('messages');
  };

  const openConversationById = (convId: string) => {
    setChatConvId(convId);
    setChatPeer(null);
    setActiveTab('messages');
  };

  const navItems: Array<{ id: AppTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'feed', label: 'Feed', icon: <Home className="w-5 h-5" /> },
    { id: 'explore', label: 'Explore', icon: <Search className="w-5 h-5" /> },
    { id: 'messages', label: 'Messages', icon: <MessageCircle className="w-5 h-5" /> },
    {
      id: 'notifications',
      label: 'Alerts',
      icon: <Bell className="w-5 h-5" />,
      badge: unreadCount,
    },
    { id: 'profile', label: 'Profile', icon: <UserIcon className="w-5 h-5" /> },
  ];

  const isMessagesFull = activeTab === 'messages';

  return (
    <div className="min-h-screen bg-black text-white">
      <div className="max-w-7xl mx-auto flex min-h-screen">
        {/* Desktop Left Navigation Rail */}
        <aside className="hidden lg:flex flex-col justify-between w-60 xl:w-64 shrink-0 border-r border-neutral-900 sticky top-0 h-dvh p-4">
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => {
                setActiveTab('feed');
                setViewingProfileUid(null);
              }}
              className="flex items-center gap-2.5 px-2.5 py-1.5 text-left"
            >
              <img
                src={BRAND_IMG}
                alt="SPIDERMAN"
                className="w-8 h-8 rounded-lg border border-neutral-800 object-cover"
              />
              <span className="font-display text-base font-bold tracking-[0.14em] text-white whitespace-nowrap shrink-0">
                SPIDERMAN
              </span>
            </button>

            <nav className="space-y-1">
              {navItems.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'profile') {
                        setViewingProfileUid(profile.uid);
                      }
                      setActiveTab(item.id);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                      <span className="text-[11px] font-semibold text-rose-400 tabular-nums">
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

          <div className="space-y-2 border-t border-neutral-900 pt-4">
            <button
              type="button"
              onClick={() => openProfile(profile.uid)}
              className="w-full flex items-center gap-2.5 px-2 py-2 rounded-xl hover:bg-neutral-950 transition-colors text-left"
            >
              <Avatar src={profile.photoUrl} name={profile.displayName} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">{profile.displayName}</div>
                <div className="text-[11px] text-neutral-500 truncate">@{profile.username}</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void signOut()}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-neutral-400 hover:text-white hover:bg-neutral-950 rounded-lg transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign out</span>
            </button>
          </div>
        </aside>

        {/* Primary Content Area */}
        <main
          className={`flex-1 min-w-0 pb-20 lg:pb-0 ${
            isMessagesFull ? '' : 'border-r border-neutral-900 max-w-full lg:max-w-2xl xl:max-w-3xl'
          }`}
        >
          {/* Compact Mobile Header (hidden in Messenger view which has its own header) */}
          {!isMessagesFull && (
            <div className="lg:hidden h-12 px-4 border-b border-neutral-900 bg-black flex items-center justify-between">
              <span className="font-display text-sm font-bold tracking-[0.14em] text-white">
                SPIDERMAN
              </span>
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label="Sign out"
                className="p-2 text-neutral-400 hover:text-white"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeTab === 'feed' && (
            <FeedView profile={profile} onOpenProfile={openProfile} />
          )}

          {activeTab === 'explore' && (
            <ExploreView
              currentProfile={profile}
              onOpenProfile={openProfile}
              onStartChat={openChatWithPeer}
            />
          )}

          {activeTab === 'messages' && (
            <MessengerView
              currentProfile={profile}
              initialPeer={chatPeer}
              initialConversationId={chatConvId}
              onClearInitial={() => {
                setChatPeer(null);
                setChatConvId(null);
              }}
              onOpenProfile={openProfile}
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationsView
              notifications={notifications}
              onOpenProfile={openProfile}
              onOpenConversation={openConversationById}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              targetUid={viewingProfileUid || profile.uid}
              currentProfile={profile}
              onProfileUpdated={refreshProfile}
              onOpenProfile={openProfile}
              onStartChat={openChatWithPeer}
              onBack={
                viewingProfileUid && viewingProfileUid !== profile.uid
                  ? () => setActiveTab('feed')
                  : undefined
              }
            />
          )}
        </main>

        {/* Desktop Right Sidebar (Feed / Explore / Alerts / Profile only) */}
        {!isMessagesFull && (
          <aside className="hidden xl:flex flex-col w-80 shrink-0 p-5 space-y-6 sticky top-0 h-dvh overflow-y-auto">
            <div className="space-y-3">
              <h2 className="text-xs font-semibold text-neutral-400 tracking-wide">People on SPIDERMAN</h2>
              {suggestedUsers.length === 0 ? (
                <p className="text-xs text-neutral-600">
                  Invite friends to join with Google Sign-In to connect and message directly.
                </p>
              ) : (
                <div className="space-y-3">
                  {suggestedUsers.map((person) => (
                    <div key={person.uid} className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openProfile(person.uid)}
                        className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                      >
                        <Avatar
                          src={person.photoUrl}
                          name={person.displayName}
                          size="sm"
                          showPresence
                          isOnline={person.isOnline}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">{person.displayName}</div>
                          <div className="text-[11px] text-neutral-500 truncate">@{person.username}</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => openChatWithPeer(person)}
                        className="px-2.5 py-1 text-[11px] font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 shrink-0"
                      >
                        Chat
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-5 border-t border-neutral-900 space-y-2 text-xs text-neutral-500 leading-relaxed">
              <p className="text-neutral-300 font-medium">Offline &amp; Peer-to-Peer</p>
              <p>
                Images and recent chats are cached locally in IndexedDB so you do not re-download media unnecessarily. File sharing uses WebRTC DataChannels with automatic cloud fallback.
              </p>
              <p className="text-neutral-600 pt-2">No audio calls · No video calls</p>
            </div>
          </aside>
        )}
      </div>

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe border-t border-neutral-900 bg-black/95 backdrop-blur-md grid grid-cols-5 items-center"
      >
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'profile') {
                  setViewingProfileUid(profile.uid);
                }
                setActiveTab(item.id);
              }}
              className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                isActive ? 'text-white' : 'text-neutral-500'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge && item.badge > 0 ? (
                <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-[9px] font-semibold text-white flex items-center justify-center tabular-nums">
                  {item.badge > 9 ? '9+' : item.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <OfflineBanner />
    </div>
  );
};

const RootRouter: React.FC = () => {
  const { user, authReady } = useAuth();

  if (!authReady) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center text-neutral-400 text-sm">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        Loading SPIDERMAN…
      </div>
    );
  }

  return user ? <AuthenticatedApp /> : <LandingScreen />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <RootRouter />
      </AuthProvider>
    </ErrorBoundary>
  );
}
