import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  ExternalLink,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  Send,
  Share2,
  X,
} from 'lucide-react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { VoiceMessagePlayer } from './VoiceMessagePlayer.tsx';
import { VoiceRecorder } from './VoiceRecorder.tsx';
import { db } from '../lib/firebase.ts';
import {
  fetchAllProfiles,
  fetchPublicProfile,
  getOrCreateConversation,
  markMessagesSeen,
  sendMessage,
} from '../lib/dataService.ts';
import { loadCachedMessages, saveCachedMessages } from '../lib/indexedCache.ts';
import { uploadMediaFile } from '../lib/media.ts';
import { P2PFileManager } from '../lib/webrtc.ts';
import type {
  ChatMessage,
  Conversation,
  P2PTransferState,
  PublicProfile,
} from '../lib/types.ts';
import {
  MAX_MESSAGE_TEXT_LEN,
  sanitizeSafeUrl,
  validateUploadFile,
} from '../lib/validation.ts';
import {
  extractErrorMessage,
  formatBytes,
  formatClockTime,
  formatRelativeTime,
} from '../lib/utils.ts';

interface MessengerViewProps {
  currentProfile: PublicProfile;
  initialPeer?: PublicProfile | null;
  initialConversationId?: string | null;
  onClearInitial: () => void;
  onOpenProfile: (uid: string) => void;
}

