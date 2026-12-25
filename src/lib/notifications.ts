import { getCurrentUserIdToken } from './firebaseAuth.ts';
import {
  isRealtimeDbConfigured,
  removeRealtimePushSubscription,
  saveRealtimePushSubscription,
  writeRealtimeNotificationEvent,
} from './realtimeDb.ts';
import type { LocalSettings, NotificationSettingsRecord, PushSubscriptionRef } from './types.ts';

export interface PushServerConfig {
  configured: boolean;
  publicKey: string | null;
  firebaseAdminConfigured: boolean;
  missing: string[];
}

export interface EffectiveNotificationPrefs {
  pushEnabled: boolean;
  messageNotifications: boolean;
  callNotifications: boolean;
  soundEnabled: boolean;
}

const DEFAULT_PREFS: EffectiveNotificationPrefs = {
  pushEnabled: true,
  messageNotifications: true,
  callNotifications: true,
  soundEnabled: true,
};

const SUB_STORAGE_KEY = 'spiderman_push_sub_id_v1';
const seenLocalTags = new Set<string>();
const MAX_SEEN_LOCAL_TAGS = 200;

function rememberLocalTag(tag: string): boolean {
  if (!tag) return false;
  if (seenLocalTags.has(tag)) return true;
  seenLocalTags.add(tag);
  if (seenLocalTags.size > MAX_SEEN_LOCAL_TAGS) {
    const oldest = seenLocalTags.values().next().value;
    if (oldest) seenLocalTags.delete(oldest);
  }
  return false;
}

export function getNotificationPrefsFromSettings(
  settings: LocalSettings | null | undefined,
): EffectiveNotificationPrefs {
  if (!settings) return { ...DEFAULT_PREFS };
  const masterPush =
    typeof settings.pushNotificationsEnabled === 'boolean'
      ? settings.pushNotificationsEnabled
      : settings.notificationsEnabled;
  return {
    pushEnabled: Boolean(masterPush),
    messageNotifications:
      typeof settings.messageNotificationsEnabled === 'boolean'
        ? settings.messageNotificationsEnabled
        : true,
    callNotifications:
      typeof settings.callNotificationsEnabled === 'boolean'
        ? settings.callNotificationsEnabled
        : true,
    soundEnabled:
      typeof settings.notificationSoundEnabled === 'boolean'
        ? settings.notificationSoundEnabled
        : true,
  };
}

export function canUseBrowserNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!canUseBrowserNotifications()) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!canUseBrowserNotifications()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function showBrowserNotification(
  title: string,
  body: string,
  options?: {
    tag?: string;
    icon?: string;
    requireInteraction?: boolean;
    silent?: boolean;
    onClick?: () => void;
  },
): void {
  if (!canUseBrowserNotifications()) return;
  if (Notification.permission !== 'granted') return;
  if (options?.tag && rememberLocalTag(options.tag)) return;
  try {
    const defaultIcon = `${import.meta.env.BASE_URL}pwa-192x192.png`;
    const iconUrl =
      options?.icon && /^https:\/\//i.test(options.icon.trim())
        ? options.icon.trim()
        : defaultIcon;
    const notif = new Notification(title, {
      body,
      icon: iconUrl,
      badge: defaultIcon,
      tag: options?.tag,
      requireInteraction: Boolean(options?.requireInteraction),
      silent: Boolean(options?.silent),
    });
    if (options?.onClick) {
      notif.onclick = () => {
        try {
          window.focus();
          options.onClick?.();
        } catch {
          // ignore
        }
        notif.close();
      };
    }
  } catch {
    // Silent fallback inside restricted contexts (e.g. Android Chrome requiring SW showNotification)
  }
}

/**
 * Play a short, clean chime for incoming messages when the app is active.
 * Respects browser autoplay restrictions without throwing errors.
 */
let sharedSoundCtx: AudioContext | null = null;
let lastChimeAt = 0;

