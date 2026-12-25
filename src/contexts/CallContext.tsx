import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocalApp } from './LocalAppContext.tsx';
import { useUserDirectory } from './UserDirectoryContext.tsx';
import {
  addCallIceCandidate,
  checkSelectedPairIsDirect,
  cleanupCallSignaling,
  clearIncomingCall,
  clearMyActiveCall,
  CONNECT_TIMEOUT_MS,
  createCallSessionRecord,
  DIRECT_P2P_FAILED_MESSAGE,
  generateCallId,
  getCallSessionOnce,
  heartbeatMyActiveCall,
  isAcceptedFriendForCall,
  isPeerBusyForCall,
  isRelayCandidate,
  isScreenShareSupported,
  isWebRtcAudioSupported,
  recordCallConnectedAt,
  registerIncomingCallDisconnectCleanup,
  requestMicrophoneStream,
  RING_TIMEOUT_MS,
  setCallAnswer,
  setMyActiveCall,
  startLocalRingtone,
  stopMediaStream,
  STUN_ONLY_RTC_CONFIG,
  subscribeCallSession,
  subscribeIncomingCall,
  subscribeRemoteCandidates,
  updateCallScreenShare,
  updateCallSessionStatus,
  writeCallHistoryRecord,
  writeCallRenegotiation,
  writeIncomingCall,
} from '../lib/audioCall.ts';
import {
  endNativeCallAudioSession,
  isNativeAndroidAudioRoutingSupported,
  startNativeCallAudioSession,
} from '../lib/callAudioRouting.ts';
import {
  closeCallNotification,
  getNotificationPrefsFromSettings,
  notifyFriendViaPush,
  showBrowserNotification,
} from '../lib/notifications.ts';
import { getConversationId, getRealtimeUser, isRealtimeDbConfigured } from '../lib/realtimeDb.ts';
import type {
  CallHistoryOutcome,
  CallSessionRecord,
  CallStatus,
  IncomingCallRecord,
  LocalSettings,
} from '../lib/types.ts';

export type CallUiPhase =
  | 'idle'
  | 'incoming'
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'ended'
  | 'error';

export interface ActiveCallUiState {
  phase: CallUiPhase;
  role: 'caller' | 'callee';
  callId: string;
  peerUid: string;
  peerNameFallback?: string;
  peerUsernameFallback?: string;
  statusLabel: string;
  errorMessage: string | null;
  isMuted: boolean;
  isLocalScreenSharing: boolean;
  isRemoteScreenSharing: boolean;
  screenSharerUid: string | null;
  remoteScreenStream: MediaStream | null;
  screenShareNotice: string | null;
  durationSec: number;
  isDirectVerified: boolean;
  remoteSpeaking: boolean;
}

interface CallContextValue {
  callState: ActiveCallUiState | null;
  isBusy: boolean;
  startAudioCall: (peerUid: string, peerName?: string, peerUsername?: string) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  rejectIncomingCall: () => Promise<void>;
  endActiveCall: () => Promise<void>;
  toggleMute: () => void;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => Promise<void>;
  dismissCallOverlay: () => void;
}

