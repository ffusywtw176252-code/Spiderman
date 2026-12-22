import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { getMediaObjectUrl } from '../lib/localDb.ts';
import { formatDuration } from '../lib/utils.ts';

interface VoiceAudioPlayerProps {
  mediaId?: string | null;
  previewUrl?: string | null;
  durationSec?: number | null;
  inverted?: boolean;
}

export const VoiceAudioPlayer: React.FC<VoiceAudioPlayerProps> = ({
  mediaId,
  previewUrl,
  durationSec,
  inverted = false,
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState<string | null>(previewUrl || null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec || 0);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setError(false);

    if (previewUrl) {
      setSrc(previewUrl);
      return () => {
        active = false;
      };
    }

    if (!mediaId) {
      setSrc(null);
      return () => {
        active = false;
      };
    }

    void getMediaObjectUrl(mediaId)
      .then((url) => {
        if (active) setSrc(url);
      })
      .catch(() => {
        if (active) setError(true);
      });

    return () => {
      active = false;
    };
  }, [mediaId, previewUrl]);

  useEffect(() => {
    if (durationSec && durationSec > 0) {
      setTotalDuration(durationSec);
    }
  }, [durationSec]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !src) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setError(true);
      }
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

  if (error || !src) {
    return (
      <div className={`text-xs ${inverted ? 'text-neutral-600' : 'text-neutral-400'}`}>
        Voice clip unavailable
      </div>
    );
  }

  const maxDur = Math.max(totalDuration || 1, currentTime || 0, 1);

  return (
    <div className="flex items-center gap-2.5 min-w-[190px] sm:min-w-[220px]">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setTotalDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onPause={() => setPlaying(false)}
      />

      <button
        type="button"
        onClick={() => void togglePlay()}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
          inverted
            ? 'bg-black text-white hover:bg-neutral-800'
            : 'bg-white text-black hover:bg-neutral-200'
        }`}
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>

      <div className="flex-1 min-w-0 space-y-1">
        <input
          type="range"
          min={0}
          max={maxDur}
          step={0.1}
          value={Math.min(currentTime, maxDur)}
          onChange={handleSeek}
          aria-label="Seek voice message"
          className={`w-full h-1 rounded-full appearance-none cursor-pointer ${
            inverted ? 'bg-neutral-400 accent-black' : 'bg-neutral-700 accent-white'
          }`}
        />
        <div
          className={`flex justify-between text-[10px] tabular-nums ${
            inverted ? 'text-neutral-600' : 'text-neutral-400'
          }`}
        >
          <span>{formatDuration(currentTime)}</span>
          <span>{formatDuration(totalDuration || maxDur)}</span>
        </div>
      </div>
    </div>
  );
};
