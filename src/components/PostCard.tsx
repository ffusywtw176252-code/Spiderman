import React, { useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  Heart,
  MessageSquare,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import {
  addComment,
  checkIsPostLiked,
  deleteComment,
  deletePost,
  fetchComments,
  incrementPostShare,
  togglePostLike,
  updatePost,
} from '../lib/dataService.ts';
import type { Post, PostComment, PublicProfile } from '../lib/types.ts';
import { MAX_COMMENT_LEN, MAX_POST_CONTENT_LEN, sanitizeSafeUrl } from '../lib/validation.ts';
import { extractErrorMessage, formatRelativeTime } from '../lib/utils.ts';

interface PostCardProps {
  post: Post;
  currentProfile: PublicProfile;
  onOpenProfile: (uid: string) => void;
  onDeleted: (postId: string) => void;
  onUpdated: (postId: string, content: string) => void;
}

export const PostCard: React.FC<PostCardProps> = ({
  post,
  currentProfile,
  onOpenProfile,
  onDeleted,
  onUpdated,
}) => {
  const isOwner = post.authorId === currentProfile.uid;
  const [liked, setLiked] = useState(false);
  const [likesCount, setLikesCount] = useState(post.likesCount);
  const [commentsCount, setCommentsCount] = useState(post.commentsCount);
  const [sharesCount, setSharesCount] = useState(post.sharesCount);
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState(post.content);
  const [savingEdit, setSavingEdit] = useState(false);
  const [shareFeedback, setShareFeedback] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setLikesCount(post.likesCount);
    setCommentsCount(post.commentsCount);
    setSharesCount(post.sharesCount);
  }, [post.likesCount, post.commentsCount, post.sharesCount]);

  useEffect(() => {
    let active = true;
    void checkIsPostLiked(post.id, currentProfile.uid).then((isLiked) => {
      if (active) setLiked(isLiked);
    });
    return () => {
      active = false;
    };
  }, [post.id, currentProfile.uid]);

  const handleLike = async () => {
    setActionError(null);
    const prevLiked = liked;
    setLiked(!prevLiked);
    setLikesCount((c) => Math.max(0, c + (prevLiked ? -1 : 1)));
    try {
      await togglePostLike(post, currentProfile, prevLiked);
    } catch (err) {
      setLiked(prevLiked);
      setLikesCount((c) => Math.max(0, c + (prevLiked ? 1 : -1)));
      setActionError(extractErrorMessage(err));
    }
  };

  const handleToggleComments = async () => {
    const next = !showComments;
    setShowComments(next);
    if (next && comments.length === 0) {
      setLoadingComments(true);
      try {
        const list = await fetchComments(post.id);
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
    const trimmed = commentText.trim();
    if (!trimmed) return;
    setPostingComment(true);
    setActionError(null);
    try {
      const created = await addComment(post, currentProfile, trimmed);
      setComments((prev) => [...prev, created]);
      setCommentsCount((c) => c + 1);
      setCommentText('');
    } catch (err) {
      setActionError(extractErrorMessage(err));
    } finally {
      setPostingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await deleteComment(post.id, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      setCommentsCount((c) => Math.max(0, c - 1));
    } catch (err) {
      setActionError(extractErrorMessage(err));
    }
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/#/@${post.authorUsername}?post=${post.id}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      }
      await incrementPostShare(post.id);
      setSharesCount((c) => c + 1);
      setShareFeedback(true);
      window.setTimeout(() => setShareFeedback(false), 1800);
    } catch (err) {
      setActionError(extractErrorMessage(err));
    }
  };

  const handleSaveEdit = async () => {
    setSavingEdit(true);
    setActionError(null);
    try {
      await updatePost(post.id, {
        content: editContent,
        mediaType: post.mediaType,
        mediaUrl: post.mediaUrl,
        videoProvider: post.videoProvider,
        videoEmbedUrl: post.videoEmbedUrl,
        visibility: post.visibility,
      });
      onUpdated(post.id, editContent.trim());
      setEditing(false);
    } catch (err) {
      setActionError(extractErrorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    setActionError(null);
    try {
      await deletePost(post);
      onDeleted(post.id);
    } catch (err) {
      setActionError(extractErrorMessage(err));
    }
  };

  const safeVideoEmbed = post.videoEmbedUrl ? sanitizeSafeUrl(post.videoEmbedUrl) : '';

  return (
    <article className="border-b border-neutral-900 bg-black p-4 sm:p-5 space-y-3.5 animate-fade-in">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => onOpenProfile(post.authorId)}
          className="flex items-center gap-3 text-left min-w-0 group"
        >
          <Avatar src={post.authorPhotoUrl} name={post.authorName} size="md" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-sm font-semibold text-white group-hover:underline truncate">
                {post.authorName}
              </span>
              <span className="text-xs text-neutral-500 truncate">@{post.authorUsername}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-neutral-500 tabular-nums">
              <span>{formatRelativeTime(post.createdAt)}</span>
              {post.visibility !== 'public' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Private</span>
                </>
              )}
              {post.isCachedOffline && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-300">Cached offline</span>
                </>
              )}
            </div>
          </div>
        </button>

        {isOwner && !editing && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditContent(post.content);
                setEditing(true);
              }}
              aria-label="Edit post"
              className="p-2 text-neutral-500 hover:text-white rounded-lg hover:bg-neutral-900 transition-colors"
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              aria-label="Delete post"
              className="p-2 text-neutral-500 hover:text-rose-400 rounded-lg hover:bg-neutral-900 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Body or inline editor */}
      {editing ? (
        <div className="space-y-2.5 pl-0 sm:pl-[52px]">
          <textarea
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            maxLength={MAX_POST_CONTENT_LEN}
            rows={3}
            className="w-full bg-neutral-950 border border-neutral-800 rounded-lg p-3 text-sm text-white focus:outline-none focus:border-neutral-600"
          />
          <div className="flex items-center gap-2 justify-end">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 text-xs text-neutral-400 hover:text-white rounded-lg"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => void handleSaveEdit()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{savingEdit ? 'Saving...' : 'Save'}</span>
            </button>
          </div>
        </div>
      ) : (
        post.content && (
          <p className="text-[15px] text-neutral-100 whitespace-pre-wrap leading-relaxed break-words sm:pl-[52px]">
            {post.content}
          </p>
        )
      )}

      {/* Media */}
      {post.mediaType === 'image' && post.mediaUrl && (
        <div className="sm:pl-[52px]">
          <div className="rounded-xl overflow-hidden border border-neutral-900 bg-neutral-950">
            <CachedImage
              src={post.mediaUrl}
              alt={`Photo shared by ${post.authorName}`}
              onClick={() => setLightboxOpen(true)}
              className="w-full max-h-[520px] object-cover cursor-zoom-in"
              fallbackClassName="w-full h-56"
            />
          </div>
        </div>
      )}

      {post.mediaType === 'video' && safeVideoEmbed && (
        <div className="sm:pl-[52px]">
          <div className="aspect-video w-full rounded-xl overflow-hidden border border-neutral-900 bg-black">
            {post.videoProvider === 'mp4' ? (
              <video
                src={safeVideoEmbed}
                controls
                preload="metadata"
                className="w-full h-full object-contain bg-black"
              />
            ) : (
              <iframe
                src={safeVideoEmbed}
                title={`Video by ${post.authorName}`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                loading="lazy"
                className="w-full h-full border-0"
              />
            )}
          </div>
        </div>
      )}

      {actionError && (
        <p className="text-xs text-rose-400 sm:pl-[52px]">{actionError}</p>
      )}

      {/* Action Bar */}
      <div className="flex items-center gap-6 pt-1 sm:pl-[52px] text-neutral-400">
        <button
          type="button"
          onClick={() => void handleLike()}
          className={`inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium transition-colors tabular-nums ${
            liked ? 'text-rose-500' : 'hover:text-white'
          }`}
        >
          <Heart className={`w-4 h-4 ${liked ? 'fill-rose-500' : ''}`} />
          <span>{likesCount}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleComments()}
          className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium hover:text-white transition-colors tabular-nums"
        >
          <MessageSquare className="w-4 h-4" />
          <span>{commentsCount}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleShare()}
          className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium hover:text-white transition-colors tabular-nums"
        >
          {shareFeedback ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
          <span>{shareFeedback ? 'Copied' : sharesCount}</span>
        </button>
      </div>

      {/* Comments Drawer */}
      {showComments && (
        <div className="sm:pl-[52px] pt-3 border-t border-neutral-900 space-y-3">
          <form onSubmit={(e) => void handleAddComment(e)} className="flex items-center gap-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              maxLength={MAX_COMMENT_LEN}
              placeholder="Write a comment..."
              className="flex-1 bg-neutral-950 border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
            />
            <button
              type="submit"
              disabled={postingComment || !commentText.trim()}
              className="px-3.5 py-2 text-xs font-medium bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {postingComment ? 'Sending...' : 'Reply'}
            </button>
          </form>

          {loadingComments ? (
            <p className="text-xs text-neutral-500">Loading comments…</p>
          ) : comments.length === 0 ? (
            <p className="text-xs text-neutral-500">No comments yet.</p>
          ) : (
            <div className="space-y-3">
              {comments.map((cmt) => (
                <div key={cmt.id} className="flex items-start gap-2.5">
                  <Avatar src={cmt.authorPhotoUrl} name={cmt.authorName} size="sm" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(cmt.authorId)}
                          className="font-semibold text-white hover:underline truncate"
                        >
                          {cmt.authorName}
                        </button>
                        <span className="text-neutral-500 tabular-nums">
                          {formatRelativeTime(cmt.createdAt)}
                        </span>
                      </div>
                      {cmt.authorId === currentProfile.uid && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteComment(cmt.id)}
                          aria-label="Delete comment"
                          className="text-neutral-600 hover:text-rose-400 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-neutral-300 mt-0.5 break-words">{cmt.content}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Lightbox */}
      {lightboxOpen && post.mediaUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close image preview"
            className="absolute top-4 right-4 p-2.5 bg-neutral-900 text-white rounded-full border border-neutral-700"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={sanitizeSafeUrl(post.mediaUrl)}
            alt={`Full size photo by ${post.authorName}`}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded-lg"
          />
        </div>
      )}
    </article>
  );
};