const CallContext = createContext<CallContextValue>({
  callState: null,
  isBusy: false,
  startAudioCall: async () => {},
  acceptIncomingCall: async () => {},
  rejectIncomingCall: async () => {},
  endActiveCall: async () => {},
  toggleMute: () => {},
  startScreenShare: async () => {},
  stopScreenShare: async () => {},
  dismissCallOverlay: () => {},
});

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authUser, settings } = useLocalApp();
  const { ensureSubscribed } = useUserDirectory();
  const myUid = authUser?.uid || null;

  const [callState, setCallState] = useState<ActiveCallUiState | null>(null);
  const settingsRef = useRef<LocalSettings | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const screenSenderRef = useRef<RTCRtpSender | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteScreenStreamRef = useRef<MediaStream | null>(null);
  const audioAnalyserCleanupRef = useRef<(() => void) | null>(null);

  const activeCallIdRef = useRef<string | null>(null);
  const activeRoleRef = useRef<'caller' | 'callee' | null>(null);
  const activePeerUidRef = useRef<string | null>(null);
  const phaseRef = useRef<CallUiPhase>('idle');

  const unsubSessionRef = useRef<(() => void) | null>(null);
  const unsubCandidatesRef = useRef<(() => void) | null>(null);
  const cancelActiveDiscRef = useRef<(() => void) | null>(null);
  const cancelIncomingDiscRef = useRef<(() => void) | null>(null);
  const stopRingtoneRef = useRef<(() => void) | null>(null);

  const ringTimerRef = useRef<number | null>(null);
  const connectTimerRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const autoDismissTimerRef = useRef<number | null>(null);
  const screenNoticeTimerRef = useRef<number | null>(null);
  const localScreenTrackEndedHandlerRef = useRef<(() => void) | null>(null);
  const remoteScreenEndedHandlerRef = useRef<{ track: MediaStreamTrack; fn: () => void } | null>(null);
  const screenShareBusyRef = useRef(false);
  const renegSeqCounterRef = useRef(0);
  const myPendingRenegSeqRef = useRef(0);
  const lastHandledRenegKeyRef = useRef<string | null>(null);
  const addedCandidateKeysRef = useRef<Set<string>>(new Set());
  const queuedCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescSetRef = useRef(false);
  const answeredHandledRef = useRef(false);
  const callStartedAtRef = useRef<number | null>(null);
  const callConnectedAtRef = useRef<number | null>(null);
  const historyWrittenCallIdRef = useRef<string | null>(null);
  const pendingCallActionRef = useRef<{ callId: string; action: 'accept' | 'reject' } | null>(null);

  const updatePhase = useCallback((next: CallUiPhase) => {
    phaseRef.current = next;
  }, []);

  const stopRingtone = useCallback(() => {
    stopRingtoneRef.current?.();
    stopRingtoneRef.current = null;
  }, []);

  const clearAllTimers = useCallback(() => {
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (heartbeatTimerRef.current !== null) {
      window.clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    if (autoDismissTimerRef.current !== null) {
      window.clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
    if (screenNoticeTimerRef.current !== null) {
      window.clearTimeout(screenNoticeTimerRef.current);
      screenNoticeTimerRef.current = null;
    }
  }, []);

  const teardownMediaAndConnections = useCallback(async (opts?: {
    deleteSignaling?: boolean;
    callIdOverride?: string | null;
    calleeUidOverride?: string | null;
  }) => {
    stopRingtone();
    clearAllTimers();

    audioAnalyserCleanupRef.current?.();
    audioAnalyserCleanupRef.current = null;

    unsubSessionRef.current?.();
    unsubSessionRef.current = null;
    unsubCandidatesRef.current?.();
    unsubCandidatesRef.current = null;

    cancelActiveDiscRef.current?.();
    cancelActiveDiscRef.current = null;
    cancelIncomingDiscRef.current?.();
    cancelIncomingDiscRef.current = null;

    if (localScreenStreamRef.current) {
      const tracks = localScreenStreamRef.current.getTracks();
      if (localScreenTrackEndedHandlerRef.current) {
        tracks.forEach((t) => {
          try {
            t.removeEventListener('ended', localScreenTrackEndedHandlerRef.current!);
          } catch {
            // Ignore cleanup errors
          }
        });
        localScreenTrackEndedHandlerRef.current = null;
      }
      stopMediaStream(localScreenStreamRef.current);
      localScreenStreamRef.current = null;
    }
    screenSenderRef.current = null;
    screenShareBusyRef.current = false;

    if (remoteScreenEndedHandlerRef.current) {
      try {
        remoteScreenEndedHandlerRef.current.track.removeEventListener(
          'ended',
          remoteScreenEndedHandlerRef.current.fn,
        );
      } catch {
        // Ignore cleanup errors
      }
      remoteScreenEndedHandlerRef.current = null;
    }
    if (remoteScreenStreamRef.current) {
      stopMediaStream(remoteScreenStreamRef.current);
      remoteScreenStreamRef.current = null;
    }

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }

    stopMediaStream(localStreamRef.current);
    localStreamRef.current = null;

    if (remoteAudioRef.current) {
      try {
        remoteAudioRef.current.pause();
        remoteAudioRef.current.srcObject = null;
      } catch {
        // Ignore audio element reset errors
      }
    }
    remoteStreamRef.current = null;

    // Restore original Android AudioManager mode & route after call ends
    await endNativeCallAudioSession();

    addedCandidateKeysRef.current.clear();
    queuedCandidatesRef.current = [];
    remoteDescSetRef.current = false;
    answeredHandledRef.current = false;
    renegSeqCounterRef.current = 0;
    myPendingRenegSeqRef.current = 0;
    lastHandledRenegKeyRef.current = null;

    const callId = opts?.callIdOverride ?? activeCallIdRef.current;
    const calleeUid = opts?.calleeUidOverride ?? (activeRoleRef.current === 'caller' ? activePeerUidRef.current : myUid);

    if (myUid) {
      await clearMyActiveCall(myUid);
    }
    if (opts?.deleteSignaling && callId) {
      await cleanupCallSignaling(callId, calleeUid || undefined);
    }

    activeCallIdRef.current = null;
    activeRoleRef.current = null;
    activePeerUidRef.current = null;
    callStartedAtRef.current = null;
    callConnectedAtRef.current = null;
  }, [clearAllTimers, myUid, stopRingtone]);

  const scheduleAutoDismiss = useCallback((ms = 2600) => {
    if (autoDismissTimerRef.current !== null) window.clearTimeout(autoDismissTimerRef.current);
    autoDismissTimerRef.current = window.setTimeout(() => {
      updatePhase('idle');
      setCallState(null);
    }, ms);
  }, [updatePhase]);

  const finishWithTerminal = useCallback(async (params: {
    phase: 'ended' | 'error';
    statusLabel: string;
    errorMessage?: string | null;
    signalStatus?: CallStatus;
    endReason?: string;
    deleteSignalingDelayMs?: number;
  }) => {
    const callId = activeCallIdRef.current;
    const role = activeRoleRef.current;
    const peerUid = activePeerUidRef.current;
    const calleeUid = role === 'caller' ? peerUid : myUid;
    const callerUid = role === 'caller' ? myUid : peerUid;
    const startedAt = callStartedAtRef.current;
    const connectedAt = callConnectedAtRef.current;

    if (callId) {
      closeCallNotification(callId);
    }

    // Write exactly one idempotent in-chat callHistory record for this callId
    if (
      callId &&
      callerUid &&
      calleeUid &&
      callerUid !== calleeUid &&
      historyWrittenCallIdRef.current !== callId
    ) {
      historyWrittenCallIdRef.current = callId;
      const endedAt = Date.now();
      const lowerLabel = (params.statusLabel || '').toLowerCase();
      let outcome: CallHistoryOutcome;
      if (connectedAt !== null) {
        outcome = 'connected';
      } else if (params.signalStatus === 'rejected' || lowerLabel.includes('declined') || lowerLabel.includes('rejected')) {
        outcome = 'rejected';
      } else if (params.signalStatus === 'missed' || lowerLabel.includes('no answer') || lowerLabel.includes('missed')) {
        outcome = 'missed';
      } else if (params.signalStatus === 'busy' || lowerLabel.includes('busy')) {
        outcome = 'busy';
      } else if (params.signalStatus === 'failed' || params.phase === 'error') {
        outcome = 'failed';
      } else {
        outcome = 'cancelled';
      }
      const safeStartedAt = Math.min(startedAt ?? endedAt, endedAt);
      const isConnected = outcome === 'connected' && connectedAt !== null;
      const durationSec = isConnected
        ? Math.max(0, Math.round((endedAt - connectedAt) / 1000))
        : 0;
      const convId = getConversationId(callerUid, calleeUid);
      void writeCallHistoryRecord({
        callId,
        convId,
        callerUid,
        calleeUid,
        status: outcome,
        startedAt: safeStartedAt,
        connectedAt: isConnected ? connectedAt : null,
        endedAt,
        durationSec,
        countedAsConnected: isConnected,
        createdAt: safeStartedAt,
      });
    }

    if (callId && params.signalStatus) {
      await updateCallSessionStatus(callId, params.signalStatus, {
        endedBy: myUid || undefined,
        endReason: params.endReason,
      }).catch(() => {});
    }

    await teardownMediaAndConnections({ deleteSignaling: false });
    updatePhase(params.phase);

    setCallState((prev) =>
      prev
        ? {
            ...prev,
            phase: params.phase,
            statusLabel: params.statusLabel,
            errorMessage: params.errorMessage ?? null,
            remoteSpeaking: false,
            isLocalScreenSharing: false,
            isRemoteScreenSharing: false,
            screenSharerUid: null,
            remoteScreenStream: null,
            screenShareNotice: null,
          }
        : null,
    );

    // Clean up signaling after peer has had a moment to observe terminal status
    if (callId) {
      const delay = params.deleteSignalingDelayMs ?? 1500;
      window.setTimeout(() => {
        void cleanupCallSignaling(callId, calleeUid || undefined);
      }, delay);
    }

    if (params.phase === 'ended') {
      scheduleAutoDismiss(2000);
    }
  }, [myUid, scheduleAutoDismiss, teardownMediaAndConnections, updatePhase]);

  const ensureNativeAudioRoutingStarted = useCallback(async () => {
    if (!isNativeAndroidAudioRoutingSupported()) return;
    await startNativeCallAudioSession();
  }, []);

  const showScreenShareNotice = useCallback((message: string) => {
    if (screenNoticeTimerRef.current !== null) {
      window.clearTimeout(screenNoticeTimerRef.current);
    }
    setCallState((prev) => (prev ? { ...prev, screenShareNotice: message } : null));
    screenNoticeTimerRef.current = window.setTimeout(() => {
      setCallState((prev) => (prev ? { ...prev, screenShareNotice: null } : null));
      screenNoticeTimerRef.current = null;
    }, 5500);
  }, []);

  const clearRemoteScreenStream = useCallback(() => {
    if (remoteScreenEndedHandlerRef.current) {
      try {
        remoteScreenEndedHandlerRef.current.track.removeEventListener(
          'ended',
          remoteScreenEndedHandlerRef.current.fn,
        );
      } catch {
        // Ignore cleanup errors
      }
      remoteScreenEndedHandlerRef.current = null;
    }
    if (remoteScreenStreamRef.current) {
      stopMediaStream(remoteScreenStreamRef.current);
      remoteScreenStreamRef.current = null;
    }
    setCallState((prev) =>
      prev && (prev.isRemoteScreenSharing || prev.remoteScreenStream || prev.screenSharerUid)
        ? {
            ...prev,
            isRemoteScreenSharing: false,
            screenSharerUid: null,
            remoteScreenStream: null,
          }
        : prev,
    );
  }, []);

  const handleSessionScreenShareAndRenegotiation = useCallback(
    (session: CallSessionRecord) => {
      const callId = activeCallIdRef.current;
      const pc = pcRef.current;
      if (!myUid || !callId) return;

      // Sync remote sharing banner & clear video immediately when sharer stops
      const ss = session.screenShare;
      if (ss?.active && ss.sharerUid && ss.sharerUid !== myUid) {
        setCallState((prev) =>
          prev && (!prev.isRemoteScreenSharing || prev.screenSharerUid !== ss.sharerUid)
            ? { ...prev, isRemoteScreenSharing: true, screenSharerUid: ss.sharerUid }
            : prev,
        );
      } else if (ss && !ss.active) {
        clearRemoteScreenStream();
      }

      // Handle WebRTC SDP renegotiation directly over the existing P2P PeerConnection
      const reneg = session.renegotiation;
      if (!reneg || !reneg.sdp || !reneg.fromUid || reneg.fromUid === myUid || !pc) return;
      const key = `${reneg.fromUid}_${reneg.seq}_${reneg.type}`;
      if (lastHandledRenegKeyRef.current === key) return;
      lastHandledRenegKeyRef.current = key;

      if (reneg.type === 'offer') {
        void (async () => {
          try {
            if (!reneg.sharing) {
              clearRemoteScreenStream();
            }
            if (pc.signalingState !== 'stable') {
              await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
            }
            await pc.setRemoteDescription(
              new RTCSessionDescription({ type: 'offer', sdp: reneg.sdp }),
            );
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await writeCallRenegotiation(callId, {
              fromUid: myUid,
              type: 'answer',
              sdp: answer.sdp || '',
              seq: reneg.seq,
              sharing: reneg.sharing,
            });
            if (!reneg.sharing) {
              clearRemoteScreenStream();
            }
          } catch {
            // Keep existing audio call alive if renegotiation fails
          }
        })();
      } else if (reneg.type === 'answer' && reneg.seq === myPendingRenegSeqRef.current) {
        void (async () => {
          try {
            if (pc.signalingState === 'have-local-offer') {
              await pc.setRemoteDescription(
                new RTCSessionDescription({ type: 'answer', sdp: reneg.sdp }),
              );
            }
          } catch {
            // Keep existing audio call alive
          }
        })();
      }
    },
    [clearRemoteScreenStream, myUid],
  );

  const primeRemoteAudioElement = useCallback(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    audioEl.muted = false;
    audioEl.volume = 1;
    // Kick playback inside user interaction so browser/WebView autoplay policies allow remote audio
    if (audioEl.srcObject) {
      void audioEl.play().catch(() => {});
    }
  }, []);

  const attachRemoteAudioMonitor = useCallback((stream: MediaStream) => {
    audioAnalyserCleanupRef.current?.();
    audioAnalyserCleanupRef.current = null;
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let ctx: AudioContext | null = null;
    let intervalId: number | null = null;
    try {
      ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      intervalId = window.setInterval(() => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        const speaking = avg > 14;
        setCallState((prev) =>
          prev && prev.phase === 'connected' && prev.remoteSpeaking !== speaking
            ? { ...prev, remoteSpeaking: speaking }
            : prev,
        );
      }, 180);
    } catch {
      return;
    }

    audioAnalyserCleanupRef.current = () => {
      if (intervalId !== null) window.clearInterval(intervalId);
      if (ctx) void ctx.close().catch(() => {});
    };
  }, []);

  const flushQueuedCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const queue = queuedCandidatesRef.current.splice(0, queuedCandidatesRef.current.length);
    for (const init of queue) {
      if (init.candidate && isRelayCandidate(init.candidate)) continue;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(init));
      } catch {
        // Ignore stale or duplicate ICE candidate
      }
    }
  }, []);

  const startDurationTimer = useCallback(() => {
    if (durationTimerRef.current !== null) return;
    durationTimerRef.current = window.setInterval(() => {
      setCallState((prev) =>
        prev && prev.phase === 'connected'
          ? { ...prev, durationSec: prev.durationSec + 1 }
          : prev,
      );
    }, 1000);
  }, []);

  const startHeartbeat = useCallback((uid: string, callId: string, peerUid: string) => {
    if (heartbeatTimerRef.current !== null) window.clearInterval(heartbeatTimerRef.current);
    heartbeatTimerRef.current = window.setInterval(() => {
      void heartbeatMyActiveCall(uid, callId, peerUid);
    }, 20_000);
  }, []);

  const createConfiguredPeerConnection = useCallback(
    (callId: string, role: 'caller' | 'callee'): RTCPeerConnection => {
      const pc = new RTCPeerConnection(STUN_ONLY_RTC_CONFIG);

      pc.onicecandidate = (event) => {
        if (!event.candidate || !event.candidate.candidate) return;
        if (isRelayCandidate(event.candidate.candidate)) return;
        void addCallIceCandidate(callId, role, event.candidate);
      };

      pc.ontrack = (event) => {
        if (event.track.kind === 'video') {
          // Ignore duplicate firing for the exact same active video track
          const currentTrack = remoteScreenStreamRef.current?.getVideoTracks()[0];
          if (currentTrack && currentTrack.id === event.track.id) {
            return;
          }

          // Properly stop and detach any previous screen-share track before showing the new one
          if (remoteScreenEndedHandlerRef.current) {
            try {
              remoteScreenEndedHandlerRef.current.track.removeEventListener(
                'ended',
                remoteScreenEndedHandlerRef.current.fn,
              );
            } catch {
              // Ignore cleanup errors
            }
            remoteScreenEndedHandlerRef.current = null;
          }
          if (remoteScreenStreamRef.current) {
            stopMediaStream(remoteScreenStreamRef.current);
            remoteScreenStreamRef.current = null;
          }

          const videoStream = new MediaStream([event.track]);
          remoteScreenStreamRef.current = videoStream;

          const handleRemoteEnded = () => {
            if (remoteScreenStreamRef.current?.getVideoTracks()[0]?.id === event.track.id) {
              clearRemoteScreenStream();
            }
          };
          remoteScreenEndedHandlerRef.current = { track: event.track, fn: handleRemoteEnded };
          event.track.addEventListener('ended', handleRemoteEnded);

          setCallState((prev) =>
            prev
              ? {
                  ...prev,
                  isRemoteScreenSharing: true,
                  screenSharerUid: prev.screenSharerUid || activePeerUidRef.current,
                  remoteScreenStream: videoStream,
                }
              : null,
          );
          return;
        }

        const stream = event.streams[0] || new MediaStream([event.track]);
        remoteStreamRef.current = stream;
        if (remoteAudioRef.current) {
          if (remoteAudioRef.current.srcObject !== stream) {
            remoteAudioRef.current.srcObject = stream;
          }
          remoteAudioRef.current.muted = false;
          remoteAudioRef.current.volume = 1;
          void remoteAudioRef.current.play().catch(() => {
            // Will retry automatically when user taps a call control
          });
        }
        attachRemoteAudioMonitor(stream);
      };

      const handleConnected = async () => {
        if (phaseRef.current === 'connected') return;
        const pairCheck = await checkSelectedPairIsDirect(pc);
        if (!pairCheck.isDirect) {
          void finishWithTerminal({
            phase: 'error',
            statusLabel: 'Connection failed',
            errorMessage: DIRECT_P2P_FAILED_MESSAGE,
            signalStatus: 'failed',
            endReason: 'relay_blocked',
          });
          return;
        }
        stopRingtone();
        if (ringTimerRef.current !== null) {
          window.clearTimeout(ringTimerRef.current);
          ringTimerRef.current = null;
        }
        if (connectTimerRef.current !== null) {
          window.clearTimeout(connectTimerRef.current);
          connectTimerRef.current = null;
        }
        const connectedAt = callConnectedAtRef.current ?? Date.now();
        callConnectedAtRef.current = connectedAt;
        closeCallNotification(callId);
        updatePhase('connected');
        void recordCallConnectedAt(callId, connectedAt);
        setCallState((prev) =>
          prev
            ? {
                ...prev,
                phase: 'connected',
                statusLabel: 'Connected',
                errorMessage: null,
                isDirectVerified: true,
              }
            : null,
        );
        startDurationTimer();
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === 'connected') {
          void handleConnected();
        } else if (state === 'failed') {
          void finishWithTerminal({
            phase: 'error',
            statusLabel: 'Connection failed',
            errorMessage: DIRECT_P2P_FAILED_MESSAGE,
            signalStatus: 'failed',
            endReason: 'direct_p2p_failed',
          });
        } else if (state === 'disconnected') {
          if (phaseRef.current === 'connected') {
            setCallState((prev) =>
              prev ? { ...prev, statusLabel: 'Reconnecting…' } : null,
            );
            // If peer stays disconnected past grace window, end cleanly
            if (connectTimerRef.current !== null) window.clearTimeout(connectTimerRef.current);
            connectTimerRef.current = window.setTimeout(() => {
              if (pc.connectionState !== 'connected') {
                void finishWithTerminal({
                  phase: 'error',
                  statusLabel: 'Call disconnected',
                  errorMessage: DIRECT_P2P_FAILED_MESSAGE,
                  signalStatus: 'failed',
                  endReason: 'disconnected',
                });
              }
            }, 8_000);
          }
        }
      };

      pc.oniceconnectionstatechange = () => {
        const iceState = pc.iceConnectionState;
        if (iceState === 'connected' || iceState === 'completed') {
          void handleConnected();
        } else if (iceState === 'failed') {
          void finishWithTerminal({
            phase: 'error',
            statusLabel: 'Connection failed',
            errorMessage: DIRECT_P2P_FAILED_MESSAGE,
            signalStatus: 'failed',
            endReason: 'ice_failed',
          });
        }
      };

      return pc;
    },
    [attachRemoteAudioMonitor, clearRemoteScreenStream, finishWithTerminal, startDurationTimer, stopRingtone, updatePhase],
  );

  // Global listener for incoming calls on ANY screen
  useEffect(() => {
    if (!myUid || !isRealtimeDbConfigured()) return;

    const unsub = subscribeIncomingCall(myUid, (incoming: IncomingCallRecord | null) => {
      if (!incoming) {
        // If caller canceled while ringing on our screen
        if (phaseRef.current === 'incoming') {
          const cancelledCallId = activeCallIdRef.current;
          const cancelledCallerUid = activePeerUidRef.current;
          const startedAt = callStartedAtRef.current;
          closeCallNotification(cancelledCallId);
          if (
            cancelledCallId &&
            cancelledCallerUid &&
            myUid &&
            historyWrittenCallIdRef.current !== cancelledCallId
          ) {
            historyWrittenCallIdRef.current = cancelledCallId;
            const endedAt = Date.now();
            const safeStartedAt = Math.min(startedAt ?? endedAt, endedAt);
            void writeCallHistoryRecord({
              callId: cancelledCallId,
              convId: getConversationId(cancelledCallerUid, myUid),
              callerUid: cancelledCallerUid,
              calleeUid: myUid,
              status: 'missed',
              startedAt: safeStartedAt,
              connectedAt: null,
              endedAt,
              durationSec: 0,
              countedAsConnected: false,
              createdAt: safeStartedAt,
            });
          }
          stopRingtone();
          updatePhase('ended');
          setCallState((prev) =>
            prev ? { ...prev, phase: 'ended', statusLabel: 'Missed call' } : null,
          );
          activeCallIdRef.current = null;
          activeRoleRef.current = null;
          activePeerUidRef.current = null;
          callStartedAtRef.current = null;
          callConnectedAtRef.current = null;
          scheduleAutoDismiss(2000);
        }
        return;
      }

      if (incoming.status !== 'ringing') return;
      if (Date.now() - Number(incoming.createdAt || 0) > RING_TIMEOUT_MS + 5_000) {
        closeCallNotification(incoming.callId);
        void clearIncomingCall(myUid);
        return;
      }

      // Already ringing for this exact call ID (prevent duplicates)
      if (activeCallIdRef.current === incoming.callId) return;

      // Already busy in another call — auto-mark busy and do not interrupt active call
      if (phaseRef.current !== 'idle' && phaseRef.current !== 'ended' && phaseRef.current !== 'error') {
        void updateCallSessionStatus(incoming.callId, 'busy', {
          endedBy: myUid,
          endReason: 'busy',
        }).catch(() => {});
        return;
      }

      ensureSubscribed(incoming.callerUid);
      activeCallIdRef.current = incoming.callId;
      activeRoleRef.current = 'callee';
      activePeerUidRef.current = incoming.callerUid;
      callStartedAtRef.current = typeof incoming.createdAt === 'number' ? incoming.createdAt : Date.now();
      callConnectedAtRef.current = null;
      updatePhase('incoming');

      setCallState({
        phase: 'incoming',
        role: 'callee',
        callId: incoming.callId,
        peerUid: incoming.callerUid,
        statusLabel: 'Incoming audio call…',
        errorMessage: null,
        isMuted: false,
        isLocalScreenSharing: false,
        isRemoteScreenSharing: false,
        screenSharerUid: null,
        remoteScreenStream: null,
        screenShareNotice: null,
        durationSec: 0,
        isDirectVerified: false,
        remoteSpeaking: false,
      });

      const prefs = getNotificationPrefsFromSettings(settingsRef.current);
      stopRingtone();
      if (prefs.pushEnabled && prefs.callNotifications && prefs.soundEnabled) {
        stopRingtoneRef.current = startLocalRingtone('incoming');
      }

      if (
        prefs.pushEnabled &&
        prefs.callNotifications &&
        typeof document !== 'undefined' &&
        document.visibilityState !== 'visible'
      ) {
        void getRealtimeUser(incoming.callerUid)
          .then((caller) => {
            if (activeCallIdRef.current !== incoming.callId || phaseRef.current !== 'incoming') return;
            showBrowserNotification(
              caller?.displayName || 'Incoming Call',
              'Incoming Audio Call',
              {
                tag: `call:${incoming.callId}`,
                icon: caller?.photoURL || undefined,
                requireInteraction: true,
                silent: !prefs.soundEnabled,
              },
            );
          })
          .catch(() => {});
      }

      // If user clicked Accept or Reject from a system notification before RTDB snapshot arrived
      if (pendingCallActionRef.current?.callId === incoming.callId) {
        const pendingAction = pendingCallActionRef.current.action;
        pendingCallActionRef.current = null;
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('spiderman:exec-call-action', {
              detail: { callId: incoming.callId, action: pendingAction },
            }),
          );
        }, 60);
      }

      // Watch session for caller hangup/cancel while ringing
      unsubSessionRef.current?.();
      unsubSessionRef.current = subscribeCallSession(incoming.callId, (session) => {
        if (!session) return;
        if (
          phaseRef.current === 'incoming' &&
          (session.status === 'ended' || session.status === 'missed' || session.status === 'failed')
        ) {
          closeCallNotification(incoming.callId);
          if (
            myUid &&
            historyWrittenCallIdRef.current !== incoming.callId
          ) {
            historyWrittenCallIdRef.current = incoming.callId;
            const endedAt = Date.now();
            const safeStartedAt = Math.min(callStartedAtRef.current ?? endedAt, endedAt);
            void writeCallHistoryRecord({
              callId: incoming.callId,
              convId: getConversationId(incoming.callerUid, myUid),
              callerUid: incoming.callerUid,
              calleeUid: myUid,
              status: session.status === 'failed' ? 'failed' : 'missed',
              startedAt: safeStartedAt,
              connectedAt: null,
              endedAt,
              durationSec: 0,
              countedAsConnected: false,
              createdAt: safeStartedAt,
            });
          }
          stopRingtone();
          unsubSessionRef.current?.();
          unsubSessionRef.current = null;
          activeCallIdRef.current = null;
          activeRoleRef.current = null;
          activePeerUidRef.current = null;
          callStartedAtRef.current = null;
          callConnectedAtRef.current = null;
          updatePhase('ended');
          setCallState((prev) =>
            prev ? { ...prev, phase: 'ended', statusLabel: session.status === 'missed' ? 'Missed call' : 'Call ended' } : null,
          );
          scheduleAutoDismiss(2000);
        }
      });
    });

    return () => {
      unsub();
    };
  }, [ensureSubscribed, myUid, scheduleAutoDismiss, stopRingtone, updatePhase]);

  // Cleanup everything on unmount / logout
  useEffect(() => {
    return () => {
      void teardownMediaAndConnections({ deleteSignaling: false });
    };
  }, [teardownMediaAndConnections]);

  const startAudioCall = useCallback(
    async (peerUid: string, peerName?: string, peerUsername?: string) => {
      if (!myUid || !isRealtimeDbConfigured()) {
        setCallState({
          phase: 'error',
          role: 'caller',
          callId: '',
          peerUid,
          peerNameFallback: peerName,
          peerUsernameFallback: peerUsername,
          statusLabel: 'Unavailable',
          errorMessage: 'Please sign in to place audio calls.',
          isMuted: false,
          isLocalScreenSharing: false,
          isRemoteScreenSharing: false,
          screenSharerUid: null,
          remoteScreenStream: null,
          screenShareNotice: null,
          durationSec: 0,
          isDirectVerified: false,
          remoteSpeaking: false,
        });
        updatePhase('error');
        return;
      }

      if (peerUid === myUid) return;
      if (
        phaseRef.current !== 'idle' &&
        phaseRef.current !== 'ended' &&
        phaseRef.current !== 'error'
      ) {
        return;
      }

      ensureSubscribed(peerUid);
      if (autoDismissTimerRef.current !== null) {
        window.clearTimeout(autoDismissTimerRef.current);
        autoDismissTimerRef.current = null;
      }

      const tempCallId = generateCallId(myUid, peerUid);
      activeCallIdRef.current = tempCallId;
      activeRoleRef.current = 'caller';
      activePeerUidRef.current = peerUid;
      updatePhase('calling');

      setCallState({
        phase: 'calling',
        role: 'caller',
        callId: tempCallId,
        peerUid,
        peerNameFallback: peerName,
        peerUsernameFallback: peerUsername,
        statusLabel: 'Calling…',
        errorMessage: null,
        isMuted: false,
        isLocalScreenSharing: false,
        isRemoteScreenSharing: false,
        screenSharerUid: null,
        remoteScreenStream: null,
        screenShareNotice: null,
        durationSec: 0,
        isDirectVerified: false,
        remoteSpeaking: false,
      });

      primeRemoteAudioElement();

      try {
        if (!isWebRtcAudioSupported()) {
          throw new Error('Audio calling is not supported in this browser.');
        }

        const isFriend = await isAcceptedFriendForCall(myUid, peerUid);
        if (!isFriend) {
          throw new Error('You can only call accepted friends.');
        }

        const peerBusy = await isPeerBusyForCall(peerUid);
        if (peerBusy) {
          await teardownMediaAndConnections({ deleteSignaling: false });
          updatePhase('ended');
          setCallState({
            phase: 'ended',
            role: 'caller',
            callId: tempCallId,
            peerUid,
            peerNameFallback: peerName,
            peerUsernameFallback: peerUsername,
            statusLabel: 'User is busy on another call',
            errorMessage: null,
            isMuted: false,
            isLocalScreenSharing: false,
            isRemoteScreenSharing: false,
            screenSharerUid: null,
            remoteScreenStream: null,
            screenShareNotice: null,
            durationSec: 0,
            isDirectVerified: false,
            remoteSpeaking: false,
          });
          scheduleAutoDismiss(2600);
          return;
        }

        await ensureNativeAudioRoutingStarted();
        const stream = await requestMicrophoneStream();
        localStreamRef.current = stream;

        const pc = createConfiguredPeerConnection(tempCallId, 'caller');
        pcRef.current = pc;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: false,
        });
        await pc.setLocalDescription(offer);

        const now = Date.now();
        callStartedAtRef.current = now;
        callConnectedAtRef.current = null;
        await createCallSessionRecord(
          {
            id: tempCallId,
            callerUid: myUid,
            calleeUid: peerUid,
            status: 'ringing',
            createdAt: now,
            updatedAt: now,
          },
          { type: 'offer', sdp: offer.sdp || '' },
        );

        await writeIncomingCall({
          callId: tempCallId,
          callerUid: myUid,
          calleeUid: peerUid,
          status: 'ringing',
          createdAt: now,
        });

        // Fire-and-forget real Web Push notification to callee (strictly deduplicated by callId)
        void getRealtimeUser(myUid)
          .then((caller) =>
            notifyFriendViaPush({
              type: 'incoming_call',
              senderUid: myUid,
              recipientUid: peerUid,
              eventId: tempCallId,
              title: caller?.displayName || 'Incoming Call',
              body: 'Incoming Audio Call',
              avatarUrl: caller?.photoURL || '',
              callId: tempCallId,
            }),
          )
          .catch(() => {});

        cancelIncomingDiscRef.current = registerIncomingCallDisconnectCleanup(peerUid);
        cancelActiveDiscRef.current = await setMyActiveCall(myUid, tempCallId, peerUid);
        startHeartbeat(myUid, tempCallId, peerUid);

        updatePhase('ringing');
        setCallState((prev) =>
          prev ? { ...prev, statusLabel: 'Ringing…', phase: 'ringing' } : null,
        );
        stopRingtoneRef.current = startLocalRingtone('outgoing');

        // Watch remote ICE candidates from callee
        unsubCandidatesRef.current = subscribeRemoteCandidates(tempCallId, 'callee', (cand, key) => {
          if (addedCandidateKeysRef.current.has(key)) return;
          addedCandidateKeysRef.current.add(key);
          if (remoteDescSetRef.current && pcRef.current) {
            void pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            queuedCandidatesRef.current.push(cand);
          }
        });

        // Watch session updates from callee
        unsubSessionRef.current = subscribeCallSession(tempCallId, (session) => {
          if (!session) return;

          if (session.answer?.sdp && !answeredHandledRef.current && pcRef.current) {
            answeredHandledRef.current = true;
            stopRingtone();
            if (ringTimerRef.current !== null) {
              window.clearTimeout(ringTimerRef.current);
              ringTimerRef.current = null;
            }
            updatePhase('connecting');
            setCallState((prev) =>
              prev ? { ...prev, phase: 'connecting', statusLabel: 'Connecting…' } : null,
            );
            void pcRef.current
              .setRemoteDescription(new RTCSessionDescription(session.answer))
              .then(async () => {
                remoteDescSetRef.current = true;
                if (pcRef.current) {
                  await flushQueuedCandidates(pcRef.current);
                }
              })
              .catch(() => {
                void finishWithTerminal({
                  phase: 'error',
                  statusLabel: 'Connection failed',
                  errorMessage: DIRECT_P2P_FAILED_MESSAGE,
                  signalStatus: 'failed',
                  endReason: 'sdp_answer_error',
                });
              });

            // Hard timeout: if direct P2P cannot complete, show explicit error (no fallback)
            if (connectTimerRef.current !== null) window.clearTimeout(connectTimerRef.current);
            connectTimerRef.current = window.setTimeout(() => {
              if (phaseRef.current !== 'connected') {
                void finishWithTerminal({
                  phase: 'error',
                  statusLabel: 'Connection failed',
                  errorMessage: DIRECT_P2P_FAILED_MESSAGE,
                  signalStatus: 'failed',
                  endReason: 'p2p_timeout',
                });
              }
            }, CONNECT_TIMEOUT_MS);
          }

          if (session.status === 'rejected') {
            void finishWithTerminal({
              phase: 'ended',
              statusLabel: 'Call declined',
              deleteSignalingDelayMs: 600,
            });
          } else if (session.status === 'busy') {
            void finishWithTerminal({
              phase: 'ended',
              statusLabel: 'User is busy',
              deleteSignalingDelayMs: 600,
            });
          } else if (session.status === 'ended' && phaseRef.current !== 'ended') {
            void finishWithTerminal({
              phase: 'ended',
              statusLabel: 'Call ended',
              deleteSignalingDelayMs: 600,
            });
          } else if (session.status === 'failed' && phaseRef.current !== 'error') {
            void finishWithTerminal({
              phase: 'error',
              statusLabel: 'Connection failed',
              errorMessage: DIRECT_P2P_FAILED_MESSAGE,
              deleteSignalingDelayMs: 600,
            });
          } else if (phaseRef.current === 'connected') {
            handleSessionScreenShareAndRenegotiation(session);
          }
        });

        // Missed call timeout
        ringTimerRef.current = window.setTimeout(() => {
          if (phaseRef.current === 'ringing' || phaseRef.current === 'calling') {
            void finishWithTerminal({
              phase: 'ended',
              statusLabel: 'No answer',
              signalStatus: 'missed',
              endReason: 'no_answer',
            });
          }
        }, RING_TIMEOUT_MS);
      } catch (err) {
        const message = err instanceof Error ? err.message : DIRECT_P2P_FAILED_MESSAGE;
        await teardownMediaAndConnections({ deleteSignaling: true, callIdOverride: tempCallId, calleeUidOverride: peerUid });
        updatePhase('error');
        setCallState({
          phase: 'error',
          role: 'caller',
          callId: tempCallId,
          peerUid,
          peerNameFallback: peerName,
          peerUsernameFallback: peerUsername,
          statusLabel: 'Call could not start',
          errorMessage: message,
          isMuted: false,
          isLocalScreenSharing: false,
          isRemoteScreenSharing: false,
          screenSharerUid: null,
          remoteScreenStream: null,
          screenShareNotice: null,
          durationSec: 0,
          isDirectVerified: false,
          remoteSpeaking: false,
        });
      }
    },
    [
      createConfiguredPeerConnection,
      ensureNativeAudioRoutingStarted,
      ensureSubscribed,
      finishWithTerminal,
      flushQueuedCandidates,
      handleSessionScreenShareAndRenegotiation,
      myUid,
      primeRemoteAudioElement,
      scheduleAutoDismiss,
      startHeartbeat,
      stopRingtone,
      teardownMediaAndConnections,
      updatePhase,
    ],
  );

  const acceptIncomingCall = useCallback(async () => {
    const callId = activeCallIdRef.current;
    const callerUid = activePeerUidRef.current;
    if (!myUid || !callId || !callerUid || phaseRef.current !== 'incoming') return;

    stopRingtone();
    updatePhase('connecting');
    setCallState((prev) =>
      prev ? { ...prev, phase: 'connecting', statusLabel: 'Connecting…', errorMessage: null } : null,
    );

    try {
      const session = await getCallSessionOnce(callId);
      if (!session || !session.offer?.sdp || session.status === 'ended' || session.status === 'missed') {
        await clearIncomingCall(myUid);
        await teardownMediaAndConnections({ deleteSignaling: false });
        updatePhase('ended');
        setCallState((prev) =>
          prev ? { ...prev, phase: 'ended', statusLabel: 'Call ended' } : null,
        );
        scheduleAutoDismiss(1800);
        return;
      }

      primeRemoteAudioElement();
      await ensureNativeAudioRoutingStarted();
      const stream = await requestMicrophoneStream();
      localStreamRef.current = stream;

      const pc = createConfiguredPeerConnection(callId, 'callee');
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      await clearIncomingCall(myUid);
      cancelActiveDiscRef.current = await setMyActiveCall(myUid, callId, callerUid);
      startHeartbeat(myUid, callId, callerUid);

      unsubCandidatesRef.current = subscribeRemoteCandidates(callId, 'caller', (cand, key) => {
        if (addedCandidateKeysRef.current.has(key)) return;
        addedCandidateKeysRef.current.add(key);
        if (remoteDescSetRef.current && pcRef.current) {
          void pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          queuedCandidatesRef.current.push(cand);
        }
      });

      await pc.setRemoteDescription(new RTCSessionDescription(session.offer));
      remoteDescSetRef.current = true;
      await flushQueuedCandidates(pc);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await setCallAnswer(callId, { type: 'answer', sdp: answer.sdp || '' });

      unsubSessionRef.current?.();
      unsubSessionRef.current = subscribeCallSession(callId, (updated) => {
        if (!updated) return;
        if (updated.status === 'ended' && phaseRef.current !== 'ended') {
          void finishWithTerminal({
            phase: 'ended',
            statusLabel: 'Call ended',
            deleteSignalingDelayMs: 600,
          });
        } else if (updated.status === 'failed' && phaseRef.current !== 'error') {
          void finishWithTerminal({
            phase: 'error',
            statusLabel: 'Connection failed',
            errorMessage: DIRECT_P2P_FAILED_MESSAGE,
            deleteSignalingDelayMs: 600,
          });
        } else if (phaseRef.current === 'connected') {
          handleSessionScreenShareAndRenegotiation(updated);
        }
      });

      // Strict direct P2P connect timeout — never fall back to any relay
      if (connectTimerRef.current !== null) window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = window.setTimeout(() => {
        if (phaseRef.current !== 'connected') {
          void finishWithTerminal({
            phase: 'error',
            statusLabel: 'Connection failed',
            errorMessage: DIRECT_P2P_FAILED_MESSAGE,
            signalStatus: 'failed',
            endReason: 'p2p_timeout',
          });
        }
      }, CONNECT_TIMEOUT_MS);
    } catch (err) {
      const message = err instanceof Error ? err.message : DIRECT_P2P_FAILED_MESSAGE;
      await clearIncomingCall(myUid);
      await finishWithTerminal({
        phase: 'error',
        statusLabel: 'Call failed',
        errorMessage: message,
        signalStatus: 'failed',
        endReason: 'accept_failed',
      });
    }
  }, [
    createConfiguredPeerConnection,
    ensureNativeAudioRoutingStarted,
    finishWithTerminal,
    flushQueuedCandidates,
    handleSessionScreenShareAndRenegotiation,
    myUid,
    primeRemoteAudioElement,
    scheduleAutoDismiss,
    startHeartbeat,
    stopRingtone,
    teardownMediaAndConnections,
    updatePhase,
  ]);

  const rejectIncomingCall = useCallback(async () => {
    const callId = activeCallIdRef.current;
    if (!myUid || !callId) return;
    closeCallNotification(callId);
    stopRingtone();
    await clearIncomingCall(myUid);
    await finishWithTerminal({
      phase: 'ended',
      statusLabel: 'Call declined',
      signalStatus: 'rejected',
      endReason: 'rejected',
      deleteSignalingDelayMs: 1200,
    });
  }, [finishWithTerminal, myUid, stopRingtone]);

  // Execute Accept / Reject actions triggered from Web Push notifications or URL params
  useEffect(() => {
    const handleNotificationCallAction = (e: Event) => {
      const detail = (e as CustomEvent<{ callId?: string; action?: string }>).detail;
      if (!detail?.callId || (detail.action !== 'accept' && detail.action !== 'reject')) return;
      if (activeCallIdRef.current === detail.callId && phaseRef.current === 'incoming') {
        if (detail.action === 'accept') {
          void acceptIncomingCall();
        } else {
          void rejectIncomingCall();
        }
      } else if (!activeCallIdRef.current) {
        pendingCallActionRef.current = {
          callId: detail.callId,
          action: detail.action,
        };
      }
    };
    window.addEventListener('spiderman:exec-call-action', handleNotificationCallAction);
    return () => {
      window.removeEventListener('spiderman:exec-call-action', handleNotificationCallAction);
    };
  }, [acceptIncomingCall, rejectIncomingCall]);

  const endActiveCall = useCallback(async () => {
    if (!activeCallIdRef.current) {
      updatePhase('idle');
      setCallState(null);
      return;
    }
    const label =
      phaseRef.current === 'calling' || phaseRef.current === 'ringing'
        ? 'Call canceled'
        : 'Call ended';
    await finishWithTerminal({
      phase: 'ended',
      statusLabel: label,
      signalStatus: 'ended',
      endReason: 'hangup',
      deleteSignalingDelayMs: 1200,
    });
  }, [finishWithTerminal, updatePhase]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getAudioTracks();
    if (tracks.length === 0) return;
    const nextMuted = tracks[0].enabled; // if currently enabled, mute it
    tracks.forEach((t) => {
      t.enabled = !nextMuted;
    });
    setCallState((prev) => (prev ? { ...prev, isMuted: nextMuted } : null));
  }, []);

  const stopScreenShare = useCallback(async () => {
    const stream = localScreenStreamRef.current;
    const sender = screenSenderRef.current;
    const pc = pcRef.current;
    const callId = activeCallIdRef.current;

    if (stream) {
      const tracks = stream.getTracks();
      if (localScreenTrackEndedHandlerRef.current) {
        tracks.forEach((t) => {
          try {
            t.removeEventListener('ended', localScreenTrackEndedHandlerRef.current!);
          } catch {
            // Ignore cleanup errors
          }
        });
        localScreenTrackEndedHandlerRef.current = null;
      }
      stopMediaStream(stream);
      localScreenStreamRef.current = null;
    }

    screenSenderRef.current = null;
    screenShareBusyRef.current = false;
    setCallState((prev) =>
      prev ? { ...prev, isLocalScreenSharing: false, screenShareNotice: null } : null,
    );

    // Ensure zero duplicate or stale video senders remain on the PeerConnection
    if (pc) {
      const videoSenders = pc.getSenders().filter((s) => s === sender || s.track?.kind === 'video');
      for (const s of videoSenders) {
        try {
          if (s.track) s.track.stop();
        } catch {
          // Ignore track stop errors
        }
        try {
          pc.removeTrack(s);
        } catch {
          // Ignore sender removal errors
        }
      }
    }

    if (callId && myUid) {
      await updateCallScreenShare(callId, { active: false, sharerUid: '' });
      if (pc && pc.signalingState === 'stable') {
        try {
          const seq = ++renegSeqCounterRef.current;
          myPendingRenegSeqRef.current = seq;
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await writeCallRenegotiation(callId, {
            fromUid: myUid,
            type: 'offer',
            sdp: offer.sdp || '',
            seq,
            sharing: false,
          });
        } catch {
          // Audio call remains active even if cleanup renegotiation fails
        }
      }
    }
  }, [myUid]);

  const startScreenShare = useCallback(async () => {
    if (screenShareBusyRef.current) return;
    if (localScreenStreamRef.current) {
      await stopScreenShare();
      return;
    }

    if (phaseRef.current !== 'connected' || !pcRef.current || !activeCallIdRef.current || !myUid) {
      showScreenShareNotice('Wait until the call is connected before sharing your screen.');
      return;
    }

    if (remoteScreenStreamRef.current) {
      showScreenShareNotice('The other person is currently sharing their screen.');
      return;
    }

    if (!isScreenShareSupported()) {
      showScreenShareNotice(
        'Phone screen sharing is not supported in this Chrome PWA or browser version. Open the site in a browser with screen capture support to share your screen.',
      );
      return;
    }

    screenShareBusyRef.current = true;
    let screenStream: MediaStream;
    try {
      // Request immediately inside the user click handler for Android Chrome permission compliance
      screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 15, max: 30 },
        },
        audio: false,
      });
    } catch (err) {
      screenShareBusyRef.current = false;
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'AbortError') {
        showScreenShareNotice('Screen sharing was canceled.');
      } else {
        showScreenShareNotice(
          'Screen sharing is unavailable on this device or browser.',
        );
      }
      return;
    }

    const videoTracks = screenStream.getVideoTracks();
    const videoTrack = videoTracks[0];
    // Stop any unexpected extra video/audio tracks so only ONE screen video track is ever sent
    for (let i = 1; i < videoTracks.length; i += 1) {
      try {
        videoTracks[i].stop();
      } catch {
        // Ignore
      }
    }
    screenStream.getAudioTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore
      }
    });

    const pc = pcRef.current;
    const callId = activeCallIdRef.current;

    if (!videoTrack || !pc || !callId || phaseRef.current !== 'connected') {
      stopMediaStream(screenStream);
      screenShareBusyRef.current = false;
      showScreenShareNotice('Could not start screen sharing. Please try again.');
      return;
    }

    try {
      // Remove any stale video sender before attaching the single active screen track
      const staleVideoSenders = pc.getSenders().filter((s) => s.track?.kind === 'video');
      for (const s of staleVideoSenders) {
        try {
          if (s.track && s.track.id !== videoTrack.id) s.track.stop();
        } catch {
          // Ignore
        }
        try {
          pc.removeTrack(s);
        } catch {
          // Ignore
        }
      }

      const singleVideoStream = new MediaStream([videoTrack]);
      localScreenStreamRef.current = singleVideoStream;
      const sender = pc.addTrack(videoTrack, singleVideoStream);
      screenSenderRef.current = sender;

      const handleTrackEnded = () => {
        void stopScreenShare();
      };
      localScreenTrackEndedHandlerRef.current = handleTrackEnded;
      videoTrack.addEventListener('ended', handleTrackEnded);

      if (screenNoticeTimerRef.current !== null) {
        window.clearTimeout(screenNoticeTimerRef.current);
        screenNoticeTimerRef.current = null;
      }

      setCallState((prev) =>
        prev ? { ...prev, isLocalScreenSharing: true, screenShareNotice: null } : null,
      );

      await updateCallScreenShare(callId, { active: true, sharerUid: myUid });

      const seq = ++renegSeqCounterRef.current;
      myPendingRenegSeqRef.current = seq;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await writeCallRenegotiation(callId, {
        fromUid: myUid,
        type: 'offer',
        sdp: offer.sdp || '',
        seq,
        sharing: true,
      });
      screenShareBusyRef.current = false;
    } catch {
      screenShareBusyRef.current = false;
      await stopScreenShare();
      showScreenShareNotice('Could not share your screen over this call. Audio call is still active.');
    }
  }, [myUid, showScreenShareNotice, stopScreenShare]);

  const dismissCallOverlay = useCallback(() => {
    if (autoDismissTimerRef.current !== null) {
      window.clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
    if (phaseRef.current === 'ended' || phaseRef.current === 'error') {
      updatePhase('idle');
      setCallState(null);
    }
  }, [updatePhase]);

  const isBusy = Boolean(
    callState &&
      callState.phase !== 'idle' &&
      callState.phase !== 'ended' &&
      callState.phase !== 'error',
  );

  const value = useMemo<CallContextValue>(
    () => ({
      callState,
      isBusy,
      startAudioCall,
      acceptIncomingCall,
      rejectIncomingCall,
      endActiveCall,
      toggleMute,
      startScreenShare,
      stopScreenShare,
      dismissCallOverlay,
    }),
    [
      acceptIncomingCall,
      callState,
      dismissCallOverlay,
      endActiveCall,
      isBusy,
      rejectIncomingCall,
      startAudioCall,
      startScreenShare,
      stopScreenShare,
      toggleMute,
    ],
  );

  return (
    <CallContext.Provider value={value}>
      {children}
      {/* Hidden audio element strictly for direct WebRTC peer audio playback */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
    </CallContext.Provider>
  );
};

export function useCall(): CallContextValue {
  return useContext(CallContext);
}