export function playMessageNotificationSound(): void {
  if (typeof window === 'undefined') return;
  const nowMs = Date.now();
  if (nowMs - lastChimeAt < 800) return; // avoid rapid overlapping chimes
  lastChimeAt = nowMs;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    if (!sharedSoundCtx || sharedSoundCtx.state === 'closed') {
      sharedSoundCtx = new AudioCtx();
    }
    const ctx = sharedSoundCtx;
    if (ctx.state === 'suspended') {
      // Only resume if allowed; never force or log autoplay errors
      void ctx.resume().catch(() => {});
      return;
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(659.25, now); // E5
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08); // A5
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  } catch {
    // Autoplay blocked or audio unavailable — fail silently
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function getOrCreateLocalSubId(): string {
  try {
    const existing = window.localStorage.getItem(SUB_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,80}$/.test(existing)) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `sub_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
        : `sub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(SUB_STORAGE_KEY, created);
    return created;
  } catch {
    return `sub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export async function fetchPushServerConfig(): Promise<PushServerConfig> {
  try {
    const resp = await fetch('/api/push/config', { cache: 'no-store' });
    if (!resp.ok) {
      return {
        configured: false,
        publicKey: null,
        firebaseAdminConfigured: false,
        missing: ['PUSH_ENDPOINT'],
      };
    }
    const data = (await resp.json()) as Partial<PushServerConfig>;
    return {
      configured: Boolean(data.configured && data.publicKey),
      publicKey: typeof data.publicKey === 'string' ? data.publicKey : null,
      firebaseAdminConfigured: Boolean(data.firebaseAdminConfigured),
      missing: Array.isArray(data.missing) ? data.missing.map(String) : [],
    };
  } catch {
    return {
      configured: false,
      publicKey: null,
      firebaseAdminConfigured: false,
      missing: ['NETWORK'],
    };
  }
}

export async function syncPushPreferencesToServer(
  prefs: EffectiveNotificationPrefs,
): Promise<void> {
  try {
    const token = await getCurrentUserIdToken();
    if (!token) return;
    await fetch('/api/push/preferences', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        pushEnabled: prefs.pushEnabled,
        messageNotifications: prefs.messageNotifications,
        callNotifications: prefs.callNotifications,
        soundEnabled: prefs.soundEnabled,
      }),
    });
  } catch {
    // Non-fatal
  }
}

export async function subscribeDeviceToWebPush(
  uid: string,
  prefs: EffectiveNotificationPrefs,
): Promise<{
  ok: boolean;
  subscribed: boolean;
  reason?: string;
  serverConfigured?: boolean;
}> {
  if (!uid) return { ok: false, subscribed: false, reason: 'Please sign in first.' };
  if (!isWebPushSupported()) {
    return {
      ok: false,
      subscribed: false,
      reason: 'Background Web Push is not supported in this browser or context.',
    };
  }
  if (Notification.permission !== 'granted') {
    return {
      ok: false,
      subscribed: false,
      reason: 'Notification permission has not been granted.',
    };
  }

  const config = await fetchPushServerConfig();
  if (!config.configured || !config.publicKey) {
    await syncPushPreferencesToServer(prefs);
    return {
      ok: false,
      subscribed: false,
      serverConfigured: false,
      reason:
        'Background push delivery requires VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to be configured on the server.',
    };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    }

    const json = sub.toJSON();
    const endpoint = json.endpoint || '';
    const p256dh = json.keys?.p256dh || '';
    const auth = json.keys?.auth || '';
    if (!endpoint || !p256dh || !auth) {
      return {
        ok: false,
        subscribed: false,
        serverConfigured: true,
        reason: 'Browser returned an incomplete push subscription.',
      };
    }

    const subId = getOrCreateLocalSubId();
    const now = Date.now();
    const record: PushSubscriptionRef = {
      id: subId,
      endpoint,
      p256dh,
      auth,
      userAgent: (navigator.userAgent || '').slice(0, 300),
      createdAt: now,
      updatedAt: now,
    };

    if (isRealtimeDbConfigured()) {
      await saveRealtimePushSubscription(uid, record).catch(() => {});
    }

    const token = await getCurrentUserIdToken();
    if (token) {
      const resp = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: subId,
          endpoint,
          p256dh,
          auth,
          userAgent: record.userAgent,
          prefs,
        }),
      });
      if (!resp.ok) {
        return {
          ok: false,
          subscribed: false,
          serverConfigured: true,
          reason: 'Could not register push subscription on the server.',
        };
      }
    }

    return { ok: true, subscribed: true, serverConfigured: true };
  } catch (err) {
    return {
      ok: false,
      subscribed: false,
      serverConfigured: true,
      reason: err instanceof Error ? err.message : 'Unable to enable background push notifications.',
    };
  }
}

export async function unsubscribeDeviceFromWebPush(uid: string | null): Promise<void> {
  let subId: string | undefined;
  let endpoint: string | undefined;
  try {
    subId = window.localStorage.getItem(SUB_STORAGE_KEY) || undefined;
  } catch {
    // ignore
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  if (uid && subId && isRealtimeDbConfigured()) {
    await removeRealtimePushSubscription(uid, subId).catch(() => {});
  }

  try {
    const token = await getCurrentUserIdToken();
    if (token) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: subId, endpoint }),
      });
    }
  } catch {
    // ignore
  }
}

export async function notifyFriendViaPush(params: {
  type: 'message' | 'incoming_call';
  senderUid: string;
  recipientUid: string;
  eventId: string;
  title: string;
  body: string;
  avatarUrl?: string;
  convId?: string;
  callId?: string;
}): Promise<void> {
  if (!params.senderUid || !params.recipientUid || params.senderUid === params.recipientUid) return;

  // Record notification event metadata in Firebase RTDB (no private message text)
  if (isRealtimeDbConfigured()) {
    void writeRealtimeNotificationEvent({
      id: params.eventId,
      type: params.type,
      senderUid: params.senderUid,
      recipientUid: params.recipientUid,
      convId: params.convId,
      callId: params.callId,
      createdAt: Date.now(),
    }).catch(() => {});
  }

  try {
    const token = await getCurrentUserIdToken();
    if (!token) return;
    await fetch('/api/push/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        type: params.type,
        recipientUid: params.recipientUid,
        eventId: params.eventId,
        title: params.title.slice(0, 80),
        body: params.body.slice(0, 200),
        avatarUrl: params.avatarUrl || '',
        convId: params.convId,
        callId: params.callId,
      }),
    });
  } catch {
    // Push server unavailable or unconfigured — do not block messaging/calling
  }
}

export function closeCallNotification(callId: string | null | undefined): void {
  if (!callId || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    navigator.serviceWorker.controller?.postMessage({
      type: 'CLOSE_CALL_NOTIFICATION',
      callId,
    });
    void navigator.serviceWorker.ready
      .then((reg) => {
        reg.active?.postMessage({
          type: 'CLOSE_CALL_NOTIFICATION',
          callId,
        });
        return reg.getNotifications?.({ tag: `call:${callId}` });
      })
      .then((list) => {
        if (Array.isArray(list)) {
          list.forEach((n) => n.close());
        }
      })
      .catch(() => {});
  } catch {
    // ignore
  }
}

export function toNotificationSettingsRecord(
  prefs: EffectiveNotificationPrefs,
): NotificationSettingsRecord {
  return {
    pushEnabled: Boolean(prefs.pushEnabled),
    messageNotifications: Boolean(prefs.messageNotifications),
    callNotifications: Boolean(prefs.callNotifications),
    soundEnabled: Boolean(prefs.soundEnabled),
    updatedAt: Date.now(),
  };
}
