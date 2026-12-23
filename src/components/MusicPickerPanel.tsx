import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Music2,
  Pause,
  Play,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { PostMusicPlayer } from './PostMusicPlayer.tsx';
import {
  AUDIO_PLAY_EVENT,
  announceAudioPlay,
  browseMusicTracks,
  getProviderDisplayName,
  isSafeExternalLink,
  searchMusicTracks,
  trackResultToAttachment,
  validateAudioFile,
} from '../lib/musicApi.ts';
import type { MusicProviderId, MusicTrackResult, PostMusicAttachment } from '../lib/types.ts';
import { formatDuration } from '../lib/utils.ts';

export interface SelectedMusicDraft {
  attachment: PostMusicAttachment;
  uploadFile?: File | null;
  previewObjectUrl?: string | null;
}

interface MusicPickerPanelProps {
  onClose: () => void;
  onSelect: (draft: SelectedMusicDraft) => void;
  initialTab?: 'library' | 'upload';
  allowSelect?: boolean;
}

export const MusicPickerPanel: React.FC<MusicPickerPanelProps> = ({
  onClose,
  onSelect,
  initialTab = 'library',
  allowSelect = true,
}) => {
  const [tab, setTab] = useState<'library' | 'upload'>(initialTab);
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState<MusicProviderId | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [tracks, setTracks] = useState<MusicTrackResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Preview audio inside library list
  const previewPlayerId = useId();
  const previewAudioRef = useRef<HTMLAudioElement>(null);
  const [previewTrackId, setPreviewTrackId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Upload tab state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadArtist, setUploadArtist] = useState('');
  const [uploadDuration, setUploadDuration] = useState(0);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [validatingFile, setValidatingFile] = useState(false);

  const loadBrowse = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await browseMusicTracks();
      setConfigured(res.configured);
      setProvider(res.provider);
      setTracks(res.tracks);
      if (res.error) setError(res.error);
    } catch (err) {
      setConfigured(false);
      setTracks([]);
      setError(err instanceof Error ? err.message : 'Unable to load music library.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBrowse();
  }, [loadBrowse]);

  useEffect(() => {
    const handleOtherPlay = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail !== previewPlayerId && previewAudioRef.current) {
        previewAudioRef.current.pause();
        setPreviewTrackId(null);
      }
    };
    window.addEventListener(AUDIO_PLAY_EVENT, handleOtherPlay);
    return () => {
      window.removeEventListener(AUDIO_PLAY_EVENT, handleOtherPlay);
    };
  }, [previewPlayerId]);

  useEffect(() => {
    return () => {
      if (previewAudioRef.current) previewAudioRef.current.pause();
    };
  }, []);

  const handleClose = () => {
    if (previewAudioRef.current) previewAudioRef.current.pause();
    // Do not revoke uploadPreviewUrl if caller takes ownership — only revoke on discard/remove
    if (uploadPreviewUrl && tab !== 'upload') {
      URL.revokeObjectURL(uploadPreviewUrl);
    }
    onClose();
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (previewAudioRef.current) previewAudioRef.current.pause();
    setPreviewTrackId(null);
    setPreviewError(null);

    if (!query.trim()) {
      await loadBrowse();
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await searchMusicTracks(query.trim());
      setConfigured(res.configured);
      setProvider(res.provider);
      setTracks(res.tracks);
      if (res.error) setError(res.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const toggleTrackPreview = async (track: MusicTrackResult) => {
    const el = previewAudioRef.current;
    if (!el) return;
    setPreviewError(null);

    if (previewTrackId === track.id) {
      el.pause();
      setPreviewTrackId(null);
      return;
    }

    try {
      announceAudioPlay(previewPlayerId);
      el.src = track.streamUrl;
      await el.play();
      setPreviewTrackId(track.id);
    } catch {
      setPreviewTrackId(null);
      setPreviewError(`Preview unavailable for "${track.title}".`);
    }
  };

  const handleSelectTrack = (track: MusicTrackResult) => {
    if (previewAudioRef.current) previewAudioRef.current.pause();
    setPreviewTrackId(null);
    onSelect({
      attachment: trackResultToAttachment(track),
      uploadFile: null,
      previewObjectUrl: null,
    });
  };

  const handlePickAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    setValidatingFile(true);
    try {
      const err = await validateAudioFile(file);
      if (err) {
        setUploadError(err);
        return;
      }
      if (uploadPreviewUrl) URL.revokeObjectURL(uploadPreviewUrl);
      const objUrl = URL.createObjectURL(file);
      setUploadFile(file);
      setUploadPreviewUrl(objUrl);

      const cleanBaseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (!uploadTitle.trim() && cleanBaseName) {
        setUploadTitle(cleanBaseName.slice(0, 120));
      }

      // Probe duration without autoplaying
      const probe = new Audio();
      probe.preload = 'metadata';
      probe.src = objUrl;
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0) {
          setUploadDuration(probe.duration);
        }
      };
    } finally {
      setValidatingFile(false);
    }
  };

  const clearUpload = () => {
    if (uploadPreviewUrl) URL.revokeObjectURL(uploadPreviewUrl);
    setUploadFile(null);
    setUploadPreviewUrl(null);
    setUploadTitle('');
    setUploadArtist('');
    setUploadDuration(0);
    setRightsConfirmed(false);
    setUploadError(null);
  };

  const handleAttachUpload = () => {
    setUploadError(null);
    if (!uploadFile || !uploadPreviewUrl) {
      setUploadError('Please select an audio file first.');
      return;
    }
    const cleanTitle = uploadTitle.trim().slice(0, 120);
    const cleanArtist = uploadArtist.trim().slice(0, 120);
    if (!cleanTitle) {
      setUploadError('Enter a song title before attaching.');
      return;
    }
    if (!cleanArtist) {
      setUploadError('Enter an artist or creator name before attaching.');
      return;
    }
    if (!rightsConfirmed) {
      setUploadError(
        'Please confirm that this audio is your original work or that you have permission to share it.',
      );
      return;
    }

    onSelect({
      attachment: {
        source: 'upload',
        trackId: `upload_${Date.now().toString(36)}`,
        title: cleanTitle,
        artist: cleanArtist,
        album: 'Uploaded Audio',
        artworkUrl: '',
        streamUrl: uploadPreviewUrl,
        mimeType: uploadFile.type || 'audio/mpeg',
        durationSec: uploadDuration || 0,
        licenseName: 'User-confirmed rights',
        rightsConfirmed: true,
      },
      uploadFile,
      previewObjectUrl: uploadPreviewUrl,
    });
  };

  const uploadDraftPreview: PostMusicAttachment | null =
    uploadFile && uploadPreviewUrl
      ? {
          source: 'upload',
          trackId: 'draft_preview',
          title: uploadTitle.trim() || uploadFile.name,
          artist: uploadArtist.trim() || 'Your Audio',
          album: `${(uploadFile.size / (1024 * 1024)).toFixed(2)} MB`,
          streamUrl: uploadPreviewUrl,
          durationSec: uploadDuration,
        }
      : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Music Library"
    >
      <audio
        ref={previewAudioRef}
        preload="none"
        onEnded={() => setPreviewTrackId(null)}
        onError={() => {
          setPreviewTrackId(null);
          setPreviewError('Audio preview is unavailable from the provider.');
        }}
      />

      <div className="w-full max-w-xl max-h-[88dvh] bg-black border border-neutral-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Music2 className="w-4 h-4 text-white shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">
              {allowSelect ? 'Add Music' : 'Music Library'}
            </h2>
            {provider && configured && (
              <span className="text-[11px] text-neutral-500 truncate">
                · {getProviderDisplayName(provider)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close music panel"
            className="p-1.5 -mr-1 text-neutral-400 hover:text-white rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        {allowSelect && (
          <div className="px-4 pt-3 pb-0 border-b border-neutral-900 flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors ${
                tab === 'library'
                  ? 'border-white text-white'
                  : 'border-transparent text-neutral-500 hover:text-neutral-300'
              }`}
            >
              Music Library
            </button>
            <button
              type="button"
              onClick={() => {
                if (previewAudioRef.current) previewAudioRef.current.pause();
                setPreviewTrackId(null);
                setTab('upload');
              }}
              className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors ${
                tab === 'upload'
                  ? 'border-white text-white'
                  : 'border-transparent text-neutral-500 hover:text-neutral-300'
              }`}
            >
              Upload Audio
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'library' ? (
            <>
              <form onSubmit={(e) => void handleSearch(e)} className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search song title, artist, or album…"
                    className="w-full min-h-[42px] pl-9 pr-3 rounded-lg bg-neutral-950 border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[42px] px-4 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50 shrink-0 transition-colors"
                >
                  Search
                </button>
              </form>

              <p className="text-[11px] text-neutral-500 leading-relaxed">
                Shows only licensed tracks legally accessible through the configured music provider.
                Third-party copyrighted catalogs are not mirrored.
              </p>

              {previewError && (
                <p className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2">
                  {previewError}
                </p>
              )}

              {loading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading tracks…
                </div>
              ) : configured === false ? (
                <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-5 space-y-2.5 text-center">
                  <AlertCircle className="w-6 h-6 text-neutral-400 mx-auto" />
                  <div className="text-sm font-semibold text-white">
                    Music library is currently unavailable
                  </div>
                  <p className="text-xs text-neutral-400 leading-relaxed max-w-sm mx-auto">
                    {error || 'Music is temporarily unavailable right now. Please check back later.'}
                  </p>
                  {allowSelect && (
                    <button
                      type="button"
                      onClick={() => setTab('upload')}
                      className="mt-2 min-h-[38px] px-4 rounded-lg border border-neutral-700 text-xs font-medium text-neutral-200 hover:bg-neutral-900 transition-colors"
                    >
                      Upload Your Own Audio Instead
                    </button>
                  )}
                </div>
              ) : error && tracks.length === 0 ? (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-4 text-xs text-rose-200 leading-relaxed">
                  {error}
                </div>
              ) : tracks.length === 0 ? (
                <div className="py-12 text-center space-y-1.5">
                  <p className="text-sm font-medium text-neutral-300">No tracks found</p>
                  <p className="text-xs text-neutral-500">
                    Try another song title, artist name, or album.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-neutral-900 border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950/50">
                  {tracks.map((track) => {
                    const isPreviewing = previewTrackId === track.id;
                    const art = isSafeExternalLink(track.artworkUrl);
                    return (
                      <div
                        key={`${track.provider}:${track.id}`}
                        className="p-3 flex items-center gap-3 hover:bg-neutral-950 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => void toggleTrackPreview(track)}
                          aria-label={isPreviewing ? `Pause ${track.title}` : `Preview ${track.title}`}
                          className="relative w-12 h-12 rounded-lg border border-neutral-800 bg-black overflow-hidden shrink-0 flex items-center justify-center group"
                        >
                          {art ? (
                            <img
                              src={art}
                              alt={`${track.title} cover`}
                              className="w-full h-full object-cover opacity-85 group-hover:opacity-60 transition-opacity"
                            />
                          ) : (
                            <Music2 className="w-4 h-4 text-neutral-500" />
                          )}
                          <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                            {isPreviewing ? (
                              <Pause className="w-4 h-4 text-white" />
                            ) : (
                              <Play className="w-4 h-4 text-white ml-0.5" />
                            )}
                          </span>
                        </button>

                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-white truncate">
                            {track.title}
                          </div>
                          <div className="text-xs text-neutral-400 truncate">
                            {track.artist}
                            {track.album ? ` · ${track.album}` : ''}
                          </div>
                          <div className="text-[11px] text-neutral-500 tabular-nums">
                            {track.durationSec > 0 ? formatDuration(track.durationSec) : 'Stream'}
                            {track.licenseName ? ` · ${track.licenseName}` : ''}
                          </div>
                        </div>

                        {allowSelect && (
                          <button
                            type="button"
                            onClick={() => handleSelectTrack(track)}
                            className="min-h-[36px] px-3.5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 shrink-0 transition-colors"
                          >
                            Select
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav,audio/x-wav,audio/webm,.mp3,.m4a,.aac,.ogg,.wav,.webm"
                className="hidden"
                onChange={(e) => void handlePickAudioFile(e)}
              />

              <p className="text-xs text-neutral-400 leading-relaxed">
                Upload your own audio file (MP3, M4A, AAC, OGG, WAV, or WebM · max 10 MB). Uploaded
                audio is stored in persistent Firebase Storage—never in Realtime Database. Do not
                upload copyrighted music you do not own or have permission to share.
              </p>

              {!uploadFile ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={validatingFile}
                  className="w-full min-h-[120px] rounded-xl border border-dashed border-neutral-700 bg-neutral-950 hover:bg-neutral-900/70 transition-colors flex flex-col items-center justify-center gap-2 text-neutral-300 px-4 py-6 disabled:opacity-50"
                >
                  {validatingFile ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span className="text-xs">Checking audio file…</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-6 h-6 text-neutral-400" />
                      <span className="text-xs font-medium">Tap to choose an audio file</span>
                      <span className="text-[11px] text-neutral-500">MP3, M4A, WAV, OGG, WebM · Up to 10 MB</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="space-y-3">
                  {uploadDraftPreview && (
                    <PostMusicPlayer
                      music={uploadDraftPreview}
                      previewObjectUrl={uploadPreviewUrl}
                      compact
                      onRemove={clearUpload}
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[36px] px-3 rounded-lg border border-neutral-800 text-xs font-medium text-neutral-300 hover:bg-neutral-900 transition-colors"
                  >
                    Choose Different File
                  </button>
                </div>
              )}

              <div className="space-y-3">
                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Song Title</span>
                  <input
                    type="text"
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value.slice(0, 120))}
                    placeholder="Enter song title…"
                    className="w-full min-h-[42px] px-3 rounded-lg bg-neutral-950 border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Artist / Creator Name</span>
                  <input
                    type="text"
                    value={uploadArtist}
                    onChange={(e) => setUploadArtist(e.target.value.slice(0, 120))}
                    placeholder="Enter artist name…"
                    className="w-full min-h-[42px] px-3 rounded-lg bg-neutral-950 border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <label className="flex items-start gap-2.5 text-xs text-neutral-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={rightsConfirmed}
                    onChange={(e) => setRightsConfirmed(e.target.checked)}
                    className="mt-0.5 accent-white shrink-0"
                  />
                  <span className="leading-relaxed">
                    I confirm this audio is my original work or I have legal permission to share it.
                  </span>
                </label>
              </div>

              {uploadError && (
                <p
                  role="alert"
                  className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                >
                  {uploadError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-900">
                <button
                  type="button"
                  onClick={handleClose}
                  className="min-h-[40px] px-4 rounded-lg border border-neutral-800 text-xs font-medium text-neutral-300 hover:bg-neutral-900"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleAttachUpload}
                  disabled={!uploadFile || !uploadTitle.trim() || !uploadArtist.trim() || !rightsConfirmed}
                  className="min-h-[40px] px-5 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-40 transition-colors"
                >
                  Attach Audio
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
