import React, { useEffect, useState } from 'react';
import { Flag, Globe, Heart, Loader2, Lock, MessageSquare, Pencil, Trash2, Users } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { PostMusicPlayer } from './PostMusicPlayer.tsx';
import { ReportModal } from './ReportModal.tsx';
import { UserBadges } from './UserBadges.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { usePlatform } from '../contexts/PlatformContext.tsx';
import { deletePostAudioFile } from '../lib/firebaseStorage.ts';
import { getPostPrivacyLabel, resolvePostPrivacy } from '../lib/postPrivacy.ts';
import {
  addComment,
  deleteComment,
  deletePost,
  listComments,
  togglePostLike,
  updatePost,
} from '../lib/localDb.ts';
import {
  deleteRealtimePost,
  deleteRealtimePostComment,
  friendlyRealtimeError,
  isRealtimeDbConfigured,
  publishPostComment,
  subscribePostComments,
  updateRealtimePost,
} from '../lib/realtimeDb.ts';
import type { LocalComment, LocalPost, LocalProfile, RealtimeCommentRecord } from '../lib/types.ts';
import {
  commentSchema,
  MAX_POST_CONTENT_LEN,
  MAX_POST_TITLE_LEN,
} from '../lib/validation.ts';
import { extractErrorMessage, formatPostDate } from '../lib/utils.ts';

interface PostCardProps {
  post: LocalPost;
  currentProfile: LocalProfile;
  onOpenProfile?: (id: string) => void;
  onPostUpdated: (post: LocalPost) => void;
  onPostDeleted: (postId: string) => void;
}

