import {
  equalTo,
  get,
  onValue,
  orderByChild,
  query,
  ref,
  runTransaction,
  set,
  update,
  type Database,
} from 'firebase/database';
import {
  DEFAULT_PLATFORM_CONFIG,
  PLAN_META,
  SUPER_ADMIN_EMAIL,
  getPlanPrice,
  sanitizeSafeHttpUrl,
  sanitizeSafeHttpsUrl,
} from './adminConfig.ts';
import { getCurrentUserIdToken } from './firebaseAuth.ts';
import { getSharedRtdb } from './firebaseRtdb.ts';
import { base64ChunksToBlob, blobToBase64Chunks, compressPhotoForRelay } from './mediaCrypto.ts';
import type {
  AdminLogRecord,
  BannerAdMetrics,
  BannerAdRecord,
  MembershipRecord,
  PlatformBadgeRecord,
  PlatformConfigRecord,
  PremiumApplicationRecord,
  PremiumPlanId,
  PresenceRecord,
  ProfileThemeId,
  RealtimeUserProfile,
  ReportRecord,
  UserNotificationRecord,
  UserSuspensionRecord,
  VerificationApplicationRecord,
} from './types.ts';
import { generateId } from './utils.ts';

function getRtdb(): Database | null {
  return getSharedRtdb();
}

// ---------- Server-Verified Super Admin Check ----------
export async function fetchServerSuperAdminStatus(): Promise<{
  isSuperAdmin: boolean;
  emailVerified: boolean;
  role: 'SUPER_ADMIN' | 'USER';
}> {
  const token = await getCurrentUserIdToken();
  if (!token) {
    return { isSuperAdmin: false, emailVerified: false, role: 'USER' };
  }
  try {
    const resp = await fetch('/api/admin/me', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!resp.ok) {
      return { isSuperAdmin: false, emailVerified: false, role: 'USER' };
    }
    const data = (await resp.json()) as {
      isSuperAdmin?: boolean;
      emailVerified?: boolean;
      role?: string;
    };
    return {
      isSuperAdmin: Boolean(data.isSuperAdmin),
      emailVerified: Boolean(data.emailVerified),
      role: data.isSuperAdmin ? 'SUPER_ADMIN' : 'USER',
    };
  } catch {
    return { isSuperAdmin: false, emailVerified: false, role: 'USER' };
  }
}

export async function claimSuperAdminRoleRecord(uid: string, email: string): Promise<void> {
  const db = getRtdb();
  if (!db || email.trim().toLowerCase() !== SUPER_ADMIN_EMAIL) return;
  try {
    const now = Date.now();
    await set(ref(db, 'superAdminRole'), {
      uid,
      email: SUPER_ADMIN_EMAIL,
      updatedAt: now,
    });
    const badgeSnap = await get(ref(db, `platformBadges/${uid}`));
    const existing = badgeSnap.val() as PlatformBadgeRecord | null;
    if (!existing?.isSuperAdmin) {
      await update(ref(db, `platformBadges/${uid}`), {
        uid,
        isSuperAdmin: true,
        updatedAt: now,
      });
    }
  } catch {
    // Silent if rules aren't deployed yet
  }
}

// ---------- Presence (Real Currently Active Users) ----------
export function startRealtimePresence(uid: string): () => void {
  const db = getRtdb();
  if (!db || !uid) return () => {};
  const pRef = ref(db, `presence/${uid}`);
  const beat = () => {
    void set(pRef, { online: true, lastActiveAt: Date.now() }).catch(() => {});
  };
  beat();
  const interval = window.setInterval(beat, 60_000);
  const onVis = () => {
    if (document.visibilityState === 'visible') beat();
  };
  document.addEventListener('visibilitychange', onVis);
  return () => {
    window.clearInterval(interval);
    document.removeEventListener('visibilitychange', onVis);
    void set(pRef, { online: false, lastActiveAt: Date.now() }).catch(() => {});
  };
}

export function subscribeAllPresence(
  onUpdate: (map: Record<string, PresenceRecord>) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate({});
    return () => {};
  }
  return onValue(
    ref(db, 'presence'),
    (snap) => {
      onUpdate((snap.val() as Record<string, PresenceRecord>) || {});
    },
    () => onUpdate({}),
  );
}

