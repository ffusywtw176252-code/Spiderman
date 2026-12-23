import React, { useEffect, useId, useRef, useState } from 'react';
import { ExternalLink, Music2, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import {
  AUDIO_PLAY_EVENT,
  announceAudioPlay,
  getProviderDisplayName,
  isSafeExternalLink,
  isSafePlayableMusicUrl,
} from '../lib/musicApi.ts';
import type { PostMusicAttachment } from '../lib/types.ts';
import { formatDuration } from '../lib/utils.ts';

interface PostMusicPlayerProps {
  music: PostMusicAttachment;
  previewObjectUrl?: string | null;
  compact?: boolean;
  onRemove?: () => void;
  onChange?: () => void;
}

export const PostMusicPlayer: React.FC<PostMusicPlayerProps> = ({
  music,
  previewObjectUrl,
  compact = false,
  onRemove,
  onChange,
}) => {
  const playerId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(music.durationSec || 0);
  const [artworkFailed, setArtworkFailed] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const rawSrc = previewObjectUrl || music.streamUrl;
  const src = isSafePlayableMusicUrl(rawSrc) ? rawSrc : '';
  const safeArtwork = !artworkFailed ? isSafeExternalLink(music.artworkUrl) : null;
  const safeLicenseUrl = isSafeExternalLink(music.licenseUrl);
  const safeAttributionUrl = isSafeExternalLink(music.attributionUrl);

  useEffect(() => {
    setArtworkFailed(false);
    setPlaybackError(null);
    setCurrentTime(0);
    setPlaying(false);
    setDuration(music.durationSec || 0);
  }, [rawSrc, music.trackId, music.durationSec]);

  // Pause automatically when another music player starts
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

  // Pause cleanly on unmount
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
      setPlaybackError('Audio preview is unavailable or blocked by the music provider.');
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
  const sourceLabel = getProviderDisplayName(music.source);

  return (
    <div className={`rounded-xl border border-neutral-800 bg-neutral-950 ${compact ? 'p-3' : 'p-3.5'} space-y-2.5 w-full min-w-0`}>
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="none"
          controlsList={!music.downloadAllowed ? 'nodownload' : undefined}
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
            setPlaybackError('Unable to stream this track right now.');
          }}
        />
      )}

      <div className="flex items-center gap-3 min-w-0">
        {/* Artwork */}
        <div
          className={`${
            compact ? 'w-11 h-11' : 'w-13 h-13'
          } rounded-lg border border-neutral-800 bg-black overflow-hidden shrink-0 flex items-center justify-center`}
        >
          {safeArtwork ? (
            <img
              src={safeArtwork}
              alt={`${music.title} artwork`}
              onError={() => setArtworkFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <Music2 className="w-5 h-5 text-neutral-500" />
          )}
        </div>

        {/* Metadata */}
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-white truncate leading-snug">
            {music.title || 'Untitled Track'}
          </div>
          <div className="text-xs text-neutral-400 truncate leading-snug">
            {music.artist || 'Unknown Artist'}
            {music.album ? ` · ${music.album}` : ''}
          </div>
          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-neutral-500 min-w-0">
            <span className="truncate">{sourceLabel}</span>
            {safeAttributionUrl && (
              <a
                href={safeAttributionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-neutral-400 hover:text-white shrink-0"
                title="View track source"
              >
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            )}
            {safeLicenseUrl && (
              <a
                href={safeLicenseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-neutral-500 hover:text-neutral-300 underline shrink-0"
              >
                License
              </a>
            )}
          </div>
        </div>

        {/* Play/Pause Button */}
        <button
          type="button"
          onClick={() => void togglePlay()}
          disabled={!src}
          aria-label={playing ? `Pause ${music.title}` : `Play ${music.title}`}
          className="w-10 h-10 rounded-full bg-white text-black hover:bg-neutral-200 disabled:opacity-40 flex items-center justify-center shrink-0 transition-colors"
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>
      </div>

      {/* Progress Bar & Controls */}
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-[11px] text-neutral-500 tabular-nums w-9 shrink-0">
          {formatDuration(currentTime)}
        </span>
        <div className="relative flex-1 min-w-0 flex items-center h-4">
          <div className="w-full h-1 rounded-full bg-neutral-800 overflow-hidden">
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
            aria-label={`Seek ${music.title}`}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
          />
        </div>
        <span className="text-[11px] text-neutral-500 tabular-nums w-9 text-right shrink-0">
          {duration > 0 ? formatDuration(duration) : '--:--'}
        </span>
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          className="p-1 text-neutral-400 hover:text-white rounded transition-colors shrink-0"
        >
          {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {!src && (
        <p className="text-[11px] text-amber-300 leading-relaxed">
          Audio playback is currently unavailable for this track.
        </p>
      )}
      {src && playbackError && (
        <p className="text-[11px] text-amber-300 leading-relaxed">{playbackError}</p>
      )}

      {(onChange || onRemove) && (
        <div className="flex items-center justify-end gap-2 pt-1.5 border-t border-neutral-900">
          {onChange && (
            <button
              type="button"
              onClick={onChange}
              className="min-h-[34px] px-3 py-1 rounded-lg border border-neutral-800 text-xs font-medium text-neutral-200 hover:bg-neutral-900 transition-colors"
            >
              Change
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="min-h-[34px] px-3 py-1 rounded-lg border border-neutral-800 text-xs font-medium text-rose-300 hover:bg-rose-950/30 hover:border-rose-500/40 transition-colors"
            >
              Remove
            </button>
          )}
        </div>
      )}
    </div>
  );
};
