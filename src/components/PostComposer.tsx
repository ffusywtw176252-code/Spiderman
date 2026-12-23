import React, { useEffect, useRef, useState } from 'react';
import { Globe, Image as ImageIcon, Loader2, Lock, Music2, Users, X } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { MusicPickerPanel, type SelectedMusicDraft } from './MusicPickerPanel.tsx';
import { PostMusicPlayer } from './PostMusicPlayer.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { uploadPostAudioFile } from '../lib/firebaseStorage.ts';
import { createPost } from '../lib/localDb.ts';
import { blobToBase64Chunks, compressPhotoForRelay } from '../lib/mediaCrypto.ts';
import { getPostPrivacyLabel, resolveDefaultPostPrivacy } from '../lib/postPrivacy.ts';
import {
  friendlyRealtimeError,
  isRealtimeDbConfigured,
  publishRealtimePost,
  uploadPostMediaChunks,
} from '../lib/realtimeDb.ts';
import type {
  LocalPost,
  LocalProfile,
  PostMusicAttachment,
  PostPrivacy,
  RealtimePostRecord,
} from '../lib/types.ts';
import {
  MAX_POST_CONTENT_LEN,
  MAX_POST_TITLE_LEN,
  validateImageFile,
} from '../lib/validation.ts';
import { extractErrorMessage, generateId } from '../lib/utils.ts';

interface PostComposerProps {
  profile: LocalProfile;
  onPostCreated: (post: LocalPost) => void;
}

