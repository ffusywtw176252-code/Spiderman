import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  ExternalLink,
  Forward,
  Globe,
  Image as ImageIcon,
  Info,
  Link2,
  Loader2,
  Lock,
  Mic,
  MoreVertical,
  Send,
  Shield,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { GroupAvatar } from './GroupAvatar.tsx';
import { GroupInfoModal } from './GroupInfoModal.tsx';
import { MessageContextMenu } from './MessageContextMenu.tsx';
import { VoiceAudioPlayer } from './VoiceAudioPlayer.tsx';
import type { ForwardPayload } from './ForwardMessageModal.tsx';
import {
  deleteGroupMessageForEveryone,
  downloadGroupMessageMediaBlob,
  joinPublicGroupDirectly,
  requestToJoinPublicGroup,
  sendGroupMessage,
  subscribeGroup,
  subscribeGroupJoinRequests,
  subscribeGroupMembers,
  subscribeGroupMessages,
  subscribeMyJoinRequest,
} from '../lib/groupsDb.ts';
import { useScreenshotProtectionLock } from '../contexts/ScreenshotProtectionContext.tsx';
import { PROTECTED_CONTENT_CLASS } from '../lib/screenshotProtection.ts';
import { hideMessageForMe, subscribeHiddenMessages } from '../lib/realtimeDb.ts';
import type {
  GroupJoinRequestRecord,
  GroupMemberRecord,
  GroupMessageRecord,
  GroupRecord,
  LocalProfile,
  RealtimeFriend,
  RealtimeUserProfile,
} from '../lib/types.ts';
import { MAX_MESSAGE_LEN, sanitizeSafeHttpUrl, validateImageFile } from '../lib/validation.ts';
import { extractErrorMessage, formatClockTime, formatDuration } from '../lib/utils.ts';

interface GroupChatViewProps {
  groupId: string;
  myUid: string;
  currentProfile: LocalProfile;
  friends: RealtimeFriend[];
  usersById: Record<string, RealtimeUserProfile>;
  onEnsureUsersLoaded: (uids: string[]) => void;
  onBack: () => void;
  onOpenForward: (payload: ForwardPayload) => void;
  onOpenProfile?: (uid: string) => void;
}

const GroupMediaImage: React.FC<{ msg: GroupMessageRecord; protectedContent?: boolean }> = ({
  msg,
  protectedContent = false,
}) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    void downloadGroupMessageMediaBlob(msg).then((blob) => {
      if (!active) return;
      if (!blob) {
        setFailed(true);
        return;
      }
      objUrl = URL.createObjectURL(blob);
      setUrl(objUrl);
    });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [msg.id, msg.groupId, msg.mediaChunks]);

  if (failed) {
    return (
      <div className="rounded-xl border border-neutral-700/60 px-3 py-2 text-xs opacity-75">
        Photo is unavailable.
      </div>
    );
  }
  if (!url) {
    return (
      <div className="w-44 h-32 rounded-xl bg-neutral-900 flex items-center justify-center">
        <Loader2 className="w-4 h-4 text-neutral-500 animate-spin" />
      </div>
    );
  }
  return (
    <div
      className={`rounded-xl overflow-hidden -mx-1 -mt-0.5 ${
        protectedContent ? PROTECTED_CONTENT_CLASS : ''
      }`}
      onContextMenu={protectedContent ? (e) => e.preventDefault() : undefined}
      onDragStart={protectedContent ? (e) => e.preventDefault() : undefined}
    >
      <img
        src={url}
        alt="Shared group photo"
        draggable={!protectedContent}
        className="w-full max-h-72 object-cover"
      />
    </div>
  );
};

const GroupMediaVoice: React.FC<{ msg: GroupMessageRecord; inverted: boolean }> = ({
  msg,
  inverted,
}) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    void downloadGroupMessageMediaBlob(msg).then((blob) => {
      if (!active) return;
      if (!blob) {
        setFailed(true);
        return;
      }
      objUrl = URL.createObjectURL(blob);
      setUrl(objUrl);
    });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [msg.id, msg.groupId, msg.mediaChunks]);

  if (failed) {
    return (
      <div className="rounded-xl border border-neutral-700/60 px-3 py-2 text-xs opacity-75">
        Voice message is unavailable.
      </div>
    );
  }
  if (!url) {
    return (
      <div className="flex items-center gap-2 text-xs opacity-70 py-1">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>Loading audio…</span>
      </div>
    );
  }
  return <VoiceAudioPlayer previewUrl={url} durationSec={msg.audioDurationSec || 0} inverted={inverted} />;
};

