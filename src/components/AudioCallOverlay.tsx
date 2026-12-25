import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Phone,
  PhoneOff,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { useCall } from '../contexts/CallContext.tsx';
import { useLiveUser } from '../contexts/UserDirectoryContext.tsx';
import { useScreenshotProtectionLock } from '../contexts/ScreenshotProtectionContext.tsx';
import { PROTECTED_CONTENT_CLASS } from '../lib/screenshotProtection.ts';

function formatCallDuration(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const AudioCallOverlay: React.FC = () => {
  const {
    callState,
    acceptIncomingCall,
    rejectIncomingCall,
    endActiveCall,
    toggleMute,
    startScreenShare,
    stopScreenShare,
    dismissCallOverlay,
  } = useCall();
  const { user: peerUser } = useLiveUser(callState?.peerUid || null);
  const isProtectedPeer = Boolean(
    callState && callState.phase !== 'idle' && peerUser?.screenshotProtection,
  );
  useScreenshotProtectionLock(callState?.callId ? `call:${callState.callId}` : '', isProtectedPeer);

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoContainerRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const remoteScreenStream = callState?.remoteScreenStream || null;
  const isRemoteSharing = Boolean(callState?.isRemoteScreenSharing);
  const isLocalSharing = Boolean(callState?.isLocalScreenSharing);

  useEffect(() => {
    const videoEl = remoteVideoRef.current;
    if (!videoEl) return undefined;
    if (remoteScreenStream) {
      if (videoEl.srcObject !== remoteScreenStream) {
        videoEl.srcObject = remoteScreenStream;
      }
      void videoEl.play().catch(() => {});
    } else {
      videoEl.pause();
      videoEl.srcObject = null;
    }
    return () => {
      videoEl.pause();
      videoEl.srcObject = null;
    };
  }, [remoteScreenStream]);

  useEffect(() => {
    if (!isRemoteSharing && !remoteScreenStream) {
      setIsFullscreen(false);
    }
  }, [isRemoteSharing, remoteScreenStream]);

  useEffect(() => {
    const handleFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen((prev) => (prev ? false : prev));
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  if (!callState || callState.phase === 'idle') return null;

  const displayName =
    peerUser?.displayName || callState.peerNameFallback || 'Member';
  const username =
    peerUser?.username || callState.peerUsernameFallback || callState.peerUid.slice(0, 8);

  const isRingingOrCalling =
    callState.phase === 'incoming' ||
    callState.phase === 'calling' ||
    callState.phase === 'ringing';
  const isConnecting = callState.phase === 'connecting';
  const isConnected = callState.phase === 'connected';
  const isEnded = callState.phase === 'ended';
  const isError = callState.phase === 'error';

  const showPulse = isRingingOrCalling || (isConnected && callState.remoteSpeaking);
  const showRemoteScreenView = isConnected && (isRemoteSharing || Boolean(remoteScreenStream));

  const toggleFullscreen = async () => {
    const container = remoteVideoContainerRef.current;
    if (!isFullscreen) {
      setIsFullscreen(true);
      if (container && typeof container.requestFullscreen === 'function') {
        await container.requestFullscreen().catch(() => {
          // CSS fullscreen fallback remains active on browsers without Fullscreen API
        });
      }
    } else {
      setIsFullscreen(false);
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        await document.exitFullscreen().catch(() => {});
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Audio call with ${displayName}`}
      className={`fixed inset-0 z-[70] bg-black/95 backdrop-blur-xl flex flex-col items-center justify-between px-4 sm:px-6 py-6 sm:py-10 text-white ${
        isProtectedPeer ? PROTECTED_CONTENT_CLASS : ''
      }`}
      onContextMenu={isProtectedPeer ? (e) => e.preventDefault() : undefined}
      onDragStart={isProtectedPeer ? (e) => e.preventDefault() : undefined}
    >
      {/* Top Bar */}
      <div className="w-full max-w-2xl flex items-center justify-between min-h-[36px] shrink-0 gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {isConnected && (isLocalSharing || showRemoteScreenView) && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 truncate">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span className="truncate">
                {isLocalSharing
                  ? 'You are sharing your screen'
                  : `${displayName} is sharing their screen`}
              </span>
            </span>
          )}
        </div>
        {(isEnded || isError) && (
          <button
            type="button"
            onClick={dismissCallOverlay}
            aria-label="Close call screen"
            className="p-2 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Center Content: Live Incoming Screen Share OR Normal Audio Identity */}
      {showRemoteScreenView ? (
        <div className="flex-1 w-full max-w-3xl min-h-0 flex flex-col items-center justify-center gap-3 my-3">
          <div
            ref={remoteVideoContainerRef}
            className={
              isFullscreen
                ? 'fixed inset-0 z-[80] bg-black flex flex-col items-center justify-center'
                : 'relative w-full flex-1 min-h-[220px] max-h-[62dvh] bg-neutral-950 border border-neutral-800 rounded-2xl overflow-hidden flex items-center justify-center'
            }
          >
            {remoteScreenStream ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full max-w-full max-h-full object-contain bg-black [transform:none]"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-xs text-neutral-400 px-4 text-center">
                <Loader2 className="w-5 h-5 animate-spin text-white" />
                <span>Waiting for {displayName}’s screen…</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Exit full screen' : 'View full screen'}
              className="absolute top-3 right-3 p-2 rounded-lg bg-black/75 border border-white/15 text-white hover:bg-black transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2.5 text-xs text-neutral-300 shrink-0">
            <Avatar userId={callState.peerUid} name={displayName} size="xs" />
            <span className="font-medium text-white truncate max-w-[160px]">{displayName}</span>
            <span className="text-neutral-600">·</span>
            <span className="font-mono text-emerald-400 tabular-nums">
              {formatCallDuration(callState.durationSec)}
            </span>
            {callState.isMuted && (
              <>
                <span className="text-neutral-600">·</span>
                <span className="text-amber-300">Muted</span>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center space-y-6 my-auto">
          <div className="relative flex items-center justify-center">
            {showPulse && (
              <>
                <span className="absolute w-32 h-32 sm:w-36 sm:h-36 rounded-full border border-white/20 animate-ping" />
                <span className="absolute w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-white/5 animate-pulse" />
              </>
            )}
            <div
              className={`relative rounded-full p-1 transition-transform duration-300 ${
                isConnected && callState.remoteSpeaking
                  ? 'ring-2 ring-emerald-400 scale-105'
                  : isError
                    ? 'ring-2 ring-rose-500/70'
                    : 'ring-1 ring-neutral-800'
              }`}
            >
              <Avatar
                userId={callState.peerUid}
                name={displayName}
                size="xl"
                className="!w-24 !h-24 sm:!w-28 sm:!h-28 text-2xl border-2 border-black"
              />
            </div>
          </div>

          <div className="space-y-1.5 max-w-xs">
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-white truncate">
              {displayName}
            </h2>
            <p className="text-xs text-neutral-500 truncate">@{username}</p>
          </div>

          {/* Status / Timer / Error */}
          <div className="min-h-[56px] flex flex-col items-center justify-center gap-2">
            {isConnected ? (
              <>
                <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>{callState.statusLabel}</span>
                </div>
                <div className="text-2xl font-mono font-medium tracking-wider text-white tabular-nums">
                  {formatCallDuration(callState.durationSec)}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 min-h-[16px]">
                  {callState.isMuted && (
                    <span className="text-[11px] text-amber-300">Microphone muted</span>
                  )}
                  {isLocalSharing && (
                    <span className="text-[11px] text-emerald-300">
                      You are sharing your screen
                    </span>
                  )}
                </div>
              </>
            ) : isConnecting ? (
              <div className="inline-flex items-center gap-2 text-sm text-neutral-300">
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>{callState.statusLabel}</span>
              </div>
            ) : isError ? (
              <div className="max-w-xs space-y-2">
                <div className="inline-flex items-center gap-1.5 text-sm font-medium text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{callState.statusLabel}</span>
                </div>
                {callState.errorMessage && (
                  <p className="text-xs text-rose-200/90 bg-rose-950/40 border border-rose-500/30 rounded-xl px-4 py-2.5 leading-relaxed">
                    {callState.errorMessage}
                  </p>
                )}
              </div>
            ) : (
              <div className="text-sm font-medium text-neutral-300">
                {callState.statusLabel}
              </div>
            )}

            {/* Subtle speaking equalizer bars when connected */}
            {isConnected && (
              <div className="flex items-end justify-center gap-1 h-4 mt-1" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <span
                    key={idx}
                    className={`w-1 rounded-full transition-all duration-150 ${
                      callState.remoteSpeaking
                        ? idx % 2 === 0
                          ? 'h-4 bg-emerald-400'
                          : 'h-2.5 bg-emerald-300'
                        : 'h-1 bg-neutral-700'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Controls */}
      <div className="w-full max-w-sm flex flex-col items-center gap-4 pb-[env(safe-area-inset-bottom)] shrink-0">
        {callState.screenShareNotice && !isEnded && !isError && callState.phase !== 'incoming' && (
          <p
            role="status"
            className="w-full max-w-xs text-center text-xs text-amber-200 bg-neutral-950 border border-amber-500/30 rounded-xl px-3.5 py-2.5 leading-relaxed"
          >
            {callState.screenShareNotice}
          </p>
        )}

        <div className="w-full flex items-center justify-center gap-5 sm:gap-7">
          {callState.phase === 'incoming' ? (
            <>
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => void rejectIncomingCall()}
                  aria-label="Reject call"
                  className="w-16 h-16 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 flex items-center justify-center text-white shadow-lg shadow-rose-950/50 transition-all duration-200"
                >
                  <PhoneOff className="w-6 h-6" />
                </button>
                <span className="text-xs text-neutral-400">Reject</span>
              </div>

              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => void acceptIncomingCall()}
                  aria-label="Accept call"
                  className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 flex items-center justify-center text-black shadow-lg shadow-emerald-950/50 transition-all duration-200"
                >
                  <Phone className="w-6 h-6" />
                </button>
                <span className="text-xs text-neutral-300">Accept</span>
              </div>
            </>
          ) : isEnded || isError ? (
            <button
              type="button"
              onClick={dismissCallOverlay}
              className="min-h-[46px] px-8 py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
            >
              Close
            </button>
          ) : (
            <>
              <div className="flex flex-col items-center gap-2 w-22">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-pressed={callState.isMuted}
                  aria-label={callState.isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`w-15 h-15 sm:w-16 sm:h-16 rounded-full border flex items-center justify-center active:scale-95 transition-all duration-200 ${
                    callState.isMuted
                      ? 'bg-white text-black border-white shadow-lg shadow-white/10'
                      : 'bg-neutral-900 text-white border-neutral-700 hover:bg-neutral-800'
                  }`}
                >
                  {callState.isMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                </button>
                <span className={`text-xs ${callState.isMuted ? 'text-white font-medium' : 'text-neutral-400'}`}>
                  {callState.isMuted ? 'Unmute' : 'Mute'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-2 w-22">
                <button
                  type="button"
                  disabled={!isConnected}
                  onClick={() =>
                    void (isLocalSharing ? stopScreenShare() : startScreenShare())
                  }
                  aria-pressed={isLocalSharing}
                  aria-label={isLocalSharing ? 'Stop sharing screen' : 'Share screen'}
                  className={`w-15 h-15 sm:w-16 sm:h-16 rounded-full border flex items-center justify-center active:scale-95 transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed ${
                    isLocalSharing
                      ? 'bg-emerald-500 text-black border-emerald-400 shadow-lg shadow-emerald-950/50'
                      : 'bg-neutral-900 text-white border-neutral-700 hover:bg-neutral-800'
                  }`}
                >
                  {isLocalSharing ? (
                    <MonitorOff className="w-6 h-6" />
                  ) : (
                    <MonitorUp className="w-6 h-6" />
                  )}
                </button>
                <span
                  className={`text-xs whitespace-nowrap ${
                    isLocalSharing ? 'text-emerald-300 font-medium' : 'text-neutral-400'
                  }`}
                >
                  {isLocalSharing ? 'Stop Sharing' : 'Share Screen'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-2 w-22">
                <button
                  type="button"
                  onClick={() => void endActiveCall()}
                  aria-label="End call"
                  className="w-15 h-15 sm:w-16 sm:h-16 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 flex items-center justify-center text-white shadow-lg shadow-rose-950/50 transition-all duration-200"
                >
                  <PhoneOff className="w-6 h-6" />
                </button>
                <span className="text-xs text-neutral-400 whitespace-nowrap">End Call</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
