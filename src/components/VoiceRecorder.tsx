import React, { useEffect, useRef, useState } from 'react';
import { Mic, Send, Square, Trash2 } from 'lucide-react';
import { VoiceMessagePlayer } from './VoiceMessagePlayer.tsx';
import { formatDuration } from '../lib/utils.ts';

interface VoiceRecorderProps {
  onSend: (audioFile: File, durationSec: number) => Promise<void>;
  onCancel: () => void;
  disabled?: boolean;
}

export const VoiceRecorder: React.FC<VoiceRecorderProps> = ({
  onSend,
  onCancel,
  disabled = false,
}) => {
  const [status, setStatus] = useState<'idle' | 'recording' | 'preview'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [mimeType, setMimeType] = useState('audio/webm');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  const cleanupMedia = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cleanupMedia();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startRecording = async () => {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferred = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
      const actualMime = recorder.mimeType || preferred || 'audio/webm';
      setMimeType(actualMime);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        cleanupMedia();
        const blob = new Blob(chunksRef.current, { type: actualMime.split(';')[0] || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        setRecordedBlob(blob);
        setPreviewUrl(url);
        setStatus('preview');
      };

      mediaRecorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setElapsed(0);
      recorder.start(250);
      setStatus('recording');

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setElapsed(secs);
        if (secs >= 180) {
          recorder.stop();
        }
      }, 250);
    } catch {
      cleanupMedia();
      setError('Microphone permission denied. Allow microphone access to record voice messages.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleDiscard = () => {
    cleanupMedia();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setRecordedBlob(null);
    setStatus('idle');
    onCancel();
  };

  const handleConfirmSend = async () => {
    if (!recordedBlob) return;
    setSending(true);
    setError(null);
    try {
      const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
      const file = new File([recordedBlob], `voice_${Date.now()}.${ext}`, {
        type: recordedBlob.type || 'audio/webm',
      });
      await onSend(file, Math.max(1, elapsed));
      handleDiscard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send voice message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="border border-neutral-800 bg-neutral-950 rounded-xl p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        {status === 'idle' && (
          <div className="flex items-center gap-3 w-full justify-between">
            <span className="text-xs text-neutral-300">Ready to record a voice message (max 3 min)</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="px-3 py-1.5 text-xs text-neutral-400 hover:text-white rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => void startRecording()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-500 disabled:opacity-50"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>Record</span>
              </button>
            </div>
          </div>
        )}

        {status === 'recording' && (
          <div className="flex items-center gap-3 w-full justify-between">
            <div className="flex items-center gap-2 text-xs text-rose-400 font-medium tabular-nums">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              <span>Recording {formatDuration(elapsed)}</span>
            </div>
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop &amp; preview</span>
            </button>
          </div>
        )}

        {status === 'preview' && previewUrl && (
          <div className="flex items-center gap-3 w-full flex-wrap justify-between">
            <VoiceMessagePlayer src={previewUrl} durationHint={elapsed} />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDiscard}
                aria-label="Discard voice recording"
                className="p-2 text-neutral-400 hover:text-rose-400 rounded-lg border border-neutral-800"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleConfirmSend()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sending ? 'Sending...' : 'Send voice'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {error && <p className="text-xs text-rose-400">{error}</p>}
    </div>
  );
};