export const PostCard: React.FC<PostCardProps> = ({
  post,
  currentProfile,
  onOpenProfile,
  onPostUpdated,
  onPostDeleted,
}) => {
  const { authUser } = useLocalApp();
  const { getBadge } = usePlatform();
  const viewerId = authUser?.uid || currentProfile.id;
  const useRealtimeComments = Boolean(authUser && isRealtimeDbConfigured() && post.remoteSynced);
  const isOwner = authUser
    ? post.authorId === authUser.uid || (!post.remoteSynced && post.authorId === currentProfile.id)
    : post.authorId === currentProfile.id;
  const postPrivacy = resolvePostPrivacy(post);
  const privacyLabel = getPostPrivacyLabel(postPrivacy);
  const privacyIcon =
    postPrivacy === 'public' ? (
      <Globe className="w-3 h-3 shrink-0" />
    ) : postPrivacy === 'friends' ? (
      <Users className="w-3 h-3 shrink-0" />
    ) : (
      <Lock className="w-3 h-3 shrink-0" />
    );

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(post.title || '');
  const [editText, setEditText] = useState(post.description || post.content || '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState<LocalComment[]>([]);
  const [rtComments, setRtComments] = useState<RealtimeCommentRecord[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);

  // Sync live Firebase comments whenever the comments drawer is open on a synced post
  useEffect(() => {
    if (!showComments || !useRealtimeComments) return undefined;
    setLoadingComments(true);
    const unsub = subscribePostComments(
      post.authorId,
      post.id,
      (list) => {
        setRtComments(list);
        setLoadingComments(false);
        if (list.length !== post.commentsCount) {
          onPostUpdated({ ...post, commentsCount: list.length });
        }
      },
      (err) => {
        setActionError(friendlyRealtimeError(err));
        setLoadingComments(false);
      },
    );
    return unsub;
  }, [showComments, useRealtimeComments, post.authorId, post.id]);

  const handleToggleLike = async () => {
    setActionError(null);
    try {
      const updated = await togglePostLike(post.id);
      onPostUpdated(updated);
    } catch (err) {
      setActionError(extractErrorMessage(err));
    }
  };

  const handleToggleComments = async () => {
    const nextOpen = !showComments;
    setShowComments(nextOpen);
    if (nextOpen && !useRealtimeComments) {
      setLoadingComments(true);
      setActionError(null);
      try {
        const list = await listComments(post.id);
        setComments(list);
      } catch (err) {
        setActionError(extractErrorMessage(err));
      } finally {
        setLoadingComments(false);
      }
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = commentSchema.safeParse({ content: commentText });
    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message || 'Invalid comment.');
      return;
    }

    setSubmittingComment(true);
    setActionError(null);
    try {
      if (useRealtimeComments && authUser) {
        await publishPostComment({
          postAuthorId: post.authorId,
          postId: post.id,
          authorId: authUser.uid,
          authorName: currentProfile.displayName,
          authorUsername: currentProfile.username,
          authorPhotoURL: currentProfile.avatarRemoteUrl || authUser.photoURL || '',
          content: parsed.data.content,
        });
        setCommentText('');
      } else {
        const { comment, commentsCount } = await addComment({
          postId: post.id,
          author: currentProfile,
          content: parsed.data.content,
        });
        setComments((prev) => [...prev, comment]);
        setCommentText('');
        onPostUpdated({ ...post, commentsCount });
      }
    } catch (err) {
      setActionError(friendlyRealtimeError(err));
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (comment: { id: string; authorId: string }) => {
    if (comment.authorId !== viewerId) return;
    setActionError(null);
    try {
      if (useRealtimeComments && authUser) {
        await deleteRealtimePostComment(post.authorId, post.id, comment.id);
      } else {
        const nextCount = await deleteComment(post.id, comment.id);
        setComments((prev) => prev.filter((c) => c.id !== comment.id));
        onPostUpdated({ ...post, commentsCount: nextCount });
      }
    } catch (err) {
      setActionError(friendlyRealtimeError(err));
    }
  };

  const handleSaveEdit = async () => {
    const cleanTitle = editTitle.trim().slice(0, MAX_POST_TITLE_LEN);
    const cleanDesc = editText.trim().slice(0, MAX_POST_CONTENT_LEN);
    if (!cleanTitle && !cleanDesc && !post.mediaId) {
      setActionError('Post text cannot be empty when there is no photo.');
      return;
    }
    setSavingEdit(true);
    setActionError(null);
    try {
      if (authUser && isRealtimeDbConfigured() && post.remoteSynced && post.authorId === authUser.uid) {
        await updateRealtimePost({
          postId: post.id,
          authorId: post.authorId,
          privacy: post.privacy,
          storageBucket: post.storageBucket,
          title: cleanTitle,
          description: cleanDesc,
          content: cleanDesc,
        }).catch((err) => {
          throw new Error(friendlyRealtimeError(err));
        });
      }
      const updated = await updatePost(post.id, {
        title: cleanTitle,
        description: cleanDesc,
        content: cleanDesc,
      });
      onPostUpdated(updated);
      setEditing(false);
    } catch (err) {
      setActionError(extractErrorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeletePost = async () => {
    setActionError(null);
    try {
      if (authUser && isRealtimeDbConfigured() && post.remoteSynced && post.authorId === authUser.uid) {
        await deleteRealtimePost({
          postId: post.id,
          authorId: post.authorId,
          privacy: post.privacy,
          storageBucket: post.storageBucket,
        }).catch((err) => {
          throw new Error(friendlyRealtimeError(err));
        });
      }
      if (post.music?.source === 'upload' && post.music.storagePath && authUser && post.authorId === authUser.uid) {
        await deletePostAudioFile(post.music.storagePath);
      }
      await deletePost(post.id);
      onPostDeleted(post.id);
    } catch (err) {
      setActionError(extractErrorMessage(err));
    }
  };

  return (
    <article className="border-b border-neutral-900 px-4 py-4 sm:px-5 space-y-3 bg-black">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => onOpenProfile?.(post.authorId)}
          className="flex items-center gap-3 min-w-0 text-left group"
        >
          <Avatar
            mediaId={post.authorAvatarMediaId}
            remoteUrl={isOwner ? currentProfile.avatarRemoteUrl || post.authorPhotoURL : post.authorPhotoURL || null}
            name={post.authorName}
            size="md"
          />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white group-hover:underline flex items-center gap-1 min-w-0">
              <span className="truncate">{post.authorName}</span>
              <UserBadges badge={getBadge(post.authorId)} compact />
            </div>
            <div className="text-xs text-neutral-500 flex items-center gap-1.5 flex-wrap">
              <span className="truncate">@{post.authorUsername}</span>
              <span aria-hidden="true">·</span>
              <time className="whitespace-nowrap shrink-0 tabular-nums">
                {formatPostDate(post.createdAt)}
              </time>
              <span aria-hidden="true">·</span>
              <span
                title={`Visibility: ${privacyLabel}`}
                className="inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                {privacyIcon}
                <span>{privacyLabel}</span>
              </span>
            </div>
          </div>
        </button>

        {isOwner && !editing && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditTitle(post.title || '');
                setEditText(post.description || post.content || '');
                setEditing(true);
                setConfirmDelete(false);
              }}
              aria-label="Edit post"
              className="p-2 text-neutral-500 hover:text-white rounded-lg hover:bg-neutral-900 transition-colors"
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete((v) => !v)}
              aria-label="Delete post"
              className="p-2 text-neutral-500 hover:text-rose-400 rounded-lg hover:bg-neutral-900 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}
        {!isOwner && authUser && (
          <button
            type="button"
            onClick={() => setShowReportModal(true)}
            aria-label="Report post"
            title="Report post"
            className="p-2 text-neutral-600 hover:text-amber-300 rounded-lg hover:bg-neutral-900 transition-colors shrink-0"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Inline Delete Confirmation */}
      {confirmDelete && (
        <div className="flex items-center justify-between gap-3 border border-rose-500/30 bg-rose-950/20 rounded-xl px-3.5 py-2.5 text-xs">
          <span className="text-rose-200">Delete this post?</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="px-3 py-1.5 rounded-lg border border-neutral-800 text-neutral-300 hover:bg-neutral-900"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleDeletePost()}
              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-500"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Body / Inline Editor */}
      {editing ? (
        <div className="space-y-2.5">
          {(post.mediaId || editTitle) && (
            <label className="block space-y-1 text-xs text-neutral-400">
              <span>Title (optional)</span>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value.slice(0, MAX_POST_TITLE_LEN))}
                placeholder="Add a title…"
                className="w-full min-w-0 min-h-[40px] rounded-xl bg-neutral-950 border border-neutral-800 px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
              />
            </label>
          )}
          <label className="block space-y-1 text-xs text-neutral-400">
            {(post.mediaId || editTitle) && <span>Description (optional)</span>}
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value.slice(0, MAX_POST_CONTENT_LEN))}
              rows={3}
              placeholder={post.mediaId ? 'Write a description…' : 'Update post…'}
              className="w-full min-w-0 rounded-xl bg-neutral-950 border border-neutral-800 px-3 py-2 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 resize-y"
            />
          </label>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 text-xs text-neutral-300 border border-neutral-800 rounded-lg hover:bg-neutral-900"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSaveEdit()}
              disabled={savingEdit}
              className="px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
            >
              {savingEdit ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      ) : (
        (post.title || post.description || post.content) && (
          <div className="space-y-1.5">
            {post.title && (
              <h3 className="text-base font-semibold text-white break-words leading-snug">
                {post.title}
              </h3>
            )}
            {(post.description || post.content) && (
              <p className="text-[15px] text-neutral-100 whitespace-pre-wrap break-words leading-relaxed">
                {post.description || post.content}
              </p>
            )}
          </div>
        )
      )}

      {/* Uploaded Photo */}
      {post.mediaId && (
        <div className="rounded-xl overflow-hidden border border-neutral-900 bg-neutral-950">
          <CachedImage
            mediaId={post.mediaId}
            alt={post.title || `Photo by ${post.authorName}`}
            className="w-full max-h-[520px] object-cover"
          />
        </div>
      )}

      {/* Attached Music Player */}
      {post.music && <PostMusicPlayer music={post.music} />}

      {actionError && (
        <p role="alert" className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
          {actionError}
        </p>
      )}

      {/* Action Bar: Like & Comment */}
      <div className="flex items-center gap-4 pt-1">
        <button
          type="button"
          onClick={() => void handleToggleLike()}
          className={`min-h-[40px] inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            post.isLiked
              ? 'text-rose-400 bg-rose-950/25'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
          }`}
        >
          <Heart className={`w-4 h-4 ${post.isLiked ? 'fill-rose-400' : ''}`} />
          <span className="tabular-nums">{post.likesCount}</span>
          <span>{post.likesCount === 1 ? 'Like' : 'Likes'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleComments()}
          className={`min-h-[40px] inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            showComments
              ? 'text-white bg-neutral-900'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span className="tabular-nums">{post.commentsCount}</span>
          <span>{post.commentsCount === 1 ? 'Comment' : 'Comments'}</span>
        </button>
      </div>

      {/* Comments Drawer */}
      {showComments && (
        <div className="pt-3 border-t border-neutral-900 space-y-3">
          {loadingComments ? (
            <div className="flex items-center gap-2 text-xs text-neutral-500 py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading comments…
            </div>
          ) : (useRealtimeComments ? rtComments : comments).length === 0 ? (
            <p className="text-xs text-neutral-500">No comments yet. Add the first note below.</p>
          ) : (
            <div className="space-y-3">
              {(useRealtimeComments
                ? rtComments.map((c) => ({
                    id: c.id,
                    authorId: c.authorId,
                    authorName: c.authorName,
                    authorAvatarMediaId: null as string | null,
                    authorPhotoURL: c.authorPhotoURL || null,
                    content: c.content,
                    createdAt: c.createdAt,
                  }))
                : comments.map((c) => ({
                    id: c.id,
                    authorId: c.authorId,
                    authorName: c.authorName,
                    authorAvatarMediaId: c.authorAvatarMediaId,
                    authorPhotoURL: null as string | null,
                    content: c.content,
                    createdAt: c.createdAt,
                  }))
              ).map((c) => {
                const isCommentOwner = c.authorId === viewerId;
                return (
                  <div key={c.id} className="flex items-start gap-2.5">
                    <Avatar
                      mediaId={c.authorAvatarMediaId}
                      remoteUrl={c.authorPhotoURL}
                      name={c.authorName}
                      size="xs"
                    />
                    <div className="flex-1 min-w-0 bg-neutral-950 border border-neutral-900 rounded-xl px-3 py-2 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white truncate">
                          {c.authorName}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-neutral-500 tabular-nums">
                            {formatPostDate(c.createdAt)}
                          </span>
                          {isCommentOwner && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteComment(c)}
                              aria-label="Delete comment"
                              className="text-neutral-600 hover:text-rose-400"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-neutral-200 whitespace-pre-wrap break-words leading-relaxed">
                        {c.content}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <form onSubmit={(e) => void handleAddComment(e)} className="flex items-center gap-2 pt-1">
            <Avatar
              mediaId={currentProfile.avatarMediaId}
              remoteUrl={currentProfile.avatarRemoteUrl}
              name={currentProfile.displayName}
              size="xs"
            />
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Write a comment…"
              className="flex-1 min-h-[40px] bg-neutral-950 border border-neutral-800 rounded-lg px-3 text-xs text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
            />
            <button
              type="submit"
              disabled={!commentText.trim() || submittingComment}
              className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-40 transition-colors shrink-0"
            >
              Send
            </button>
          </form>
        </div>
      )}
      {showReportModal && authUser && (
        <ReportModal
          reporterUid={authUser.uid}
          targetType="post"
          targetId={post.id}
          targetLabel={post.title || `Post by @${post.authorUsername}`}
          onClose={() => setShowReportModal(false)}
        />
      )}
    </article>
  );
};
