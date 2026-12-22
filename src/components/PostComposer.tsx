import React, { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Loader2, X } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { createPost } from '../lib/localDb.ts';
import type { LocalPost, LocalProfile } from '../lib/types.ts';
import { MAX_POST_CONTENT_LEN, validateImageFile } from '../lib/validation.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface PostComposerProps {
  profile: LocalProfile;
  onPostCreated: (post: LocalPost) => void;
}

export const PostComposer: React.FC<PostComposerProps> = ({ profile, onPostCreated }) => {
  const [content, setContent] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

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
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };

  const clearPhoto = () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(null);
    setPhotoPreview('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed && !photoFile) {
      setError('Write something or attach a photo to post.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await createPost({
        author: profile,
        content: trimmed,
        mediaFile: photoFile,
      });
      setContent('');
      clearPhoto();
      onPostCreated(created);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const canPublish = Boolean((content.trim() || photoFile) && !submitting);

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="border-b border-neutral-900 px-4 py-4 sm:px-5 space-y-3 bg-black"
    >
      <div className="flex items-start gap-3">
        <Avatar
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
            className="w-full bg-transparent text-[15px] text-white placeholder:text-neutral-600 focus:outline-none resize-none leading-relaxed"
          />

          {photoPreview && (
            <div className="relative rounded-xl overflow-hidden border border-neutral-800 bg-neutral-950">
              <img
                src={photoPreview}
                alt="Selected photo preview"
                className="w-full max-h-80 object-cover"
              />
              <button
                type="button"
                onClick={clearPhoto}
                aria-label="Remove photo"
                className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/80 text-white flex items-center justify-center hover:bg-black transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-neutral-900/80">
            <div className="flex items-center gap-2">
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
                disabled={submitting}
                className="min-h-[40px] inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-4 h-4" />
                <span>{photoFile ? 'Change photo' : 'Photo'}</span>
              </button>
            </div>

            <div className="flex items-center gap-3">
              {content.length > MAX_POST_CONTENT_LEN - 200 && (
                <span className="text-[11px] text-neutral-500 tabular-nums">
                  {content.length}/{MAX_POST_CONTENT_LEN}
                </span>
              )}
              <button
                type="submit"
                disabled={!canPublish}
                className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <span>Post</span>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
};