export const MessengerView: React.FC<MessengerViewProps> = ({
  currentProfile,
  initialPeer,
  initialConversationId,
  onClearInitial,
  onOpenProfile,
}) => {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [peerProfiles, setPeerProfiles] = useState<Record<string, PublicProfile>>({});
  const [activeConvId, setActiveConvId] = useState<string | null>(initialConversationId || null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [usingCachedMessages, setUsingCachedMessages] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [showVoice, setShowVoice] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
  const [directory, setDirectory] = useState<PublicProfile[]>([]);
  const [dirSearch, setDirSearch] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('');
  const [transfers, setTransfers] = useState<Record<string, P2PTransferState>>({});
  const [pendingFallbackFiles, setPendingFallbackFiles] = useState<Record<string, File>>({});
  const [lightboxUrl, setLightboxUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const p2pInputRef = useRef<HTMLInputElement>(null);
  const cloudFileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const p2pManagerRef = useRef<P2PFileManager | null>(null);

  // Subscribe to user's conversations
  useEffect(() => {
    const q = query(
      collection(db, 'conversations'),
      where('memberIds', 'array-contains', currentProfile.uid),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Conversation)
          .sort(
            (a, b) =>
              (b.lastMessageAt?.toMillis?.() || b.updatedAt?.toMillis?.() || 0) -
              (a.lastMessageAt?.toMillis?.() || a.updatedAt?.toMillis?.() || 0),
          );
        setConversations(list);

        list.forEach((conv) => {
          const otherUid = conv.memberIds.find((uid) => uid !== currentProfile.uid);
          if (otherUid && !peerProfiles[otherUid]) {
            void fetchPublicProfile(otherUid).then((p) => {
              if (p) {
                setPeerProfiles((prev) => ({ ...prev, [otherUid]: p }));
              }
            });
          }
        });
      },
      (err) => {
        setError(extractErrorMessage(err));
      },
    );
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProfile.uid]);

  // Open initial peer chat if passed from profile/search
  useEffect(() => {
    if (!initialPeer) return;
    let active = true;
    void getOrCreateConversation(currentProfile.uid, initialPeer.uid)
      .then((conv) => {
        if (!active) return;
        setPeerProfiles((prev) => ({ ...prev, [initialPeer.uid]: initialPeer }));
        setActiveConvId(conv.id);
        onClearInitial();
      })
      .catch((err) => setError(extractErrorMessage(err)));
    return () => {
      active = false;
    };
  }, [currentProfile.uid, initialPeer, onClearInitial]);

  useEffect(() => {
    if (initialConversationId) {
      setActiveConvId(initialConversationId);
      onClearInitial();
    }
  }, [initialConversationId, onClearInitial]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId],
  );

  const activePeerUid = useMemo(() => {
    if (!activeConversation) return null;
    return activeConversation.memberIds.find((uid) => uid !== currentProfile.uid) || null;
  }, [activeConversation, currentProfile.uid]);

  const activePeer = activePeerUid ? peerProfiles[activePeerUid] || null : null;

  // Live peer presence listener
  useEffect(() => {
    if (!activePeerUid) return;
    const unsub = onSnapshot(
      collection(db, 'publicProfiles'),
      (snap) => {
        const match = snap.docs.find((d) => d.id === activePeerUid);
        if (match) {
          setPeerProfiles((prev) => ({ ...prev, [activePeerUid]: match.data() as PublicProfile }));
        }
      },
      () => {},
    );
    return unsub;
  }, [activePeerUid]);

  // Subscribe to messages for active conversation
  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }

    let cancelled = false;
    void loadCachedMessages<ChatMessage>(activeConvId).then((cached) => {
      if (!cancelled && cached.length > 0) {
        setMessages(cached);
        setUsingCachedMessages(true);
      }
    });

    const msgQuery = query(
      collection(db, 'conversations', activeConvId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(120),
    );

    const unsub = onSnapshot(
      msgQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ChatMessage);
        setMessages(list);
        setUsingCachedMessages(false);
        void saveCachedMessages(activeConvId, list);
        void markMessagesSeen(activeConvId, currentProfile.uid, list);
        window.setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
      },
      () => {
        // Fallback offline snapshot already loaded
      },
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [activeConvId, currentProfile.uid]);

  // Attach WebRTC DataChannel P2P file manager when conversation is active
  useEffect(() => {
    if (p2pManagerRef.current) {
      p2pManagerRef.current.destroy();
      p2pManagerRef.current = null;
    }
    if (!activeConvId || !activePeerUid) return;

    const manager = new P2PFileManager(
      activeConvId,
      currentProfile.uid,
      activePeerUid,
      (state) => {
        setTransfers((prev) => ({ ...prev, [state.transferId]: state }));
      },
    );
    manager.start();
    p2pManagerRef.current = manager;

    return () => {
      manager.destroy();
      if (p2pManagerRef.current === manager) {
        p2pManagerRef.current = null;
      }
    };
  }, [activeConvId, activePeerUid, currentProfile.uid]);

  const openNewChatModal = async () => {
    setShowNewChat(true);
    setDirSearch('');
    try {
      const list = await fetchAllProfiles(50);
      setDirectory(list.filter((p) => p.uid !== currentProfile.uid));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleSelectDirectoryUser = async (peer: PublicProfile) => {
    setShowNewChat(false);
    setError(null);
    try {
      const conv = await getOrCreateConversation(currentProfile.uid, peer.uid);
      setPeerProfiles((prev) => ({ ...prev, [peer.uid]: peer }));
      setActiveConvId(conv.id);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleSendTextOrPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConvId || !activePeerUid) return;
    if (!text.trim() && !photoFile) return;

    setSending(true);
    setError(null);
    try {
      if (photoFile) {
        const uploaded = await uploadMediaFile(photoFile, 'messages', currentProfile.uid, 'image');
        await sendMessage(activeConvId, currentProfile, activePeerUid, {
          type: 'image',
          text: text.trim(),
          mediaUrl: uploaded.url,
          mediaMime: uploaded.mimeType,
          mediaSize: uploaded.size,
          fileName: uploaded.fileName,
          transferMode: 'storage',
        });
        setPhotoFile(null);
        if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
        setPhotoPreviewUrl('');
        setText('');
      } else {
        await sendMessage(activeConvId, currentProfile, activePeerUid, {
          type: 'text',
          text: text.trim(),
        });
        setText('');
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const handleSendVoice = async (audioFile: File, durationSec: number) => {
    if (!activeConvId || !activePeerUid) return;
    const uploaded = await uploadMediaFile(audioFile, 'voice', currentProfile.uid, 'audio');
    await sendMessage(activeConvId, currentProfile, activePeerUid, {
      type: 'voice',
      mediaUrl: uploaded.url,
      mediaMime: uploaded.mimeType,
      mediaSize: uploaded.size,
      mediaDuration: durationSec,
      fileName: uploaded.fileName,
      transferMode: 'storage',
    });
  };

  const handlePickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const err = validateUploadFile(file, 'image');
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setPhotoFile(file);
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoPreviewUrl(URL.createObjectURL(file));
    e.target.value = '';
  };

  const handleSendP2PFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeConvId || !activePeerUid || !p2pManagerRef.current) return;

    const err = validateUploadFile(file, 'file');
    if (err) {
      setError(err);
      return;
    }

    setError(null);
    // Track fallback file by latest transfer ID via ref capture
    const ok = await p2pManagerRef.current.sendFile(file);
    if (ok) {
      await sendMessage(activeConvId, currentProfile, activePeerUid, {
        type: 'file',
        fileName: file.name,
        mediaMime: file.type || 'application/octet-stream',
        mediaSize: file.size,
        transferMode: 'p2p',
        text: `Sent directly via P2P: ${file.name}`,
      });
    } else {
      // Save file so user can trigger cloud fallback with 1 tap
      setPendingFallbackFiles((prev) => ({ ...prev, [file.name]: file }));
    }
  };

  const handleCloudFileUpload = async (file: File) => {
    if (!activeConvId || !activePeerUid) return;
    const err = validateUploadFile(file, 'file');
    if (err) {
      setError(err);
      return;
    }
    setSending(true);
    setError(null);
    try {
      const uploaded = await uploadMediaFile(file, 'files', currentProfile.uid, 'file');
      await sendMessage(activeConvId, currentProfile, activePeerUid, {
        type: 'file',
        mediaUrl: uploaded.url,
        mediaMime: uploaded.mimeType,
        mediaSize: uploaded.size,
        fileName: uploaded.fileName,
        transferMode: 'storage',
        text: `Shared via cloud fallback: ${uploaded.fileName}`,
      });
      setPendingFallbackFiles((prev) => {
        const copy = { ...prev };
        delete copy[file.name];
        return copy;
      });
    } catch (uploadErr) {
      setError(extractErrorMessage(uploadErr));
    } finally {
      setSending(false);
    }
  };

  const transferList = Object.values(transfers).filter(
    (t) => t.conversationId === activeConvId,
  );

  const filteredDirectory = directory.filter(
    (p) =>
      !dirSearch.trim() ||
      p.displayName.toLowerCase().includes(dirSearch.toLowerCase()) ||
      p.username.toLowerCase().includes(dirSearch.toLowerCase()),
  );

  return (
    <div className="h-[calc(100dvh-4rem)] lg:h-dvh flex bg-black overflow-hidden">
      {/* Conversation List Pane */}
      <aside
        className={`${
          activeConvId ? 'hidden md:flex' : 'flex'
        } flex-col w-full md:w-80 shrink-0 border-r border-neutral-900 bg-black`}
      >
        <div className="h-14 px-4 border-b border-neutral-900 flex items-center justify-between shrink-0">
          <h1 className="font-display text-lg font-semibold text-white">Messages</h1>
          <button
            type="button"
            onClick={() => void openNewChatModal()}
            aria-label="New conversation"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-neutral-900">
          {conversations.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-neutral-400">No conversations yet</p>
              <p className="text-xs text-neutral-600">
                Start a private chat for text, voice messages, photos, and direct P2P file sharing.
              </p>
              <button
                type="button"
                onClick={() => void openNewChatModal()}
                className="px-4 py-2 text-xs font-semibold border border-neutral-700 rounded-lg text-white hover:bg-neutral-900"
              >
                Start a conversation
              </button>
            </div>
          ) : (
            conversations.map((conv) => {
              const otherUid = conv.memberIds.find((uid) => uid !== currentProfile.uid) || '';
              const peer = peerProfiles[otherUid];
              const isSelected = conv.id === activeConvId;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setActiveConvId(conv.id)}
                  className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors hover:bg-neutral-950 ${
                    isSelected ? 'bg-neutral-950' : ''
                  }`}
                >
                  <Avatar
                    src={peer?.photoUrl}
                    name={peer?.displayName || 'Member'}
                    size="md"
                    showPresence
                    isOnline={peer?.isOnline}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white truncate">
                        {peer?.displayName || 'Loading…'}
                      </span>
                      <span className="text-[11px] text-neutral-500 tabular-nums shrink-0">
                        {formatRelativeTime(conv.lastMessageAt)}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 truncate mt-0.5">
                      {conv.lastMessageText || 'No messages yet'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Active Chat Pane — NO audio/video calling features */}
      <section
        className={`${
          activeConvId ? 'flex' : 'hidden md:flex'
        } flex-col flex-1 min-w-0 bg-black`}
      >
        {!activeConvId ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
            <h2 className="text-base font-semibold text-white">Private Messenger</h2>
            <p className="text-sm text-neutral-500 max-w-sm">
              Select a conversation to send text, photos, links, voice notes, or peer-to-peer files. Audio and video calling are disabled by design.
            </p>
          </div>
        ) : (
          <>
            {/* Chat Header (Strictly NO Call Buttons) */}
            <header className="h-14 px-4 border-b border-neutral-900 flex items-center justify-between gap-3 shrink-0 bg-black/90 backdrop-blur-md">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveConvId(null)}
                  aria-label="Back to conversations"
                  className="md:hidden p-2 -ml-2 text-neutral-400 hover:text-white rounded-lg"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => activePeer && onOpenProfile(activePeer.uid)}
                  className="flex items-center gap-2.5 min-w-0 text-left"
                >
                  <Avatar
                    src={activePeer?.photoUrl}
                    name={activePeer?.displayName || 'Member'}
                    size="sm"
                    showPresence
                    isOnline={activePeer?.isOnline}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {activePeer?.displayName || 'Member'}
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {activePeer?.isOnline ? 'Online' : 'Offline'}
                    </div>
                  </div>
                </button>
              </div>

              <button
                type="button"
                onClick={() => p2pInputRef.current?.click()}
                title="Send file directly peer-to-peer via WebRTC DataChannel"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>P2P File</span>
              </button>
            </header>

            {usingCachedMessages && (
              <div className="px-4 py-1.5 bg-neutral-950 border-b border-neutral-900 text-[11px] text-amber-300">
                Showing locally cached messages
              </div>
            )}

            {/* Active P2P Transfer Bars */}
            {transferList.length > 0 && (
              <div className="border-b border-neutral-900 bg-neutral-950 px-4 py-2.5 space-y-2">
                {transferList.map((tr) => (
                  <div key={tr.transferId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-neutral-200 truncate">
                        {tr.direction === 'send' ? 'Sending P2P:' : 'Receiving P2P:'} {tr.fileName}{' '}
                        <span className="text-neutral-500 tabular-nums">({formatBytes(tr.fileSize)})</span>
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] text-neutral-400 tabular-nums capitalize">
                          {tr.status === 'transferring' ? `${tr.progress}%` : tr.status}
                        </span>
                        {(tr.status === 'connecting' || tr.status === 'transferring') && (
                          <button
                            type="button"
                            onClick={() => p2pManagerRef.current?.cancelTransfer(tr.transferId)}
                            className="text-[11px] text-rose-400 hover:text-rose-300"
                          >
                            Cancel
                          </button>
                        )}
                        {tr.status === 'completed' && tr.downloadUrl && (
                          <a
                            href={tr.downloadUrl}
                            download={tr.fileName}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 hover:underline"
                          >
                            <Download className="w-3 h-3" />
                            Save
                          </a>
                        )}
                      </div>
                    </div>
                    {(tr.status === 'connecting' || tr.status === 'transferring') && (
                      <div className="h-1 bg-neutral-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-white transition-all duration-150"
                          style={{ width: `${tr.progress}%` }}
                        />
                      </div>
                    )}
                    {tr.status === 'fallback' && pendingFallbackFiles[tr.fileName] && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-amber-300">
                        <span>{tr.error || 'Peer unreachable directly.'}</span>
                        <button
                          type="button"
                          onClick={() => void handleCloudFileUpload(pendingFallbackFiles[tr.fileName])}
                          className="underline font-medium hover:text-white shrink-0"
                        >
                          Upload via cloud fallback
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
              {messages.length === 0 ? (
                <div className="py-16 text-center text-xs text-neutral-500">
                  No messages yet. Say hello below.
                </div>
              ) : (
                messages.map((msg) => {
                  const mine = msg.senderId === currentProfile.uid;
                  const safeLink = msg.linkUrl ? sanitizeSafeUrl(msg.linkUrl) : '';
                  const safeMedia = msg.mediaUrl ? sanitizeSafeUrl(msg.mediaUrl) : '';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 space-y-2 ${
                          mine
                            ? 'bg-white text-black rounded-br-sm'
                            : 'bg-neutral-900 text-neutral-100 border border-neutral-800 rounded-bl-sm'
                        }`}
                      >
                        {msg.type === 'image' && safeMedia && (
                          <button
                            type="button"
                            onClick={() => setLightboxUrl(safeMedia)}
                            className="block rounded-xl overflow-hidden max-w-xs"
                          >
                            <CachedImage
                              src={safeMedia}
                              alt={msg.fileName || 'Shared photo'}
                              className="w-full max-h-72 object-cover"
                            />
                          </button>
                        )}

                        {msg.type === 'voice' && safeMedia && (
                          <VoiceMessagePlayer
                            src={safeMedia}
                            durationHint={msg.mediaDuration}
                            inverted={mine}
                          />
                        )}

                        {msg.type === 'file' && (
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <div className="font-medium truncate">{msg.fileName || 'Attachment'}</div>
                              <div className={`text-[11px] tabular-nums ${mine ? 'text-neutral-600' : 'text-neutral-400'}`}>
                                {formatBytes(msg.mediaSize)} ·{' '}
                                {msg.transferMode === 'p2p' ? 'Direct P2P' : 'Cloud upload'}
                              </div>
                            </div>
                            {safeMedia && (
                              <a
                                href={safeMedia}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium shrink-0 ${
                                  mine ? 'bg-black text-white' : 'bg-white text-black'
                                }`}
                              >
                                <Download className="w-3 h-3" />
                                <span>Open</span>
                              </a>
                            )}
                          </div>
                        )}

                        {msg.text && (
                          <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                            {msg.text}
                          </p>
                        )}

                        {safeLink && (
                          <a
                            href={safeLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs border transition-colors ${
                              mine
                                ? 'border-neutral-300 bg-neutral-100 text-neutral-900 hover:bg-neutral-200'
                                : 'border-neutral-700 bg-black text-neutral-200 hover:border-neutral-500'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate">{msg.linkTitle || msg.linkDomain}</div>
                              <div className={`text-[10px] truncate ${mine ? 'text-neutral-600' : 'text-neutral-500'}`}>
                                {msg.linkDomain}
                              </div>
                            </div>
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          </a>
                        )}
                      </div>

                      <div className="flex items-center gap-1 mt-1 px-1 text-[10px] text-neutral-500 tabular-nums">
                        <span>{formatClockTime(msg.createdAt)}</span>
                        {mine && (
                          msg.status === 'seen' ? (
                            <CheckCheck className="w-3 h-3 text-emerald-400" aria-label="Seen" />
                          ) : msg.status === 'delivered' ? (
                            <CheckCheck className="w-3 h-3 text-neutral-400" aria-label="Delivered" />
                          ) : (
                            <Check className="w-3 h-3 text-neutral-500" aria-label="Sent" />
                          )
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <div className="border-t border-neutral-900 bg-black p-3 space-y-2.5 shrink-0">
              {error && (
                <div className="flex items-center justify-between gap-2 text-xs text-rose-400 px-1">
                  <span>{error}</span>
                  <button type="button" onClick={() => setError(null)} className="text-neutral-500 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {photoPreviewUrl && (
                <div className="relative inline-block">
                  <img
                    src={photoPreviewUrl}
                    alt="Selected chat photo preview"
                    className="h-24 rounded-lg border border-neutral-800 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoFile(null);
                      URL.revokeObjectURL(photoPreviewUrl);
                      setPhotoPreviewUrl('');
                    }}
                    aria-label="Remove selected photo"
                    className="absolute -top-2 -right-2 p-1 bg-neutral-900 border border-neutral-700 rounded-full text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {showVoice ? (
                <VoiceRecorder
                  onSend={handleSendVoice}
                  onCancel={() => setShowVoice(false)}
                  disabled={sending}
                />
              ) : (
                <form
                  onSubmit={(e) => void handleSendTextOrPhoto(e)}
                  className="flex items-center gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    aria-label="Send photo"
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 rounded-lg transition-colors"
                  >
                    <ImageIcon className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVoice(true)}
                    aria-label="Record voice message"
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 rounded-lg transition-colors"
                  >
                    <Mic className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => cloudFileInputRef.current?.click()}
                    aria-label="Upload file"
                    title="Upload file via cloud storage"
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 rounded-lg transition-colors"
                  >
                    <FileUp className="w-4 h-4" />
                  </button>

                  <input
                    type="text"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    maxLength={MAX_MESSAGE_TEXT_LEN}
                    placeholder="Write a message or paste a link..."
                    className="flex-1 min-w-0 bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
                  />

                  <button
                    type="submit"
                    disabled={sending || (!text.trim() && !photoFile)}
                    aria-label="Send message"
                    className="min-w-[42px] min-h-[42px] flex items-center justify-center bg-white text-black rounded-xl hover:bg-neutral-200 disabled:opacity-40 transition-colors shrink-0"
                  >
                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </button>
                </form>
              )}

              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={handlePickPhoto}
              />
              <input
                ref={p2pInputRef}
                type="file"
                className="hidden"
                onChange={(e) => void handleSendP2PFile(e)}
              />
              <input
                ref={cloudFileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleCloudFileUpload(file);
                }}
              />
            </div>
          </>
        )}
      </section>

      {/* New Chat Directory Modal */}
      {showNewChat && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md border border-neutral-800 bg-neutral-950 rounded-xl overflow-hidden max-h-[80vh] flex flex-col">
            <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">New conversation</h3>
              <button
                type="button"
                onClick={() => setShowNewChat(false)}
                className="p-1.5 text-neutral-400 hover:text-white rounded-lg"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-neutral-900">
              <input
                type="search"
                value={dirSearch}
                onChange={(e) => setDirSearch(e.target.value)}
                placeholder="Search by name or @username..."
                className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
              />
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-neutral-900">
              {filteredDirectory.length === 0 ? (
                <p className="p-8 text-center text-xs text-neutral-500">No other members found yet.</p>
              ) : (
                filteredDirectory.map((person) => (
                  <button
                    key={person.uid}
                    type="button"
                    onClick={() => void handleSelectDirectoryUser(person)}
                    className="w-full px-4 py-3 flex items-center gap-3 hover:bg-neutral-900 transition-colors text-left"
                  >
                    <Avatar
                      src={person.photoUrl}
                      name={person.displayName}
                      size="sm"
                      showPresence
                      isOnline={person.isOnline}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">{person.displayName}</div>
                      <div className="text-xs text-neutral-500 truncate">@{person.username}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl('')}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl('')}
            aria-label="Close preview"
            className="absolute top-4 right-4 p-2.5 bg-neutral-900 border border-neutral-700 rounded-full text-white"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Full size chat image"
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded-lg"
          />
        </div>
      )}
    </div>
  );
};
