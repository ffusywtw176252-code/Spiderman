import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  Search,
  Send,
  Share2,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { buildPostShareText, buildPostShareUrl, copyTextSafely } from '../lib/reactions.ts';
import { sendRealtimeChatMessage } from '../lib/messageSync.ts';
import {
  getConversationId,
  getRealtimeUser,
  isRealtimeDbConfigured,
  publishRealtimePost,
  subscribeFriends,
} from '../lib/realtimeDb.ts';
import type {
  LocalPost,
  LocalProfile,
  RealtimeFriend,
  RealtimePostRecord,
  RealtimeUserProfile,
} from '../lib/types.ts';
import { generateId } from '../lib/utils.ts';

interface SharePostModalProps {
  open: boolean;
  post: LocalPost;
  currentProfile: LocalProfile;
  authUid: string | null;
  authPhotoURL?: string | null;
  onClose: () => void;
  onSharedToFriends?: (post: LocalPost) => void;
}

export const SharePostModal: React.FC<SharePostModalProps> = ({
  open,
  post,
  currentProfile,
  authUid,
  authPhotoURL,
  onClose,
  onSharedToFriends,
}) => {
  const [mode, setMode] = useState<'menu' | 'messages'>('menu');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sharingFriends, setSharingFriends] = useState(false);

  // Friends picker for Spiderman Messages
  const [friends, setFriends] = useState<RealtimeFriend[]>([]);
  const [usersById, setUsersById] = useState<Record<string, RealtimeUserProfile>>({});
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [sendingMsg, setSendingMsg] = useState(false);

  const shareUrl = buildPostShareUrl(post.id);
  const shareText = buildPostShareText({
    authorName: post.authorName,
    title: post.title,
    description: post.description,
    content: post.content,
  });
  const combinedShare = `${shareText}\n${shareUrl}`;

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(combinedShare)}`;
  const facebookUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(shareText)}`;
  const messengerUrl = `https://www.messenger.com/t/?link=${encodeURIComponent(shareUrl)}`;

  useEffect(() => {
    if (!open) return undefined;
    setMode('menu');
    setStatusMessage(null);
    setErrorMessage(null);
    setSelectedUids([]);
    setSearch('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || mode !== 'messages' || !authUid || !isRealtimeDbConfigured()) return undefined;
    setLoadingFriends(true);
    const unsub = subscribeFriends(
      authUid,
      (list) => {
        setFriends(list);
        setLoadingFriends(false);
        void Promise.all(
          list.map(async (fr) => {
            try {
              const u = await getRealtimeUser(fr.friendUid);
              return u;
            } catch {
              return null;
            }
          }),
        ).then((users) => {
          const map: Record<string, RealtimeUserProfile> = {};
          for (const u of users) {
            if (u?.uid) map[u.uid] = u;
          }
          setUsersById(map);
        });
      },
      () => {
        setLoadingFriends(false);
        setErrorMessage('Could not load friends list.');
      },
    );
    return unsub;
  }, [open, mode, authUid]);

  if (!open) return null;

  const handleCopyLink = async () => {
    setErrorMessage(null);
    const ok = await copyTextSafely(shareUrl);
    if (ok) {
      setStatusMessage('Link copied to clipboard.');
    } else {
      setErrorMessage('Could not copy link automatically.');
    }
  };

  const handleShareToSpidermanFriends = async () => {
    if (!authUid || !isRealtimeDbConfigured()) {
      setErrorMessage('Please sign in to share posts with your Spiderman friends.');
      return;
    }
    setSharingFriends(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const now = Date.now();
      const postId = generateId('post');
      const snippet = (post.description || post.content || '').trim();
      const newContent = [
        `Shared a post from @${post.authorUsername}`,
        post.title ? `"${post.title}"` : '',
        snippet ? snippet.slice(0, 300) : '',
        shareUrl,
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 2400);

      const rtRecord: RealtimePostRecord = {
        id: postId,
        authorId: authUid,
        authorName: currentProfile.displayName,
        authorUsername: currentProfile.username,
        authorPhotoURL: currentProfile.avatarRemoteUrl || authPhotoURL || '',
        title: post.title ? `Shared: ${post.title}`.slice(0, 120) : '',
        description: newContent,
        content: newContent,
        hasPhoto: false,
        mimeType: null,
        mediaSize: null,
        mediaChunks: null,
        privacy: 'friends',
        storageBucket: 'friends',
        createdAt: now,
        updatedAt: now,
      };
      await publishRealtimePost(rtRecord);
      onSharedToFriends?.({
        id: postId,
        authorId: authUid,
        authorName: currentProfile.displayName,
        authorUsername: currentProfile.username,
        authorAvatarMediaId: currentProfile.avatarMediaId,
        authorPhotoURL: currentProfile.avatarRemoteUrl || authPhotoURL || null,
        title: rtRecord.title,
        description: rtRecord.description,
        content: rtRecord.content,
        mediaId: null,
        privacy: 'friends',
        storageBucket: 'friends',
        remoteSynced: true,
        isLiked: false,
        likesCount: 0,
        commentsCount: 0,
        createdAt: now,
        updatedAt: now,
      });
      setStatusMessage('Shared to your Spiderman friends.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not share post.');
    } finally {
      setSharingFriends(false);
    }
  };

  const handleSendToMessages = async () => {
    if (!authUid || selectedUids.length === 0) return;
    setSendingMsg(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      for (const friendUid of selectedUids) {
        const convId = getConversationId(authUid, friendUid);
        await sendRealtimeChatMessage({
          conversationId: convId,
          senderId: authUid,
          recipientId: friendUid,
          type: 'link',
          linkRaw: shareUrl,
          text: `${shareText}\n${shareUrl}`,
        });
      }
      const count = selectedUids.length;
      setSelectedUids([]);
      setMode('menu');
      setStatusMessage(
        count === 1 ? 'Sent post link in Messages.' : `Sent post link to ${count} friends.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleNativeShare = async () => {
    setErrorMessage(null);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: post.title || `Post by ${post.authorName}`,
          text: shareText,
          url: shareUrl,
        });
        setStatusMessage('Post shared.');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    await handleCopyLink();
  };

  const filteredFriends = friends.filter((f) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const u = usersById[f.friendUid];
    return (
      u?.displayName?.toLowerCase().includes(q) ||
      u?.username?.toLowerCase().includes(q)
    );
  });

  const toggleFriend = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Share post"
    >
      <div
        className="w-full sm:max-w-md max-h-[86dvh] bg-neutral-950 border border-neutral-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-4 h-4 text-neutral-300 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">
              {mode === 'messages' ? 'Send in Spiderman Messages' : 'Share Post'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {statusMessage && (
            <div
              role="status"
              className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-xl px-3 py-2.5"
            >
              <Check className="w-4 h-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {errorMessage && (
            <p
              role="alert"
              className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-xl px-3 py-2.5"
            >
              {errorMessage}
            </p>
          )}

          {mode === 'menu' ? (
            <>
              {/* Post preview */}
              <div className="rounded-xl border border-neutral-900 bg-black px-3 py-2.5 space-y-1">
                <div className="text-xs font-semibold text-white truncate">{post.authorName}</div>
                <p className="text-xs text-neutral-400 line-clamp-2 break-words">
                  {post.title || post.description || post.content || 'Photo post'}
                </p>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-black border border-neutral-900 hover:border-neutral-700 hover:bg-neutral-900 flex items-center gap-3 text-left text-sm text-white transition-colors"
                >
                  <Copy className="w-4 h-4 text-neutral-300 shrink-0" />
                  <span className="flex-1">Copy Link</span>
                </button>

                <button
                  type="button"
                  disabled={sharingFriends}
                  onClick={() => void handleShareToSpidermanFriends()}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-black border border-neutral-900 hover:border-neutral-700 hover:bg-neutral-900 flex items-center gap-3 text-left text-sm text-white transition-colors disabled:opacity-50"
                >
                  {sharingFriends ? (
                    <Loader2 className="w-4 h-4 text-neutral-300 animate-spin shrink-0" />
                  ) : (
                    <Users className="w-4 h-4 text-neutral-300 shrink-0" />
                  )}
                  <span className="flex-1">Share to Spiderman Friends</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!authUid) {
                      setErrorMessage('Please sign in to send posts in Spiderman Messages.');
                      return;
                    }
                    setErrorMessage(null);
                    setMode('messages');
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-black border border-neutral-900 hover:border-neutral-700 hover:bg-neutral-900 flex items-center gap-3 text-left text-sm text-white transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-neutral-300 shrink-0" />
                  <span className="flex-1">Share to Spiderman Messages</span>
                </button>

                <div className="pt-1.5 grid grid-cols-3 gap-2">
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setStatusMessage('Opening WhatsApp…')}
                    className="min-h-[60px] px-2 py-2.5 rounded-xl bg-black border border-neutral-900 hover:border-neutral-700 hover:bg-neutral-900 flex flex-col items-center justify-center gap-1 text-center text-xs text-neutral-200 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4 text-emerald-400" />
                    <span>WhatsApp</span>
                  </a>

                  <a
                    href={facebookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setStatusMessage('Opening Facebook…')}
                    className="min-h-[60px] px-2 py-2.5 rounded-xl bg-black border border-neutral-900 hover:border-neutral-700 hover:bg-neutral-900 flex flex-col items-center justify-center gap-1 text-center text-xs text-neutral-200 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4 text-sky-400" />
                    <span>Facebook</span>
                  </a>

                  <a
                    href={messengerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setStatusMessage('Opening Messenger…')}
                    className="min-h-[60px] px-2 py-2.5 rounded-xl bg-black border border-neutral-900 hover:border-neutral-700 hover:bg-neutral-900 flex flex-col items-center justify-center gap-1 text-center text-xs text-neutral-200 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4 text-indigo-400" />
                    <span>Messenger</span>
                  </a>
                </div>

                <button
                  type="button"
                  onClick={() => void handleNativeShare()}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-white text-black font-semibold hover:bg-neutral-200 flex items-center justify-center gap-2 text-xs transition-colors mt-1"
                >
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>More / Android Share Sheet</span>
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search accepted friends…"
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                />
              </div>

              {loadingFriends ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-neutral-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading friends…
                </div>
              ) : filteredFriends.length === 0 ? (
                <p className="py-8 text-center text-xs text-neutral-500">
                  No accepted friends found.
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-1">
                  {filteredFriends.map((fr) => {
                    const u = usersById[fr.friendUid];
                    const name = u?.displayName || 'Member';
                    const checked = selectedUids.includes(fr.friendUid);
                    return (
                      <button
                        key={fr.friendUid}
                        type="button"
                        onClick={() => toggleFriend(fr.friendUid)}
                        className={`w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors ${
                          checked
                            ? 'bg-neutral-900 border border-neutral-700'
                            : 'hover:bg-neutral-900/60 border border-transparent'
                        }`}
                      >
                        <Avatar userId={fr.friendUid} remoteUrl={u?.photoURL || null} name={name} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-white truncate">{name}</div>
                          <div className="text-xs text-neutral-500 truncate">
                            @{u?.username || fr.friendUid.slice(0, 8)}
                          </div>
                        </div>
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            checked ? 'bg-white border-white text-black' : 'border-neutral-700'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center gap-2 pt-2 border-t border-neutral-900">
                <button
                  type="button"
                  onClick={() => setMode('menu')}
                  className="min-h-[40px] px-4 rounded-xl border border-neutral-800 text-xs text-neutral-300 hover:bg-neutral-900"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={selectedUids.length === 0 || sendingMsg}
                  onClick={() => void handleSendToMessages()}
                  className="flex-1 min-h-[40px] px-4 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-neutral-200 disabled:opacity-40"
                >
                  {sendingMsg ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>
                    Send{selectedUids.length > 0 ? ` (${selectedUids.length})` : ''}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
