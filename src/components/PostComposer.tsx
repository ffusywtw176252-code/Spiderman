import React, { useRef, useState } from 'react';
import { Image as ImageIcon, Loader2, PlaySquare, Send, X } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { createPost } from '../lib/dataService.ts';
import { uploadMediaFile } from '../lib/media.ts';
import type { Post, PostVisibility, PublicProfile } from '../lib/types.ts';
import {
  MAX_POST_CONTENT_LEN,
  parseVideoUrl,
  sanitizeSafeUrl,
  validateUploadFile,
} from '../lib/validation.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface PostComposerProps {
  profile: PublicProfile;
  onPostCreated: (post: Post) => void;
}

export const PostComposer: React.FC<PostComposerProps> = ({ profile, onPostCreated }) => {
  const [content, setContent] = useState('');
  const [visibility, setVisibility] = useState<PostVisibility>('public');
  const [mode, setMode] = useState<'none' | 'image' | 'video'>('none');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>('');
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parsedVideo = mode === 'video' && videoUrlInput.trim() ? parseVideoUrl(videoUrlInput) : null;

  const resetForm = () => {
    setContent('');
    setMode('none');
    setSelectedFile(null);
    if (imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImagePreviewUrl('');
    setImageUrlInput('');
    setVideoUrlInput('');
    setUploadProgress(0);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const err = validateUploadFile(file, 'image');
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setSelectedFile(file);
    setImageUrlInput('');
    if (imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImagePreviewUrl(URL.createObjectURL(file));
    setMode('image');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();

    if (!trimmed && mode === 'none') {
      setError('Write something or attach a photo or video URL.');
      return;
    }

    if (mode === 'video' && videoUrlInput.trim() && !parsedVideo) {
      setError('Enter a valid YouTube, Vimeo, or direct .mp4 video URL.');
      return;
    }

    if (mode === 'image' && !selectedFile && !sanitizeSafeUrl(imageUrlInput)) {
      setError('Select an image file or enter a valid https:// image URL.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setUploadProgress(0);

    try {
      let mediaType: Post['mediaType'] = 'none';
      let mediaUrl = '';
      let videoProvider: Post['videoProvider'] = 'none';
      let videoEmbedUrl = '';

      if (mode === 'image') {
        mediaType = 'image';
        if (selectedFile) {
          const uploaded = await uploadMediaFile(
            selectedFile,
            'posts',
            profile.uid,
            'image',
            (pct) => setUploadProgress(pct),
          );
          mediaUrl = uploaded.url;
        } else {
          mediaUrl = sanitizeSafeUrl(imageUrlInput);
        }
      } else if (mode === 'video' && parsedVideo) {
        mediaType = 'video';
        mediaUrl = parsedVideo.originalUrl;
        videoProvider = parsedVideo.provider;
        videoEmbedUrl = parsedVideo.embedUrl;
      }

      const created = await createPost(profile, {
        content: trimmed,
        mediaType,
        mediaUrl,
        videoProvider,
        videoEmbedUrl,
        visibility,
      });

      resetForm();
      onPostCreated(created);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="border-b border-neutral-900 bg-black p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-start gap-3">
        <Avatar src={profile.photoUrl} name={profile.displayName} size="md" />
        <div className="flex-1 min-w-0 space-y-3">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            maxLength={MAX_POST_CONTENT_LEN}
            rows={3}
            placeholder="Share an update, photo, or video link..."
            className="w-full bg-transparent text-[15px] text-white placeholder-neutral-500 resize-none focus:outline-none leading-relaxed"
          />

          {/* Image Attachment Panel */}
          {mode === 'image' && (
            <div className="space-y-3 border border-neutral-800 rounded-xl p-3 bg-neutral-950">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-300">Photo attachment</span>
                <button
                  type="button"
                  onClick={() => {
                    setMode('none');
                    setSelectedFile(null);
                    setImageUrlInput('');
                    if (imagePreviewUrl.startsWith('blob:')) URL.revokeObjectURL(imagePreviewUrl);
                    setImagePreviewUrl('');
                  }}
                  className="p-1 text-neutral-500 hover:text-white rounded"
                  aria-label="Remove photo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {imagePreviewUrl ? (
                <div className="relative rounded-lg overflow-hidden border border-neutral-800 max-h-80">
                  <img
                    src={imagePreviewUrl}
                    alt="Selected upload preview"
                    className="w-full max-h-80 object-cover"
                  />
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3.5 py-2 text-xs font-medium text-white border border-neutral-700 rounded-lg hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
                  >
                    Choose photo
                  </button>
                  <input
                    type="url"
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    placeholder="Or paste https:// image URL"
                    className="flex-1 bg-black border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
                  />
                </div>
              )}

              {imageUrlInput && sanitizeSafeUrl(imageUrlInput) && !selectedFile && (
                <img
                  src={sanitizeSafeUrl(imageUrlInput)}
                  alt="External image preview"
                  referrerPolicy="no-referrer"
                  className="w-full max-h-72 object-cover rounded-lg border border-neutral-800"
                />
              )}
            </div>
          )}

          {/* Video URL Panel */}
          {mode === 'video' && (
            <div className="space-y-3 border border-neutral-800 rounded-xl p-3 bg-neutral-950">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-300">
                  Video URL (YouTube, Vimeo, or direct MP4)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMode('none');
                    setVideoUrlInput('');
                  }}
                  className="p-1 text-neutral-500 hover:text-white rounded"
                  aria-label="Remove video"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="url"
                value={videoUrlInput}
                onChange={(e) => setVideoUrlInput(e.target.value)}
                placeholder="https://youtube.com/watch?v=... or https://vimeo.com/... or .mp4"
                className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
              />
              {parsedVideo && (
                <div className="aspect-video w-full rounded-lg overflow-hidden border border-neutral-800 bg-black">
                  {parsedVideo.provider === 'mp4' ? (
                    <video
                      src={parsedVideo.embedUrl}
                      controls
                      preload="metadata"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <iframe
                      src={parsedVideo.embedUrl}
                      title="Video preview"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      className="w-full h-full border-0"
                    />
                  )}
                </div>
              )}
              {videoUrlInput.trim() && !parsedVideo && (
                <p className="text-xs text-amber-300">
                  Supported links: YouTube, Vimeo, or publicly accessible direct .mp4 URLs.
                </p>
              )}
            </div>
          )}

          {submitting && uploadProgress > 0 && uploadProgress < 100 && (
            <div className="space-y-1">
              <div className="h-1 w-full bg-neutral-900 rounded-full overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
              <p className="text-[11px] text-neutral-400 tabular-nums">
                Uploading compressed media… {uploadProgress}%
              </p>
            </div>
          )}

          {error && <p className="text-xs text-rose-400">{error}</p>}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-900">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setMode('image');
                  fileInputRef.current?.click();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-4 h-4" />
                <span>Photo</span>
              </button>
              <button
                type="button"
                onClick={() => setMode(mode === 'video' ? 'none' : 'video')}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <PlaySquare className="w-4 h-4" />
                <span>Video URL</span>
              </button>
              <select
                aria-label="Post visibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as PostVisibility)}
                className="bg-black border border-neutral-800 rounded-lg px-2.5 py-2 min-h-[40px] text-xs text-neutral-300 focus:outline-none focus:border-neutral-600"
              >
                <option value="public">Public</option>
                <option value="followers">Only me</option>
              </select>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[11px] text-neutral-600 tabular-nums hidden sm:inline">
                {content.length}/{MAX_POST_CONTENT_LEN}
              </span>
              <button
                type="submit"
                disabled={submitting || (!content.trim() && mode === 'none')}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{submitting ? 'Publishing...' : 'Post'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
};
