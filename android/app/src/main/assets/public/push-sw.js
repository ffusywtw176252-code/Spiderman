/* SPIDERMAN Push Notification Service Worker Handler */
/* Imported by Workbox Service Worker via workbox.importScripts */

const __SPIDERMAN_SEEN_EVENT_IDS = new Set();
const __SPIDERMAN_MAX_SEEN = 120;

function __spidermanRememberEvent(eventId) {
  if (!eventId || typeof eventId !== 'string') return false;
  if (__SPIDERMAN_SEEN_EVENT_IDS.has(eventId)) return true;
  __SPIDERMAN_SEEN_EVENT_IDS.add(eventId);
  if (__SPIDERMAN_SEEN_EVENT_IDS.size > __SPIDERMAN_MAX_SEEN) {
    const first = __SPIDERMAN_SEEN_EVENT_IDS.values().next().value;
    if (first) __SPIDERMAN_SEEN_EVENT_IDS.delete(first);
  }
  return false;
}

function __spidermanSafeImageUrl(raw) {
  if (typeof raw !== 'string') return './pwa-192x192.png';
  const trimmed = raw.trim();
  if (!trimmed) return './pwa-192x192.png';
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.protocol === 'https:' || parsed.origin === self.location.origin) {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return './pwa-192x192.png';
}

function __spidermanSafeTargetUrl(rawPath) {
  const fallback = new URL('./', self.location.origin).toString();
  if (typeof rawPath !== 'string' || !rawPath.trim()) return fallback;
  try {
    const parsed = new URL(rawPath.trim(), self.location.origin);
    if (parsed.origin !== self.location.origin) return fallback;
    return parsed.toString();
  } catch {
    return fallback;
  }
}

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload;
  try {
    payload = event.data.json();
  } catch {
    const text = event.data.text();
    payload = {
      type: 'message',
      title: 'SPIDERMAN',
      body: text ? String(text).slice(0, 180) : 'New notification',
    };
  }

  if (!payload || typeof payload !== 'object') return;

  const eventId = typeof payload.eventId === 'string' ? payload.eventId : '';
  if (eventId && __spidermanRememberEvent(eventId)) {
    return;
  }

  const isCall = payload.type === 'incoming_call';
  const title = typeof payload.title === 'string' && payload.title.trim()
    ? payload.title.trim().slice(0, 80)
    : isCall
      ? 'Incoming Audio Call'
      : 'New Message';
  const body = typeof payload.body === 'string' && payload.body.trim()
    ? payload.body.trim().slice(0, 200)
    : isCall
      ? 'Incoming Audio Call'
      : 'Sent you a message';

  const icon = __spidermanSafeImageUrl(payload.avatarUrl);
  const badge = './pwa-192x192.png';
  const tag =
    typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim().slice(0, 120)
      : isCall && payload.callId
        ? `call:${String(payload.callId)}`
        : eventId
          ? `event:${eventId}`
          : `spiderman:${Date.now()}`;

  const data = {
    eventId,
    type: isCall ? 'incoming_call' : 'message',
    peerUid: typeof payload.peerUid === 'string' ? payload.peerUid : '',
    convId: typeof payload.convId === 'string' ? payload.convId : '',
    callId: typeof payload.callId === 'string' ? payload.callId : '',
    url: typeof payload.url === 'string' ? payload.url : './',
  };

  const options = {
    body,
    icon,
    badge,
    tag,
    renotify: false,
    requireInteraction: isCall,
    silent: Boolean(payload.silent),
    timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
    data,
    vibrate: payload.silent ? undefined : isCall ? [300, 150, 300, 150, 300] : [120, 60, 120],
    actions: isCall
      ? [
          { action: 'accept', title: 'Accept' },
          { action: 'reject', title: 'Reject' },
        ]
      : [{ action: 'open', title: 'Open' }],
  };

  event.waitUntil(
    (async () => {
      // Avoid showing a duplicate active-message popup if the exact app window is already visible & focused
      if (!isCall) {
        const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const hasFocusedVisible = allClients.some((c) => c.focused && c.visibilityState === 'visible');
        if (hasFocusedVisible) {
          return;
        }
      }
      await self.registration.showNotification(title, options);
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const data = (notification && notification.data) || {};
  const action = event.action || 'open';
  notification.close();

  const isCall = data.type === 'incoming_call' && data.callId;
  let targetPath = data.url || './';

  if (isCall) {
    const params = new URLSearchParams();
    params.set('call', String(data.callId));
    if (data.peerUid) params.set('caller', String(data.peerUid));
    if (action === 'accept' || action === 'reject') {
      params.set('action', action);
    } else {
      params.set('action', 'open');
    }
    targetPath = `./?${params.toString()}`;
  } else if (data.peerUid) {
    const params = new URLSearchParams();
    params.set('tab', 'message');
    params.set('chat', String(data.peerUid));
    targetPath = `./?${params.toString()}`;
  }

  const targetUrl = __spidermanSafeTargetUrl(targetPath);

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const sameOriginClients = windowClients.filter((c) => {
        try {
          return new URL(c.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });

      if (sameOriginClients.length > 0) {
        const client = sameOriginClients[0];
        if ('focus' in client) {
          await client.focus().catch(() => {});
        }
        client.postMessage({
          type: 'SPIDERMAN_NOTIFICATION_ACTION',
          action,
          data,
        });
        return;
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'CLOSE_CALL_NOTIFICATION' && msg.callId) {
    const tag = `call:${String(msg.callId)}`;
    event.waitUntil(
      self.registration.getNotifications({ tag }).then((list) => {
        list.forEach((n) => n.close());
      }),
    );
  }
});
