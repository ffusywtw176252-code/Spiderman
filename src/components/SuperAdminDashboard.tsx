import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  BarChart3,
  Check,
  CheckCircle2,
  Crown,
  ExternalLink,
  Eye,
  Flag,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  Music2,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { usePlatform } from '../contexts/PlatformContext.tsx';
import {
  PLAN_META,
  SUPER_ADMIN_EMAIL,
  isAdCurrentlyActive,
  isBadgePremiumActive,
  isMembershipActive,
} from '../lib/adminConfig.ts';
import {
  approvePremiumApplication,
  approveVerificationApplication,
  deleteBannerAd,
  downloadChunkedImageBlob,
  rejectPremiumApplication,
  rejectVerificationApplication,
  resolveReport,
  revokeUserMembership,
  revokeVerificationBadge,
  saveBannerAd,
  savePlatformConfig,
  setUserSuspension,
  subscribeAdminLogs,
  subscribeAllMemberships,
  subscribeAllPremiumApplications,
  subscribeAllPresence,
  subscribeAllReports,
  subscribeAllUsersForAdmin,
  subscribeAllUserStatuses,
  subscribeAllVerificationApplications,
  subscribeBannerAdMetrics,
  toggleBannerAdActive,
  updateUserMembershipExpiry,
} from '../lib/platformDb.ts';
import { isRealtimeDbConfigured } from '../lib/realtimeDb.ts';
import type {
  AdminLogRecord,
  BannerAdMetrics,
  BannerAdRecord,
  MembershipRecord,
  PlatformConfigRecord,
  PremiumApplicationRecord,
  PresenceRecord,
  RealtimeUserProfile,
  ReportRecord,
  UserSuspensionRecord,
  VerificationApplicationRecord,
} from '../lib/types.ts';
import { validateImageFile } from '../lib/validation.ts';
import { MusicApiSettingsPanel } from './MusicApiSettingsPanel.tsx';
import { UserBadges } from './UserBadges.tsx';

type AdminTab =
  | 'overview'
  | 'users'
  | 'premium'
  | 'ads'
  | 'reports'
  | 'settings'
  | 'logs';

interface SuperAdminDashboardProps {
  onBack: () => void;
  onOpenProfile?: (uid: string) => void;
}

