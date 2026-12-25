import React from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Volume1,
  Volume2,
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
    toggleSpeaker,
    dismissCallOverlay,
  } = useCall();
  const { user: peerUser } = useLiveUser(callState?.peerUid || null);
  const isProtectedPeer = Boolean(
    callState && callState.phase !== 'idle' && peerUser?.screenshotProtection,
  );
  useScreenshotProtectionLock(callState?.callId ? `call:${callState.callId}` : '', isProtectedPeer);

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Audio call with ${displayName}`}
      className={`fixed inset-0 z-[70] bg-black/95 backdrop-blur-xl flex flex-col items-center justify-between px-6 py-10 sm:py-14 text-white ${
        isProtectedPeer ? PROTECTED_CONTENT_CLASS : ''
      }`}
      onContextMenu={isProtectedPeer ? (e) => e.preventDefault() : undefined}
      onDragStart={isProtectedPeer ? (e) => e.preventDefault() : undefined}
    >
      {/* Top Bar */}
      <div className="w-full max-w-sm flex items-center justify-end min-h-[40px]">
        {(isEnded || isError) && (
          <button
            type="button"
            onClick={dismissCallOverlay}
            aria-label="Close call screen"
            className="p-2 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Center Identity & Status */}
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
                {callState.isSpeakerOn ? (
                  <span className="text-[11px] text-emerald-300">Speaker On</span>
                ) : callState.audioRouteType === 'earpiece' ? (
                  <span className="text-[11px] text-neutral-300">Earpiece</span>
                ) : callState.audioRouteType === 'bluetooth' ||
                  callState.audioRouteType === 'wired' ? (
                  <span className="text-[11px] text-sky-300">{callState.audioRouteLabel}</span>
                ) : null}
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

      {/* Bottom Controls */}
      <div className="w-full max-w-sm flex flex-col items-center gap-4 pb-[env(safe-area-inset-bottom)]">
        {callState.speakerNotice && !isEnded && !isError && callState.phase !== 'incoming' ? (
          <p
            role="status"
            className="w-full max-w-xs text-center text-xs text-amber-200 bg-neutral-950 border border-amber-500/30 rounded-xl px-3.5 py-2.5 leading-relaxed"
          >
            {callState.speakerNotice}
          </p>
        ) : callState.audioRoutingLimited &&
          !isEnded &&
          !isError &&
          callState.phase !== 'incoming' ? (
          <p className="w-full max-w-xs text-center text-[11px] text-neutral-500 leading-relaxed">
            Earpiece/speaker switching isn’t available in Chrome PWA on Android. Use the Android app or headphones for private calls.
          </p>
        ) : null}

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
              <div className="flex flex-col items-center gap-2 w-20">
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

              <div className="flex flex-col items-center gap-2 w-20">
                <button
                  type="button"
                  onClick={() => void toggleSpeaker()}
                  aria-pressed={callState.isSpeakerOn}
                  aria-label={callState.isSpeakerOn ? 'Turn speaker off' : 'Turn speaker on'}
                  className={`w-15 h-15 sm:w-16 sm:h-16 rounded-full border flex items-center justify-center active:scale-95 transition-all duration-200 ${
                    callState.isSpeakerOn
                      ? 'bg-white text-black border-white shadow-lg shadow-white/10'
                      : 'bg-neutral-900 text-white border-neutral-700 hover:bg-neutral-800'
                  }`}
                >
                  {callState.isSpeakerOn ? (
                    <Volume2 className="w-6 h-6" />
                  ) : (
                    <Volume1 className="w-6 h-6" />
                  )}
                </button>
                <span
                  className={`text-xs whitespace-nowrap ${
                    callState.isSpeakerOn ? 'text-white font-medium' : 'text-neutral-400'
                  }`}
                >
                  {callState.isSpeakerOn
                    ? 'Speaker On'
                    : callState.audioRouteType === 'bluetooth'
                      ? 'Bluetooth'
                      : callState.audioRouteType === 'wired'
                        ? 'Headset'
                        : 'Speaker Off'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-2 w-20">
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
