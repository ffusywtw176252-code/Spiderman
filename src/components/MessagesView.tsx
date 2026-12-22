import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageCircle,
  Mic,
  RotateCw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { VoiceAudioPlayer } from './VoiceAudioPlayer.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import {
  deleteMessage,
  getOrCreateConversation,
  listConversationEntries,
  listFriendEntries,
  listMessages,
  sendMessage,
} from '../lib/localDb.ts';
import {
  ingestRealtimeMessage,
  retryOutgoingMessageById,
  sendRealtimeChatMessage,
} from '../lib/messageSync.ts';
import {
  acknowledgeMessageRead,
  deleteRealtimeMessage,
  friendlyRealtimeError,
  getConversationId,
  getRealtimeUser,
  isRealtimeDbConfigured,
  subscribeConversationMessages,
  subscribeConversationMeta,
  subscribeFriends,
  subscribeRealtimeUser,
} from '../lib/realtimeDb.ts';
import type {
  LocalConversationEntry,
  LocalFriendEntry,
  LocalMessage,
  LocalProfile,
  MessageDeliveryStatus,
  RealtimeConversationMeta,
  RealtimeFriend,
  RealtimeUserProfile,
} from '../lib/types.ts';
import { MAX_MESSAGE_LEN, sanitizeSafeHttpUrl, validateImageFile } from '../lib/validation.ts';
import {
  extractErrorMessage,
  formatClockTime,
  formatDuration,
  formatPostDate,
} from '../lib/utils.ts';

interface MessagesViewProps {
  currentProfile: LocalProfile;
  initialPeerId?: string | null;
  onClearInitialPeer?: () => void;
  onOpenProfile?: (id: string) => void;
}

interface ActivePeerInfo {
  id: string;
  displayName: string;
  username: string;
  avatarMediaId?: string | null;
  remoteUrl?: string | null;
  isRealtime: boolean;
}

const DELIVERY_RANK: Record<string, number> = {
  failed: 0,
  sending: 1,
  sent: 2,
  delivered: 3,
  read: 4,
};

function renderStatusLabel(status?: MessageDeliveryStatus) {
  switch (status) {
    case 'sending':
      return (
        <span className="inline-flex items-center gap-1 text-neutral-500">
          <Clock className="w-3 h-3" />
          <span>Sending</span>
        </span>
      );
    case 'sent':
      return (
        <span className="inline-flex items-center gap-0.5 text-neutral-500">
          <Check className="w-3 h-3" />
          <span>Sent</span>
        </span>
      );
    case 'delivered':
      return (
        <span className="inline-flex items-center gap-0.5 text-neutral-500">
          <CheckCheck className="w-3 h-3" />
          <span>Delivered</span>
        </span>
      );
    case 'read':
      return (
        <span className="inline-flex items-center gap-0.5 text-sky-600">
          <CheckCheck className="w-3 h-3" />
          <span>Read</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 text-rose-600 font-medium">
          <AlertCircle className="w-3 h-3" />
          <span>Failed</span>
        </span>
      );
    default:
      return null;
  }
}