// ---------- Platform Badges & Themes ----------
export function subscribeAllPlatformBadges(
  onUpdate: (map: Record<string, PlatformBadgeRecord>) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate({});
    return () => {};
  }
  return onValue(
    ref(db, 'platformBadges'),
    (snap) => {
      onUpdate((snap.val() as Record<string, PlatformBadgeRecord>) || {});
    },
    () => onUpdate({}),
  );
}

export function subscribeOwnSuspension(
  uid: string,
  onUpdate: (status: UserSuspensionRecord | null) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate(null);
    return () => {};
  }
  return onValue(
    ref(db, `userStatuses/${uid}`),
    (snap) => {
      onUpdate((snap.val() as UserSuspensionRecord) || null);
    },
    () => onUpdate(null),
  );
}

export async function updateUserProfileTheme(uid: string, theme: ProfileThemeId): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  await update(ref(db, `users/${uid}`), {
    profileTheme: theme,
    updatedAt: Date.now(),
  });
}

// ---------- Platform Config (Pricing, Benefits, Verification, Announcement) ----------
function normalizePlatformConfig(raw: unknown): PlatformConfigRecord {
  if (!raw || typeof raw !== 'object') return DEFAULT_PLATFORM_CONFIG;
  const obj = raw as Partial<PlatformConfigRecord>;
  return {
    pricing: {
      monthly:
        typeof obj.pricing?.monthly === 'number' && Number.isFinite(obj.pricing.monthly)
          ? obj.pricing.monthly
          : DEFAULT_PLATFORM_CONFIG.pricing.monthly,
      sixMonths:
        typeof obj.pricing?.sixMonths === 'number' && Number.isFinite(obj.pricing.sixMonths)
          ? obj.pricing.sixMonths
          : DEFAULT_PLATFORM_CONFIG.pricing.sixMonths,
      yearly:
        typeof obj.pricing?.yearly === 'number' && Number.isFinite(obj.pricing.yearly)
          ? obj.pricing.yearly
          : DEFAULT_PLATFORM_CONFIG.pricing.yearly,
    },
    benefits: Array.isArray(obj.benefits)
      ? obj.benefits.filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
      : DEFAULT_PLATFORM_CONFIG.benefits,
    paymentMethodsText:
      typeof obj.paymentMethodsText === 'string' && obj.paymentMethodsText.trim()
        ? obj.paymentMethodsText
        : DEFAULT_PLATFORM_CONFIG.paymentMethodsText,
    verificationSettings: {
      enabled:
        typeof obj.verificationSettings?.enabled === 'boolean'
          ? obj.verificationSettings.enabled
          : true,
      feeUsd:
        typeof obj.verificationSettings?.feeUsd === 'number' &&
        Number.isFinite(obj.verificationSettings.feeUsd)
          ? obj.verificationSettings.feeUsd
          : DEFAULT_PLATFORM_CONFIG.verificationSettings.feeUsd,
      requirements:
        typeof obj.verificationSettings?.requirements === 'string'
          ? obj.verificationSettings.requirements
          : DEFAULT_PLATFORM_CONFIG.verificationSettings.requirements,
      policyText:
        typeof obj.verificationSettings?.policyText === 'string' &&
        obj.verificationSettings.policyText.trim()
          ? obj.verificationSettings.policyText
          : DEFAULT_PLATFORM_CONFIG.verificationSettings.policyText,
    },
    announcement: {
      enabled: Boolean(obj.announcement?.enabled),
      title: typeof obj.announcement?.title === 'string' ? obj.announcement.title : '',
      body: typeof obj.announcement?.body === 'string' ? obj.announcement.body : '',
      updatedAt:
        typeof obj.announcement?.updatedAt === 'number' ? obj.announcement.updatedAt : 0,
    },
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : 0,
  };
}

export function subscribePlatformConfig(
  onUpdate: (config: PlatformConfigRecord) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate(DEFAULT_PLATFORM_CONFIG);
    return () => {};
  }
  return onValue(
    ref(db, 'platformConfig'),
    (snap) => {
      onUpdate(normalizePlatformConfig(snap.val()));
    },
    () => onUpdate(DEFAULT_PLATFORM_CONFIG),
  );
}

