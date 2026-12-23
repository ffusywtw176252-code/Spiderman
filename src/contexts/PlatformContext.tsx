import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_PLATFORM_CONFIG, isSuperAdminEmail } from '../lib/adminConfig.ts';
import {
  claimSuperAdminRoleRecord,
  fetchServerSuperAdminStatus,
  startRealtimePresence,
  subscribeAllPlatformBadges,
  subscribeBannerAds,
  subscribeOwnMembership,
  subscribeOwnNotifications,
  subscribeOwnSuspension,
  subscribePlatformConfig,
} from '../lib/platformDb.ts';
import { isRealtimeDbConfigured } from '../lib/realtimeDb.ts';
import type {
  BannerAdRecord,
  MembershipRecord,
  PlatformBadgeRecord,
  PlatformConfigRecord,
  UserNotificationRecord,
  UserSuspensionRecord,
} from '../lib/types.ts';
import { useLocalApp } from './LocalAppContext.tsx';

interface PlatformContextValue {
  isSuperAdmin: boolean;
  adminCheckDone: boolean;
  badges: Record<string, PlatformBadgeRecord>;
  getBadge: (uid: string | null | undefined) => PlatformBadgeRecord | null;
  platformConfig: PlatformConfigRecord;
  bannerAds: BannerAdRecord[];
  myMembership: MembershipRecord | null;
  mySuspension: UserSuspensionRecord | null;
  notifications: UserNotificationRecord[];
  unreadNotifCount: number;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

export const PlatformProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authUser } = useLocalApp();
  const [serverSuperAdmin, setServerSuperAdmin] = useState(false);
  const [adminCheckDone, setAdminCheckDone] = useState(false);
  const [badges, setBadges] = useState<Record<string, PlatformBadgeRecord>>({});
  const [platformConfig, setPlatformConfig] = useState<PlatformConfigRecord>(DEFAULT_PLATFORM_CONFIG);
  const [bannerAds, setBannerAds] = useState<BannerAdRecord[]>([]);
  const [myMembership, setMyMembership] = useState<MembershipRecord | null>(null);
  const [mySuspension, setMySuspension] = useState<UserSuspensionRecord | null>(null);
  const [notifications, setNotifications] = useState<UserNotificationRecord[]>([]);

  // Strict server-side verification for the single Super Admin account
  useEffect(() => {
    let cancelled = false;
    setAdminCheckDone(false);
    if (!authUser?.uid) {
      setServerSuperAdmin(false);
      setAdminCheckDone(true);
      return;
    }

    void fetchServerSuperAdminStatus().then((res) => {
      if (cancelled) return;
      const verifiedMatch =
        res.isSuperAdmin && isSuperAdminEmail(authUser.email, authUser.emailVerified);
      setServerSuperAdmin(verifiedMatch);
      setAdminCheckDone(true);
      if (verifiedMatch && isRealtimeDbConfigured()) {
        void claimSuperAdminRoleRecord(authUser.uid, authUser.email);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [authUser?.uid, authUser?.email, authUser?.emailVerified]);

  // Public badges, config, and banner ads
  useEffect(() => {
    if (!isRealtimeDbConfigured()) return;
    const unsubBadges = subscribeAllPlatformBadges(setBadges);
    const unsubConfig = subscribePlatformConfig(setPlatformConfig);
    const unsubAds = subscribeBannerAds(setBannerAds);
    return () => {
      unsubBadges();
      unsubConfig();
      unsubAds();
    };
  }, []);

  // Presence heartbeat & personal records for authenticated users
  useEffect(() => {
    if (!authUser?.uid || !isRealtimeDbConfigured()) {
      setMyMembership(null);
      setMySuspension(null);
      setNotifications([]);
      return;
    }
    const stopPresence = startRealtimePresence(authUser.uid);
    const unsubMem = subscribeOwnMembership(authUser.uid, setMyMembership);
    const unsubSusp = subscribeOwnSuspension(authUser.uid, setMySuspension);
    const unsubNotif = subscribeOwnNotifications(authUser.uid, setNotifications);
    return () => {
      stopPresence();
      unsubMem();
      unsubSusp();
      unsubNotif();
    };
  }, [authUser?.uid]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const value = useMemo<PlatformContextValue>(
    () => ({
      isSuperAdmin: serverSuperAdmin,
      adminCheckDone,
      badges,
      getBadge: (uid) => (uid ? badges[uid] || null : null),
      platformConfig,
      bannerAds,
      myMembership,
      mySuspension,
      notifications,
      unreadNotifCount,
    }),
    [
      serverSuperAdmin,
      adminCheckDone,
      badges,
      platformConfig,
      bannerAds,
      myMembership,
      mySuspension,
      notifications,
      unreadNotifCount,
    ],
  );

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
};

export function usePlatform(): PlatformContextValue {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error('usePlatform must be used within PlatformProvider');
  }
  return ctx;
}
