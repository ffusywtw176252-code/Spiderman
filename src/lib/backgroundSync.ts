export type SyncTopic = 'posts' | 'friends' | 'messages' | 'profile' | 'settings';

const CHANNEL_NAME = 'spiderman_tab_sync_v1';

let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return channel;
}

export function broadcastUpdate(topic: SyncTopic): void {
  const ch = getChannel();
  if (!ch) return;
  try {
    ch.postMessage({ topic, at: Date.now() });
  } catch {
    // Silent background no-op
  }
}

export function subscribeUpdates(onUpdate: (topic: SyncTopic) => void): () => void {
  const ch = getChannel();
  if (!ch) return () => {};

  const handler = (event: MessageEvent<{ topic?: SyncTopic }>) => {
    const topic = event.data?.topic;
    if (
      topic === 'posts' ||
      topic === 'friends' ||
      topic === 'messages' ||
      topic === 'profile' ||
      topic === 'settings'
    ) {
      onUpdate(topic);
    }
  };

  ch.addEventListener('message', handler);
  return () => {
    ch.removeEventListener('message', handler);
  };
}
