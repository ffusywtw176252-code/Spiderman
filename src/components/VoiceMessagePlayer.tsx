import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatDuration } from '../lib/utils.ts';
import { sanitizeSafeUrl } from '../lib/validation.ts';

interface VoiceMessagePlayerProps {
  src: string;
  durationHint?: number;
  inverted?: boolean;
}

export const VoiceMessagePlayer: React.FC<VoiceMessagePlayerProps> = ({
  src,
  durationHint = 0,
  inverted = false,
}) => {
  const safeSrc = src.startsWith('blob:') ? src : sanitizeSafeUrl(src);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationHint);

  useEffect(() => {
    setDuration(durationHint);
  }, [durationHint]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !safeSrc) return;
    if (playing) {
      audio.pause();
    } else {
      try {
        await audio.play();
      } catch {
        setPlaying(false);
      }
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = val;
    setCurrentTime(val);
  };

  const total = Number.isFinite(duration) && duration > 0 ? duration : durationHint || 1;

  return (
    <div className="flex items-center gap-2.5 min-w-[210px] max-w-[270px]">
      <audio
        ref={audioRef}
        src={safeSrc}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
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
          max={total}
          step={0.1}
          value={Math.min(currentTime, total)}
          onChange={handleSeek}
          aria-label="Voice message playback position"
          className={`w-full h-1 rounded-full appearance-none cursor-pointer ${
            inverted ? 'bg-neutral-400 accent-black' : 'bg-neutral-700 accent-white'
          }`}
        />
        <div
          className={`flex justify-between text-[10px] tabular-nums ${
            inverted ? 'text-neutral-700' : 'text-neutral-400'
          }`}
        >
          <span>{formatDuration(currentTime)}</span>
          <span>{formatDuration(duration || durationHint)}</span>
        </div>
      </div>
    </div>
  );
};