const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function formatDateInput(ts: number): string {
  if (!ts || ts <= 0) return '';
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateInput(val: string, endOfDay = false): number {
  if (!val) return 0;
  const parsed = new Date(`${val}T${endOfDay ? '23:59:59' : '00:00:00'}`).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDateTime(ts: number | undefined): string {
  if (!ts || ts <= 0) return '—';
  return new Date(ts).toLocaleString();
}

export const SuperAdminDashboard: React.FC<SuperAdminDashboardProps> = ({
  onBack,
  onOpenProfile,
}) => {
  const { isSuperAdmin, adminCheckDone, badges, platformConfig, bannerAds } = usePlatform();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [users, setUsers] = useState<RealtimeUserProfile[]>([]);
  const [presence, setPresence] = useState<Record<string, PresenceRecord>>({});
  const [statuses, setStatuses] = useState<Record<string, UserSuspensionRecord>>({});
  const [memberships, setMemberships] = useState<Record<string, MembershipRecord>>({});
  const [premApps, setPremApps] = useState<PremiumApplicationRecord[]>([]);
  const [verApps, setVerApps] = useState<VerificationApplicationRecord[]>([]);
  const [adMetrics, setAdMetrics] = useState<Record<string, BannerAdMetrics>>({});
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [logs, setLogs] = useState<AdminLogRecord[]>([]);

  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Screenshot viewer modal
  const [screenshotModal, setScreenshotModal] = useState<{
    title: string;
    url: string | null;
    loading: boolean;
  } | null>(null);

  // Users search & suspend modal
  const [userSearch, setUserSearch] = useState('');
  const [suspendTarget, setSuspendTarget] = useState<RealtimeUserProfile | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  // Premium/Verification sub-tabs & dialogs
  const [premSubTab, setPremSubTab] = useState<'premium_apps' | 'verification_apps' | 'memberships'>(
    'premium_apps',
  );
  const [appFilter, setAppFilter] = useState<'pending' | 'all'>('pending');
  const [approveModal, setApproveModal] = useState<{
    app: PremiumApplicationRecord;
    expiryDate: string;
  } | null>(null);
  const [rejectModal, setRejectModal] = useState<{
    kind: 'premium' | 'verification';
    app: PremiumApplicationRecord | VerificationApplicationRecord;
    reason: string;
  } | null>(null);
  const [expiryModal, setExpiryModal] = useState<{
    uid: string;
    username: string;
    expiryDate: string;
  } | null>(null);

  // Banner Ads form state
  const [editingAd, setEditingAd] = useState<BannerAdRecord | null>(null);
  const [adFormOpen, setAdFormOpen] = useState(false);
  const [adTitle, setAdTitle] = useState('');
  const [adDesc, setAdDesc] = useState('');
  const [adImageUrl, setAdImageUrl] = useState('');
  const [adImageFile, setAdImageFile] = useState<File | null>(null);
  const [adLinkUrl, setAdLinkUrl] = useState('');
  const [adStartDate, setAdStartDate] = useState('');
  const [adEndDate, setAdEndDate] = useState('');
  const [adActive, setAdActive] = useState(true);
  const [savingAd, setSavingAd] = useState(false);
  const [confirmDeleteAdId, setConfirmDeleteAdId] = useState<string | null>(null);
  const adFileRef = useRef<HTMLInputElement>(null);

  // Reports filter
  const [reportFilter, setReportFilter] = useState<'open' | 'all' | 'resolved' | 'dismissed'>('open');

  // Admin Settings draft state
  const [cfgMonthly, setCfgMonthly] = useState(String(platformConfig.pricing.monthly));
  const [cfgSixMonths, setCfgSixMonths] = useState(String(platformConfig.pricing.sixMonths));
  const [cfgYearly, setCfgYearly] = useState(String(platformConfig.pricing.yearly));
  const [cfgBenefitsText, setCfgBenefitsText] = useState(platformConfig.benefits.join('\n'));
  const [cfgPaymentText, setCfgPaymentText] = useState(platformConfig.paymentMethodsText);
  const [cfgVerEnabled, setCfgVerEnabled] = useState(platformConfig.verificationSettings.enabled);
  const [cfgVerFee, setCfgVerFee] = useState(String(platformConfig.verificationSettings.feeUsd));
  const [cfgVerReq, setCfgVerReq] = useState(platformConfig.verificationSettings.requirements);
  const [cfgVerPolicy, setCfgVerPolicy] = useState(platformConfig.verificationSettings.policyText);
  const [cfgAnnEnabled, setCfgAnnEnabled] = useState(platformConfig.announcement.enabled);
  const [cfgAnnTitle, setCfgAnnTitle] = useState(platformConfig.announcement.title);
  const [cfgAnnBody, setCfgAnnBody] = useState(platformConfig.announcement.body);
  const [savingCfg, setSavingCfg] = useState(false);
  const [musicExpanded, setMusicExpanded] = useState(false);

  const showNotice = (msg: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ kind, msg });
    window.setTimeout(() => {
      setToast((curr) => (curr?.msg === msg ? null : curr));
    }, 4500);
  };

  useEffect(() => {
    setCfgMonthly(String(platformConfig.pricing.monthly));
    setCfgSixMonths(String(platformConfig.pricing.sixMonths));
    setCfgYearly(String(platformConfig.pricing.yearly));
    setCfgBenefitsText(platformConfig.benefits.join('\n'));
    setCfgPaymentText(platformConfig.paymentMethodsText);
    setCfgVerEnabled(platformConfig.verificationSettings.enabled);
    setCfgVerFee(String(platformConfig.verificationSettings.feeUsd));
    setCfgVerReq(platformConfig.verificationSettings.requirements);
    setCfgVerPolicy(platformConfig.verificationSettings.policyText);
    setCfgAnnEnabled(platformConfig.announcement.enabled);
    setCfgAnnTitle(platformConfig.announcement.title);
    setCfgAnnBody(platformConfig.announcement.body);
  }, [platformConfig]);

  // Only subscribe to admin-privileged RTDB nodes when verified as the single Super Admin
  useEffect(() => {
    if (!isSuperAdmin || !isRealtimeDbConfigured()) return;
    const unsubs = [
      subscribeAllUsersForAdmin(setUsers),
      subscribeAllPresence(setPresence),
      subscribeAllUserStatuses(setStatuses),
      subscribeAllMemberships(setMemberships),
      subscribeAllPremiumApplications(setPremApps),
      subscribeAllVerificationApplications(setVerApps),
      subscribeBannerAdMetrics(setAdMetrics),
      subscribeAllReports(setReports),
      subscribeAdminLogs(setLogs),
    ];
    return () => {
      for (const u of unsubs) u();
    };
  }, [isSuperAdmin]);

  // Clean up object URL when screenshot viewer closes
  useEffect(() => {
    return () => {
      if (screenshotModal?.url) URL.revokeObjectURL(screenshotModal.url);
    };
  }, [screenshotModal?.url]);

  const metrics = useMemo(() => {
    const now = Date.now();
    const activeNow = Object.values(presence).filter(
      (p) => p?.online && p.lastActiveAt && now - p.lastActiveAt < ACTIVE_WINDOW_MS,
    ).length;
    const newUsers7d = users.filter(
      (u) => u.createdAt && now - u.createdAt < SEVEN_DAYS_MS,
    ).length;
    const verifiedCount = Object.values(badges).filter((b) => b?.verified).length;
    const premiumCount = Object.values(memberships).filter((m) => isMembershipActive(m)).length;
    const pendingPrem = premApps.filter((a) => a.status === 'pending').length;
    const pendingVer = verApps.filter((a) => a.status === 'pending').length;
    const openReports = reports.filter((r) => r.status === 'open').length;
    const activeAds = bannerAds.filter((a) => isAdCurrentlyActive(a, now)).length;
    return {
      totalUsers: users.length,
      activeNow,
      newUsers7d,
      verifiedCount,
      premiumCount,
      pendingPrem,
      pendingVer,
      openReports,
      activeAds,
    };
  }, [users, presence, badges, memberships, premApps, verApps, reports, bannerAds]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.uid || '').toLowerCase().includes(q),
    );
  }, [users, userSearch]);

  const filteredPremApps = useMemo(
    () => (appFilter === 'pending' ? premApps.filter((a) => a.status === 'pending') : premApps),
    [premApps, appFilter],
  );

  const filteredVerApps = useMemo(
    () => (appFilter === 'pending' ? verApps.filter((a) => a.status === 'pending') : verApps),
    [verApps, appFilter],
  );

  const filteredReports = useMemo(
    () => (reportFilter === 'all' ? reports : reports.filter((r) => r.status === reportFilter)),
    [reports, reportFilter],
  );

  const userByUid = useMemo(() => {
    const map: Record<string, RealtimeUserProfile> = {};
    for (const u of users) map[u.uid] = u;
    return map;
  }, [users]);

  const openScreenshot = async (title: string, basePath: string) => {
    setScreenshotModal({ title, url: null, loading: true });
    const blob = await downloadChunkedImageBlob(basePath);
    if (!blob) {
      setScreenshotModal({ title, url: null, loading: false });
      return;
    }
    const url = URL.createObjectURL(blob);
    setScreenshotModal({ title, url, loading: false });
  };

  const resetAdForm = () => {
    setEditingAd(null);
    setAdTitle('');
    setAdDesc('');
    setAdImageUrl('');
    setAdImageFile(null);
    setAdLinkUrl('');
    setAdStartDate(formatDateInput(Date.now()));
    setAdEndDate('');
    setAdActive(true);
  };

  const startCreateAd = () => {
    resetAdForm();
    setAdFormOpen(true);
  };

  const startEditAd = (ad: BannerAdRecord) => {
    setEditingAd(ad);
    setAdTitle(ad.title);
    setAdDesc(ad.description);
    setAdImageUrl(ad.imageUrl || '');
    setAdImageFile(null);
    setAdLinkUrl(ad.linkUrl || '');
    setAdStartDate(ad.startDate ? formatDateInput(ad.startDate) : '');
    setAdEndDate(ad.endDate ? formatDateInput(ad.endDate) : '');
    setAdActive(ad.active);
    setAdFormOpen(true);
  };

  const handleSaveAd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adTitle.trim()) {
      showNotice('Banner ad title is required.', 'err');
      return;
    }
    setSavingAd(true);
    try {
      await saveBannerAd({
        id: editingAd?.id,
        title: adTitle,
        description: adDesc,
        imageUrl: adImageUrl,
        imageFile: adImageFile,
        existingHasImage: editingAd?.hasImage,
        linkUrl: adLinkUrl,
        startDate: parseDateInput(adStartDate, false),
        endDate: parseDateInput(adEndDate, true),
        active: adActive,
        createdAt: editingAd?.createdAt,
      });
      showNotice(editingAd ? 'Banner ad updated.' : 'Banner ad created.');
      setAdFormOpen(false);
      resetAdForm();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Unable to save banner ad.', 'err');
    } finally {
      setSavingAd(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCfg(true);
    try {
      const payload: Omit<PlatformConfigRecord, 'updatedAt'> = {
        pricing: {
          monthly: Math.max(0, Number(cfgMonthly) || 0),
          sixMonths: Math.max(0, Number(cfgSixMonths) || 0),
          yearly: Math.max(0, Number(cfgYearly) || 0),
        },
        benefits: cfgBenefitsText
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
        paymentMethodsText: cfgPaymentText.trim(),
        verificationSettings: {
          enabled: cfgVerEnabled,
          feeUsd: Math.max(0, Number(cfgVerFee) || 0),
          requirements: cfgVerReq.trim(),
          policyText: cfgVerPolicy.trim(),
        },
        announcement: {
          enabled: cfgAnnEnabled,
          title: cfgAnnTitle.trim(),
          body: cfgAnnBody.trim(),
          updatedAt: Date.now(),
        },
      };
      await savePlatformConfig(payload);
      showNotice('Platform settings saved.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Unable to save settings.', 'err');
    } finally {
      setSavingCfg(false);
    }
  };

  if (!adminCheckDone) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-sm text-neutral-400 gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Verifying permissions…</span>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="min-h-full w-full max-w-full overflow-x-clip">
        <div className="sticky top-13 lg:top-0 z-20 h-13 px-3 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-2 rounded-lg text-neutral-300 hover:text-white hover:bg-neutral-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-xs font-medium">Back</span>
          </button>
          <h1 className="text-base font-semibold text-white">Restricted</h1>
        </div>
        <div className="p-8 text-center space-y-3">
          <ShieldAlert className="w-8 h-8 text-rose-400 mx-auto" />
          <p className="text-sm font-semibold text-white">Access restricted to Super Admin.</p>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Only the verified Super Admin account can view or manage platform controls.
          </p>
        </div>
      </div>
    );
  }

  const navTabs: Array<{
    id: AdminTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'users', label: 'Users', icon: <Users className="w-4 h-4" /> },
    {
      id: 'premium',
      label: 'Premium & Verified',
      icon: <Crown className="w-4 h-4" />,
      badge: metrics.pendingPrem + metrics.pendingVer,
    },
    { id: 'ads', label: 'Banner Ads', icon: <Megaphone className="w-4 h-4" /> },
    {
      id: 'reports',
      label: 'Reports',
      icon: <Flag className="w-4 h-4" />,
      badge: metrics.openReports,
    },
    { id: 'settings', label: 'Admin Settings', icon: <Settings2 className="w-4 h-4" /> },
    { id: 'logs', label: 'Activity Log', icon: <Activity className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-full w-full max-w-full overflow-x-clip bg-black text-white">
      {/* Header */}
      <div className="sticky top-13 lg:top-0 z-20 h-13 px-3 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Settings"
            className="min-h-[36px] inline-flex items-center gap-1.5 px-2 rounded-lg text-neutral-300 hover:text-white hover:bg-neutral-900 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-xs font-medium hidden sm:inline">Back</span>
          </button>
          <h1 className="text-sm sm:text-base font-semibold text-white truncate">
            Super Admin Dashboard
          </h1>
        </div>
        <span className="inline-flex items-center gap-1 rounded border border-white/40 bg-white text-black px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase whitespace-nowrap shrink-0">
          <ShieldCheck className="w-3 h-3" />
          SUPER ADMIN
        </span>
      </div>

      {/* Toast Feedback */}
      {toast && (
        <div
          role={toast.kind === 'err' ? 'alert' : 'status'}
          className={`mx-4 mt-3 px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            toast.kind === 'err'
              ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
              : 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
          }`}
        >
          <span>{toast.msg}</span>
          <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Horizontal Tab Bar */}
      <div className="border-b border-neutral-900 px-3 sm:px-5 py-2.5 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1.5 min-w-max">
          {navTabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-black font-semibold'
                    : 'bg-neutral-950 border border-neutral-800 text-neutral-300 hover:bg-neutral-900 hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.badge && item.badge > 0 ? (
                  <span
                    className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums ${
                      active ? 'bg-black text-white' : 'bg-amber-400 text-black'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="px-4 py-5 sm:px-5 pb-14 space-y-5">
        {/* OVERVIEW */}
        {tab === 'overview' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { label: 'Total Users', value: metrics.totalUsers },
                { label: 'Active Now', value: metrics.activeNow },
                { label: 'New (7 Days)', value: metrics.newUsers7d },
                { label: 'Verified Users', value: metrics.verifiedCount },
                { label: 'Active Premium', value: metrics.premiumCount },
                { label: 'Active Banner Ads', value: metrics.activeAds },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-1"
                >
                  <div className="text-[11px] uppercase tracking-wider text-neutral-500">
                    {kpi.label}
                  </div>
                  <div className="text-2xl font-bold text-white tabular-nums">{kpi.value}</div>
                </div>
              ))}
            </div>

            <div className="border border-neutral-900 bg-neutral-950 rounded-xl divide-y divide-neutral-900">
              <div className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-white">Pending Premium Applications</div>
                  <div className="text-xs text-neutral-500">
                    {metrics.pendingPrem} waiting for manual review
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPremSubTab('premium_apps');
                    setAppFilter('pending');
                    setTab('premium');
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg border border-neutral-700 text-xs font-medium text-white hover:bg-neutral-900"
                >
                  Review
                </button>
              </div>
              <div className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-white">Pending Verification Requests</div>
                  <div className="text-xs text-neutral-500">
                    {metrics.pendingVer} waiting for manual review
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPremSubTab('verification_apps');
                    setAppFilter('pending');
                    setTab('premium');
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg border border-neutral-700 text-xs font-medium text-white hover:bg-neutral-900"
                >
                  Review
                </button>
              </div>
              <div className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-white">Open User &amp; Content Reports</div>
                  <div className="text-xs text-neutral-500">
                    {metrics.openReports} unresolved reports
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReportFilter('open');
                    setTab('reports');
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg border border-neutral-700 text-xs font-medium text-white hover:bg-neutral-900"
                >
                  Open
                </button>
              </div>
            </div>
          </div>
        )}

        {/* USERS */}
        {tab === 'users' && (
          <div className="space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by name, username, email, or UID…"
                className="w-full min-h-[42px] bg-neutral-950 border border-neutral-800 rounded-xl pl-9 pr-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
              />
            </div>

            {filteredUsers.length === 0 ? (
              <p className="text-xs text-neutral-500 text-center py-10">No users found.</p>
            ) : (
              <div className="border border-neutral-900 bg-neutral-950 rounded-xl divide-y divide-neutral-900">
                {filteredUsers.map((u) => {
                  const badge = badges[u.uid];
                  const isSuperTarget =
                    (u.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
                    Boolean(badge?.isSuperAdmin);
                  const susp = statuses[u.uid];
                  const mem = memberships[u.uid];
                  const activeMem = isMembershipActive(mem);
                  const pres = presence[u.uid];
                  const isOnline =
                    pres?.online && pres.lastActiveAt && Date.now() - pres.lastActiveAt < ACTIVE_WINDOW_MS;

                  return (
                    <div
                      key={u.uid}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isOnline ? 'bg-emerald-400' : 'bg-neutral-700'
                            }`}
                            title={isOnline ? 'Active now' : 'Offline'}
                          />
                          <span className="text-sm font-semibold text-white truncate">
                            {u.displayName || 'Member'}
                          </span>
                          <UserBadges badge={badge} showLabels compact />
                          {susp?.suspended && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-950/60 border border-rose-500/40 text-rose-300 text-[9px] font-semibold uppercase">
                              Suspended
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-neutral-400 truncate">
                          @{u.username || 'member'}
                          {u.email ? ` · ${u.email}` : ''}
                        </div>
                        <div className="text-[11px] text-neutral-500 flex items-center gap-2 flex-wrap">
                          <span>Joined: {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}</span>
                          {activeMem && mem && (
                            <span className="text-amber-300">
                              · {PLAN_META[mem.plan].name} until{' '}
                              {new Date(mem.expiresAt).toLocaleDateString()}
                            </span>
                          )}
                          {susp?.suspended && susp.reason && (
                            <span className="text-rose-300">· Reason: {susp.reason}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {onOpenProfile && (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(u.uid)}
                            className="min-h-[34px] px-3 rounded-lg border border-neutral-800 text-xs text-neutral-200 hover:bg-neutral-900"
                          >
                            View Profile
                          </button>
                        )}
                        {!isSuperTarget && (
                          susp?.suspended ? (
                            <button
                              type="button"
                              disabled={busyId === u.uid}
                              onClick={async () => {
                                setBusyId(u.uid);
                                try {
                                  await setUserSuspension({
                                    uid: u.uid,
                                    username: u.username || u.uid,
                                    suspended: false,
                                  });
                                  showNotice(`Reactivated @${u.username}.`);
                                } catch (err) {
                                  showNotice(
                                    err instanceof Error ? err.message : 'Unable to reactivate.',
                                    'err',
                                  );
                                } finally {
                                  setBusyId(null);
                                }
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1 px-3 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-xs font-medium text-emerald-200 hover:bg-emerald-900/60 disabled:opacity-50"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              Reactivate
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setSuspendTarget(u);
                                setSuspendReason('');
                              }}
                              className="min-h-[34px] px-3 rounded-lg border border-rose-500/40 text-xs font-medium text-rose-300 hover:bg-rose-950/30"
                            >
                              Suspend
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* PREMIUM & VERIFIED */}
        {tab === 'premium' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'premium_apps' as const, label: `Premium (${metrics.pendingPrem})` },
                  { id: 'verification_apps' as const, label: `Verified (${metrics.pendingVer})` },
                  { id: 'memberships' as const, label: `Memberships (${Object.keys(memberships).length})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setPremSubTab(sub.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors ${
                      premSubTab === sub.id
                        ? 'bg-neutral-800 text-white'
                        : 'border border-neutral-800 text-neutral-400 hover:text-white'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
              {premSubTab !== 'memberships' && (
                <div className="flex items-center gap-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setAppFilter('pending')}
                    className={`px-2.5 py-1 rounded-md ${
                      appFilter === 'pending' ? 'bg-white text-black font-semibold' : 'text-neutral-400'
                    }`}
                  >
                    Pending
                  </button>
                  <button
                    type="button"
                    onClick={() => setAppFilter('all')}
                    className={`px-2.5 py-1 rounded-md ${
                      appFilter === 'all' ? 'bg-white text-black font-semibold' : 'text-neutral-400'
                    }`}
                  >
                    All
                  </button>
                </div>
              )}
            </div>

            {premSubTab === 'premium_apps' && (
              filteredPremApps.length === 0 ? (
                <p className="text-xs text-neutral-500 text-center py-10">
                  No {appFilter === 'pending' ? 'pending ' : ''}Premium applications.
                </p>
              ) : (
                <div className="space-y-3">
                  {filteredPremApps.map((app) => (
                    <div
                      key={app.id}
                      className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-sm font-semibold text-white">
                            @{app.username} · {PLAN_META[app.plan].name} (${app.amountUsd})
                          </div>
                          <div className="text-xs text-neutral-400 truncate">{app.email}</div>
                          <div className="text-[11px] text-neutral-500">
                            Submitted: {formatDateTime(app.createdAt)}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                            app.status === 'approved'
                              ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                              : app.status === 'rejected'
                                ? 'bg-rose-950/60 border border-rose-500/40 text-rose-300'
                                : 'bg-amber-950/60 border border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {app.status}
                        </span>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-2 text-xs bg-black border border-neutral-900 rounded-lg p-3">
                        <div>
                          <span className="text-neutral-500">Payment Method: </span>
                          <span className="text-white">{app.paymentMethod}</span>
                        </div>
                        <div>
                          <span className="text-neutral-500">Transaction ID: </span>
                          <span className="text-white font-mono break-all">{app.transactionId}</span>
                        </div>
                      </div>

                      {app.rejectReason && (
                        <p className="text-xs text-rose-300">Reject reason: {app.rejectReason}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {app.hasScreenshot && (
                          <button
                            type="button"
                            onClick={() =>
                              void openScreenshot(
                                `Payment Screenshot — @${app.username}`,
                                `premiumAppScreenshots/${app.id}`,
                              )
                            }
                            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-neutral-800 text-xs text-neutral-200 hover:bg-neutral-900"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Screenshot
                          </button>
                        )}
                        {app.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setApproveModal({
                                  app,
                                  expiryDate: formatDateInput(
                                    Date.now() + app.durationDays * 24 * 60 * 60 * 1000,
                                  ),
                                })
                              }
                              className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setRejectModal({ kind: 'premium', app, reason: '' })
                              }
                              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-rose-500/40 text-xs font-medium text-rose-300 hover:bg-rose-950/30"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}

            {premSubTab === 'verification_apps' && (
              filteredVerApps.length === 0 ? (
                <p className="text-xs text-neutral-500 text-center py-10">
                  No {appFilter === 'pending' ? 'pending ' : ''}verification applications.
                </p>
              ) : (
                <div className="space-y-3">
                  {filteredVerApps.map((app) => (
                    <div
                      key={app.id}
                      className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-sm font-semibold text-white flex items-center gap-1.5">
                            <BadgeCheck className="w-4 h-4 text-sky-400" />
                            <span>@{app.username}</span>
                          </div>
                          <div className="text-xs text-neutral-400 truncate">{app.email}</div>
                          <div className="text-[11px] text-neutral-500">
                            Submitted: {formatDateTime(app.createdAt)}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                            app.status === 'approved'
                              ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                              : app.status === 'rejected'
                                ? 'bg-rose-950/60 border border-rose-500/40 text-rose-300'
                                : 'bg-amber-950/60 border border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {app.status}
                        </span>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-2 text-xs bg-black border border-neutral-900 rounded-lg p-3">
                        <div>
                          <span className="text-neutral-500">Payment Method: </span>
                          <span className="text-white">{app.paymentMethod}</span>
                        </div>
                        <div>
                          <span className="text-neutral-500">Transaction ID: </span>
                          <span className="text-white font-mono break-all">{app.transactionId}</span>
                        </div>
                        {app.note && (
                          <div className="sm:col-span-2">
                            <span className="text-neutral-500">Note: </span>
                            <span className="text-neutral-200">{app.note}</span>
                          </div>
                        )}
                      </div>

                      {app.rejectReason && (
                        <p className="text-xs text-rose-300">Reject reason: {app.rejectReason}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {app.hasScreenshot && (
                          <button
                            type="button"
                            onClick={() =>
                              void openScreenshot(
                                `Verification Screenshot — @${app.username}`,
                                `verificationAppScreenshots/${app.id}`,
                              )
                            }
                            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-neutral-800 text-xs text-neutral-200 hover:bg-neutral-900"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Screenshot
                          </button>
                        )}
                        {app.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === app.id}
                              onClick={async () => {
                                setBusyId(app.id);
                                try {
                                  await approveVerificationApplication(app);
                                  showNotice(`Approved verification badge for @${app.username}.`);
                                } catch (err) {
                                  showNotice(
                                    err instanceof Error ? err.message : 'Approval failed.',
                                    'err',
                                  );
                                } finally {
                                  setBusyId(null);
                                }
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve Badge
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setRejectModal({ kind: 'verification', app, reason: '' })
                              }
                              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-rose-500/40 text-xs font-medium text-rose-300 hover:bg-rose-950/30"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}

            {premSubTab === 'memberships' && (
              <div className="space-y-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                  Premium Memberships
                </h3>
                {Object.keys(memberships).length === 0 ? (
                  <p className="text-xs text-neutral-500 text-center py-6">No memberships yet.</p>
                ) : (
                  <div className="border border-neutral-900 bg-neutral-950 rounded-xl divide-y divide-neutral-900">
                    {Object.values(memberships)
                      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
                      .map((mem) => {
                        const u = userByUid[mem.uid];
                        const uname = u?.username || mem.uid;
                        const active = isMembershipActive(mem);
                        const verified = Boolean(badges[mem.uid]?.verified);
                        return (
                          <div
                            key={mem.uid}
                            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <div className="text-sm font-semibold text-white flex items-center gap-1.5 flex-wrap">
                                <span>@{uname}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                    active
                                      ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                                      : 'bg-neutral-900 border border-neutral-700 text-neutral-400'
                                  }`}
                                >
                                  {active ? 'Active' : mem.status}
                                </span>
                                {verified && <BadgeCheck className="w-4 h-4 text-sky-400" />}
                              </div>
                              <div className="text-xs text-neutral-400">
                                {PLAN_META[mem.plan].name} (${mem.amountUsd}) · Expires:{' '}
                                {new Date(mem.expiresAt).toLocaleDateString()}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 flex-wrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpiryModal({
                                    uid: mem.uid,
                                    username: uname,
                                    expiryDate: formatDateInput(mem.expiresAt),
                                  })
                                }
                                className="min-h-[34px] px-3 rounded-lg border border-neutral-800 text-xs text-neutral-200 hover:bg-neutral-900"
                              >
                                Edit Expiry
                              </button>
                              {isBadgePremiumActive(badges[mem.uid]) || active ? (
                                <button
                                  type="button"
                                  disabled={busyId === mem.uid}
                                  onClick={async () => {
                                    setBusyId(mem.uid);
                                    try {
                                      await revokeUserMembership(mem.uid, uname);
                                      showNotice(`Revoked Premium for @${uname}.`);
                                    } catch (err) {
                                      showNotice(
                                        err instanceof Error ? err.message : 'Unable to revoke.',
                                        'err',
                                      );
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                  className="min-h-[34px] px-3 rounded-lg border border-rose-500/40 text-xs font-medium text-rose-300 hover:bg-rose-950/30 disabled:opacity-50"
                                >
                                  Revoke Premium
                                </button>
                              ) : null}
                              {verified && (
                                <button
                                  type="button"
                                  disabled={busyId === `ver_${mem.uid}`}
                                  onClick={async () => {
                                    setBusyId(`ver_${mem.uid}`);
                                    try {
                                      await revokeVerificationBadge(mem.uid, uname);
                                      showNotice(`Revoked verification badge for @${uname}.`);
                                    } catch (err) {
                                      showNotice(
                                        err instanceof Error ? err.message : 'Unable to revoke.',
                                        'err',
                                      );
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                  className="min-h-[34px] px-3 rounded-lg border border-sky-500/40 text-xs font-medium text-sky-300 hover:bg-sky-950/30 disabled:opacity-50"
                                >
                                  Revoke Badge
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}

                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400 pt-2">
                  All Verified Users
                </h3>
                <div className="border border-neutral-900 bg-neutral-950 rounded-xl divide-y divide-neutral-900">
                  {Object.values(badges).filter((b) => b?.verified).length === 0 ? (
                    <p className="text-xs text-neutral-500 text-center py-6">No verified users yet.</p>
                  ) : (
                    Object.values(badges)
                      .filter((b) => b?.verified)
                      .map((b) => {
                        const uname = userByUid[b.uid]?.username || b.uid;
                        return (
                          <div
                            key={b.uid}
                            className="p-3.5 flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 text-sm text-white min-w-0">
                              <BadgeCheck className="w-4 h-4 text-sky-400 shrink-0" />
                              <span className="truncate">@{uname}</span>
                            </div>
                            <button
                              type="button"
                              disabled={busyId === `ver_${b.uid}`}
                              onClick={async () => {
                                setBusyId(`ver_${b.uid}`);
                                try {
                                  await revokeVerificationBadge(b.uid, uname);
                                  showNotice(`Revoked verification badge for @${uname}.`);
                                } catch (err) {
                                  showNotice(
                                    err instanceof Error ? err.message : 'Unable to revoke.',
                                    'err',
                                  );
                                } finally {
                                  setBusyId(null);
                                }
                              }}
                              className="min-h-[32px] px-3 rounded-lg border border-rose-500/40 text-xs text-rose-300 hover:bg-rose-950/30 disabled:opacity-50"
                            >
                              Revoke
                            </button>
                          </div>
                        );
                      })
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* BANNER ADS */}
        {tab === 'ads' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">Banner Advertisements</h2>
                <p className="text-xs text-neutral-500">
                  Real impressions and clicks are tracked automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={startCreateAd}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 shrink-0"
              >
                <Plus className="w-4 h-4" />
                New Ad
              </button>
            </div>

            {adFormOpen && (
              <form
                onSubmit={(e) => void handleSaveAd(e)}
                className="border border-neutral-800 bg-neutral-950 rounded-xl p-4 space-y-3.5"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    {editingAd ? 'Edit Banner Ad' : 'Create Banner Ad'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setAdFormOpen(false);
                      resetAdForm();
                    }}
                    className="p-1 text-neutral-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <label className="block space-y-1 text-xs text-neutral-400">
                  <span>Title *</span>
                  <input
                    type="text"
                    required
                    value={adTitle}
                    onChange={(e) => setAdTitle(e.target.value.slice(0, 120))}
                    placeholder="Headline for your banner ad"
                    className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <label className="block space-y-1 text-xs text-neutral-400">
                  <span>Description</span>
                  <textarea
                    rows={2}
                    value={adDesc}
                    onChange={(e) => setAdDesc(e.target.value.slice(0, 500))}
                    placeholder="Short promotional description"
                    className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-neutral-600 resize-y"
                  />
                </label>

                <div className="grid sm:grid-cols-2 gap-3">
                  <label className="block space-y-1 text-xs text-neutral-400">
                    <span>Banner Image URL (HTTPS, optional)</span>
                    <input
                      type="url"
                      value={adImageUrl}
                      onChange={(e) => setAdImageUrl(e.target.value)}
                      placeholder="https://example.com/banner.jpg"
                      className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
                    />
                  </label>

                  <div className="space-y-1 text-xs text-neutral-400">
                    <span>Or Upload Banner Image</span>
                    <input
                      ref={adFileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        const err = validateImageFile(f);
                        if (err) {
                          showNotice(err, 'err');
                          return;
                        }
                        setAdImageFile(f);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => adFileRef.current?.click()}
                      className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3 rounded-lg border border-neutral-800 bg-black text-xs text-neutral-200 hover:bg-neutral-900"
                    >
                      <ImageIcon className="w-4 h-4" />
                      <span className="truncate">
                        {adImageFile ? adImageFile.name : editingAd?.hasImage ? 'Replace uploaded image' : 'Choose Image'}
                      </span>
                    </button>
                  </div>
                </div>

                <label className="block space-y-1 text-xs text-neutral-400">
                  <span>Destination Link (optional)</span>
                  <input
                    type="url"
                    value={adLinkUrl}
                    onChange={(e) => setAdLinkUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <div className="grid sm:grid-cols-2 gap-3">
                  <label className="block space-y-1 text-xs text-neutral-400">
                    <span>Start Date</span>
                    <input
                      type="date"
                      value={adStartDate}
                      onChange={(e) => setAdStartDate(e.target.value)}
                      className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
                    />
                  </label>
                  <label className="block space-y-1 text-xs text-neutral-400">
                    <span>End Date (optional)</span>
                    <input
                      type="date"
                      value={adEndDate}
                      onChange={(e) => setAdEndDate(e.target.value)}
                      className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
                    />
                  </label>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-neutral-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={adActive}
                    onChange={(e) => setAdActive(e.target.checked)}
                    className="rounded border-neutral-700 bg-black"
                  />
                  <span>Active (display in feed during schedule)</span>
                </label>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAdFormOpen(false);
                      resetAdForm();
                    }}
                    className="min-h-[38px] px-4 rounded-lg border border-neutral-800 text-xs text-neutral-300 hover:bg-neutral-900"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingAd}
                    className="min-h-[38px] inline-flex items-center gap-2 px-5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
                  >
                    {savingAd && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{editingAd ? 'Save Changes' : 'Create Banner Ad'}</span>
                  </button>
                </div>
              </form>
            )}

            {bannerAds.length === 0 ? (
              <p className="text-xs text-neutral-500 text-center py-10">No banner ads yet.</p>
            ) : (
              <div className="space-y-3">
                {bannerAds.map((ad) => {
                  const m = adMetrics[ad.id] || { impressions: 0, clicks: 0 };
                  const live = isAdCurrentlyActive(ad);
                  const ctr = m.impressions > 0 ? ((m.clicks / m.impressions) * 100).toFixed(1) : '0.0';
                  return (
                    <div
                      key={ad.id}
                      className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-sm font-semibold text-white flex items-center gap-2 flex-wrap">
                            <span>{ad.title}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                                live
                                  ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                                  : 'bg-neutral-900 border border-neutral-700 text-neutral-400'
                              }`}
                            >
                              {live ? 'Live' : ad.active ? 'Scheduled/Ended' : 'Paused'}
                            </span>
                          </div>
                          {ad.description && (
                            <p className="text-xs text-neutral-400">{ad.description}</p>
                          )}
                          <div className="text-[11px] text-neutral-500 flex items-center gap-2 flex-wrap">
                            <span>
                              Start: {ad.startDate ? new Date(ad.startDate).toLocaleDateString() : 'Immediate'}
                            </span>
                            <span>
                              · End: {ad.endDate ? new Date(ad.endDate).toLocaleDateString() : 'No end'}
                            </span>
                            {ad.linkUrl && (
                              <a
                                href={ad.linkUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                              >
                                Link <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center bg-black border border-neutral-900 rounded-lg p-2.5 text-xs">
                        <div>
                          <div className="text-[10px] text-neutral-500 uppercase">Impressions</div>
                          <div className="font-semibold text-white tabular-nums">{m.impressions || 0}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-neutral-500 uppercase">Clicks</div>
                          <div className="font-semibold text-white tabular-nums">{m.clicks || 0}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-neutral-500 uppercase">CTR</div>
                          <div className="font-semibold text-white tabular-nums">{ctr}%</div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await toggleBannerAdActive(ad, !ad.active);
                              showNotice(ad.active ? 'Ad paused.' : 'Ad activated.');
                            } catch (err) {
                              showNotice(
                                err instanceof Error ? err.message : 'Unable to toggle ad.',
                                'err',
                              );
                            }
                          }}
                          className="min-h-[34px] px-3 rounded-lg border border-neutral-800 text-xs text-neutral-200 hover:bg-neutral-900"
                        >
                          {ad.active ? 'Pause' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditAd(ad)}
                          className="min-h-[34px] inline-flex items-center gap-1 px-3 rounded-lg border border-neutral-800 text-xs text-neutral-200 hover:bg-neutral-900"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        {confirmDeleteAdId === ad.id ? (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await deleteBannerAd(ad);
                                  setConfirmDeleteAdId(null);
                                  showNotice('Banner ad deleted.');
                                } catch (err) {
                                  showNotice(
                                    err instanceof Error ? err.message : 'Delete failed.',
                                    'err',
                                  );
                                }
                              }}
                              className="min-h-[34px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAdId(null)}
                              className="min-h-[34px] px-3 rounded-lg border border-neutral-800 text-xs text-neutral-400"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAdId(ad.id)}
                            className="min-h-[34px] inline-flex items-center gap-1 px-3 rounded-lg border border-rose-500/40 text-xs text-rose-300 hover:bg-rose-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* REPORTS */}
        {tab === 'reports' && (
          <div className="space-y-4">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(['open', 'all', 'resolved', 'dismissed'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setReportFilter(f)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize ${
                    reportFilter === f
                      ? 'bg-white text-black font-semibold'
                      : 'border border-neutral-800 text-neutral-400 hover:text-white'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            {filteredReports.length === 0 ? (
              <p className="text-xs text-neutral-500 text-center py-10">No reports in this view.</p>
            ) : (
              <div className="space-y-3">
                {filteredReports.map((rep) => {
                  const targetUser = rep.targetType === 'user' ? userByUid[rep.targetId] : null;
                  const targetIsSuper =
                    targetUser &&
                    ((targetUser.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
                      Boolean(badges[targetUser.uid]?.isSuperAdmin));
                  return (
                    <div
                      key={rep.id}
                      className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-sm font-semibold text-white">
                            {rep.targetType === 'user' ? 'User' : 'Post'}:{' '}
                            {rep.targetLabel || rep.targetId}
                          </div>
                          <div className="text-xs text-neutral-400">Reason: {rep.reason}</div>
                          <div className="text-[11px] text-neutral-500">
                            {formatDateTime(rep.createdAt)}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                            rep.status === 'open'
                              ? 'bg-amber-950/60 border border-amber-500/40 text-amber-300'
                              : rep.status === 'resolved'
                                ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                                : 'bg-neutral-900 border border-neutral-700 text-neutral-400'
                          }`}
                        >
                          {rep.status}
                        </span>
                      </div>

                      {rep.details && (
                        <p className="text-xs text-neutral-300 bg-black border border-neutral-900 rounded-lg p-3 whitespace-pre-wrap break-words">
                          {rep.details}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {rep.targetType === 'user' && onOpenProfile && (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(rep.targetId)}
                            className="min-h-[34px] px-3 rounded-lg border border-neutral-800 text-xs text-neutral-200 hover:bg-neutral-900"
                          >
                            View Profile
                          </button>
                        )}
                        {rep.status === 'open' && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await resolveReport(rep, 'resolved');
                                  showNotice('Report marked as resolved.');
                                } catch (err) {
                                  showNotice(
                                    err instanceof Error ? err.message : 'Unable to update report.',
                                    'err',
                                  );
                                }
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1 px-3 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Resolve
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await resolveReport(rep, 'dismissed');
                                  showNotice('Report dismissed.');
                                } catch (err) {
                                  showNotice(
                                    err instanceof Error ? err.message : 'Unable to update report.',
                                    'err',
                                  );
                                }
                              }}
                              className="min-h-[34px] px-3 rounded-lg border border-neutral-800 text-xs text-neutral-300 hover:bg-neutral-900"
                            >
                              Dismiss
                            </button>
                            {rep.targetType === 'user' && targetUser && !targetIsSuper && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSuspendTarget(targetUser);
                                  setSuspendReason(rep.reason);
                                }}
                                className="min-h-[34px] px-3 rounded-lg border border-rose-500/40 text-xs text-rose-300 hover:bg-rose-950/30"
                              >
                                Suspend User
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ADMIN SETTINGS */}
        {tab === 'settings' && (
          <div className="space-y-5">
            <form
              onSubmit={(e) => void handleSaveConfig(e)}
              className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 sm:p-5 space-y-5"
            >
              <div className="space-y-3">
                <h2 className="text-sm font-semibold text-white">Premium Pricing (USD)</h2>
                <div className="grid grid-cols-3 gap-3">
                  <label className="space-y-1 text-xs text-neutral-400">
                    <span>Monthly</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={cfgMonthly}
                      onChange={(e) => setCfgMonthly(e.target.value)}
                      className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-neutral-400">
                    <span>6 Months</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={cfgSixMonths}
                      onChange={(e) => setCfgSixMonths(e.target.value)}
                      className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-neutral-400">
                    <span>Yearly</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={cfgYearly}
                      onChange={(e) => setCfgYearly(e.target.value)}
                      className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white"
                    />
                  </label>
                </div>
              </div>

              <label className="block space-y-1.5 text-xs text-neutral-400">
                <span className="text-sm font-semibold text-white block">
                  Premium Benefits (one per line)
                </span>
                <textarea
                  rows={5}
                  value={cfgBenefitsText}
                  onChange={(e) => setCfgBenefitsText(e.target.value)}
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-neutral-600"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-neutral-400">
                <span className="text-sm font-semibold text-white block">
                  Payment Instructions
                </span>
                <textarea
                  rows={3}
                  value={cfgPaymentText}
                  onChange={(e) => setCfgPaymentText(e.target.value)}
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-neutral-600"
                />
              </label>

              <div className="space-y-3 pt-2 border-t border-neutral-900">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white">Verification Badge Settings</h2>
                  <label className="inline-flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgVerEnabled}
                      onChange={(e) => setCfgVerEnabled(e.target.checked)}
                    />
                    <span>Applications open</span>
                  </label>
                </div>
                <label className="block space-y-1 text-xs text-neutral-400 max-w-xs">
                  <span>Fee (USD)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={cfgVerFee}
                    onChange={(e) => setCfgVerFee(e.target.value)}
                    className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white"
                  />
                </label>
                <label className="block space-y-1 text-xs text-neutral-400">
                  <span>Requirements</span>
                  <textarea
                    rows={2}
                    value={cfgVerReq}
                    onChange={(e) => setCfgVerReq(e.target.value)}
                    className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="block space-y-1 text-xs text-neutral-400">
                  <span>Policy / Disclosure Text</span>
                  <textarea
                    rows={3}
                    value={cfgVerPolicy}
                    onChange={(e) => setCfgVerPolicy(e.target.value)}
                    className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white"
                  />
                </label>
              </div>

              <div className="space-y-3 pt-2 border-t border-neutral-900">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white">Platform Announcement</h2>
                  <label className="inline-flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgAnnEnabled}
                      onChange={(e) => setCfgAnnEnabled(e.target.checked)}
                    />
                    <span>Show on Home feed</span>
                  </label>
                </div>
                <input
                  type="text"
                  value={cfgAnnTitle}
                  onChange={(e) => setCfgAnnTitle(e.target.value.slice(0, 120))}
                  placeholder="Announcement title"
                  className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white"
                />
                <textarea
                  rows={2}
                  value={cfgAnnBody}
                  onChange={(e) => setCfgAnnBody(e.target.value.slice(0, 600))}
                  placeholder="Announcement message"
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white"
                />
              </div>

              <button
                type="submit"
                disabled={savingCfg}
                className="min-h-[42px] inline-flex items-center gap-2 px-5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
              >
                {savingCfg && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Admin Settings</span>
              </button>
            </form>

            {/* Music API Settings Section */}
            <div className="border border-neutral-900 bg-neutral-950 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setMusicExpanded((v) => !v)}
                className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-neutral-900/60"
              >
                <div className="flex items-center gap-2.5">
                  <Music2 className="w-4 h-4 text-neutral-300" />
                  <div>
                    <div className="text-sm font-semibold text-white">Music API Settings</div>
                    <div className="text-xs text-neutral-500">
                      Configure legal music provider credentials on the server
                    </div>
                  </div>
                </div>
                <span className="text-xs text-neutral-400">
                  {musicExpanded ? 'Hide' : 'Open'}
                </span>
              </button>
              {musicExpanded && (
                <div className="p-4 border-t border-neutral-900">
                  <MusicApiSettingsPanel />
                </div>
              )}
            </div>
          </div>
        )}

        {/* ACTIVITY LOG */}
        {tab === 'logs' && (
          <div className="space-y-3">
            {logs.length === 0 ? (
              <p className="text-xs text-neutral-500 text-center py-10">No admin actions recorded yet.</p>
            ) : (
              <div className="border border-neutral-900 bg-neutral-950 rounded-xl divide-y divide-neutral-900">
                {logs.map((entry) => (
                  <div key={entry.id} className="p-3.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-white uppercase tracking-wider">
                        {entry.action.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-neutral-500 tabular-nums">
                        {formatDateTime(entry.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-300">{entry.details}</p>
                    <p className="text-[10px] text-neutral-500">By {entry.actorEmail}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Screenshot Modal */}
      {screenshotModal && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setScreenshotModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-950 p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white truncate">{screenshotModal.title}</h3>
              <button
                type="button"
                onClick={() => setScreenshotModal(null)}
                className="p-1 text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {screenshotModal.loading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-400">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading screenshot…
              </div>
            ) : screenshotModal.url ? (
              <img
                src={screenshotModal.url}
                alt="Payment screenshot"
                className="w-full max-h-[70vh] object-contain rounded-xl border border-neutral-800 bg-black"
              />
            ) : (
              <p className="py-10 text-center text-xs text-neutral-500">
                No screenshot file could be loaded.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Suspend User Modal */}
      {suspendTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSuspendTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-950 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-white">
              Suspend @{suspendTarget.username || suspendTarget.uid}?
            </h3>
            <label className="block space-y-1 text-xs text-neutral-400">
              <span>Reason (shown to user)</span>
              <textarea
                rows={3}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value.slice(0, 400))}
                placeholder="Violation of community guidelines…"
                className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="min-h-[38px] px-4 rounded-lg border border-neutral-800 text-xs text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === suspendTarget.uid}
                onClick={async () => {
                  const target = suspendTarget;
                  setBusyId(target.uid);
                  try {
                    await setUserSuspension({
                      uid: target.uid,
                      username: target.username || target.uid,
                      suspended: true,
                      reason: suspendReason,
                    });
                    setSuspendTarget(null);
                    showNotice(`Suspended @${target.username}.`);
                  } catch (err) {
                    showNotice(err instanceof Error ? err.message : 'Unable to suspend.', 'err');
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="min-h-[38px] px-4 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 disabled:opacity-50"
              >
                Suspend Account
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Approve Premium Modal */}
      {approveModal && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setApproveModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-950 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-white">
              Approve @{approveModal.app.username} ({PLAN_META[approveModal.app.plan].name})
            </h3>
            <label className="block space-y-1 text-xs text-neutral-400">
              <span>Membership Expiry Date</span>
              <input
                type="date"
                value={approveModal.expiryDate}
                onChange={(e) =>
                  setApproveModal((curr) => (curr ? { ...curr, expiryDate: e.target.value } : null))
                }
                className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveModal(null)}
                className="min-h-[38px] px-4 rounded-lg border border-neutral-800 text-xs text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === approveModal.app.id}
                onClick={async () => {
                  const { app, expiryDate } = approveModal;
                  setBusyId(app.id);
                  try {
                    const expTs = parseDateInput(expiryDate, true);
                    await approvePremiumApplication(app, expTs || undefined);
                    setApproveModal(null);
                    showNotice(`Approved Premium for @${app.username}.`);
                  } catch (err) {
                    showNotice(err instanceof Error ? err.message : 'Approval failed.', 'err');
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="min-h-[38px] px-4 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
              >
                Confirm Approve
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModal && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setRejectModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-950 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-white">
              Reject {rejectModal.kind === 'premium' ? 'Premium' : 'Verification'} for @
              {rejectModal.app.username}
            </h3>
            <label className="block space-y-1 text-xs text-neutral-400">
              <span>Rejection reason (sent to user)</span>
              <textarea
                rows={3}
                value={rejectModal.reason}
                onChange={(e) =>
                  setRejectModal((curr) => (curr ? { ...curr, reason: e.target.value.slice(0, 400) } : null))
                }
                placeholder="Payment reference could not be matched…"
                className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="min-h-[38px] px-4 rounded-lg border border-neutral-800 text-xs text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === rejectModal.app.id}
                onClick={async () => {
                  const { kind, app, reason } = rejectModal;
                  setBusyId(app.id);
                  try {
                    if (kind === 'premium') {
                      await rejectPremiumApplication(app as PremiumApplicationRecord, reason);
                    } else {
                      await rejectVerificationApplication(
                        app as VerificationApplicationRecord,
                        reason,
                      );
                    }
                    setRejectModal(null);
                    showNotice(`Rejected application for @${app.username}.`);
                  } catch (err) {
                    showNotice(err instanceof Error ? err.message : 'Rejection failed.', 'err');
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="min-h-[38px] px-4 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 disabled:opacity-50"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Membership Expiry Modal */}
      {expiryModal && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setExpiryModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-950 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-white">
              Edit Expiry — @{expiryModal.username}
            </h3>
            <label className="block space-y-1 text-xs text-neutral-400">
              <span>New Expiry Date</span>
              <input
                type="date"
                value={expiryModal.expiryDate}
                onChange={(e) =>
                  setExpiryModal((curr) => (curr ? { ...curr, expiryDate: e.target.value } : null))
                }
                className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExpiryModal(null)}
                className="min-h-[38px] px-4 rounded-lg border border-neutral-800 text-xs text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === expiryModal.uid}
                onClick={async () => {
                  const { uid, username, expiryDate } = expiryModal;
                  const expTs = parseDateInput(expiryDate, true);
                  if (!expTs) {
                    showNotice('Pick a valid date.', 'err');
                    return;
                  }
                  setBusyId(uid);
                  try {
                    await updateUserMembershipExpiry(uid, username, expTs);
                    setExpiryModal(null);
                    showNotice(`Updated expiry for @${username}.`);
                  } catch (err) {
                    showNotice(err instanceof Error ? err.message : 'Update failed.', 'err');
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="min-h-[38px] px-4 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
              >
                Save Expiry
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
