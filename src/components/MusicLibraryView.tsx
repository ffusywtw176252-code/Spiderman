import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Music2,
  Pause,
  Play,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import {
  deleteUserMusicFile,
  extractAudioDurationSec,
  isFirebaseStorageConfigured,
  isStorageSetupError,
  startUserMusicUpload,
  validateUserMusicFile,
  type UserMusicUploadHandle,
} from '../lib/firebaseStorage.ts';
import {
  AUDIO_PLAY_EVENT,
  announceAudioPlay,
  isSafePlayableMusicUrl,
} from '../lib/musicApi.ts';
import {
  deleteUserMusicTrack,
  friendlyRealtimeError,
  isRealtimeDbConfigured,
  saveUserMusicTrack,
  subscribeUserMusic,
} from '../lib/realtimeDb.ts';
import type { UserMusicTrack } from '../lib/types.ts';
import { extractErrorMessage, formatBytes, formatDuration, generateId } from '../lib/utils.ts';

interface MusicLibraryViewProps {
  onGoAccount: () => void;
}

const MAX_TITLE_LEN = 120;
const MAX_ARTIST_LEN = 120;

function deriveTitleFromFilename(name: string): string {
  const withoutExt = name.replace(/\.[^.]+$/, '');
  const cleaned = withoutExt.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, MAX_TITLE_LEN);
}

interface LibraryTrackCardProps {
  track: UserMusicTrack;
  deleting: boolean;
  confirmingDelete: boolean;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

const LibraryTrackCard: React.FC<LibraryTrackCardProps> = ({
  track,
  deleting,
  confirmingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}) => {
  const playerId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(track.durationSec || 0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const src = isSafePlayableMusicUrl(track.downloadUrl) ? track.downloadUrl : '';

  useEffect(() => {
    setDuration(track.durationSec || 0);
    setPlaybackError(null);
  }, [track.id, track.durationSec, track.downloadUrl]);

  useEffect(() => {
    const handleOtherPlay = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail !== playerId && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setPlaying(false);
      }
    };
    window.addEventListener(AUDIO_PLAY_EVENT, handleOtherPlay);
    return () => {
      window.removeEventListener(AUDIO_PLAY_EVENT, handleOtherPlay);
    };
  }, [playerId]);