export const PostComposer: React.FC<PostComposerProps> = ({ profile, onPostCreated }) => {
  const { authUser, settings } = useLocalApp();
  const activePostPrivacy: PostPrivacy = resolveDefaultPostPrivacy(settings);
  const privacyIcon =
    activePostPrivacy === 'public' ? (
      <Globe className="w-3 h-3 shrink-0" />
    ) : activePostPrivacy === 'friends' ? (
      <Users className="w-3 h-3 shrink-0" />
    ) : (
      <Lock className="w-3 h-3 shrink-0" />
    );
  const privacyLabel = getPostPrivacyLabel(activePostPrivacy);
  const [photoMode, setPhotoMode] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [selectedMusic, setSelectedMusic] = useState<SelectedMusicDraft | null>(null);
  const [musicPickerOpen, setMusicPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  useEffect(() => {
    const objUrl = selectedMusic?.previewObjectUrl;
    return () => {
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [selectedMusic?.previewObjectUrl]);

  const handleSelectPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validationErr = validateImageFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setError(null);
    setNotice(null);
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    if (!photoMode) {
      // Carry any quick text draft into the photo description automatically
      if (content.trim() && !description.trim()) {
        setDescription(content.trim());
        setContent('');
      }
      setPhotoMode(true);
    }
  };

  const clearPhoto = () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(null);
    setPhotoPreview('');
  };

  const closePhotoMode = () => {
    clearPhoto();
    setTitle('');
    setDescription('');
    setPhotoMode(false);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const isPhotoPost = photoMode || Boolean(photoFile);
    const cleanTitle = isPhotoPost ? title.trim().slice(0, MAX_POST_TITLE_LEN) : '';
    const cleanDescription = isPhotoPost
      ? description.trim().slice(0, MAX_POST_CONTENT_LEN)
      : content.trim().slice(0, MAX_POST_CONTENT_LEN);

    if (isPhotoPost && !photoFile && !cleanTitle && !cleanDescription && !selectedMusic) {
      setError('Select a photo, add music, or enter a title/description to publish.');
      return;
    }
    if (!isPhotoPost && !cleanDescription && !selectedMusic) {
      setError('Write something, add music, or select a photo to publish.');
      return;
    }

    setSubmitting(true);
    try {
      const postId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `post_${crypto.randomUUID().replace(/-/g, '')}`
          : generateId('post');
      const now = Date.now();
      const authorId = authUser ? authUser.uid : profile.id;
      const authorPhotoURL = authUser?.photoURL || profile.avatarRemoteUrl || '';

      let compressedBlob: Blob | null = null;
      let mediaChunks: string[] | null = null;
      let mediaSize: number | null = null;
      let mimeType: string | null = null;

      if (photoFile) {
        compressedBlob = await compressPhotoForRelay(photoFile);
      }

      let syncedToCloud = false;
      let cloudError: string | null = null;

      let finalMusic: PostMusicAttachment | null = selectedMusic?.attachment ?? null;

      if (selectedMusic?.uploadFile) {
        if (!authUser) {
          setError('Sign in to upload and publish your own audio across devices.');
          setSubmitting(false);
          return;
        }
        const uploaded = await uploadPostAudioFile({
          file: selectedMusic.uploadFile,
          authorUid: authUser.uid,
          postId,
          privacy: activePostPrivacy,
        });
        finalMusic = {
          ...selectedMusic.attachment,
          streamUrl: uploaded.downloadUrl,
          storagePath: uploaded.storagePath,
          mimeType: uploaded.mimeType,
          rightsConfirmed: true,
        };
      }

      if (authUser && isRealtimeDbConfigured()) {
        try {
          if (compressedBlob) {
            const encoded = await blobToBase64Chunks(compressedBlob);
            await uploadPostMediaChunks(postId, encoded.chunks, {
              authorId: authUser.uid,
              privacy: activePostPrivacy,
            });
            mediaChunks = encoded.chunks;
            mediaSize = encoded.originalSize;
            mimeType = encoded.mimeType;
          }

          const record: RealtimePostRecord = {
            id: postId,
            authorId: authUser.uid,
            authorName: profile.displayName || authUser.displayName || 'Member',
            authorUsername: profile.username || 'member',
            authorPhotoURL,
            title: cleanTitle,
            description: cleanDescription,
            content: cleanDescription,
            hasPhoto: Boolean(compressedBlob),
            mimeType,
            mediaSize,
            mediaChunks: mediaChunks ? mediaChunks.length : null,
            privacy: activePostPrivacy,
            storageBucket: activePostPrivacy,
            music: finalMusic,
            createdAt: now,
            updatedAt: now,
          };
          await publishRealtimePost(record);
          syncedToCloud = true;
        } catch (err) {
          cloudError = friendlyRealtimeError(err);
        }
      }

      const created = await createPost({
        id: postId,
        author: { ...profile, id: authorId },
        title: cleanTitle,
        description: cleanDescription,
        content: cleanDescription,
        mediaFile: compressedBlob ? null : photoFile,
        mediaBlob: compressedBlob,
        mediaIdOverride: compressedBlob ? `media_${postId}` : null,
        authorPhotoURL: authorPhotoURL || null,
        privacy: activePostPrivacy,
        storageBucket: activePostPrivacy,
        music: finalMusic,
        remoteSynced: syncedToCloud,
      });

      setTitle('');
      setDescription('');
      setContent('');
      clearPhoto();
      setSelectedMusic(null);
      setPhotoMode(false);
      onPostCreated(created);

      if (cloudError) {
        setNotice(`Saved on this device, but could not sync to Firebase: ${cloudError}`);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const canPublish = photoMode
    ? Boolean((photoFile || title.trim() || description.trim() || selectedMusic) && !submitting)
    : Boolean((content.trim() || photoFile || selectedMusic) && !submitting);

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="border-b border-neutral-900 px-4 py-4 sm:px-5 space-y-3 bg-black w-full max-w-full overflow-x-clip"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={handleSelectPhoto}
      />

      {photoMode ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-white min-w-0">
              <ImageIcon className="w-4 h-4 text-neutral-400 shrink-0" />
              <span className="truncate">Photo Upload</span>
              <span
                title={`New post visibility: ${privacyLabel}`}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-400 shrink-0"
              >
                {privacyIcon}
                <span>{privacyLabel}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={closePhotoMode}
              disabled={submitting}
              aria-label="Close photo upload"
              className="p-1.5 -mr-1 text-neutral-400 hover:text-white rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {photoPreview ? (
            <div className="relative rounded-xl overflow-hidden border border-neutral-800 bg-black">
              <img
                src={photoPreview}
                alt="Selected photo preview"
                className="w-full max-h-80 object-cover"
              />
              <button
                type="button"
                onClick={clearPhoto}
                disabled={submitting}
                aria-label="Remove photo"
                className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/80 text-white flex items-center justify-center hover:bg-black transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={submitting}
              className="w-full min-h-[120px] rounded-xl border border-dashed border-neutral-700 bg-black/60 hover:bg-neutral-900/60 transition-colors flex flex-col items-center justify-center gap-2 text-neutral-400 hover:text-white px-4 py-6"
            >
              <ImageIcon className="w-6 h-6" />
              <span className="text-xs font-medium">Tap to select a photo</span>
            </button>
          )}

          <div className="space-y-3">
            <label className="block space-y-1.5 text-xs text-neutral-400">
              <span>Title (optional)</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value.slice(0, MAX_POST_TITLE_LEN))}
                placeholder="Add a title…"
                disabled={submitting}
                className="w-full min-w-0 min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 disabled:opacity-50"
              />
            </label>

            <label className="block space-y-1.5 text-xs text-neutral-400">
              <span>Description (optional)</span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value.slice(0, MAX_POST_CONTENT_LEN))}
                placeholder="Write a description…"
                rows={3}
                disabled={submitting}
                className="w-full min-w-0 bg-black border border-neutral-800 rounded-lg px-3 py-2.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 resize-y leading-relaxed disabled:opacity-50"
              />
            </label>
          </div>

          {selectedMusic && (
            <PostMusicPlayer
              music={selectedMusic.attachment}
              previewObjectUrl={selectedMusic.previewObjectUrl}
              compact
              onChange={() => setMusicPickerOpen(true)}
              onRemove={() => setSelectedMusic(null)}
            />
          )}

          {error && (
            <p
              role="alert"
              className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2 break-words"
            >
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-900">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={submitting}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-neutral-700 bg-black text-xs font-medium text-neutral-200 hover:bg-neutral-900 hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <ImageIcon className="w-4 h-4 shrink-0" />
                <span>Select Photo</span>
              </button>

              <button
                type="button"
                onClick={() => setMusicPickerOpen(true)}
                disabled={submitting}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-neutral-800 bg-black text-xs font-medium text-neutral-200 hover:bg-neutral-900 hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Music2 className="w-4 h-4 shrink-0" />
                <span>{selectedMusic ? 'Change Music' : 'Add Music'}</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={!canPublish}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Publishing…</span>
                </>
              ) : (
                <span>Publish Post</span>
              )}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3">
          <Avatar
            userId={authUser?.uid}
            mediaId={profile.avatarMediaId}
            remoteUrl={profile.avatarRemoteUrl}
            name={profile.displayName}
            size="md"
          />
          <div className="flex-1 min-w-0 space-y-3">
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value.slice(0, MAX_POST_CONTENT_LEN))}
              placeholder="What's on your mind?"
              rows={3}
              className="w-full min-w-0 bg-transparent text-[15px] text-white placeholder:text-neutral-600 focus:outline-none resize-none leading-relaxed"
            />

            {selectedMusic && (
              <PostMusicPlayer
                music={selectedMusic.attachment}
                previewObjectUrl={selectedMusic.previewObjectUrl}
                compact
                onChange={() => setMusicPickerOpen(true)}
                onRemove={() => setSelectedMusic(null)}
              />
            )}

            {error && (
              <p
                role="alert"
                className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2 break-words"
              >
                {error}
              </p>
            )}

            {notice && (
              <p
                role="status"
                className="text-xs text-amber-200 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2 break-words"
              >
                {notice}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-900/80">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    if (content.trim() && !description.trim()) {
                      setDescription(content.trim());
                      setContent('');
                    }
                    setPhotoMode(true);
                  }}
                  disabled={submitting}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
                >
                  <ImageIcon className="w-4 h-4 shrink-0" />
                  <span>Photo Upload</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMusicPickerOpen(true)}
                  disabled={submitting}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
                >
                  <Music2 className="w-4 h-4 shrink-0" />
                  <span>{selectedMusic ? 'Change Music' : 'Add Music'}</span>
                </button>
                <span
                  title={`New post visibility: ${privacyLabel}`}
                  className="inline-flex items-center gap-1 text-[11px] text-neutral-500 whitespace-nowrap shrink-0 pl-1"
                >
                  {privacyIcon}
                  <span>{privacyLabel}</span>
                </span>
              </div>

              <button
                type="submit"
                disabled={!canPublish}
                className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Publishing…</span>
                  </>
                ) : (
                  <span>Publish Post</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {musicPickerOpen && (
        <MusicPickerPanel
          onClose={() => setMusicPickerOpen(false)}
          onSelect={(draft) => {
            setSelectedMusic(draft);
            setMusicPickerOpen(false);
            setError(null);
          }}
        />
      )}
    </form>
  );
};