export async function savePlatformConfig(
  config: Omit<PlatformConfigRecord, 'updatedAt'>,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  const payload: PlatformConfigRecord = {
    ...config,
    pricing: {
      monthly: Math.max(0, Number(config.pricing.monthly) || 0),
      sixMonths: Math.max(0, Number(config.pricing.sixMonths) || 0),
      yearly: Math.max(0, Number(config.pricing.yearly) || 0),
    },
    benefits: config.benefits.map((b) => b.trim()).filter(Boolean).slice(0, 20),
    announcement: {
      ...config.announcement,
      title: config.announcement.title.trim().slice(0, 120),
      body: config.announcement.body.trim().slice(0, 600),
      updatedAt: now,
    },
    updatedAt: now,
  };
  await set(ref(db, 'platformConfig'), payload);
  await logAdminAction('config_updated', 'Updated platform pricing, benefits, verification, or announcement.');
}

// ---------- Admin Activity Logs ----------
export async function logAdminAction(
  action: string,
  details: string,
  target?: { id?: string; label?: string },
): Promise<void> {
  const db = getRtdb();
  if (!db) return;
  try {
    const id = generateId('log');
    const record: AdminLogRecord = {
      id,
      action: action.slice(0, 80),
      details: details.slice(0, 600),
      actorEmail: SUPER_ADMIN_EMAIL,
      createdAt: Date.now(),
    };
    if (target?.id) record.targetId = target.id.slice(0, 120);
    if (target?.label) record.targetLabel = target.label.slice(0, 120);
    await set(ref(db, `adminLogs/${id}`), record);
  } catch {
    // Non-blocking audit write
  }
}

export function subscribeAdminLogs(onUpdate: (logs: AdminLogRecord[]) => void): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, 'adminLogs'),
    (snap) => {
      const val = snap.val() as Record<string, AdminLogRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list.slice(0, 150));
    },
    () => onUpdate([]),
  );
}

// ---------- Notifications ----------
export async function sendUserNotification(params: {
  uid: string;
  type: string;
  title: string;
  message: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db || !params.uid) return;
  const id = generateId('notif');
  const record: UserNotificationRecord = {
    id,
    type: params.type,
    title: params.title.slice(0, 120),
    message: params.message.slice(0, 600),
    read: false,
    createdAt: Date.now(),
  };
  await set(ref(db, `notifications/${params.uid}/${id}`), record);
}

export function subscribeOwnNotifications(
  uid: string,
  onUpdate: (items: UserNotificationRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, `notifications/${uid}`),
    (snap) => {
      const val = snap.val() as Record<string, UserNotificationRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export async function markNotificationRead(uid: string, notifId: string): Promise<void> {
  const db = getRtdb();
  if (!db || !uid || !notifId) return;
  await update(ref(db, `notifications/${uid}/${notifId}`), { read: true });
}

// ---------- Chunked Image Helper (Screenshots & Banner Ads) ----------
async function uploadImageChunks(basePath: string, file: File): Promise<string> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const compressed = await compressPhotoForRelay(file);
  const encoded = await blobToBase64Chunks(compressed);
  for (let i = 0; i < encoded.chunks.length; i += 1) {
    await update(ref(db, `${basePath}/chunks`), {
      [String(i)]: encoded.chunks[i],
    });
  }
  await update(ref(db, basePath), {
    mimeType: encoded.mimeType,
    chunkCount: encoded.chunks.length,
    updatedAt: Date.now(),
  });
  return encoded.mimeType;
}

export async function downloadChunkedImageBlob(basePath: string): Promise<Blob | null> {
  const db = getRtdb();
  if (!db) return null;
  try {
    const snap = await get(ref(db, basePath));
    if (!snap.exists()) return null;
    const val = snap.val() as {
      mimeType?: string;
      chunkCount?: number;
      chunks?: Record<string, string> | string[];
    };
    const count = Number(val.chunkCount || 0);
    if (!count || !val.chunks) return null;
    const ordered: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const piece = Array.isArray(val.chunks) ? val.chunks[i] : val.chunks[String(i)];
      if (typeof piece !== 'string' || !piece) return null;
      ordered.push(piece);
    }
    return base64ChunksToBlob(ordered, val.mimeType || 'image/webp');
  } catch {
    return null;
  }
}

// ---------- Banner Advertisements ----------
export function subscribeBannerAds(onUpdate: (ads: BannerAdRecord[]) => void): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, 'bannerAds'),
    (snap) => {
      const val = snap.val() as Record<string, BannerAdRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export function subscribeBannerAdMetrics(
  onUpdate: (metrics: Record<string, BannerAdMetrics>) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate({});
    return () => {};
  }
  return onValue(
    ref(db, 'bannerAdMetrics'),
    (snap) => {
      onUpdate((snap.val() as Record<string, BannerAdMetrics>) || {});
    },
    () => onUpdate({}),
  );
}