  useEffect(() => {
    const el = audioRef.current;
    return () => {
      if (el && !el.paused) {
        el.pause();
      }
    };
  }, []);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !src) return;
    setPlaybackError(null);
    if (playing) {
      el.pause();
      setPlaying(false);
      return;
    }
    try {
      announceAudioPlay(playerId);
      await el.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
      setPlaybackError('Unable to play this audio file right now.');
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = audioRef.current;
    const next = Number(e.target.value);
    if (el && Number.isFinite(next)) {
      el.currentTime = next;
      setCurrentTime(next);
    }
  };

  const toggleMute = () => {
    const el = audioRef.current;
    const next = !muted;
    setMuted(next);
    if (el) el.muted = next;
  };

  const maxDur = Math.max(duration || 1, currentTime || 0, 1);
  const progressPct = Math.min(100, Math.max(0, (currentTime / maxDur) * 100));

  return (
    <article
      className={`rounded-xl border bg-neutral-950 p-3.5 sm:p-4 space-y-3 transition-colors ${
        playing ? 'border-neutral-600' : 'border-neutral-900'
      }`}
    >
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          muted={muted}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onError={() => {
            setPlaying(false);
            setPlaybackError('This track could not be streamed from storage.');
          }}
        />
      )}

      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => void togglePlay()}
          disabled={!src || deleting}
          aria-label={playing ? `Pause ${track.title}` : `Play ${track.title}`}
          className="w-11 h-11 rounded-full bg-white text-black hover:bg-neutral-200 disabled:opacity-40 flex items-center justify-center shrink-0 transition-colors"
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-white truncate leading-snug">
            {track.title}
          </div>
          <div className="text-xs text-neutral-400 truncate leading-snug">
            {track.artist?.trim() || 'Unknown Artist'}
          </div>
          <div className="text-[11px] text-neutral-600 truncate mt-0.5">
            {formatBytes(track.size)}
            {track.createdAt > 0 ? ` · ${new Date(track.createdAt).toLocaleDateString()}` : ''}
          </div>
        </div>

        <button
          type="button"
          onClick={toggleMute}
          disabled={!src}
          aria-label={muted ? `Unmute ${track.title}` : `Mute ${track.title}`}
          className="p-2 text-neutral-400 hover:text-white rounded-lg hover:bg-neutral-900 transition-colors shrink-0 disabled:opacity-40"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>

        {!confirmingDelete && (
          <button
            type="button"
            onClick={onRequestDelete}
            disabled={deleting}
            aria-label={`Delete ${track.title}`}
            className="p-2 text-neutral-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/30 transition-colors shrink-0 disabled:opacity-40"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Seekable progress bar */}
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-[11px] text-neutral-400 tabular-nums w-10 shrink-0">
          {formatDuration(currentTime)}
        </span>
        <div className="relative flex-1 min-w-0 flex items-center h-5">
          <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
            <div
              className="h-full bg-white rounded-full transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={maxDur}
            step={0.1}
            value={Math.min(currentTime, maxDur)}
            onChange={handleSeek}
            disabled={!src}
            aria-label={`Seek ${track.title}`}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
          />
        </div>
        <span className="text-[11px] text-neutral-500 tabular-nums w-10 text-right shrink-0">
          {duration > 0 ? formatDuration(duration) : '--:--'}
        </span>
      </div>

      {!src && (
        <p className="text-[11px] text-amber-300 leading-relaxed">
          Playback URL is missing or invalid for this track.
        </p>
      )}
      {src && playbackError && (
        <p role="alert" className="text-[11px] text-amber-300 leading-relaxed">
          {playbackError}
        </p>
      )}

      {confirmingDelete && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-neutral-900">
          <span className="text-xs text-rose-200">Delete this song from your library?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancelDelete}
              disabled={deleting}
              className="min-h-[34px] px-3 py-1 rounded-lg border border-neutral-800 text-xs font-medium text-neutral-300 hover:bg-neutral-900 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirmDelete}
              disabled={deleting}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-600 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              {deleting ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Deleting…</span>
                </>
              ) : (
                <span>Delete</span>
              )}
            </button>
          </div>
        </div>
      )}
    </article>
  );
};