export const MessagesView: React.FC<MessagesViewProps> = ({
  currentProfile,
  initialPeerId,
  onClearInitialPeer,
  onOpenProfile,
}) => {
  const { authUser } = useLocalApp();
  const useRealtime = Boolean(authUser && isRealtimeDbConfigured());
  const selfSenderId = useRealtime && authUser ? authUser.uid : currentProfile.id;

  // Local-only fallback state (when signed out)
  const [conversations, setConversations] = useState<LocalConversationEntry[]>([]);
  const [friends, setFriends] = useState<LocalFriendEntry[]>([]);

  // Real-time accepted friends & conversation summaries (when signed in)
  const [rtFriends, setRtFriends] = useState<RealtimeFriend[]>([]);
  const [rtUsersById, setRtUsersById] = useState<Record<string, RealtimeUserProfile>>({});
  const [rtMetas, setRtMetas] = useState<Record<string, RealtimeConversationMeta | null>>({});

  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activePeer, setActivePeer] = useState<ActivePeerInfo | null>(null);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [text, setText] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');

  // Voice recording state (compressed MediaRecorder, NO external storage)
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState('');
  const [voiceDurationSec, setVoiceDurationSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);

  const [sending, setSending] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const rtUsersRef = useRef<Record<string, RealtimeUserProfile>>({});

  useEffect(() => {
    rtUsersRef.current = rtUsersById;
  }, [rtUsersById]);

  const ensureRtUsersLoaded = useCallback(async (uids: string[]) => {
    const missing = Array.from(new Set(uids.filter((id) => id && !rtUsersRef.current[id])));
    if (missing.length === 0) return;

    const fetched = await Promise.all(
      missing.map(async (uid) => {
        try {
          return await getRealtimeUser(uid);
        } catch {
          return null;
        }
      }),
    );

    const patch: Record<string, RealtimeUserProfile> = {};
    for (const user of fetched) {
      if (user?.uid) patch[user.uid] = user;
    }
    if (Object.keys(patch).length > 0) {
      setRtUsersById((prev) => ({ ...prev, ...patch }));
    }
  }, []);

  // Load local-only directory when signed out
  const loadLocalDirectory = useCallback(async () => {
    try {
      const [convList, friendList] = await Promise.all([
        listConversationEntries(),
        listFriendEntries(),
      ]);
      setConversations(convList);
      setFriends(friendList.filter((f) => f.friendship.status === 'accepted'));
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadThreadFromLocal = useCallback(async (conversationId: string) => {
    try {
      const list = await listMessages(conversationId);
      setMessages(list);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  // Subscribe to accepted friends when signed in with Google
  useEffect(() => {
    if (useRealtime && authUser) {
      setLoadingList(true);
      const unsub = subscribeFriends(
        authUser.uid,
        (list) => {
          setRtFriends(list);
          void ensureRtUsersLoaded(list.map((f) => f.friendUid));
          setLoadingList(false);
        },
        (err) => {
          setError(friendlyRealtimeError(err));
          setLoadingList(false);
        },
      );
      return unsub;
    }

    void loadLocalDirectory();
    return undefined;
  }, [useRealtime, authUser, ensureRtUsersLoaded, loadLocalDirectory]);

  // Subscribe live to each friend's (and active peer's) Firebase RTDB user profile
  // so profile photo, display name, and username updates appear automatically.
  const subscribedUserIdsKey = useRealtime
    ? Array.from(
        new Set([
          ...rtFriends.map((f) => f.friendUid),
          ...(activePeer?.isRealtime ? [activePeer.id] : []),
        ]),
      )
        .filter(Boolean)
        .sort()
        .join(',')
    : '';

  useEffect(() => {
    if (!useRealtime || !subscribedUserIdsKey) return;
    const uids = subscribedUserIdsKey.split(',').filter(Boolean);
    const unsubs = uids.map((uid) =>
      subscribeRealtimeUser(uid, (user) => {
        if (!user?.uid) return;
        setRtUsersById((prev) => {
          const existing = prev[user.uid];
          if (
            existing &&
            existing.photoURL === user.photoURL &&
            existing.displayName === user.displayName &&
            existing.username === user.username &&
            existing.updatedAt === user.updatedAt
          ) {
            return prev;
          }
          return { ...prev, [user.uid]: user };
        });
      }),
    );
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [useRealtime, subscribedUserIdsKey]);

  // Subscribe to conversation preview metadata for each accepted friend
  useEffect(() => {
    if (!useRealtime || rtFriends.length === 0) return;
    const unsubs = rtFriends.map((fr) =>
      subscribeConversationMeta(fr.conversationId, (meta) => {
        setRtMetas((prev) => ({ ...prev, [fr.conversationId]: meta }));
      }),
    );
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [useRealtime, rtFriends]);

  // Open a conversation
  const openLocalConversation = useCallback(
    async (peer: LocalProfile) => {
      setError(null);
      setLoadingMsgs(true);
      try {
        const conv = await getOrCreateConversation(peer.id);
        setActiveConvId(conv.id);
        setActivePeer({
          id: peer.id,
          displayName: peer.displayName,
          username: peer.username,
          avatarMediaId: peer.avatarMediaId,
          remoteUrl: peer.avatarRemoteUrl || null,
          isRealtime: false,
        });
        await loadThreadFromLocal(conv.id);
        await loadLocalDirectory();
      } catch (err) {
        setError(extractErrorMessage(err));
        setLoadingMsgs(false);
      }
    },
    [loadLocalDirectory, loadThreadFromLocal],
  );

  const openRealtimeConversation = useCallback(
    async (friendUid: string) => {
      if (!authUser) return;
      setError(null);
      setLoadingMsgs(true);
      const convId = getConversationId(authUser.uid, friendUid);
      let user = rtUsersRef.current[friendUid] || null;
      if (!user) {
        const fetched = await getRealtimeUser(friendUid).catch(() => null);
        if (fetched) {
          user = fetched;
          setRtUsersById((prev) => ({ ...prev, [fetched.uid]: fetched }));
        }
      }
      setActiveConvId(convId);
      setActivePeer({
        id: friendUid,
        displayName: user?.displayName || 'Member',
        username: user?.username || friendUid.slice(0, 8),
        remoteUrl: user?.photoURL || null,
        isRealtime: true,
      });
      await loadThreadFromLocal(convId);
    },
    [authUser, loadThreadFromLocal],
  );

  // Sync active thread messages in real time when signed in
  useEffect(() => {
    if (!useRealtime || !authUser || !activeConvId || !activePeer?.isRealtime) return;

    const unsub = subscribeConversationMessages(
      activeConvId,
      (remoteList) => {
        void (async () => {
          let changed = false;
          for (const rec of remoteList) {
            try {
              const saved = await ingestRealtimeMessage(rec, authUser.uid, false);
              if (saved) changed = true;

              // Mark messages read when this conversation thread is open
              if (rec.recipientId === authUser.uid && rec.status !== 'read') {
                await acknowledgeMessageRead(activeConvId, rec.id).catch(() => {});
              }
            } catch (err) {
              // Keep pending record intact for safe retry on reconnect
              setError((prev) => prev || friendlyRealtimeError(err));
            }
          }
          if (changed || remoteList.length === 0) {
            await loadThreadFromLocal(activeConvId);
          } else {
            // Merge status updates cleanly
            setMessages((prev) =>
              prev.map((m) => {
                const remote = remoteList.find((r) => r.id === m.id);
                if (!remote) return m;
                const prevRank = DELIVERY_RANK[m.deliveryStatus || 'sent'] ?? 0;
                const nextRank = DELIVERY_RANK[remote.status] ?? 0;
                if (nextRank > prevRank) {
                  return {
                    ...m,
                    deliveryStatus: remote.status,
                    deliveredAt: remote.deliveredAt ?? m.deliveredAt ?? null,
                    readAt: remote.readAt ?? m.readAt ?? null,
                  };
                }
                return m;
              }),
            );
          }
        })();
      },
      (err) => {
        setError(friendlyRealtimeError(err));
      },
    );

    return unsub;
  }, [useRealtime, authUser, activeConvId, activePeer?.isRealtime, loadThreadFromLocal]);

  // Open specific friend thread when navigated from Friend tab
  useEffect(() => {
    if (!initialPeerId) return;
    if (useRealtime) {
      const match = rtFriends.find((f) => f.friendUid === initialPeerId);
      if (match) {
        void openRealtimeConversation(match.friendUid);
        onClearInitialPeer?.();
      }
      return;
    }
    if (friends.length === 0 && conversations.length === 0) return;
    const match =
      friends.find((f) => f.profile.id === initialPeerId)?.profile ||
      conversations.find((c) => c.peer.id === initialPeerId)?.peer;
    if (match) {
      void openLocalConversation(match);
      onClearInitialPeer?.();
    }
  }, [
    initialPeerId,
    useRealtime,
    rtFriends,
    friends,
    conversations,
    openRealtimeConversation,
    openLocalConversation,
    onClearInitialPeer,
  ]);

  // Quiet background same-origin tab sync & IndexedDB refresh after retry/pending ingest
  useEffect(() => {
    return subscribeUpdates((topic) => {
      if (topic === 'messages' || topic === 'friends' || topic === 'profile') {
        if (!useRealtime) void loadLocalDirectory();
        if (activeConvId && topic === 'messages') {
          void loadThreadFromLocal(activeConvId);
        }
      }
    });
  }, [useRealtime, loadLocalDirectory, loadThreadFromLocal, activeConvId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeConvId]);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  useEffect(() => {
    return () => {
      if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
    };
  }, [voicePreviewUrl]);

  const stopTracksAndTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopTracksAndTimer();
    };
  }, []);

  const clearVoiceDraft = () => {
    if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
    setVoiceBlob(null);
    setVoicePreviewUrl('');
    setVoiceDurationSec(0);
    setRecordSeconds(0);
  };

  const clearPhotoDraft = () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(null);
    setPhotoPreview('');
  };

  const handleSelectPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      setError(err);
      return;
    }
    clearVoiceDraft();
    setShowLinkInput(false);
    setError(null);
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };

  const handleStartRecording = async () => {
    setError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;

      const mimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/webm',
        'audio/mp4',
      ];
      const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
      const options: MediaRecorderOptions = supportedMime
        ? { mimeType: supportedMime, audioBitsPerSecond: 20000 }
        : { audioBitsPerSecond: 20000 };

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, options);
      } catch {
        recorder = supportedMime
          ? new MediaRecorder(stream, { mimeType: supportedMime })
          : new MediaRecorder(stream);
      }

      chunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const elapsed = Math.max(1, (Date.now() - recordStartRef.current) / 1000);
        const type = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        stopTracksAndTimer();
        setIsRecording(false);
        if (blob.size > 0) {
          if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
          setVoiceBlob(blob);
          setVoicePreviewUrl(URL.createObjectURL(blob));
          setVoiceDurationSec(elapsed);
        }
      };

      clearPhotoDraft();
      setShowLinkInput(false);
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setIsRecording(true);
      recorder.start();

      timerRef.current = window.setInterval(() => {
        setRecordSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 250);
    } catch {
      stopTracksAndTimer();
      setIsRecording(false);
      setError('Microphone permission is needed to record voice messages.');
    }
  };

  const handleStopRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopTracksAndTimer();
      setIsRecording(false);
    }
  };

  const handleCancelRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = () => {
        stopTracksAndTimer();
        setIsRecording(false);
        setRecordSeconds(0);
      };
      rec.stop();
    } else {
      stopTracksAndTimer();
      setIsRecording(false);
      setRecordSeconds(0);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConvId || !activePeer) return;
    setError(null);

    try {
      setSending(true);
      if (useRealtime && authUser && activePeer.isRealtime) {
        let sentMsg: LocalMessage;
        if (voiceBlob) {
          sentMsg = await sendRealtimeChatMessage({
            conversationId: activeConvId,
            senderId: authUser.uid,
            recipientId: activePeer.id,
            type: 'voice',
            audioBlob: voiceBlob,
            audioDurationSec: voiceDurationSec,
          });
          clearVoiceDraft();
        } else if (photoFile) {
          sentMsg = await sendRealtimeChatMessage({
            conversationId: activeConvId,
            senderId: authUser.uid,
            recipientId: activePeer.id,
            type: 'photo',
            text,
            photoFile,
          });
          clearPhotoDraft();
          setText('');
        } else if (showLinkInput && linkInput.trim()) {
          const safe = sanitizeSafeHttpUrl(linkInput);
          if (!safe) {
            setError('Enter a valid website link (for example: https://example.com).');
            return;
          }
          sentMsg = await sendRealtimeChatMessage({
            conversationId: activeConvId,
            senderId: authUser.uid,
            recipientId: activePeer.id,
            type: 'link',
            linkRaw: safe,
            text,
          });
          setLinkInput('');
          setShowLinkInput(false);
          setText('');
        } else {
          if (!text.trim()) return;
          sentMsg = await sendRealtimeChatMessage({
            conversationId: activeConvId,
            senderId: authUser.uid,
            recipientId: activePeer.id,
            type: 'text',
            text,
          });
          setText('');
        }

        if (sentMsg.deliveryStatus === 'failed' && sentMsg.errorReason) {
          setError(sentMsg.errorReason);
        }
        await loadThreadFromLocal(activeConvId);
        return;
      }

      // Local-only fallback when signed out
      if (voiceBlob) {
        await sendMessage({
          conversationId: activeConvId,
          senderId: currentProfile.id,
          type: 'voice',
          audioBlob: voiceBlob,
          audioDurationSec: voiceDurationSec,
        });
        clearVoiceDraft();
      } else if (photoFile) {
        await sendMessage({
          conversationId: activeConvId,
          senderId: currentProfile.id,
          type: 'photo',
          text,
          photoFile,
        });
        clearPhotoDraft();
        setText('');
      } else if (showLinkInput && linkInput.trim()) {
        const safe = sanitizeSafeHttpUrl(linkInput);
        if (!safe) {
          setError('Enter a valid website link (for example: https://example.com).');
          return;
        }
        await sendMessage({
          conversationId: activeConvId,
          senderId: currentProfile.id,
          type: 'link',
          linkRaw: safe,
          text,
        });
        setLinkInput('');
        setShowLinkInput(false);
        setText('');
      } else {
        if (!text.trim()) return;
        await sendMessage({
          conversationId: activeConvId,
          senderId: currentProfile.id,
          type: 'text',
          text,
        });
        setText('');
      }
      await loadThreadFromLocal(activeConvId);
      await loadLocalDirectory();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const handleRetry = async (msgId: string) => {
    if (!activeConvId) return;
    setRetryingId(msgId);
    setError(null);
    try {
      const updated = await retryOutgoingMessageById(msgId);
      if (updated?.deliveryStatus === 'failed' && updated.errorReason) {
        setError(updated.errorReason);
      }
      await loadThreadFromLocal(activeConvId);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRetryingId(null);
    }
  };

  const handleDeleteMsg = async (msg: LocalMessage) => {
    if (!activeConvId) return;
    try {
      await deleteMessage(msg.id);
      if (useRealtime && activePeer?.isRealtime && msg.recipientId) {
        await deleteRealtimeMessage(activeConvId, msg.id, msg.recipientId).catch(() => {});
      }
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      if (!useRealtime) await loadLocalDirectory();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  // Sort realtime accepted friends by latest message timestamp
  const sortedRtFriends = [...rtFriends].sort((a, b) => {
    const tA = rtMetas[a.conversationId]?.lastMessageAt || a.since || 0;
    const tB = rtMetas[b.conversationId]?.lastMessageAt || b.since || 0;
    return tB - tA;
  });

  const existingPeerIds = new Set(conversations.map((c) => c.peer.id));
  const newLocalFriends = friends.filter((f) => !existingPeerIds.has(f.profile.id));

  const canSend =
    !sending &&
    !isRecording &&
    Boolean(voiceBlob || photoFile || (showLinkInput && linkInput.trim()) || text.trim());

  const hasListItems = useRealtime
    ? sortedRtFriends.length > 0
    : conversations.length > 0 || newLocalFriends.length > 0;

  // Always derive the active chat header peer from the latest live user profile
  // so photo, display name, and username updates reflect immediately without reopening.
  const liveActivePeer: ActivePeerInfo | null = activePeer
    ? activePeer.isRealtime
      ? (() => {
          const liveUser = rtUsersById[activePeer.id];
          if (!liveUser) return activePeer;
          return {
            ...activePeer,
            displayName: liveUser.displayName || activePeer.displayName,
            username: liveUser.username || activePeer.username,
            remoteUrl: liveUser.photoURL || null,
          };
        })()
      : (() => {
          const localPeer =
            conversations.find((c) => c.peer.id === activePeer.id)?.peer ||
            friends.find((f) => f.profile.id === activePeer.id)?.profile;
          if (!localPeer) return activePeer;
          return {
            ...activePeer,
            displayName: localPeer.displayName,
            username: localPeer.username,
            avatarMediaId: localPeer.avatarMediaId,
            remoteUrl: localPeer.avatarRemoteUrl || null,
          };
        })()
    : null;

  return (
    <div className="min-h-[calc(100dvh-7.25rem)] lg:h-dvh flex flex-col lg:grid lg:grid-cols-12">
      {/* Conversation List Pane */}
      <div
        className={`lg:col-span-5 lg:border-r border-neutral-900 flex flex-col min-h-0 ${
          activeConvId ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="sticky top-13 lg:top-0 z-20 h-13 px-4 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center justify-between shrink-0">
          <h1 className="text-base font-semibold text-white">Message</h1>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-neutral-900">
          {loadingList ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading…
            </div>
          ) : !hasListItems ? (
            <div className="py-16 px-6 text-center space-y-2">
              <MessageCircle className="w-6 h-6 text-neutral-600 mx-auto" />
              <p className="text-sm font-medium text-neutral-300">No conversations yet</p>
              <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
                Accept or add a friend in the Friend tab to start messaging.
              </p>
            </div>
          ) : useRealtime ? (
            sortedRtFriends.map((fr) => {
              const user = rtUsersById[fr.friendUid];
              const meta = rtMetas[fr.conversationId];
              const name = user?.displayName || 'Member';
              const selected = activeConvId === fr.conversationId;
              const previewText = meta?.lastMessageText || 'Start a conversation';
              const timestamp = meta?.lastMessageAt || 0;

              return (
                <button
                  key={fr.friendUid}
                  type="button"
                  onClick={() => void openRealtimeConversation(fr.friendUid)}
                  className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors ${
                    selected ? 'bg-neutral-900' : 'hover:bg-neutral-950'
                  }`}
                >
                  <Avatar
                    remoteUrl={user?.photoURL || null}
                    name={name}
                    size="md"
                    className="shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white truncate">{name}</span>
                      {timestamp > 0 && (
                        <span className="text-[11px] text-neutral-500 shrink-0 tabular-nums">
                          {formatPostDate(timestamp)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-400 truncate mt-0.5">{previewText}</p>
                  </div>
                </button>
              );
            })
          ) : (
            <>
              {conversations.map(({ conversation, peer }) => {
                const selected = activeConvId === conversation.id;
                return (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => void openLocalConversation(peer)}
                    className={`w-full p-4 flex items-center gap-3 text-left transition-colors ${
                      selected ? 'bg-neutral-900' : 'hover:bg-neutral-950'
                    }`}
                  >
                    <Avatar
                      mediaId={peer.avatarMediaId}
                      remoteUrl={peer.avatarRemoteUrl}
                      name={peer.displayName}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-white truncate">
                          {peer.displayName}
                        </span>
                        <span className="text-[11px] text-neutral-500 shrink-0 tabular-nums">
                          {formatPostDate(conversation.lastMessageAt)}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-400 truncate mt-0.5">
                        {conversation.lastMessageText || 'Start a conversation'}
                      </p>
                    </div>
                  </button>
                );
              })}

              {newLocalFriends.length > 0 && (
                <div className="p-3 bg-black">
                  <div className="px-1 pb-2 text-[11px] font-medium text-neutral-500">
                    Friends
                  </div>
                  <div className="space-y-1">
                    {newLocalFriends.map(({ profile }) => (
                      <button
                        key={profile.id}
                        type="button"
                        onClick={() => void openLocalConversation(profile)}
                        className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-neutral-950 transition-colors"
                      >
                        <Avatar
                          mediaId={profile.avatarMediaId}
                          remoteUrl={profile.avatarRemoteUrl}
                          name={profile.displayName}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-white truncate">
                            {profile.displayName}
                          </div>
                          <div className="text-xs text-neutral-500 truncate">
                            @{profile.username}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Active Chat Thread Pane — NO calls, NO technical indicators */}
      <div
        className={`lg:col-span-7 flex flex-col min-h-0 flex-1 ${
          activeConvId ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {!activeConvId || !liveActivePeer ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
            <MessageCircle className="w-7 h-7 text-neutral-700" />
            <p className="text-sm font-medium text-neutral-300">Select a conversation</p>
            <p className="text-xs text-neutral-500 max-w-xs leading-relaxed">
              Send text messages, photos, links, or voice notes.
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="sticky top-13 lg:top-0 z-20 h-14 px-3 sm:px-4 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveConvId(null);
                  setActivePeer(null);
                }}
                aria-label="Back to conversations"
                className="lg:hidden p-2 -ml-1 text-neutral-400 hover:text-white rounded-lg shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!liveActivePeer.isRealtime) onOpenProfile?.(liveActivePeer.id);
                }}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
              >
                <Avatar
                  mediaId={liveActivePeer.avatarMediaId}
                  remoteUrl={liveActivePeer.remoteUrl}
                  name={liveActivePeer.displayName}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white truncate">
                    {liveActivePeer.displayName}
                  </div>
                  <div className="text-[11px] text-neutral-500 truncate">
                    @{liveActivePeer.username}
                  </div>
                </div>
              </button>
            </div>

            {/* Messages Feed */}
            <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-4 space-y-3 min-h-[260px]">
              {loadingMsgs ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading…
                </div>
              ) : messages.length === 0 ? (
                <p className="py-10 text-center text-xs text-neutral-500">
                  Say hello to {liveActivePeer.displayName}.
                </p>
              ) : (
                messages.map((msg) => {
                  const isMine = msg.senderId === selfSenderId || msg.senderId === currentProfile.id;
                  const isFailed = msg.deliveryStatus === 'failed';
                  return (
                    <div
                      key={msg.id}
                      className={`group flex items-end gap-2 ${
                        isMine ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {isMine && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMsg(msg)}
                          aria-label="Delete message"
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 text-neutral-600 hover:text-rose-400 transition-opacity"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <div
                        className={`max-w-[82%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 space-y-2 ${
                          isMine
                            ? 'bg-white text-black rounded-br-sm'
                            : 'bg-neutral-900 text-neutral-100 border border-neutral-800 rounded-bl-sm'
                        }`}
                      >
                        {msg.type === 'photo' && msg.mediaId && (
                          <div className="rounded-xl overflow-hidden -mx-1 -mt-0.5">
                            <CachedImage
                              mediaId={msg.mediaId}
                              alt="Shared photo"
                              className="w-full max-h-72 object-cover"
                            />
                          </div>
                        )}

                        {msg.type === 'voice' && msg.mediaId && (
                          <VoiceAudioPlayer
                            mediaId={msg.mediaId}
                            durationSec={msg.audioDurationSec}
                            inverted={isMine}
                          />
                        )}

                        {msg.text && msg.type !== 'voice' && (
                          <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                            {msg.text}
                          </p>
                        )}

                        {msg.linkUrl && (
                          <a
                            href={msg.linkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`block rounded-xl border px-3 py-2 text-left transition-colors ${
                              isMine
                                ? 'border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-black'
                                : 'border-neutral-700 bg-black hover:bg-neutral-950 text-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-medium opacity-70">
                              <span className="truncate">{msg.linkHost || 'Link'}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </div>
                            <div className="text-xs font-semibold truncate mt-0.5">
                              {msg.linkTitle || msg.linkUrl}
                            </div>
                          </a>
                        )}

                        <div
                          className={`flex items-center justify-end gap-2 text-[10px] tabular-nums ${
                            isMine ? 'text-neutral-600' : 'text-neutral-500'
                          }`}
                        >
                          <span>{formatClockTime(msg.createdAt)}</span>
                          {isMine && renderStatusLabel(msg.deliveryStatus)}
                          {isMine && isFailed && (
                            <button
                              type="button"
                              disabled={retryingId === msg.id}
                              onClick={() => void handleRetry(msg.id)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 hover:bg-rose-200 font-semibold disabled:opacity-50"
                            >
                              {retryingId === msg.id ? (
                                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              ) : (
                                <RotateCw className="w-2.5 h-2.5" />
                              )}
                              <span>Retry</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="border-t border-neutral-900 bg-black p-3 space-y-2.5 shrink-0"
            >
              {error && (
                <p
                  role="alert"
                  className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                >
                  {error}
                </p>
              )}

              {/* Photo draft preview */}
              {photoPreview && (
                <div className="relative inline-block rounded-xl overflow-hidden border border-neutral-800">
                  <img
                    src={photoPreview}
                    alt="Photo preview"
                    className="max-h-36 object-cover"
                  />
                  <button
                    type="button"
                    onClick={clearPhotoDraft}
                    aria-label="Remove photo"
                    className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/80 text-white flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Voice draft preview before sending */}
              {voicePreviewUrl && !isRecording && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2.5">
                  <VoiceAudioPlayer previewUrl={voicePreviewUrl} durationSec={voiceDurationSec} />
                  <button
                    type="button"
                    onClick={clearVoiceDraft}
                    aria-label="Discard voice message"
                    className="p-2 text-neutral-400 hover:text-rose-400 rounded-lg shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Website link field */}
              {showLinkInput && !voicePreviewUrl && !isRecording && (
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    placeholder="https://example.com"
                    className="flex-1 min-h-[40px] bg-neutral-950 border border-neutral-800 rounded-lg px-3 text-xs text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setShowLinkInput(false);
                      setLinkInput('');
                    }}
                    aria-label="Close link input"
                    className="p-2 text-neutral-500 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Active recording bar */}
              {isRecording ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-neutral-700 bg-neutral-950 px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5 text-xs text-white">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                    <span className="font-medium">Recording</span>
                    <span className="text-neutral-400 tabular-nums">
                      {formatDuration(recordSeconds)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCancelRecording}
                      className="min-h-[36px] px-3 py-1.5 text-xs text-neutral-400 hover:text-white border border-neutral-800 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleStopRecording}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200"
                    >
                      <Square className="w-3 h-3 fill-black" />
                      <span>Stop</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={handleSelectPhoto}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Send photo"
                    className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearVoiceDraft();
                      setShowLinkInput((v) => !v);
                    }}
                    aria-label="Send link"
                    className={`min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl transition-colors shrink-0 ${
                      showLinkInput
                        ? 'text-white bg-neutral-900'
                        : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
                    }`}
                  >
                    <Link2 className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStartRecording()}
                    aria-label="Record voice message"
                    className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
                  >
                    <Mic className="w-5 h-5" />
                  </button>

                  <input
                    type="text"
                    value={text}
                    onChange={(e) => setText(e.target.value.slice(0, MAX_MESSAGE_LEN))}
                    placeholder={
                      voiceBlob
                        ? 'Voice message ready'
                        : photoFile
                        ? 'Add a caption…'
                        : 'Message…'
                    }
                    disabled={Boolean(voiceBlob)}
                    className="flex-1 min-h-[42px] bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 disabled:opacity-50"
                  />

                  <button
                    type="submit"
                    disabled={!canSend}
                    aria-label="Send message"
                    className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-white text-black hover:bg-neutral-200 disabled:opacity-40 transition-colors shrink-0"
                  >
                    {sending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                  </button>
                </div>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
};