export async function saveBannerAd(params: {
  id?: string;
  title: string;
  description: string;
  imageUrl?: string;
  imageFile?: File | null;
  existingHasImage?: boolean;
  linkUrl?: string;
  startDate: number;
  endDate: number;
  active: boolean;
  createdAt?: number;
}): Promise<BannerAdRecord> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  const id = params.id || generateId('ad');
  let hasImage = Boolean(params.existingHasImage);
  if (params.imageFile) {
    await uploadImageChunks(`bannerAdMedia/${id}`, params.imageFile);
    hasImage = true;
  }
  const safeImage = sanitizeSafeHttpsUrl(params.imageUrl);
  const safeLink = sanitizeSafeHttpUrl(params.linkUrl);
  const record: BannerAdRecord = {
    id,
    title: params.title.trim().slice(0, 120),
    description: params.description.trim().slice(0, 500),
    imageUrl: safeImage,
    hasImage,
    linkUrl: safeLink,
    startDate: params.startDate || 0,
    endDate: params.endDate || 0,
    active: Boolean(params.active),
    createdAt: params.createdAt || now,
    updatedAt: now,
  };
  await set(ref(db, `bannerAds/${id}`), record);
  await logAdminAction(
    params.id ? 'ad_updated' : 'ad_created',
    `${params.id ? 'Updated' : 'Created'} banner ad "${record.title}".`,
    { id, label: record.title },
  );
  return record;
}

export async function toggleBannerAdActive(ad: BannerAdRecord, active: boolean): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  await update(ref(db, `bannerAds/${ad.id}`), { active, updatedAt: Date.now() });
  await logAdminAction(
    active ? 'ad_activated' : 'ad_deactivated',
    `${active ? 'Activated' : 'Deactivated'} banner ad "${ad.title}".`,
    { id: ad.id, label: ad.title },
  );
}

export async function deleteBannerAd(ad: BannerAdRecord): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  await update(ref(db), {
    [`bannerAds/${ad.id}`]: null,
    [`bannerAdMedia/${ad.id}`]: null,
  });
  await logAdminAction('ad_deleted', `Deleted banner ad "${ad.title}".`, {
    id: ad.id,
    label: ad.title,
  });
}

export async function recordAdImpression(adId: string): Promise<void> {
  const db = getRtdb();
  if (!db || !adId) return;
  try {
    await runTransaction(ref(db, `bannerAdMetrics/${adId}/impressions`), (curr) =>
      typeof curr === 'number' && Number.isFinite(curr) ? curr + 1 : 1,
    );
  } catch {
    // Non-blocking metric
  }
}

export async function recordAdClick(adId: string): Promise<void> {
  const db = getRtdb();
  if (!db || !adId) return;
  try {
    await runTransaction(ref(db, `bannerAdMetrics/${adId}/clicks`), (curr) =>
      typeof curr === 'number' && Number.isFinite(curr) ? curr + 1 : 1,
    );
  } catch {
    // Non-blocking metric
  }
}

// ---------- Premium Applications & Memberships ----------
export async function submitPremiumApplication(params: {
  userId: string;
  username: string;
  email: string;
  plan: PremiumPlanId;
  config: PlatformConfigRecord;
  paymentMethod: string;
  transactionId: string;
  screenshotFile?: File | null;
}): Promise<PremiumApplicationRecord> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const id = generateId('prem');
  const now = Date.now();
  let hasScreenshot = false;
  if (params.screenshotFile) {
    await uploadImageChunks(`premiumAppScreenshots/${id}`, params.screenshotFile);
    hasScreenshot = true;
  }
  const meta = PLAN_META[params.plan];
  const record: PremiumApplicationRecord = {
    id,
    userId: params.userId,
    username: params.username.trim().slice(0, 40),
    email: params.email.trim().slice(0, 160),
    plan: params.plan,
    amountUsd: getPlanPrice(params.config, params.plan),
    durationDays: meta.durationDays,
    paymentMethod: params.paymentMethod.trim().slice(0, 80),
    transactionId: params.transactionId.trim().slice(0, 140),
    hasScreenshot,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  await set(ref(db, `premiumApplications/${id}`), record);
  return record;
}

