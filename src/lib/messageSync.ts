import { broadcastUpdate } from './backgroundSync.ts';
import {
  getMessageById,
  getRawMediaBlob,
  listUnsyncedOutgoingMessages,
  saveDeterministicMediaBlob,
  updateMessageDelivery,
  upsertConversationSummary,
  upsertSyncedMessage,
} from './localDb.ts';
import {
  compressPhotoForRelay,
  encryptAndChunkBlob,
  MAX_RTDB_VOICE_BYTES,
} from './mediaCrypto.ts';
import { notifyFriendViaPush } from './notifications.ts';
import {
  acknowledgeMessageDelivered,
  downloadAndDecryptMessageMedia,
  friendlyRealtimeError,
  getRealtimeMessage,
  getRealtimeUser,
  MediaPayloadMissingError,
  publishRealtimeMessage,
  uploadEncryptedMediaChunks,
} from './realtimeDb.ts';
import type { LocalMessage, MessageType, RealtimeMessageRecord } from './types.ts';
import { generateId } from './utils.ts';
import { buildLinkPreview, extractFirstSafeUrl, sanitizeSafeHttpUrl } from './validation.ts';

const activeIngestIds = new Set<string>();
const activeSendIds = new Set<string>();

function createUniqueMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `msg_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return generateId('msg');
}

function summarizeMessage(msg: {
  type: MessageType;
  text: string;
  linkHost: string | null;
  deletedForEveryone?: boolean;
}): string {
  if (msg.deletedForEveryone) return 'This message was deleted';
  if (msg.type === 'photo') return msg.text || 'Photo';
  if (msg.type === 'voice') return 'Voice message';
  if (msg.type === 'link') return msg.linkHost || msg.text;
  return msg.text;
}

export async function dispatchOutgoingMessage(msg: LocalMessage): Promise<LocalMessage> {
  if (!msg.recipientId) return msg;
  if (activeSendIds.has(msg.id)) return msg;
  activeSendIds.add(msg.id);

  try {
    await updateMessageDelivery(msg.id, {
      deliveryStatus: 'sending',
      errorReason: null,
    });

    let encKey: string | null = null;
    let encIv: string | null = null;
    let mediaChunks: number | null = null;
    let mediaSize: number | null = null;
    let mimeType: string | null = null;

    if (msg.type === 'photo' || msg.type === 'voice') {
      if (!msg.mediaId) {
        throw new Error('Selected media could not be found.');
      }
      const stored = await getRawMediaBlob(msg.mediaId);
      if (!stored?.blob) {
        throw new Error('Selected media is unavailable on this device.');
      }
      if (msg.type === 'voice' && stored.blob.size > MAX_RTDB_VOICE_BYTES) {
        throw new Error(
          'This voice message is too large to send for offline delivery (limit: 1.5 MB). Please record a shorter clip.',
        );
      }
      const payload = await encryptAndChunkBlob(stored.blob);
      await uploadEncryptedMediaChunks(msg.conversationId, msg.id, payload.chunks);
      encKey = payload.keyBase64;
      encIv = payload.ivBase64;
      mediaChunks = payload.chunks.length;
      mediaSize = payload.originalSize;
      mimeType = payload.mimeType;
    }

    const record: RealtimeMessageRecord = {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      recipientId: msg.recipientId,
      type: msg.type,
      text: msg.text,
      linkUrl: msg.linkUrl,
      linkHost: msg.linkHost,
      linkTitle: msg.linkTitle,
      mimeType,
      mediaSize,
      mediaChunks,
      audioDurationSec: msg.audioDurationSec,
      encKey,
      encIv,
      status: 'sent',
      createdAt: msg.createdAt,
      deliveredAt: null,
      readAt: null,
      ...(msg.forwarded ? { forwarded: true } : {}),
      ...(msg.forwardedFrom ? { forwardedFrom: msg.forwardedFrom } : {}),
    };

    await publishRealtimeMessage(record);

    // Fire-and-forget Web Push notification (deduplicated by message ID on server + SW)
    const previewBody = summarizeMessage({
      type: msg.type,
      text: msg.text,
      linkHost: msg.linkHost,
    }).slice(0, 160);
    void getRealtimeUser(msg.senderId)
      .then((sender) =>
        notifyFriendViaPush({
          type: 'message',
          senderUid: msg.senderId,
          recipientUid: msg.recipientId!,
          eventId: msg.id,
          title: sender?.displayName || 'New Message',
          body: previewBody || 'Sent you a message',
          avatarUrl: sender?.photoURL || '',
          convId: msg.conversationId,
        }),
      )
      .catch(() => {});

    const updated = await updateMessageDelivery(msg.id, {
      deliveryStatus: 'sent',
      remoteSynced: true,
      errorReason: null,
    });
    return updated || { ...msg, deliveryStatus: 'sent', remoteSynced: true, errorReason: null };
  } catch (err) {
    const reason = friendlyRealtimeError(err);
    const updated = await updateMessageDelivery(msg.id, {
      deliveryStatus: 'failed',
      remoteSynced: false,
      errorReason: reason,
    });
    return updated || { ...msg, deliveryStatus: 'failed', remoteSynced: false, errorReason: reason };
  } finally {
    activeSendIds.delete(msg.id);
  }
}

export async function sendRealtimeChatMessage(params: {
  conversationId: string;
  senderId: string;
  recipientId: string;
  type: MessageType;
  text?: string;
  photoFile?: File | null;
  linkRaw?: string;
  audioBlob?: Blob | null;
  audioDurationSec?: number | null;
  forwarded?: boolean;
  forwardedFrom?: string | null;
}): Promise<LocalMessage> {
  const msgId = createUniqueMessageId();
  let finalText = (params.text || '').trim();
  let finalType: MessageType = params.type;
  let linkUrl: string | null = null;
  let linkHost: string | null = null;
  let linkTitle: string | null = null;
  let mediaId: string | null = null;

  if (params.type === 'photo') {
    if (!params.photoFile) throw new Error('Choose a photo to send.');
    const compressed = await compressPhotoForRelay(params.photoFile);
    mediaId = `media_${msgId}`;
    await saveDeterministicMediaBlob(mediaId, compressed, 'message_photo');
  } else if (params.type === 'voice') {
    if (!params.audioBlob || params.audioBlob.size === 0) {
      throw new Error('Record a voice message first.');
    }
    if (params.audioBlob.size > MAX_RTDB_VOICE_BYTES) {
      throw new Error(
        'This voice message is too large to send for offline delivery (limit: 1.5 MB). Please record a shorter clip.',
      );
    }
    mediaId = `media_${msgId}`;
    await saveDeterministicMediaBlob(mediaId, params.audioBlob, 'message_audio');
  } else if (params.type === 'link') {
    const safe = sanitizeSafeHttpUrl(params.linkRaw || finalText);
    if (!safe) throw new Error('Enter a valid website link (http:// or https://).');
    linkUrl = safe;
    const preview = buildLinkPreview(safe);
    linkHost = preview.host;
    linkTitle = preview.title;
    if (!finalText) finalText = safe;
  } else {
    const detected = extractFirstSafeUrl(finalText);
    if (detected) {
      linkUrl = detected;
      const preview = buildLinkPreview(detected);
      linkHost = preview.host;
      linkTitle = preview.title;
      finalType = 'link';
    }
    if (!finalText) throw new Error('Type a message before sending.');
  }

  const now = Date.now();
  const localMsg: LocalMessage = {
    id: msgId,
    conversationId: params.conversationId,
    senderId: params.senderId,
    recipientId: params.recipientId,
    type: finalType,
    text: finalText,
    linkUrl,
    linkHost,
    linkTitle,
    mediaId,
    audioDurationSec:
      finalType === 'voice' && typeof params.audioDurationSec === 'number'
        ? Math.max(1, Math.round(params.audioDurationSec))
        : null,
    deliveryStatus: 'sending',
    errorReason: null,
    remoteSynced: false,
    deliveredAt: null,
    readAt: null,
    forwarded: Boolean(params.forwarded),
    forwardedFrom: params.forwardedFrom || null,
    createdAt: now,
  };

  // Persist locally BEFORE uploading so nothing is ever lost if network drops
  await upsertSyncedMessage(localMsg);
  await upsertConversationSummary({
    id: params.conversationId,
    peerProfileId: params.recipientId,
    lastMessageText: summarizeMessage(localMsg),
    lastMessageType: finalType,
    lastMessageAt: now,
  });
  broadcastUpdate('messages');

  return dispatchOutgoingMessage(localMsg);
}

export async function retryOutgoingMessageById(msgId: string): Promise<LocalMessage | null> {
  const existing = await getMessageById(msgId);
  if (!existing || existing.remoteSynced) return existing;
  return dispatchOutgoingMessage(existing);
}

export async function flushPendingOutgoingQueue(myUid: string): Promise<void> {
  const queued = await listUnsyncedOutgoingMessages(myUid);
  for (const msg of queued) {
    // Only auto-retry transient failures, never infinite-loop size-limit errors
    const reason = (msg.errorReason || '').toLowerCase();
    if (reason.includes('too large')) continue;
    await dispatchOutgoingMessage(msg);
  }
}

export async function ingestRealtimeMessage(
  record: RealtimeMessageRecord,
  myUid: string,
  fromPendingInbox = false,
): Promise<LocalMessage | null> {
  if (!record?.id || activeIngestIds.has(record.id)) return null;
  activeIngestIds.add(record.id);

  try {
    const isRecipient = record.recipientId === myUid;
    const existing = await getMessageById(record.id);

    // If sender deleted this message for everyone, immediately wipe local content & media
    if (record.deletedForEveryone) {
      const wiped = await upsertSyncedMessage({
        id: record.id,
        conversationId: record.conversationId,
        senderId: record.senderId,
        recipientId: record.recipientId,
        type: record.type,
        text: '',
        linkUrl: null,
        linkHost: null,
        linkTitle: null,
        mediaId: null,
        audioDurationSec: null,
        deliveryStatus: record.status,
        errorReason: null,
        remoteSynced: true,
        deliveredAt: record.deliveredAt ?? null,
        readAt: record.readAt ?? null,
        deletedForEveryone: true,
        deletedAt: record.deletedAt ?? Date.now(),
        deletedBy: record.deletedBy ?? record.senderId,
        createdAt: record.createdAt,
      });
      await upsertConversationSummary({
        id: record.conversationId,
        peerProfileId: isRecipient ? record.senderId : record.recipientId,
        lastMessageText: 'This message was deleted',
        lastMessageType: record.type,
        lastMessageAt: record.createdAt,
      });
      broadcastUpdate('messages');
      return wiped;
    }

    const hasMedia = record.type === 'photo' || record.type === 'voice';
    const deterministicMediaId = hasMedia ? `media_${record.id}` : null;

    let resolvedMediaId = existing?.mediaId || null;
    let mediaErrorReason: string | null = null;

    // Fetch, verify, decrypt, and persist media locally BEFORE confirming delivery.
    // Check deterministicMediaId directly in IndexedDB to avoid redundant downloads
    // or false "payload missing" errors caused by concurrent ingest races.
    if (hasMedia && deterministicMediaId) {
      const localLookupId = resolvedMediaId || deterministicMediaId;
      const existingMedia = await getRawMediaBlob(localLookupId);
      if (existingMedia) {
        resolvedMediaId = localLookupId;
      } else {
        try {
          const blob = await downloadAndDecryptMessageMedia(record);
          if (!blob || blob.size === 0) {
            throw new Error('Received media was empty.');
          }
          await saveDeterministicMediaBlob(
            deterministicMediaId,
            blob,
            record.type === 'voice' ? 'message_audio' : 'message_photo',
          );
          resolvedMediaId = deterministicMediaId;
        } catch (err) {
          if (err instanceof MediaPayloadMissingError && record.status !== 'sent') {
            // Already delivered & cleared on another session/device — store metadata honestly
            // and show a clean unavailable state inside the bubble instead of breaking the thread.
            mediaErrorReason = 'Media is no longer available on this device.';
          } else if (isRecipient) {
            throw err;
          } else {
            mediaErrorReason = 'Media is no longer available on this device.';
          }
        }
      }
    }

    const saved = await upsertSyncedMessage({
      id: record.id,
      conversationId: record.conversationId,
      senderId: record.senderId,
      recipientId: record.recipientId,
      type: record.type,
      text: record.text || '',
      linkUrl: record.linkUrl || null,
      linkHost: record.linkHost || null,
      linkTitle: record.linkTitle || null,
      mediaId: resolvedMediaId,
      audioDurationSec: record.audioDurationSec ?? null,
      deliveryStatus: record.status,
      errorReason: mediaErrorReason,
      remoteSynced: true,
      deliveredAt: record.deliveredAt ?? null,
      readAt: record.readAt ?? null,
      forwarded: Boolean(record.forwarded),
      forwardedFrom: record.forwardedFrom || null,
      createdAt: record.createdAt,
    });

    await upsertConversationSummary({
      id: record.conversationId,
      peerProfileId: isRecipient ? record.senderId : record.recipientId,
      lastMessageText: summarizeMessage(saved),
      lastMessageType: saved.type,
      lastMessageAt: saved.createdAt,
    });

    // Only acknowledge delivery AFTER message and media are persisted in IndexedDB
    if (isRecipient && (record.status === 'sent' || fromPendingInbox)) {
      await acknowledgeMessageDelivered({
        convId: record.conversationId,
        msgId: record.id,
        myUid,
        currentStatus: record.status,
        cleanupMediaPayload: hasMedia,
      });
    }

    broadcastUpdate('messages');
    return saved;
  } finally {
    activeIngestIds.delete(record.id);
  }
}

export async function processPendingInboxItem(
  convId: string,
  msgId: string,
  myUid: string,
): Promise<void> {
  const record = await getRealtimeMessage(convId, msgId);
  if (!record) return;
  await ingestRealtimeMessage(record, myUid, true);
}