export const GroupChatView: React.FC<GroupChatViewProps> = ({
  groupId,
  myUid,
  currentProfile,
  friends,
  usersById,
  onEnsureUsersLoaded,
  onBack,
  onOpenForward,
  onOpenProfile,
}) => {
  const [group, setGroup] = useState<GroupRecord | null>(null);
  const [members, setMembers] = useState<GroupMemberRecord[]>([]);
  const [joinRequests, setJoinRequests] = useState<GroupJoinRequestRecord[]>([]);
  const [myRequest, setMyRequest] = useState<GroupJoinRequestRecord | null>(null);
  const [messages, setMessages] = useState<GroupMessageRecord[]>([]);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [showInfo, setShowInfo] = useState(false);

  const [menuMsg, setMenuMsg] = useState<GroupMessageRecord | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const [text, setText] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [sending, setSending] = useState(false);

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
  const longPressTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const myMembership = members.find((m) => m.uid === myUid) || null;
  const isMember = Boolean(myMembership);
  const isAdmin = myMembership?.role === 'admin';

  useEffect(() => {
    setLoading(true);
    const unsubGroup = subscribeGroup(
      groupId,
      (g) => {
        setGroup(g);
        setLoading(false);
      },
      () => setLoading(false),
    );
    const unsubMembers = subscribeGroupMembers(groupId, (list) => {
      setMembers(list);
      onEnsureUsersLoaded(list.map((m) => m.uid));
    });
    const unsubHidden = subscribeHiddenMessages(myUid, `group_${groupId}`, setHiddenIds);
    const unsubMyReq = subscribeMyJoinRequest(groupId, myUid, setMyRequest);
    return () => {
      unsubGroup();
      unsubMembers();
      unsubHidden();
      unsubMyReq();
    };
  }, [groupId, myUid, onEnsureUsersLoaded]);

  useEffect(() => {
    if (!isAdmin) {
      setJoinRequests([]);
      return undefined;
    }
    return subscribeGroupJoinRequests(groupId, setJoinRequests);
  }, [groupId, isAdmin]);

  useEffect(() => {
    if (!isMember) {
      setMessages([]);
      return undefined;
    }
    return subscribeGroupMessages(
      groupId,
      (list) => {
        setMessages(list);
        onEnsureUsersLoaded(list.map((m) => m.senderId));
      },
      (err) => setError(extractErrorMessage(err)),
    );
  }, [groupId, isMember, onEnsureUsersLoaded]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 42), 128)}px`;
  }, [text, groupId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, groupId]);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
      if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, [photoPreview, voicePreviewUrl]);

  const clearPhotoDraft = () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(null);
    setPhotoPreview('');
  };

  const clearVoiceDraft = () => {
    if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
    setVoiceBlob(null);
    setVoicePreviewUrl('');
    setVoiceDurationSec(0);
    setRecordSeconds(0);
  };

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

  const handleStartRecording = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      const supportedMime = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/webm',
        'audio/mp4',
      ].find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = new MediaRecorder(
        stream,
        supportedMime ? { mimeType: supportedMime, audioBitsPerSecond: 20000 } : undefined,
      );
      chunksRef.current = [];
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const elapsed = Math.max(1, (Date.now() - recordStartRef.current) / 1000);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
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
    if (rec && rec.state !== 'inactive') rec.stop();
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

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!group || !isMember) return;
    setError(null);
    setSending(true);
    try {
      const common = {
        groupId: group.id,
        senderId: myUid,
        senderName: currentProfile.displayName,
        senderUsername: currentProfile.username,
        senderPhotoURL: currentProfile.avatarRemoteUrl || '',
      };
      if (voiceBlob) {
        await sendGroupMessage({
          ...common,
          type: 'voice',
          audioBlob: voiceBlob,
          audioDurationSec: voiceDurationSec,
        });
        clearVoiceDraft();
      } else if (photoFile) {
        await sendGroupMessage({ ...common, type: 'photo', text, photoFile });
        clearPhotoDraft();
        setText('');
      } else if (showLinkInput && linkInput.trim()) {
        const safe = sanitizeSafeHttpUrl(linkInput);
        if (!safe) {
          setError('Enter a valid website link (http:// or https://).');
          return;
        }
        await sendGroupMessage({ ...common, type: 'link', linkRaw: safe, text });
        setLinkInput('');
        setShowLinkInput(false);
        setText('');
      } else {
        if (!text.trim()) return;
        await sendGroupMessage({ ...common, type: 'text', text });
        setText('');
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const handleJoin = async () => {
    if (!group) return;
    setJoining(true);
    setError(null);
    try {
      if (group.requireApproval) {
        await requestToJoinPublicGroup({
          groupId: group.id,
          uid: myUid,
          displayName: currentProfile.displayName,
          username: currentProfile.username,
        });
      } else {
        await joinPublicGroupDirectly({ group, uid: myUid });
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setJoining(false);
    }
  };

  const handleCopyMsg = (msg: GroupMessageRecord) => {
    const content = msg.text || msg.linkUrl || '';
    if (!content) return;
    void navigator.clipboard?.writeText(content).then(() => {
      setCopyNote('Copied');
      window.setTimeout(() => setCopyNote(null), 1500);
    });
  };

  const handleForwardMsg = async (msg: GroupMessageRecord) => {
    if (msg.deletedForEveryone) return;
    let blob: Blob | null = null;
    if (msg.hasMedia) {
      blob = await downloadGroupMessageMediaBlob(msg);
    }
    onOpenForward({
      type: msg.type,
      text: msg.text || '',
      linkUrl: msg.linkUrl || null,
      mediaBlob: blob,
      audioDurationSec: msg.audioDurationSec ?? null,
      fromLabel: group?.name || 'Group',
      deletedForEveryone: msg.deletedForEveryone,
    });
  };

  const handleDeleteForMe = async (msg: GroupMessageRecord) => {
    try {
      await hideMessageForMe(myUid, `group_${groupId}`, msg.id);
      setHiddenIds((prev) => new Set(prev).add(msg.id));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleDeleteForEveryone = async (msg: GroupMessageRecord) => {
    const canDelete = msg.senderId === myUid || isAdmin;
    if (!canDelete) return;
    try {
      const isLast = messages[messages.length - 1]?.id === msg.id;
      await deleteGroupMessageForEveryone({
        groupId,
        msgId: msg.id,
        deletedByUid: myUid,
        isLastMessage: isLast,
      });
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const visibleMessages = messages.filter((m) => !hiddenIds.has(m.id));
  const hasProtectedSender =
    isMember &&
    visibleMessages.some(
      (m) => m.senderId !== myUid && Boolean(usersById[m.senderId]?.screenshotProtection),
    );
  useScreenshotProtectionLock(`group:${groupId}`, hasProtectedSender);
  const canSend =
    !sending &&
    !isRecording &&
    Boolean(voiceBlob || photoFile || (showLinkInput && linkInput.trim()) || text.trim());

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-neutral-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading group…
      </div>
    );
  }

  if (!group) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
        <p className="text-sm font-medium text-neutral-300">Group unavailable</p>
        <p className="text-xs text-neutral-500">
          This group may be private or was deleted by an admin.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold"
        >
          Back to Groups
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full max-w-full overflow-hidden">
      {/* Header */}
      <div className="h-14 px-3 sm:px-4 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to groups"
          className="lg:hidden p-2 -ml-1 text-neutral-400 hover:text-white rounded-lg shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => isMember && setShowInfo(true)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
        >
          <GroupAvatar
            groupId={group.id}
            name={group.name}
            hasPhoto={group.hasPhoto}
            photoMimeType={group.photoMimeType}
            photoChunks={group.photoChunks}
            versionKey={group.updatedAt}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-white truncate">{group.name}</div>
            <div className="text-[11px] text-neutral-500 flex items-center gap-1.5">
              {group.privacy === 'public' ? (
                <Globe className="w-3 h-3 shrink-0" />
              ) : (
                <Lock className="w-3 h-3 shrink-0" />
              )}
              <span className="capitalize">{group.privacy}</span>
              <span>·</span>
              <span className="tabular-nums">{members.length || group.memberCount || 0} members</span>
            </div>
          </div>
        </button>

        {isMember && (
          <button
            type="button"
            onClick={() => setShowInfo(true)}
            aria-label="Group info"
            className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 shrink-0"
          >
            <Info className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Non-member view for Public group */}
      {!isMember ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
          <GroupAvatar
            groupId={group.id}
            name={group.name}
            hasPhoto={group.hasPhoto}
            photoMimeType={group.photoMimeType}
            photoChunks={group.photoChunks}
            versionKey={group.updatedAt}
            size="lg"
          />
          <div className="space-y-1.5 max-w-sm">
            <h2 className="text-lg font-semibold text-white">{group.name}</h2>
            {group.description && (
              <p className="text-xs text-neutral-400 leading-relaxed">{group.description}</p>
            )}
            <p className="text-[11px] text-neutral-500">
              {group.privacy === 'public' && group.requireApproval
                ? 'Approval is required before you can view or send messages.'
                : 'Join this public group to read and send messages.'}
            </p>
          </div>
          {error && <p className="text-xs text-rose-400">{error}</p>}
          {myRequest?.status === 'pending' ? (
            <div className="px-4 py-2.5 rounded-xl border border-neutral-800 bg-neutral-950 text-xs text-neutral-300">
              Join request pending admin approval
            </div>
          ) : (
            <button
              type="button"
              disabled={joining}
              onClick={() => void handleJoin()}
              className="min-h-[42px] px-6 rounded-xl bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-40"
            >
              {joining
                ? 'Please wait…'
                : group.requireApproval
                  ? 'Request to Join'
                  : 'Join Group'}
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Group Messages */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 sm:px-4 py-4 space-y-3">
            {copyNote && (
              <div className="sticky top-0 z-10 mx-auto w-fit px-3 py-1 rounded-full bg-neutral-800 text-[11px] text-white">
                {copyNote}
              </div>
            )}

            {hasProtectedSender && (
              <div className="mx-auto w-fit inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-neutral-800 bg-neutral-950 text-[11px] text-neutral-400">
                <Shield className="w-3 h-3 text-neutral-500 shrink-0" />
                <span>Screenshot protection active for protected members</span>
              </div>
            )}

            {visibleMessages.length === 0 ? (
              <p className="py-10 text-center text-xs text-neutral-500">
                No messages yet. Say hello to the group.
              </p>
            ) : (
              visibleMessages.map((msg) => {
                const isMine = msg.senderId === myUid;
                const isDeleted = Boolean(msg.deletedForEveryone);
                const senderProfile = usersById[msg.senderId];
                const isProtectedMsg = !isMine && Boolean(senderProfile?.screenshotProtection);
                const senderName = senderProfile?.displayName || msg.senderName || 'Member';
                const senderPhoto = senderProfile?.photoURL || msg.senderPhotoURL || null;

                return (
                  <div
                    key={msg.id}
                    className={`group flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isMine && (
                      <button
                        type="button"
                        onClick={() => onOpenProfile?.(msg.senderId)}
                        aria-label={`View ${senderName}'s profile`}
                        className="shrink-0 rounded-full mb-0.5 focus:outline-none focus:ring-1 focus:ring-neutral-600"
                      >
                        <Avatar
                          userId={msg.senderId}
                          remoteUrl={senderPhoto}
                          name={senderName}
                          size="xs"
                        />
                      </button>
                    )}

                    {isMine && (
                      <button
                        type="button"
                        onClick={() => setMenuMsg(msg)}
                        aria-label="Message options"
                        className="p-1.5 text-neutral-600 hover:text-white rounded-lg opacity-60 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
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
                      onContextMenu={isProtectedMsg ? (e) => e.preventDefault() : undefined}
                      onDragStart={isProtectedMsg ? (e) => e.preventDefault() : undefined}
                      className={`max-w-[80%] sm:max-w-[72%] rounded-2xl px-3.5 py-2.5 space-y-1.5 ${
                        isProtectedMsg ? PROTECTED_CONTENT_CLASS : 'select-text'
                      } ${
                        isDeleted
                          ? 'bg-neutral-950 border border-neutral-900 text-neutral-500 italic'
                          : isMine
                            ? 'bg-white text-black rounded-br-sm'
                            : 'bg-neutral-900 text-neutral-100 border border-neutral-800 rounded-bl-sm'
                      }`}
                    >
                      {!isMine && !isDeleted && (
                        <button
                          type="button"
                          onClick={() => onOpenProfile?.(msg.senderId)}
                          className="text-[11px] font-semibold text-neutral-400 hover:text-white hover:underline truncate block text-left"
                        >
                          {senderName}
                        </button>
                      )}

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
                          {msg.type === 'photo' && msg.hasMedia && (
                            <GroupMediaImage msg={msg} protectedContent={isProtectedMsg} />
                          )}
                          {msg.type === 'voice' && msg.hasMedia && (
                            <GroupMediaVoice msg={msg} inverted={isMine} />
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
                        </>
                      )}

                      <div
                        className={`flex items-center justify-end text-[10px] tabular-nums ${
                          isDeleted ? 'text-neutral-600' : isMine ? 'text-neutral-600' : 'text-neutral-500'
                        }`}
                      >
                        <span>{formatClockTime(msg.createdAt)}</span>
                      </div>
                    </div>

                    {!isMine && (
                      <button
                        type="button"
                        onClick={() => setMenuMsg(msg)}
                        aria-label="Message options"
                        className="p-1.5 text-neutral-600 hover:text-white rounded-lg opacity-60 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {isMine && (
                      <button
                        type="button"
                        onClick={() => onOpenProfile?.(myUid)}
                        aria-label="View your profile"
                        className="shrink-0 rounded-full mb-0.5 focus:outline-none focus:ring-1 focus:ring-neutral-600"
                      >
                        <Avatar
                          userId={myUid}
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

          {/* Composer */}
          <form
            onSubmit={(e) => void handleSend(e)}
            className="w-full max-w-full border-t border-neutral-900 bg-black px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] space-y-2 shrink-0 overflow-hidden"
          >
            {error && (
              <p className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            {photoPreview && (
              <div className="relative inline-block rounded-xl overflow-hidden border border-neutral-800 max-w-full">
                <img src={photoPreview} alt="Preview" className="max-h-32 max-w-full object-cover" />
                <button
                  type="button"
                  onClick={clearPhotoDraft}
                  className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/80 text-white flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {voicePreviewUrl && !isRecording && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2.5">
                <VoiceAudioPlayer previewUrl={voicePreviewUrl} durationSec={voiceDurationSec} />
                <button
                  type="button"
                  onClick={clearVoiceDraft}
                  className="p-2 text-neutral-400 hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            )}

            {showLinkInput && !voicePreviewUrl && !isRecording && (
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={linkInput}
                  onChange={(e) => setLinkInput(e.target.value)}
                  placeholder="https://example.com"
                  className="flex-1 min-w-0 min-h-[40px] bg-neutral-950 border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowLinkInput(false);
                    setLinkInput('');
                  }}
                  className="p-2 text-neutral-500 hover:text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {isRecording ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral-700 bg-neutral-950 px-3 py-2.5">
                <div className="flex items-center gap-2 text-xs text-white">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                  <span>Recording</span>
                  <span className="text-neutral-400 tabular-nums">{formatDuration(recordSeconds)}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCancelRecording}
                    className="min-h-[36px] px-3 text-xs text-neutral-400 border border-neutral-800 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleStopRecording}
                    className="min-h-[36px] px-3 text-xs font-semibold bg-white text-black rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Square className="w-3 h-3 fill-black" />
                    Stop
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={handleSelectPhoto}
                />

                <div className="order-1 sm:order-2 flex-1 min-w-0 flex items-end gap-2">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={text}
                    onChange={(e) => setText(e.target.value.slice(0, MAX_MESSAGE_LEN))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 1024) {
                        e.preventDefault();
                        if (canSend) e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    placeholder={
                      voiceBlob ? 'Voice message ready' : photoFile ? 'Add a caption…' : 'Message group…'
                    }
                    disabled={Boolean(voiceBlob)}
                    className="flex-1 min-w-0 min-h-[42px] max-h-32 bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-sm leading-5 text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 disabled:opacity-50 resize-none overflow-y-auto"
                  />
                  <button
                    type="submit"
                    disabled={!canSend}
                    aria-label="Send message"
                    className="h-[42px] w-[42px] flex items-center justify-center rounded-xl bg-white text-black hover:bg-neutral-200 disabled:opacity-40 shrink-0"
                  >
                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </button>
                </div>

                <div className="order-2 sm:order-1 flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Send photo"
                    className="h-[38px] sm:h-[42px] px-2.5 sm:px-0 sm:w-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-neutral-300 bg-neutral-950 sm:bg-transparent border border-neutral-900 sm:border-transparent hover:text-white hover:bg-neutral-900 text-xs"
                  >
                    <ImageIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                    <span className="sm:hidden">Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearVoiceDraft();
                      setShowLinkInput((v) => !v);
                    }}
                    aria-label="Send link"
                    className="h-[38px] sm:h-[42px] px-2.5 sm:px-0 sm:w-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-neutral-300 bg-neutral-950 sm:bg-transparent border border-neutral-900 sm:border-transparent hover:text-white hover:bg-neutral-900 text-xs"
                  >
                    <Link2 className="w-4 h-4 sm:w-5 sm:h-5" />
                    <span className="sm:hidden">Link</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStartRecording()}
                    aria-label="Record voice message"
                    className="h-[38px] sm:h-[42px] px-2.5 sm:px-0 sm:w-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-neutral-300 bg-neutral-950 sm:bg-transparent border border-neutral-900 sm:border-transparent hover:text-white hover:bg-neutral-900 text-xs"
                  >
                    <Mic className="w-4 h-4 sm:w-5 sm:h-5" />
                    <span className="sm:hidden">Voice</span>
                  </button>
                </div>
              </div>
            )}
          </form>
        </>
      )}

      <MessageContextMenu
        open={Boolean(menuMsg)}
        isDeleted={Boolean(menuMsg?.deletedForEveryone)}
        canCopy={Boolean(menuMsg && (menuMsg.text || menuMsg.linkUrl))}
        canForward={Boolean(menuMsg && !menuMsg.deletedForEveryone)}
        canDeleteForEveryone={Boolean(menuMsg && (menuMsg.senderId === myUid || isAdmin))}
        deleteForEveryoneLabel={
          menuMsg && menuMsg.senderId !== myUid && isAdmin ? 'Remove Message' : 'Delete for Everyone'
        }
        previewText={
          menuMsg?.deletedForEveryone
            ? 'This message was deleted'
            : menuMsg?.text || menuMsg?.linkUrl || (menuMsg?.type === 'photo' ? 'Photo' : 'Voice message')
        }
        onClose={() => setMenuMsg(null)}
        onCopy={() => menuMsg && handleCopyMsg(menuMsg)}
        onForward={() => menuMsg && void handleForwardMsg(menuMsg)}
        onDeleteForMe={() => menuMsg && void handleDeleteForMe(menuMsg)}
        onDeleteForEveryone={() => menuMsg && void handleDeleteForEveryone(menuMsg)}
      />

      {showInfo && (
        <GroupInfoModal
          open={showInfo}
          group={group}
          myUid={myUid}
          isAdmin={isAdmin}
          members={members}
          joinRequests={joinRequests}
          friends={friends}
          usersById={usersById}
          onClose={() => setShowInfo(false)}
          onOpenProfile={onOpenProfile}
          onGroupDeleted={onBack}
          onLeftGroup={onBack}
        />
      )}
    </div>
  );
};