export function subscribeOwnPremiumApplications(
  uid: string,
  onUpdate: (apps: PremiumApplicationRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate([]);
    return () => {};
  }
  const q = query(ref(db, 'premiumApplications'), orderByChild('userId'), equalTo(uid));
  return onValue(
    q,
    (snap) => {
      const val = snap.val() as Record<string, PremiumApplicationRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export function subscribeAllPremiumApplications(
  onUpdate: (apps: PremiumApplicationRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, 'premiumApplications'),
    (snap) => {
      const val = snap.val() as Record<string, PremiumApplicationRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export async function approvePremiumApplication(
  app: PremiumApplicationRecord,
  expiresAtOverride?: number,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  const expiresAt =
    expiresAtOverride && expiresAtOverride > now
      ? expiresAtOverride
      : now + app.durationDays * 24 * 60 * 60 * 1000;

  await update(ref(db), {
    [`premiumApplications/${app.id}/status`]: 'approved',
    [`premiumApplications/${app.id}/reviewedAt`]: now,
    [`premiumApplications/${app.id}/updatedAt`]: now,
    [`memberships/${app.userId}`]: {
      uid: app.userId,
      plan: app.plan,
      amountUsd: app.amountUsd,
      status: 'active',
      startedAt: now,
      expiresAt,
      updatedAt: now,
    } satisfies MembershipRecord,
    [`platformBadges/${app.userId}/uid`]: app.userId,
    [`platformBadges/${app.userId}/premium`]: true,
    [`platformBadges/${app.userId}/premiumPlan`]: app.plan,
    [`platformBadges/${app.userId}/premiumExpiresAt`]: expiresAt,
    [`platformBadges/${app.userId}/updatedAt`]: now,
  });

  await sendUserNotification({
    uid: app.userId,
    type: 'premium_approved',
    title: 'Premium Membership Approved',
    message: `Your ${PLAN_META[app.plan].name} Premium application was approved! Active until ${new Date(expiresAt).toLocaleDateString()}.`,
  });
  await logAdminAction(
    'premium_approved',
    `Approved ${PLAN_META[app.plan].name} Premium ($${app.amountUsd}) for @${app.username}.`,
    { id: app.userId, label: `@${app.username}` },
  );
}

export async function rejectPremiumApplication(
  app: PremiumApplicationRecord,
  reason: string,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  const cleanReason = reason.trim().slice(0, 400) || 'Payment reference could not be verified.';
  await update(ref(db, `premiumApplications/${app.id}`), {
    status: 'rejected',
    rejectReason: cleanReason,
    reviewedAt: now,
    updatedAt: now,
  });
  await sendUserNotification({
    uid: app.userId,
    type: 'premium_rejected',
    title: 'Premium Application Rejected',
    message: `Your ${PLAN_META[app.plan].name} application was rejected. Reason: ${cleanReason}`,
  });
  await logAdminAction(
    'premium_rejected',
    `Rejected Premium application for @${app.username}: ${cleanReason}`,
    { id: app.userId, label: `@${app.username}` },
  );
}

export async function revokeUserMembership(uid: string, username: string): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  await update(ref(db), {
    [`memberships/${uid}/status`]: 'revoked',
    [`memberships/${uid}/updatedAt`]: now,
    [`platformBadges/${uid}/uid`]: uid,
    [`platformBadges/${uid}/premium`]: false,
    [`platformBadges/${uid}/premiumPlan`]: '',
    [`platformBadges/${uid}/premiumExpiresAt`]: now,
    [`platformBadges/${uid}/updatedAt`]: now,
  });
  await sendUserNotification({
    uid,
    type: 'premium_revoked',
    title: 'Premium Membership Ended',
    message: 'Your Premium membership has been revoked by the Super Admin.',
  });
  await logAdminAction('premium_revoked', `Revoked Premium membership for @${username}.`, {
    id: uid,
    label: `@${username}`,
  });
}

export async function updateUserMembershipExpiry(
  uid: string,
  username: string,
  expiresAt: number,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  const isActive = expiresAt > now;
  await update(ref(db), {
    [`memberships/${uid}/expiresAt`]: expiresAt,
    [`memberships/${uid}/status`]: isActive ? 'active' : 'expired',
    [`memberships/${uid}/updatedAt`]: now,
    [`platformBadges/${uid}/uid`]: uid,
    [`platformBadges/${uid}/premium`]: isActive,
    [`platformBadges/${uid}/premiumExpiresAt`]: expiresAt,
    [`platformBadges/${uid}/updatedAt`]: now,
  });
  await logAdminAction(
    'premium_expiry_updated',
    `Updated Premium expiry for @${username} to ${new Date(expiresAt).toLocaleDateString()}.`,
    { id: uid, label: `@${username}` },
  );
}

export function subscribeAllMemberships(
  onUpdate: (map: Record<string, MembershipRecord>) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate({});
    return () => {};
  }
  return onValue(
    ref(db, 'memberships'),
    (snap) => {
      onUpdate((snap.val() as Record<string, MembershipRecord>) || {});
    },
    () => onUpdate({}),
  );
}

export function subscribeOwnMembership(
  uid: string,
  onUpdate: (rec: MembershipRecord | null) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate(null);
    return () => {};
  }
  return onValue(
    ref(db, `memberships/${uid}`),
    (snap) => {
      onUpdate((snap.val() as MembershipRecord) || null);
    },
    () => onUpdate(null),
  );
}

// ---------- Verification Badge Applications ----------
export async function submitVerificationApplication(params: {
  userId: string;
  username: string;
  email: string;
  paymentMethod: string;
  transactionId: string;
  note?: string;
  screenshotFile?: File | null;
}): Promise<VerificationApplicationRecord> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const id = generateId('ver');
  const now = Date.now();
  let hasScreenshot = false;
  if (params.screenshotFile) {
    await uploadImageChunks(`verificationAppScreenshots/${id}`, params.screenshotFile);
    hasScreenshot = true;
  }
  const record: VerificationApplicationRecord = {
    id,
    userId: params.userId,
    username: params.username.trim().slice(0, 40),
    email: params.email.trim().slice(0, 160),
    paymentMethod: params.paymentMethod.trim().slice(0, 80),
    transactionId: params.transactionId.trim().slice(0, 140),
    note: (params.note || '').trim().slice(0, 500),
    hasScreenshot,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  await set(ref(db, `verificationApplications/${id}`), record);
  return record;
}

export function subscribeOwnVerificationApplications(
  uid: string,
  onUpdate: (apps: VerificationApplicationRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate([]);
    return () => {};
  }
  const q = query(ref(db, 'verificationApplications'), orderByChild('userId'), equalTo(uid));
  return onValue(
    q,
    (snap) => {
      const val = snap.val() as Record<string, VerificationApplicationRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export function subscribeAllVerificationApplications(
  onUpdate: (apps: VerificationApplicationRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, 'verificationApplications'),
    (snap) => {
      const val = snap.val() as Record<string, VerificationApplicationRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export async function approveVerificationApplication(
  app: VerificationApplicationRecord,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  await update(ref(db), {
    [`verificationApplications/${app.id}/status`]: 'approved',
    [`verificationApplications/${app.id}/reviewedAt`]: now,
    [`verificationApplications/${app.id}/updatedAt`]: now,
    [`platformBadges/${app.userId}/uid`]: app.userId,
    [`platformBadges/${app.userId}/verified`]: true,
    [`platformBadges/${app.userId}/verifiedAt`]: now,
    [`platformBadges/${app.userId}/verifiedLabel`]: 'Platform Verified Membership',
    [`platformBadges/${app.userId}/updatedAt`]: now,
  });
  await sendUserNotification({
    uid: app.userId,
    type: 'verification_approved',
    title: 'Verification Badge Approved',
    message: 'Your blue platform verification badge is now active next to your name.',
  });
  await logAdminAction(
    'verification_approved',
    `Approved verification badge for @${app.username}.`,
    { id: app.userId, label: `@${app.username}` },
  );
}

export async function rejectVerificationApplication(
  app: VerificationApplicationRecord,
  reason: string,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  const cleanReason =
    reason.trim().slice(0, 400) || 'Verification requirements or payment reference were incomplete.';
  await update(ref(db, `verificationApplications/${app.id}`), {
    status: 'rejected',
    rejectReason: cleanReason,
    reviewedAt: now,
    updatedAt: now,
  });
  await sendUserNotification({
    uid: app.userId,
    type: 'verification_rejected',
    title: 'Verification Application Rejected',
    message: `Your verification badge application was rejected. Reason: ${cleanReason}`,
  });
  await logAdminAction(
    'verification_rejected',
    `Rejected verification application for @${app.username}: ${cleanReason}`,
    { id: app.userId, label: `@${app.username}` },
  );
}

export async function revokeVerificationBadge(uid: string, username: string): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  await update(ref(db, `platformBadges/${uid}`), {
    uid,
    verified: false,
    updatedAt: now,
  });
  await sendUserNotification({
    uid,
    type: 'verification_revoked',
    title: 'Verification Badge Removed',
    message: 'Your platform verification badge has been removed by the Super Admin.',
  });
  await logAdminAction('verification_revoked', `Revoked verification badge for @${username}.`, {
    id: uid,
    label: `@${username}`,
  });
}

// ---------- User Management & Suspension ----------
export function subscribeAllUsersForAdmin(
  onUpdate: (users: RealtimeUserProfile[]) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, 'users'),
    (snap) => {
      const val = snap.val() as Record<string, RealtimeUserProfile> | null;
      const list = val ? Object.values(val).filter((u) => u && u.uid) : [];
      list.sort((a, b) => (b.createdAt || b.updatedAt || 0) - (a.createdAt || a.updatedAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export function subscribeAllUserStatuses(
  onUpdate: (map: Record<string, UserSuspensionRecord>) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate({});
    return () => {};
  }
  return onValue(
    ref(db, 'userStatuses'),
    (snap) => {
      onUpdate((snap.val() as Record<string, UserSuspensionRecord>) || {});
    },
    () => onUpdate({}),
  );
}

export async function setUserSuspension(params: {
  uid: string;
  username: string;
  suspended: boolean;
  reason?: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  if (params.username.toLowerCase() === SUPER_ADMIN_EMAIL) {
    throw new Error('The Super Admin account cannot be suspended.');
  }
  const now = Date.now();
  const reason = (params.reason || '').trim().slice(0, 400);
  await update(ref(db), {
    [`userStatuses/${params.uid}`]: {
      suspended: params.suspended,
      reason: params.suspended ? reason : '',
      updatedAt: now,
    },
    [`platformBadges/${params.uid}/uid`]: params.uid,
    [`platformBadges/${params.uid}/suspended`]: params.suspended,
    [`platformBadges/${params.uid}/updatedAt`]: now,
  });
  await sendUserNotification({
    uid: params.uid,
    type: params.suspended ? 'account_suspended' : 'account_reactivated',
    title: params.suspended ? 'Account Suspended' : 'Account Reactivated',
    message: params.suspended
      ? `Your account has been suspended by the Super Admin.${reason ? ` Reason: ${reason}` : ''}`
      : 'Your account has been reactivated. Welcome back.',
  });
  await logAdminAction(
    params.suspended ? 'user_suspended' : 'user_reactivated',
    `${params.suspended ? 'Suspended' : 'Reactivated'} @${params.username}.${reason ? ` Reason: ${reason}` : ''}`,
    { id: params.uid, label: `@${params.username}` },
  );
}

// ---------- Reports ----------
export async function submitReport(params: {
  reporterUid: string;
  targetType: 'user' | 'post';
  targetId: string;
  targetLabel?: string;
  reason: string;
  details?: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const id = generateId('rep');
  const record: ReportRecord = {
    id,
    reporterUid: params.reporterUid,
    targetType: params.targetType,
    targetId: params.targetId.slice(0, 120),
    targetLabel: (params.targetLabel || '').slice(0, 120),
    reason: params.reason.trim().slice(0, 160),
    details: (params.details || '').trim().slice(0, 800),
    status: 'open',
    createdAt: Date.now(),
  };
  await set(ref(db, `reports/${id}`), record);
}

export function subscribeAllReports(onUpdate: (reports: ReportRecord[]) => void): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, 'reports'),
    (snap) => {
      const val = snap.val() as Record<string, ReportRecord> | null;
      const list = val ? Object.values(val).filter((x) => x && x.id) : [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export async function resolveReport(
  report: ReportRecord,
  status: 'resolved' | 'dismissed',
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  const now = Date.now();
  await update(ref(db, `reports/${report.id}`), { status, resolvedAt: now });
  await logAdminAction(
    `report_${status}`,
    `Marked report on ${report.targetType} (${report.targetLabel || report.targetId}) as ${status}.`,
    { id: report.targetId, label: report.targetLabel },
  );
}