export const MusicLibraryView: React.FC<MusicLibraryViewProps> = ({ onGoAccount }) => {
  const { authUser } = useLocalApp();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadHandleRef = useRef<UserMusicUploadHandle | null>(null);
  const uploadCanceledRef = useRef(false);

  const [tracks, setTracks] = useState<UserMusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [uploadPanelOpen, setUploadPanelOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [detectedDuration, setDetectedDuration] = useState<number>(0);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');

  const [uploading, setUploading] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [bytesTransferred, setBytesTransferred] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showStorageSetupHelp, setShowStorageSetupHelp] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const storageConfigured = isFirebaseStorageConfigured();

  // Subscribe to logged-in user's music library
  useEffect(() => {
    if (!authUser || !isRealtimeDbConfigured()) {
      setTracks([]);
      setLoading(false);
      setLoadError(null);
      return;
    }

    setLoading(true);
    setLoadError(null);
    const unsubscribe = subscribeUserMusic(
      authUser.uid,
      (list) => {
        setTracks(list);
        setLoading(false);
      },
      (err) => {
        setLoadError(friendlyRealtimeError(err));
        setLoading(false);
      },
    );

    return () => {
      unsubscribe();
    };
  }, [authUser]);

  // Cancel any in-flight upload on unmount
  useEffect(() => {
    return () => {
      if (uploadHandleRef.current) {
        uploadCanceledRef.current = true;
        uploadHandleRef.current.cancel();
        uploadHandleRef.current = null;
      }
    };
  }, []);

  const resetForm = () => {
    setSelectedFile(null);
    setDetectedDuration(0);
    setTitle('');
    setArtist('');
    setProgressPct(0);
    setBytesTransferred(0);
    setTotalBytes(0);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleOpenUpload = () => {
    setError(null);
    setNotice(null);
    setUploadPanelOpen(true);
  };

  const handleCloseUpload = () => {
    if (uploading || savingMeta) return;
    resetForm();
    setError(null);
    setUploadPanelOpen(false);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setNotice(null);
    const validationErr = await validateUserMusicFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setSelectedFile(file);
    if (!title.trim()) {
      setTitle(deriveTitleFromFilename(file.name));
    }
    const dur = await extractAudioDurationSec(file);
    setDetectedDuration(dur);
  };

  const handleCancelUpload = () => {
    if (!uploadHandleRef.current) return;
    uploadCanceledRef.current = true;
    uploadHandleRef.current.cancel();
    uploadHandleRef.current = null;
    setUploading(false);
    setSavingMeta(false);
    setProgressPct(0);
    setBytesTransferred(0);
    setTotalBytes(0);
    setError(null);
    setNotice('Upload canceled.');
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser) {
      setError('Please sign in to upload music.');
      return;
    }
    if (!selectedFile) {
      setError('Please select an audio file first.');
      return;
    }
    const cleanTitle = title.trim().slice(0, MAX_TITLE_LEN);
    if (!cleanTitle) {
      setError('Please enter a music title.');
      return;
    }
    const validationErr = await validateUserMusicFile(selectedFile);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setError(null);
    setNotice(null);
    setShowStorageSetupHelp(false);
    uploadCanceledRef.current = false;

    const trackId = generateId('trk');
    const now = Date.now();
    setUploading(true);
    setProgressPct(0);
    setBytesTransferred(0);
    setTotalBytes(selectedFile.size);

    let uploadedStoragePath: string | null = null;
    try {
      const handle = startUserMusicUpload({
        file: selectedFile,
        uid: authUser.uid,
        trackId,
        onProgress: ({ percent, bytesTransferred: transferred, totalBytes: total }) => {
          if (uploadCanceledRef.current) return;
          setProgressPct(percent);
          setBytesTransferred(transferred);
          setTotalBytes(total);
        },
      });
      uploadHandleRef.current = handle;

      const uploaded = await handle.promise;
      uploadHandleRef.current = null;

      if (uploadCanceledRef.current) {
        await deleteUserMusicFile(uploaded.storagePath, authUser.uid);
        return;
      }

      uploadedStoragePath = uploaded.storagePath;
      setUploading(false);
      setSavingMeta(true);

      const newTrack: UserMusicTrack = {
        id: trackId,
        ownerUid: authUser.uid,
        title: cleanTitle,
        artist: artist.trim().slice(0, MAX_ARTIST_LEN),
        downloadUrl: uploaded.downloadUrl,
        storagePath: uploaded.storagePath,
        mimeType: uploaded.mimeType,
        size: uploaded.size,
        durationSec: detectedDuration,
        createdAt: now,
        updatedAt: now,
      };

      await saveUserMusicTrack(newTrack);
      resetForm();
      setUploadPanelOpen(false);
      setNotice(`"${cleanTitle}" was added to your music library.`);
    } catch (err) {
      uploadHandleRef.current = null;
      if (uploadedStoragePath) {
        await deleteUserMusicFile(uploadedStoragePath, authUser.uid);
      }
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (uploadCanceledRef.current || code === 'storage/canceled') {
        setNotice('Upload canceled.');
        setError(null);
      } else {
        const message = extractErrorMessage(err);
        setError(message);
        if (isStorageSetupError(err)) {
          setShowStorageSetupHelp(true);
        }
      }
    } finally {
      setUploading(false);
      setSavingMeta(false);
      uploadHandleRef.current = null;
    }
  };

  const handleConfirmDelete = async (track: UserMusicTrack) => {
    if (!authUser) return;
    setDeletingId(track.id);
    setError(null);
    setNotice(null);
    try {
      await deleteUserMusicTrack(authUser.uid, track.id);
      await deleteUserMusicFile(track.storagePath, authUser.uid);
      setConfirmDeleteId(null);
      setNotice(`"${track.title}" was deleted from your library.`);
    } catch (err) {
      setError(friendlyRealtimeError(err));
    } finally {
      setDeletingId(null);
    }
  };

  if (!authUser) {
    return (
      <section className="border border-neutral-900 rounded-xl bg-neutral-950 p-6 text-center space-y-3">
        <div className="w-11 h-11 rounded-full bg-black border border-neutral-800 flex items-center justify-center mx-auto">
          <Music2 className="w-5 h-5 text-neutral-400" />
        </div>
        <h2 className="text-sm font-semibold text-white">Sign in to access your Music Library</h2>
        <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
          Your uploaded songs are stored privately under your account so you can listen across
          sessions and devices.
        </p>
        <button
          type="button"
          onClick={onGoAccount}
          className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
        >
          Open Account
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Firebase Storage setup notice when not configured or when Storage rejects */}
      {(!storageConfigured || showStorageSetupHelp) && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-4 space-y-2 text-xs text-amber-100"
        >
          <div className="flex items-center gap-2 font-semibold text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Firebase Storage Setup Required</span>
          </div>
          <p className="text-amber-100/90 leading-relaxed">
            Uploaded audio files are stored in Firebase Cloud Storage (not Realtime Database). To
            enable persistent music uploads, open{' '}
            <strong className="font-semibold text-white">Firebase Console</strong> for this project,
            enable <strong className="font-semibold text-white">Storage</strong>, then publish{' '}
            <code className="px-1 py-0.5 rounded bg-black/50 text-amber-200">storage.rules</code>{' '}
            and{' '}
            <code className="px-1 py-0.5 rounded bg-black/50 text-amber-200">
              database.rules.json
            </code>
            .
          </p>
        </div>
      )}

      {/* Top Summary & Upload Button */}
      <section className="rounded-xl border border-neutral-900 bg-neutral-950 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-black border border-neutral-800 flex items-center justify-center shrink-0">
            <Music2 className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">My Music Library</h2>
            <p className="text-xs text-neutral-500">
              {loading
                ? 'Loading your tracks…'
                : `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'} · Private to your account`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenUpload}
          disabled={uploading || savingMeta}
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50 transition-colors shrink-0"
        >
          <Upload className="w-3.5 h-3.5 shrink-0" />
          <span>Upload Music</span>
        </button>
      </section>

      {/* Feedback messages */}
      {notice && !uploadPanelOpen && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-3.5 py-2.5 text-xs text-emerald-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300" />
            <span className="break-words">{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="text-emerald-300 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && !uploadPanelOpen && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/35 bg-rose-950/25 px-3.5 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-3"
        >
          <span className="break-words">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-rose-300 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Upload Music Panel */}
      {uploadPanelOpen && (
        <form
          onSubmit={(e) => void handleUploadSubmit(e)}
          className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Upload Music</h3>
            <button
              type="button"
              onClick={handleCloseUpload}
              disabled={uploading || savingMeta}
              aria-label="Close upload form"
              className="p-1.5 -mr-1 text-neutral-400 hover:text-white rounded-lg disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />

          {/* Audio File Picker */}
          {selectedFile ? (
            <div className="rounded-xl border border-neutral-800 bg-black p-3 flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-neutral-950 border border-neutral-800 flex items-center justify-center shrink-0">
                <Music2 className="w-4 h-4 text-neutral-300" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium text-white truncate">{selectedFile.name}</div>
                <div className="text-[11px] text-neutral-500">
                  {formatBytes(selectedFile.size)}
                  {detectedDuration > 0 ? ` · ${formatDuration(detectedDuration)}` : ''}
                </div>
              </div>
              {!uploading && !savingMeta && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-neutral-800 text-[11px] font-medium text-neutral-200 hover:bg-neutral-900 shrink-0"
                >
                  Change
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || savingMeta}
              className="w-full min-h-[104px] rounded-xl border border-dashed border-neutral-700 bg-black/60 hover:bg-neutral-900/60 transition-colors flex flex-col items-center justify-center gap-2 text-neutral-400 hover:text-white px-4 py-5"
            >
              <Upload className="w-5 h-5" />
              <span className="text-xs font-medium">Choose an audio file</span>
              <span className="text-[11px] text-neutral-600">
                MP3, WAV, M4A, AAC, OGG, FLAC, or WebM · Up to 25 MB
              </span>
            </button>
          )}

          {/* Title & Artist */}
          <div className="grid sm:grid-cols-2 gap-3.5">
            <label className="block space-y-1.5 text-xs text-neutral-400">
              <span>
                Music Title <span className="text-rose-400">*</span>
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value.slice(0, MAX_TITLE_LEN))}
                placeholder="Enter song title"
                disabled={uploading || savingMeta}
                required
                className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 disabled:opacity-50"
              />
            </label>

            <label className="block space-y-1.5 text-xs text-neutral-400">
              <span>Artist Name (optional)</span>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value.slice(0, MAX_ARTIST_LEN))}
                placeholder="Enter artist name"
                disabled={uploading || savingMeta}
                className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 disabled:opacity-50"
              />
            </label>
          </div>

          {/* Live Upload Progress */}
          {(uploading || savingMeta) && (
            <div className="rounded-xl border border-neutral-800 bg-black p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-neutral-200 font-medium flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{savingMeta ? 'Saving to library…' : `Uploading… ${progressPct}%`}</span>
                </span>
                {totalBytes > 0 && !savingMeta && (
                  <span className="text-[11px] text-neutral-500 tabular-nums">
                    {formatBytes(bytesTransferred)} / {formatBytes(totalBytes)}
                  </span>
                )}
              </div>
              <div className="w-full h-2 rounded-full bg-neutral-900 overflow-hidden">
                <div
                  className="h-full bg-white rounded-full transition-[width] duration-150"
                  style={{ width: `${savingMeta ? 100 : progressPct}%` }}
                />
              </div>
            </div>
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
              className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2 break-words"
            >
              {notice}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-900">
            {uploading ? (
              <button
                type="button"
                onClick={handleCancelUpload}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-rose-500/40 bg-rose-950/30 text-xs font-semibold text-rose-200 hover:bg-rose-950/50 transition-colors"
              >
                Cancel Upload
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleCloseUpload}
                  disabled={savingMeta}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-neutral-800 text-xs font-medium text-neutral-300 hover:bg-neutral-900 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!selectedFile || !title.trim() || savingMeta}
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-40 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Start Upload</span>
                </button>
              </>
            )}
          </div>
        </form>
      )}

      {/* Library List */}
      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-950/25 p-4 text-xs text-rose-200"
        >
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-neutral-900 bg-neutral-950 p-8 flex items-center justify-center gap-2 text-xs text-neutral-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading your music library…</span>
        </div>
      ) : tracks.length === 0 ? (
        <div className="rounded-xl border border-neutral-900 bg-neutral-950 px-5 py-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-full bg-black border border-neutral-800 flex items-center justify-center mx-auto">
            <Music2 className="w-5 h-5 text-neutral-500" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-white">No music uploaded yet</p>
            <p className="text-xs text-neutral-500 max-w-xs mx-auto">
              Upload MP3, WAV, M4A, or other audio files to build your personal listening library.
            </p>
          </div>
          {!uploadPanelOpen && (
            <button
              type="button"
              onClick={handleOpenUpload}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-neutral-700 bg-black text-xs font-medium text-white hover:bg-neutral-900 transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Music</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {tracks.map((track) => (
            <LibraryTrackCard
              key={track.id}
              track={track}
              deleting={deletingId === track.id}
              confirmingDelete={confirmDeleteId === track.id}
              onRequestDelete={() => {
                setError(null);
                setConfirmDeleteId(track.id);
              }}
              onCancelDelete={() => setConfirmDeleteId(null)}
              onConfirmDelete={() => void handleConfirmDelete(track)}
            />
          ))}
        </div>
      )}
    </div>
  );
};
