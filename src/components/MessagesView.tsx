import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  Forward,
  Globe,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  MessageCircle,
  Mic,
  MoreVertical,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Plus,
  RotateCw,
  Send,
  Shield,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { ForwardMessageModal, type ForwardPayload } from './ForwardMessageModal.tsx';
import { GroupAvatar } from './GroupAvatar.tsx';
import { GroupChatView } from './GroupChatView.tsx';
import { GroupCreateModal } from './GroupCreateModal.tsx';
import { MessageContextMenu } from './MessageContextMenu.tsx';
import { VoiceAudioPlayer } from './VoiceAudioPlayer.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { useCall } from '../contexts/CallContext.tsx';
import { useLiveUser } from '../contexts/UserDirectoryContext.tsx';
import { useScreenshotProtectionLock } from '../contexts/ScreenshotProtectionContext.tsx';
import { PROTECTED_CONTENT_CLASS } from '../lib/screenshotProtection.ts';
import { subscribeCallHistory } from '../lib/audioCall.ts';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import {
  sendGroupMessage,
  subscribeGroupMeta,
  subscribePublicGroups,
  subscribeUserGroups,
} from '../lib/groupsDb.ts';
import {
  deleteMessage,
  getOrCreateConversation,
  getRawMediaBlob,
  listConversationEntries,
  listFriendEntries,
  listMessages,
  markLocalMessageDeletedForEveryone,
  sendMessage,
} from '../lib/localDb.ts';
import {
  ingestRealtimeMessage,
  retryOutgoingMessageById,
  sendRealtimeChatMessage,
} from '../lib/messageSync.ts';
import {
  acknowledgeMessageRead,
  deleteRealtimeMessageForEveryone,
  friendlyRealtimeError,
  getConversationId,
  getRealtimeUser,
  hideMessageForMe,
  isRealtimeDbConfigured,
  subscribeConversationMessages,
  subscribeConversationMeta,
  subscribeFriends,
  subscribeHiddenMessages,
  subscribeRealtimeUser,
} from '../lib/realtimeDb.ts';
import type {
  CallHistoryRecord,
  GroupMetaRecord,
  GroupRecord,
  LocalConversationEntry,
  LocalFriendEntry,
  LocalMessage,
  LocalProfile,
  MessageDeliveryStatus,
  RealtimeConversationMeta,
  RealtimeFriend,
  RealtimeUserProfile,
  UserGroupEntry,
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
  const { startAudioCall, isBusy: isCallBusy } = useCall();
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
  const [callHistory, setCallHistory] = useState<CallHistoryRecord[]>([]);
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

  // Top-level Message tab switcher: Direct Chats vs Groups
  const [sectionTab, setSectionTab] = useState<'chats' | 'groups'>('chats');
  const [userGroups, setUserGroups] = useState<UserGroupEntry[]>([]);
  const [publicGroups, setPublicGroups] = useState<GroupRecord[]>([]);
  const [groupMetas, setGroupMetas] = useState<Record<string, GroupMetaRecord | null>>({});
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [showCreateGroup, setShowCreateGroup] = useState(false);

  // Per-user hidden messages (Delete for Me) & message context menu / forward modal
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [menuMsg, setMenuMsg] = useState<LocalMessage | null>(null);
  const [forwardPayload, setForwardPayload] = useState<ForwardPayload | null>(null);
  const [copyToast, setCopyToast] = useState<string | null>(null);

  const [sending, setSending] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mobileViewport, setMobileViewport] = useState<{ height: number; offsetTop: number } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const rtUsersRef = useRef<Record<string, RealtimeUserProfile>>({});

  // Keep textarea height synced cleanly with multi-line input
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 42), 128);
    el.style.height = `${nextHeight}px`;
  }, [text, activeConvId]);

  // Adjust mobile chat thread container cleanly when the Android/iOS soft keyboard opens
  const hasActivePane = Boolean(activeConvId || activeGroupId);
  useEffect(() => {
    if (typeof window === 'undefined' || !hasActivePane) {
      setMobileViewport(null);
      return;
    }

    const updateViewport = () => {
      if (window.innerWidth >= 1024) {
        setMobileViewport(null);
        return;
      }
      const vv = window.visualViewport;
      if (vv) {
        setMobileViewport({
          height: Math.round(vv.height),
          offsetTop: Math.round(vv.offsetTop),
        });
      } else {
        setMobileViewport({
          height: window.innerHeight,
          offsetTop: 0,
        });
      }
    };

    updateViewport();
    window.addEventListener('resize', updateViewport);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);

    return () => {
      window.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
    };
  }, [hasActivePane]);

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

  // Subscribe to accepted friends when signed in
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

  // Subscribe to joined groups & public groups discovery when signed in
  useEffect(() => {
    if (!useRealtime || !authUser) {
      setUserGroups([]);
      setPublicGroups([]);
      return undefined;
    }
    const unsubMyGroups = subscribeUserGroups(authUser.uid, setUserGroups);
    const unsubPublic = subscribePublicGroups(setPublicGroups);
    return () => {
      unsubMyGroups();
      unsubPublic();
    };
  }, [useRealtime, authUser]);

  // Subscribe to group preview metadata
  useEffect(() => {
    if (!useRealtime || userGroups.length === 0) return undefined;
    const unsubs = userGroups.map((g) =>
      subscribeGroupMeta(g.groupId, (meta) => {
        setGroupMetas((prev) => ({ ...prev, [g.groupId]: meta }));
      }),
    );
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [useRealtime, userGroups]);

  // Subscribe to hidden messages (Delete for Me) for active 1:1 thread
  useEffect(() => {
    if (!activeConvId) {
      setHiddenIds(new Set());
      return undefined;
    }
    if (useRealtime && authUser) {
      return subscribeHiddenMessages(authUser.uid, activeConvId, setHiddenIds);
    }
    return undefined;
  }, [useRealtime, authUser, activeConvId]);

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
            // Merge status & deletedForEveryone updates cleanly
            setMessages((prev) =>
              prev.map((m) => {
                const remote = remoteList.find((r) => r.id === m.id);
                if (!remote) return m;
                if (remote.deletedForEveryone) {
                  return {
                    ...m,
                    text: '',
                    linkUrl: null,
                    linkHost: null,
                    linkTitle: null,
                    mediaId: null,
                    deletedForEveryone: true,
                    deletedAt: remote.deletedAt ?? m.deletedAt ?? Date.now(),
                    deletedBy: remote.deletedBy ?? m.deletedBy ?? remote.senderId,
                  };
                }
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

  // Sync in-chat call history in real time for the active 1:1 conversation (no separate page)
  useEffect(() => {
    if (!useRealtime || !authUser || !activeConvId || !activePeer?.isRealtime) {
      setCallHistory([]);
      return;
    }
    const unsub = subscribeCallHistory(activeConvId, setCallHistory);
    return unsub;
  }, [useRealtime, authUser, activeConvId, activePeer?.isRealtime]);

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

  const handleCopyMsg = (msg: LocalMessage) => {
    const content = msg.text || msg.linkUrl || '';
    if (!content) return;
    void navigator.clipboard?.writeText(content).then(() => {
      setCopyToast('Copied');
      window.setTimeout(() => setCopyToast(null), 1500);
    });
  };

  const handleOpenForwardFromDirect = async (msg: LocalMessage) => {
    if (msg.deletedForEveryone) return;
    let mediaBlob: Blob | null = null;
    if (msg.mediaId) {
      const stored = await getRawMediaBlob(msg.mediaId);
      mediaBlob = stored?.blob || null;
    }
    setForwardPayload({
      type: msg.type,
      text: msg.text || '',
      linkUrl: msg.linkUrl || null,
      mediaBlob,
      audioDurationSec: msg.audioDurationSec ?? null,
      fromLabel: activePeer?.displayName || 'Chat',
      deletedForEveryone: msg.deletedForEveryone,
    });
  };

  const handleConfirmForward = async (targets: { friendUids: string[]; groupIds: string[] }) => {
    if (!forwardPayload || forwardPayload.deletedForEveryone || !authUser) return;
    const { type, text: fwdText, linkUrl, mediaBlob, audioDurationSec, fromLabel } = forwardPayload;

    for (const friendUid of targets.friendUids) {
      const convId = getConversationId(authUser.uid, friendUid);
      let photoFile: File | null = null;
      if (type === 'photo' && mediaBlob) {
        photoFile = new File([mediaBlob], 'forwarded.webp', {
          type: mediaBlob.type || 'image/webp',
        });
      }
      await sendRealtimeChatMessage({
        conversationId: convId,
        senderId: authUser.uid,
        recipientId: friendUid,
        type,
        text: fwdText,
        linkRaw: linkUrl || undefined,
        photoFile,
        audioBlob: type === 'voice' ? mediaBlob : null,
        audioDurationSec,
        forwarded: true,
        forwardedFrom: fromLabel,
      });
    }

    for (const groupId of targets.groupIds) {
      await sendGroupMessage({
        groupId,
        senderId: authUser.uid,
        senderName: currentProfile.displayName,
        senderUsername: currentProfile.username,
        senderPhotoURL: currentProfile.avatarRemoteUrl || authUser.photoURL || '',
        type,
        text: fwdText,
        linkRaw: linkUrl || undefined,
        mediaBlobOverride: mediaBlob,
        audioDurationSec,
        forwarded: true,
        forwardedFrom: fromLabel,
      });
    }
  };

  const handleDeleteForMe = async (msg: LocalMessage) => {
    if (!activeConvId) return;
    try {
      if (useRealtime && authUser) {
        await hideMessageForMe(authUser.uid, activeConvId, msg.id);
        setHiddenIds((prev) => new Set(prev).add(msg.id));
      } else {
        await deleteMessage(msg.id);
        setMessages((prev) => prev.filter((m) => m.id !== msg.id));
        await loadLocalDirectory();
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleDeleteForEveryone = async (msg: LocalMessage) => {
    if (!activeConvId) return;
    const isSender = msg.senderId === selfSenderId || msg.senderId === currentProfile.id;
    if (!isSender) return;
    try {
      if (useRealtime && activePeer?.isRealtime && msg.recipientId && authUser) {
        const isLast = messages[messages.length - 1]?.id === msg.id;
        const deletedAt = await deleteRealtimeMessageForEveryone({
          convId: activeConvId,
          msgId: msg.id,
          senderId: authUser.uid,
          recipientId: msg.recipientId,
          isLastMessage: isLast,
        });
        await markLocalMessageDeletedForEveryone(msg.id, authUser.uid, deletedAt);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? {
                  ...m,
                  text: '',
                  linkUrl: null,
                  linkHost: null,
                  linkTitle: null,
                  mediaId: null,
                  deletedForEveryone: true,
                  deletedAt,
                  deletedBy: authUser.uid,
                }
              : m,
          ),
        );
      } else {
        await deleteMessage(msg.id);
        setMessages((prev) => prev.filter((m) => m.id !== msg.id));
        await loadLocalDirectory();
      }
    } catch (err) {
      setError(friendlyRealtimeError(err));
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

  const peerUidForProtection =
    activeConvId && liveActivePeer?.isRealtime ? liveActivePeer.id : null;
  const { user: liveChatPeer } = useLiveUser(peerUidForProtection);
  const isProtectedChat = Boolean(
    peerUidForProtection &&
      peerUidForProtection !== authUser?.uid &&
      (liveChatPeer?.screenshotProtection ?? rtUsersById[peerUidForProtection]?.screenshotProtection),
  );
  useScreenshotProtectionLock(activeConvId ? `chat:${activeConvId}` : '', isProtectedChat);

  const visibleMessages = messages.filter((m) => !hiddenIds.has(m.id));
  const peerIncomingCallOrdinals = new Map<string, number>();
  let totalPeerIncomingCalls = 0;
  let totalConnectedCalls = 0;
  for (const ch of callHistory) {
    if (ch.countedAsConnected && ch.status === 'connected') {
      totalConnectedCalls += 1;
    }
    if (ch.callerUid !== selfSenderId) {
      totalPeerIncomingCalls += 1;
      peerIncomingCallOrdinals.set(ch.callId, totalPeerIncomingCalls);
    }
  }
  type ChatTimelineItem =
    | { kind: 'message'; timestamp: number; key: string; msg: LocalMessage }
    | { kind: 'call'; timestamp: number; key: string; call: CallHistoryRecord };
  const timelineItems: ChatTimelineItem[] = [
    ...visibleMessages.map((msg) => ({
      kind: 'message' as const,
      timestamp: msg.createdAt,
      key: `msg:${msg.id}`,
      msg,
    })),
    ...callHistory.map((call) => ({
      kind: 'call' as const,
      timestamp: call.startedAt,
      key: `call:${call.callId}`,
      call,
    })),
  ].sort((a, b) => a.timestamp - b.timestamp);
  const joinedGroupIds = new Set(userGroups.map((g) => g.groupId));
  const discoverableGroups = publicGroups.filter((g) => !joinedGroupIds.has(g.id));
  const sortedUserGroups = [...userGroups].sort((a, b) => {
    const tA = groupMetas[a.groupId]?.lastMessageAt || a.joinedAt || 0;
    const tB = groupMetas[b.groupId]?.lastMessageAt || b.joinedAt || 0;
    return tB - tA;
  });

  return (
    <div className="min-h-[calc(100dvh-7.25rem)] lg:h-dvh w-full max-w-full overflow-x-clip flex flex-col lg:grid lg:grid-cols-12">
      {/* Conversation & Groups List Pane */}
      <div
        className={`lg:col-span-5 lg:border-r border-neutral-900 flex flex-col min-h-0 ${
          hasActivePane ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="sticky top-13 lg:top-0 z-20 px-4 py-2.5 border-b border-neutral-900 bg-black/95 backdrop-blur-md space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-base font-semibold text-white">Message</h1>
            {useRealtime && authUser && (
              <button
                type="button"
                onClick={() => setShowCreateGroup(true)}
                className="min-h-[34px] px-3 rounded-lg bg-neutral-900 border border-neutral-800 text-xs font-medium text-white hover:bg-neutral-800 inline-flex items-center gap-1.5 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Group</span>
              </button>
            )}
          </div>

          {useRealtime && authUser && (
            <div className="grid grid-cols-2 gap-1.5 bg-neutral-950 p-1 rounded-xl border border-neutral-900">
              <button
                type="button"
                onClick={() => {
                  setSectionTab('chats');
                  setActiveGroupId(null);
                }}
                className={`min-h-[34px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                  sectionTab === 'chats' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Chats</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSectionTab('groups');
                  setActiveConvId(null);
                  setActivePeer(null);
                }}
                className={`min-h-[34px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                  sectionTab === 'groups' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Groups</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-neutral-900">
          {sectionTab === 'groups' && useRealtime && authUser ? (
            <div className="divide-y divide-neutral-900">
              {sortedUserGroups.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-2">
                  <Users className="w-6 h-6 text-neutral-600 mx-auto" />
                  <p className="text-sm font-medium text-neutral-300">No groups yet</p>
                  <p className="text-xs text-neutral-500 max-w-xs mx-auto">
                    Create a public or private group, or join a public group below.
                  </p>
                </div>
              ) : (
                sortedUserGroups.map((g) => {
                  const meta = groupMetas[g.groupId];
                  const selected = activeGroupId === g.groupId;
                  const preview = meta?.lastMessageText || 'Open group chat';
                  const ts = meta?.lastMessageAt || g.joinedAt || 0;
                  return (
                    <button
                      key={g.groupId}
                      type="button"
                      onClick={() => {
                        setActiveConvId(null);
                        setActivePeer(null);
                        setActiveGroupId(g.groupId);
                      }}
                      className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors ${
                        selected ? 'bg-neutral-900' : 'hover:bg-neutral-950'
                      }`}
                    >
                      <GroupAvatar groupId={g.groupId} name={g.name} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white truncate flex items-center gap-1.5">
                            <span className="truncate">{g.name}</span>
                            {g.privacy === 'private' ? (
                              <Lock className="w-3 h-3 text-neutral-500 shrink-0" />
                            ) : (
                              <Globe className="w-3 h-3 text-neutral-500 shrink-0" />
                            )}
                          </span>
                          {ts > 0 && (
                            <span className="text-[11px] text-neutral-500 shrink-0 tabular-nums">
                              {formatPostDate(ts)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-neutral-400 truncate mt-0.5">{preview}</p>
                      </div>
                    </button>
                  );
                })
              )}

              {discoverableGroups.length > 0 && (
                <div className="p-3 space-y-2 bg-black">
                  <div className="px-1 text-[11px] font-medium text-neutral-500">
                    Discover Public Groups
                  </div>
                  <div className="space-y-1">
                    {discoverableGroups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setActiveConvId(null);
                          setActivePeer(null);
                          setActiveGroupId(g.id);
                        }}
                        className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-neutral-950 transition-colors"
                      >
                        <GroupAvatar groupId={g.id} name={g.name} hasPhoto={g.hasPhoto} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-white truncate">{g.name}</div>
                          <div className="text-[11px] text-neutral-500 truncate">
                            {g.memberCount || 0} members
                            {g.requireApproval ? ' · Approval required' : ' · Open to join'}
                          </div>
                        </div>
                        <span className="text-[11px] font-medium text-neutral-300 border border-neutral-800 rounded-lg px-2.5 py-1 shrink-0">
                          View
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : loadingList ? (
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
                  onClick={() => {
                    setActiveGroupId(null);
                    void openRealtimeConversation(fr.friendUid);
                  }}
                  className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors ${
                    selected ? 'bg-neutral-900' : 'hover:bg-neutral-950'
                  }`}
                >
                  <Avatar
                    userId={fr.friendUid}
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

      {/* Active Thread / Group Chat Pane — full-viewport keyboard-aware on mobile, split pane on desktop */}
      <div
        style={
          hasActivePane && mobileViewport
            ? { height: `${mobileViewport.height}px`, top: `${mobileViewport.offsetTop}px` }
            : undefined
        }
        className={`lg:col-span-7 flex flex-col min-h-0 min-w-0 w-full max-w-full overflow-hidden flex-1 ${
          hasActivePane
            ? 'fixed inset-x-0 z-50 bg-black lg:static lg:z-auto lg:h-dvh'
            : 'hidden lg:flex'
        }`}
      >
        {activeGroupId && useRealtime && authUser ? (
          <GroupChatView
            groupId={activeGroupId}
            myUid={authUser.uid}
            currentProfile={currentProfile}
            friends={rtFriends}
            usersById={rtUsersById}
            onEnsureUsersLoaded={(uids) => void ensureRtUsersLoaded(uids)}
            onBack={() => setActiveGroupId(null)}
            onOpenForward={(payload) => setForwardPayload(payload)}
            onOpenProfile={onOpenProfile}
          />
        ) : !activeConvId || !liveActivePeer ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
            <MessageCircle className="w-7 h-7 text-neutral-700" />
            <p className="text-sm font-medium text-neutral-300">
              {sectionTab === 'groups' ? 'Select a group' : 'Select a conversation'}
            </p>
            <p className="text-xs text-neutral-500 max-w-xs leading-relaxed">
              Send text messages, photos, links, or voice notes.
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="h-14 px-3 sm:px-4 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center gap-2.5 shrink-0 w-full max-w-full">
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
                onClick={() => onOpenProfile?.(liveActivePeer.id)}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
              >
                <Avatar
                  userId={liveActivePeer.isRealtime ? liveActivePeer.id : undefined}
                  mediaId={liveActivePeer.avatarMediaId}
                  remoteUrl={liveActivePeer.remoteUrl}
                  name={liveActivePeer.displayName}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white truncate group-hover:underline">
                    {liveActivePeer.displayName}
                  </div>
                  <div className="text-[11px] text-neutral-500 truncate">
                    @{liveActivePeer.username}
                  </div>
                </div>
              </button>

              {useRealtime &&
                liveActivePeer.isRealtime &&
                rtFriends.some((f) => f.friendUid === liveActivePeer.id) && (
                  <button
                    type="button"
                    disabled={isCallBusy}
                    onClick={() =>
                      void startAudioCall(
                        liveActivePeer.id,
                        liveActivePeer.displayName,
                        liveActivePeer.username,
                      )
                    }
                    aria-label={`Audio call ${liveActivePeer.displayName}`}
                    title="Direct P2P Audio Call"
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-neutral-800 bg-neutral-950 text-neutral-200 hover:text-white hover:bg-neutral-900 hover:border-neutral-700 disabled:opacity-40 transition-colors shrink-0"
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                )}
            </div>

            {/* Messages Feed */}
            <div
              className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 sm:px-4 py-4 space-y-3 w-full ${
                isProtectedChat ? PROTECTED_CONTENT_CLASS : ''
              }`}
              onContextMenu={isProtectedChat ? (e) => e.preventDefault() : undefined}
              onDragStart={isProtectedChat ? (e) => e.preventDefault() : undefined}
            >
              {isProtectedChat && (
                <div className="mx-auto w-fit inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-neutral-800 bg-neutral-950 text-[11px] text-neutral-400">
                  <Shield className="w-3 h-3 text-neutral-500 shrink-0" />
                  <span>Screenshot protection is active for this chat</span>
                </div>
              )}

              {copyToast && (
                <div className="sticky top-0 z-10 mx-auto w-fit px-3 py-1 rounded-full bg-neutral-800 text-[11px] text-white">
                  {copyToast}
                </div>
              )}

              {totalPeerIncomingCalls > 0 && (
                <div className="mx-auto w-fit px-3 py-1 rounded-full border border-neutral-900 bg-neutral-950 text-[11px] text-neutral-400 tabular-nums">
                  {liveActivePeer.displayName} called you {totalPeerIncomingCalls} time
                  {totalPeerIncomingCalls === 1 ? '' : 's'}
                  {totalConnectedCalls > 0 ? ` · ${totalConnectedCalls} connected` : ''}
                </div>
              )}

              {loadingMsgs ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading…
                </div>
              ) : timelineItems.length === 0 ? (
                <p className="py-10 text-center text-xs text-neutral-500">
                  Say hello to {liveActivePeer.displayName}.
                </p>
              ) : (
                timelineItems.map((item) => {
                  if (item.kind === 'call') {
                    const call = item.call;
                    const isOutgoing = call.callerUid === selfSenderId || call.callerUid === currentProfile.id;
                    const isConnected = call.status === 'connected' && call.countedAsConnected;
                    const isMissed = call.status === 'missed';
                    const isRejected = call.status === 'rejected';
                    const isCancelled = call.status === 'cancelled';
                    const isBusyCall = call.status === 'busy';
                    const peerOrdinal = !isOutgoing ? peerIncomingCallOrdinals.get(call.callId) : undefined;

                    let callLabel = isOutgoing ? 'Outgoing Audio Call' : 'Incoming Audio Call';
                    let accentClass = 'border-neutral-800 bg-neutral-950 text-neutral-200';
                    let iconNode: React.ReactNode = isOutgoing ? (
                      <PhoneOutgoing className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <PhoneIncoming className="w-4 h-4 text-emerald-400 shrink-0" />
                    );

                    if (!isConnected) {
                      if (isMissed) {
                        callLabel = 'Missed Call';
                        accentClass = 'border-rose-500/25 bg-rose-950/15 text-rose-200';
                        iconNode = <PhoneMissed className="w-4 h-4 text-rose-400 shrink-0" />;
                      } else if (isRejected) {
                        callLabel = 'Rejected Call';
                        accentClass = 'border-amber-500/25 bg-amber-950/15 text-amber-200';
                        iconNode = <PhoneOff className="w-4 h-4 text-amber-400 shrink-0" />;
                      } else if (isCancelled) {
                        callLabel = 'Cancelled Call';
                        accentClass = 'border-neutral-800 bg-neutral-950 text-neutral-300';
                        iconNode = <PhoneOff className="w-4 h-4 text-neutral-400 shrink-0" />;
                      } else if (isBusyCall) {
                        callLabel = 'Busy Call';
                        accentClass = 'border-neutral-800 bg-neutral-950 text-neutral-300';
                        iconNode = <PhoneOff className="w-4 h-4 text-neutral-400 shrink-0" />;
                      } else {
                        callLabel = 'Call Failed';
                        accentClass = 'border-rose-500/25 bg-rose-950/15 text-rose-200';
                        iconNode = <PhoneMissed className="w-4 h-4 text-rose-400 shrink-0" />;
                      }
                    }

                    return (
                      <div key={item.key} className="flex justify-center py-0.5">
                        <div
                          className={`w-full max-w-xs border rounded-xl px-3.5 py-2.5 flex items-center gap-3 ${accentClass}`}
                        >
                          <div className="w-8 h-8 rounded-full bg-black/50 border border-white/10 flex items-center justify-center shrink-0">
                            {iconNode}
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold truncate">{callLabel}</span>
                              {peerOrdinal ? (
                                <span className="text-[10px] text-neutral-400 tabular-nums whitespace-nowrap shrink-0">
                                  Call #{peerOrdinal}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-neutral-400 tabular-nums">
                              {isConnected ? (
                                <span className="text-emerald-300 font-medium">
                                  {formatDuration(call.durationSec)}
                                </span>
                              ) : (
                                <span>{isOutgoing ? 'Outgoing' : 'Incoming'} · Not connected</span>
                              )}
                              <span>
                                {formatPostDate(call.startedAt)} · {formatClockTime(call.startedAt)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const msg = item.msg;
                  const isMine = msg.senderId === selfSenderId || msg.senderId === currentProfile.id;
                  const isFailed = msg.deliveryStatus === 'failed';
                  const isDeleted = Boolean(msg.deletedForEveryone);
                  return (
                    <div
                      key={item.key}
                      className={`group flex items-end gap-1.5 ${
                        isMine ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {!isMine && (
                        <button
                          type="button"
                          onClick={() => onOpenProfile?.(liveActivePeer.id)}
                          aria-label={`View ${liveActivePeer.displayName}'s profile`}
                          className="shrink-0 rounded-full mb-0.5 focus:outline-none focus:ring-1 focus:ring-neutral-600"
                        >
                          <Avatar
                            userId={liveActivePeer.isRealtime ? liveActivePeer.id : undefined}
                            mediaId={liveActivePeer.avatarMediaId}
                            remoteUrl={liveActivePeer.remoteUrl}
                            name={liveActivePeer.displayName}
                            size="xs"
                          />
                        </button>
                      )}

                      {isMine && (
                        <button
                          type="button"
                          onClick={() => setMenuMsg(msg)}
                          aria-label="Message options"
                          className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 p-1.5 text-neutral-600 hover:text-white transition-opacity shrink-0"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <div
                        onTouchStart={() => {
                          longPressTimerRef.current = window.setTimeout(() => setMenuMsg(msg), 450);
                        }}
                        onTouchEnd={() => {
                          if (longPressTimerRef.current !== null) {
                            window.clearTimeout(longPressTimerRef.current);
                            longPressTimerRef.current = null;
                          }
                        }}
                        onTouchMove={() => {
                          if (longPressTimerRef.current !== null) {
                            window.clearTimeout(longPressTimerRef.current);
                            longPressTimerRef.current = null;
                          }
                        }}
                        className={`max-w-[82%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 space-y-1.5 ${
                          isDeleted
                            ? 'bg-neutral-950 border border-neutral-900 text-neutral-500 italic'
                            : isMine
                              ? 'bg-white text-black rounded-br-sm'
                              : 'bg-neutral-900 text-neutral-100 border border-neutral-800 rounded-bl-sm'
                        }`}
                      >
                        {!isDeleted && msg.forwarded && (
                          <div
                            className={`flex items-center gap-1 text-[10px] italic ${
                              isMine ? 'text-neutral-500' : 'text-neutral-400'
                            }`}
                          >
                            <Forward className="w-2.5 h-2.5" />
                            <span>Forwarded</span>
                          </div>
                        )}

                        {isDeleted ? (
                          <div className="flex items-center gap-1.5 text-xs">
                            <Ban className="w-3.5 h-3.5 shrink-0" />
                            <span>This message was deleted</span>
                          </div>
                        ) : (
                          <>
                            {msg.type === 'photo' &&
                              (msg.mediaId ? (
                                <div className="rounded-xl overflow-hidden -mx-1 -mt-0.5">
                                  <CachedImage
                                    mediaId={msg.mediaId}
                                    alt="Shared photo"
                                    className="w-full max-h-72 object-cover"
                                  />
                                </div>
                              ) : (
                                <div className="rounded-xl border border-neutral-700/60 px-3 py-2 text-xs opacity-75">
                                  {msg.errorReason || 'Photo is no longer available on this device.'}
                                </div>
                              ))}

                            {msg.type === 'voice' &&
                              (msg.mediaId ? (
                                <VoiceAudioPlayer
                                  mediaId={msg.mediaId}
                                  durationSec={msg.audioDurationSec}
                                  inverted={isMine}
                                />
                              ) : (
                                <div className="rounded-xl border border-neutral-700/60 px-3 py-2 text-xs opacity-75">
                                  {msg.errorReason ||
                                    'Voice message is no longer available on this device.'}
                                </div>
                              ))}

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
                          </>
                        )}

                        <div
                          className={`flex items-center justify-end gap-2 text-[10px] tabular-nums ${
                            isDeleted ? 'text-neutral-600' : isMine ? 'text-neutral-600' : 'text-neutral-500'
                          }`}
                        >
                          <span>{formatClockTime(msg.createdAt)}</span>
                          {isMine && !isDeleted && renderStatusLabel(msg.deliveryStatus)}
                          {isMine && !isDeleted && isFailed && (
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

                      {!isMine && (
                        <button
                          type="button"
                          onClick={() => setMenuMsg(msg)}
                          aria-label="Message options"
                          className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 p-1.5 text-neutral-600 hover:text-white transition-opacity shrink-0"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {isMine && (
                        <button
                          type="button"
                          onClick={() => onOpenProfile?.(authUser?.uid || currentProfile.id)}
                          aria-label="View your profile"
                          className="shrink-0 rounded-full mb-0.5 focus:outline-none focus:ring-1 focus:ring-neutral-600"
                        >
                          <Avatar
                            userId={authUser?.uid}
                            mediaId={currentProfile.avatarMediaId}
                            remoteUrl={currentProfile.avatarRemoteUrl}
                            name={currentProfile.displayName}
                            size="xs"
                          />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>

            {/* Composer — responsive, zero right-edge clipping, auto-resizing multiline */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="w-full max-w-full border-t border-neutral-900 bg-black px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] space-y-2 shrink-0 overflow-hidden"
            >
              {error && (
                <p
                  role="alert"
                  className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2 break-words"
                >
                  {error}
                </p>
              )}

              {/* Photo draft preview */}
              {photoPreview && (
                <div className="relative inline-block rounded-xl overflow-hidden border border-neutral-800 max-w-full">
                  <img
                    src={photoPreview}
                    alt="Photo preview"
                    className="max-h-36 max-w-full object-cover"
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
                <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 w-full min-w-0">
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
                <div className="flex items-center gap-2 w-full min-w-0">
                  <input
                    type="url"
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    placeholder="https://example.com"
                    className="flex-1 min-w-0 w-full min-h-[40px] bg-neutral-950 border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setShowLinkInput(false);
                      setLinkInput('');
                    }}
                    aria-label="Close link input"
                    className="p-2 text-neutral-500 hover:text-white shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Active recording bar */}
              {isRecording ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral-700 bg-neutral-950 px-3 py-2.5 w-full min-w-0">
                  <div className="flex items-center gap-2 text-xs text-white min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                    <span className="font-medium">Recording</span>
                    <span className="text-neutral-400 tabular-nums">
                      {formatDuration(recordSeconds)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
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
                <div className="w-full min-w-0 flex flex-col sm:flex-row sm:items-end gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={handleSelectPhoto}
                  />

                  {/* Row 1 on mobile: full-width multiline textarea + Send button */}
                  <div className="order-1 sm:order-2 flex-1 min-w-0 w-full flex items-end gap-2">
                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={text}
                      onChange={(e) => setText(e.target.value.slice(0, MAX_MESSAGE_LEN))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 1024) {
                          e.preventDefault();
                          if (canSend) {
                            e.currentTarget.form?.requestSubmit();
                          }
                        }
                      }}
                      placeholder={
                        voiceBlob
                          ? 'Voice message ready'
                          : photoFile
                            ? 'Add a caption…'
                            : 'Message…'
                      }
                      disabled={Boolean(voiceBlob)}
                      className="flex-1 min-w-0 w-full min-h-[42px] max-h-32 bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-sm leading-5 text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 disabled:opacity-50 resize-none overflow-y-auto"
                    />

                    <button
                      type="submit"
                      disabled={!canSend}
                      aria-label="Send message"
                      className="h-[42px] w-[42px] flex items-center justify-center rounded-xl bg-white text-black hover:bg-neutral-200 disabled:opacity-40 transition-colors shrink-0"
                    >
                      {sending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  {/* Row 2 on mobile / left icons on desktop: Photo, Link, Voice */}
                  <div className="order-2 sm:order-1 flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Send photo"
                      className="h-[38px] sm:h-[42px] px-2.5 sm:px-0 sm:w-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-neutral-300 sm:text-neutral-400 bg-neutral-950 sm:bg-transparent border border-neutral-900 sm:border-transparent hover:text-white hover:bg-neutral-900 transition-colors shrink-0 text-xs"
                    >
                      <ImageIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                      <span className="sm:hidden">Photo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearVoiceDraft();
                        setShowLinkInput((v) => !v);
                      }}
                      aria-label="Send link"
                      className={`h-[38px] sm:h-[42px] px-2.5 sm:px-0 sm:w-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border sm:border-transparent transition-colors shrink-0 text-xs ${
                        showLinkInput
                          ? 'text-white bg-neutral-900 border-neutral-700'
                          : 'text-neutral-300 sm:text-neutral-400 bg-neutral-950 sm:bg-transparent border-neutral-900 hover:text-white hover:bg-neutral-900'
                      }`}
                    >
                      <Link2 className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                      <span className="sm:hidden">Link</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStartRecording()}
                      aria-label="Record voice message"
                      className="h-[38px] sm:h-[42px] px-2.5 sm:px-0 sm:w-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-neutral-300 sm:text-neutral-400 bg-neutral-950 sm:bg-transparent border border-neutral-900 sm:border-transparent hover:text-white hover:bg-neutral-900 transition-colors shrink-0 text-xs"
                    >
                      <Mic className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                      <span className="sm:hidden">Voice</span>
                    </button>
                  </div>
                </div>
              )}
            </form>
          </>
        )}
      </div>

      {/* Tap / Long-Press Message Context Menu (strict sender vs receiver permissions) */}
      <MessageContextMenu
        open={Boolean(menuMsg)}
        isDeleted={Boolean(menuMsg?.deletedForEveryone)}
        canCopy={Boolean(menuMsg && (menuMsg.text || menuMsg.linkUrl))}
        canForward={Boolean(menuMsg && !menuMsg.deletedForEveryone && useRealtime && authUser)}
        canDeleteForEveryone={Boolean(
          menuMsg && (menuMsg.senderId === selfSenderId || menuMsg.senderId === currentProfile.id),
        )}
        previewText={
          menuMsg?.deletedForEveryone
            ? 'This message was deleted'
            : menuMsg?.text || menuMsg?.linkUrl || (menuMsg?.type === 'photo' ? 'Photo' : 'Voice message')
        }
        onClose={() => setMenuMsg(null)}
        onCopy={() => menuMsg && handleCopyMsg(menuMsg)}
        onForward={() => menuMsg && void handleOpenForwardFromDirect(menuMsg)}
        onDeleteForMe={() => menuMsg && void handleDeleteForMe(menuMsg)}
        onDeleteForEveryone={() => menuMsg && void handleDeleteForEveryone(menuMsg)}
      />

      {/* Forward Message Modal */}
      <ForwardMessageModal
        open={Boolean(forwardPayload)}
        payload={forwardPayload}
        friends={rtFriends}
        usersById={rtUsersById}
        groups={userGroups}
        onClose={() => setForwardPayload(null)}
        onConfirm={handleConfirmForward}
      />

      {/* Create Group Modal */}
      {useRealtime && authUser && (
        <GroupCreateModal
          open={showCreateGroup}
          creatorUid={authUser.uid}
          friends={rtFriends}
          usersById={rtUsersById}
          onClose={() => setShowCreateGroup(false)}
          onCreated={(created) => {
            setSectionTab('groups');
            setActiveConvId(null);
            setActivePeer(null);
            setActiveGroupId(created.id);
          }}
        />
      )}
    </div>
  );
};
