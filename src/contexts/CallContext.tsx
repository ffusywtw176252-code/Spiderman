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
  isWebRtcAudioSupported,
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
  updateCallSessionStatus,
  writeIncomingCall,
} from '../lib/audioCall.ts';
import {
  ANDROID_PWA_AUDIO_ROUTE_NOTICE,
  endNativeCallAudioSession,
  isAndroidWebWithoutNativeAudioRouting,
  isNativeAndroidAudioRoutingSupported,
  setNativeSpeakerEnabled,
  startNativeCallAudioSession,
  subscribeNativeAudioRouteChanged,
  type AudioRouteState,
  type AudioRouteType,
} from '../lib/callAudioRouting.ts';
import { isRealtimeDbConfigured } from '../lib/realtimeDb.ts';
import type { CallStatus, IncomingCallRecord } from '../lib/types.ts';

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
  isSpeakerOn: boolean;
  audioRouteType: AudioRouteType;
  audioRouteLabel: string;
  speakerNotice: string | null;
  audioRoutingLimited: boolean;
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
  toggleSpeaker: () => Promise<void>;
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
  toggleSpeaker: async () => {},
  dismissCallOverlay: () => {},
});

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authUser } = useLocalApp();
  const { ensureSubscribed } = useUserDirectory();
  const myUid = authUser?.uid || null;
  const audioRoutingLimited = useMemo(() => isAndroidWebWithoutNativeAudioRouting(), []);

  const [callState, setCallState] = useState<ActiveCallUiState | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const audioAnalyserCleanupRef = useRef<(() => void) | null>(null);

  const activeCallIdRef = useRef<string | null>(null);
  const activeRoleRef = useRef<'caller' | 'callee' | null>(null);
  const activePeerUidRef = useRef<string | null>(null);
  const phaseRef = useRef<CallUiPhase>('idle');

  const unsubSessionRef = useRef<(() => void) | null>(null);
  const unsubCandidatesRef = useRef<(() => void) | null>(null);
  const unsubRouteRef = useRef<(() => void) | null>(null);
  const cancelActiveDiscRef = useRef<(() => void) | null>(null);
  const cancelIncomingDiscRef = useRef<(() => void) | null>(null);
  const stopRingtoneRef = useRef<(() => void) | null>(null);

  const ringTimerRef = useRef<number | null>(null);
  const connectTimerRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const autoDismissTimerRef = useRef<number | null>(null);
  const speakerNoticeTimerRef = useRef<number | null>(null);
  const speakerOnRef = useRef(false);
  const addedCandidateKeysRef = useRef<Set<string>>(new Set());
  const queuedCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescSetRef = useRef(false);
  const answeredHandledRef = useRef(false);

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
    if (speakerNoticeTimerRef.current !== null) {
      window.clearTimeout(speakerNoticeTimerRef.current);
      speakerNoticeTimerRef.current = null;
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
    unsubRouteRef.current?.();
    unsubRouteRef.current = null;

    cancelActiveDiscRef.current?.();
    cancelActiveDiscRef.current = null;
    cancelIncomingDiscRef.current?.();
    cancelIncomingDiscRef.current = null;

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
        const sinkAudio = remoteAudioRef.current as HTMLAudioElement & {
          setSinkId?: (sinkId: string) => Promise<void>;
        };
        if (
          !isNativeAndroidAudioRoutingSupported() &&
          speakerOnRef.current &&
          typeof sinkAudio.setSinkId === 'function'
        ) {
          void sinkAudio.setSinkId('').catch(() => {});
        }
      } catch {
        // Ignore audio element reset errors
      }
    }
    speakerOnRef.current = false;
    remoteStreamRef.current = null;

    // Restore original Android AudioManager mode & route after call ends
    await endNativeCallAudioSession();

    addedCandidateKeysRef.current.clear();
    queuedCandidatesRef.current = [];
    remoteDescSetRef.current = false;
    answeredHandledRef.current = false;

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

  const applyRouteStateToUi = useCallback((route: AudioRouteState) => {
    speakerOnRef.current = Boolean(route.speakerOn);
    setCallState((prev) =>
      prev
        ? {
            ...prev,
            isSpeakerOn: Boolean(route.speakerOn),
            audioRouteType: route.routeType || (route.speakerOn ? 'speaker' : 'default'),
            audioRouteLabel: route.routeLabel || (route.speakerOn ? 'Speaker' : 'Default'),
          }
        : null,
    );
  }, []);

  const ensureNativeAudioRoutingStarted = useCallback(async () => {
    if (!isNativeAndroidAudioRoutingSupported()) return;
    if (!unsubRouteRef.current) {
      const unsub = await subscribeNativeAudioRouteChanged((route) => {
        if (route?.supported) {
          applyRouteStateToUi(route);
        }
      });
      unsubRouteRef.current = unsub;
    }
    const route = await startNativeCallAudioSession();
    if (route?.supported) {
      applyRouteStateToUi(route);
    }
  }, [applyRouteStateToUi]);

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
        const stream = event.streams[0] || new MediaStream([event.track]);
        remoteStreamRef.current = stream;
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = stream;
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
        updatePhase('connected');
        void updateCallSessionStatus(callId, 'connected').catch(() => {});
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
    [attachRemoteAudioMonitor, finishWithTerminal, startDurationTimer, stopRingtone, updatePhase],
  );

  // Global listener for incoming calls on ANY screen
  useEffect(() => {
    if (!myUid || !isRealtimeDbConfigured()) return;

    const unsub = subscribeIncomingCall(myUid, (incoming: IncomingCallRecord | null) => {
      if (!incoming) {
        // If caller canceled while ringing on our screen
        if (phaseRef.current === 'incoming') {
          stopRingtone();
          updatePhase('ended');
          setCallState((prev) =>
            prev ? { ...prev, phase: 'ended', statusLabel: 'Missed call' } : null,
          );
          activeCallIdRef.current = null;
          activeRoleRef.current = null;
          activePeerUidRef.current = null;
          scheduleAutoDismiss(2000);
        }
        return;
      }

      if (incoming.status !== 'ringing') return;
      if (Date.now() - Number(incoming.createdAt || 0) > RING_TIMEOUT_MS + 5_000) {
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
      updatePhase('incoming');

      setCallState({
        phase: 'incoming',
        role: 'callee',
        callId: incoming.callId,
        peerUid: incoming.callerUid,
        statusLabel: 'Incoming audio call…',
        errorMessage: null,
        isMuted: false,
        isSpeakerOn: false,
        audioRouteType: 'default',
        audioRouteLabel: 'Default',
        speakerNotice: null,
        audioRoutingLimited,
        durationSec: 0,
        isDirectVerified: false,
        remoteSpeaking: false,
      });

      stopRingtone();
      stopRingtoneRef.current = startLocalRingtone('incoming');

      // Watch session for caller hangup/cancel while ringing
      unsubSessionRef.current?.();
      unsubSessionRef.current = subscribeCallSession(incoming.callId, (session) => {
        if (!session) return;
        if (
          phaseRef.current === 'incoming' &&
          (session.status === 'ended' || session.status === 'missed' || session.status === 'failed')
        ) {
          stopRingtone();
          unsubSessionRef.current?.();
          unsubSessionRef.current = null;
          activeCallIdRef.current = null;
          activeRoleRef.current = null;
          activePeerUidRef.current = null;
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
  }, [audioRoutingLimited, ensureSubscribed, myUid, scheduleAutoDismiss, stopRingtone, updatePhase]);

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
          isSpeakerOn: false,
          audioRouteType: 'default',
          audioRouteLabel: 'Default',
          speakerNotice: null,
          audioRoutingLimited,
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
        isSpeakerOn: false,
        audioRouteType: 'default',
        audioRouteLabel: 'Default',
        speakerNotice: null,
        audioRoutingLimited,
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
            isSpeakerOn: false,
            audioRouteType: 'default',
            audioRouteLabel: 'Default',
            speakerNotice: null,
            audioRoutingLimited,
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
          isSpeakerOn: false,
          audioRouteType: 'default',
          audioRouteLabel: 'Default',
          speakerNotice: null,
          audioRoutingLimited,
          durationSec: 0,
          isDirectVerified: false,
          remoteSpeaking: false,
        });
      }
    },
    [
      audioRoutingLimited,
      createConfiguredPeerConnection,
      ensureNativeAudioRoutingStarted,
      ensureSubscribed,
      finishWithTerminal,
      flushQueuedCandidates,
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

  const showSpeakerNotice = useCallback((message: string) => {
    if (speakerNoticeTimerRef.current !== null) {
      window.clearTimeout(speakerNoticeTimerRef.current);
    }
    setCallState((prev) => (prev ? { ...prev, speakerNotice: message } : null));
    speakerNoticeTimerRef.current = window.setTimeout(() => {
      setCallState((prev) => (prev ? { ...prev, speakerNotice: null } : null));
      speakerNoticeTimerRef.current = null;
    }, 4500);
  }, []);

  const toggleSpeaker = useCallback(async () => {
    const nextSpeakerOn = !speakerOnRef.current;

    // 1. Native Android APK path: use real Android AudioManager routing (API 31+ setCommunicationDevice, legacy fallback on API 23-30)
    if (isNativeAndroidAudioRoutingSupported()) {
      const route = await setNativeSpeakerEnabled(nextSpeakerOn);
      if (!route || !route.supported) {
        showSpeakerNotice(
          route?.error || 'Could not control Android audio routing on this device.',
        );
        return;
      }

      applyRouteStateToUi(route);
      primeRemoteAudioElement();

      if (route.applied === false) {
        if (nextSpeakerOn && route.hasSpeaker === false) {
          showSpeakerNotice('No built-in loudspeaker is available on this device.');
        } else if (route.error) {
          showSpeakerNotice(route.error);
        } else {
          showSpeakerNotice(
            `Could not switch audio output from ${route.routeLabel || 'the current device'}.`,
          );
        }
        return;
      }

      if (speakerNoticeTimerRef.current !== null) {
        window.clearTimeout(speakerNoticeTimerRef.current);
        speakerNoticeTimerRef.current = null;
      }
      setCallState((prev) => (prev ? { ...prev, speakerNotice: null } : null));
      return;
    }

    // 2. Browser / PWA path: strictly use supported HTMLAudioElement.setSinkId() only
    const audioEl = remoteAudioRef.current as
      | (HTMLAudioElement & {
          sinkId?: string;
          setSinkId?: (sinkId: string) => Promise<void>;
        })
      | null;

    if (!audioEl || typeof audioEl.setSinkId !== 'function') {
      showSpeakerNotice(
        audioRoutingLimited
          ? ANDROID_PWA_AUDIO_ROUTE_NOTICE
          : 'Manual speaker switching is not supported in this browser. Use your device’s audio output control instead.',
      );
      return;
    }

    let devices: MediaDeviceInfo[] = [];
    try {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
        const all = await navigator.mediaDevices.enumerateDevices();
        devices = all.filter((d) => d.kind === 'audiooutput');
      }
    } catch {
      devices = [];
    }

    try {
      if (nextSpeakerOn) {
        const labeledOutputs = devices.filter((d) => d.label.trim().length > 0);
        const speakerDevice =
          labeledOutputs.find(
            (d) =>
              /speaker|loudspeaker|built-in/i.test(d.label) &&
              !/earpiece|handset|receiver|headphone|headset|bluetooth|airpod|communications/i.test(
                d.label,
              ),
          ) ||
          labeledOutputs.find(
            (d) =>
              d.deviceId !== 'default' &&
              d.deviceId !== 'communications' &&
              !/earpiece|handset|receiver|headphone|headset|bluetooth|airpod/i.test(d.label),
          );

        const currentSink = typeof audioEl.sinkId === 'string' ? audioEl.sinkId : '';
        if (
          !speakerDevice ||
          labeledOutputs.length < 2 ||
          (currentSink && speakerDevice.deviceId === currentSink)
        ) {
          showSpeakerNotice(
            audioRoutingLimited
              ? ANDROID_PWA_AUDIO_ROUTE_NOTICE
              : 'This browser does not expose a separate loudspeaker route. Use your phone’s audio output control instead.',
          );
          return;
        }

        await audioEl.setSinkId(speakerDevice.deviceId);
        speakerOnRef.current = true;
        setCallState((prev) =>
          prev
            ? {
                ...prev,
                isSpeakerOn: true,
                audioRouteType: 'speaker',
                audioRouteLabel: 'Speaker',
                speakerNotice: null,
              }
            : null,
        );
      } else {
        const earpieceDevice = devices.find((d) =>
          /earpiece|handset|receiver/i.test(d.label),
        );
        await audioEl.setSinkId(earpieceDevice?.deviceId || '');
        speakerOnRef.current = false;
        setCallState((prev) =>
          prev
            ? {
                ...prev,
                isSpeakerOn: false,
                audioRouteType: earpieceDevice ? 'earpiece' : 'default',
                audioRouteLabel: earpieceDevice ? 'Earpiece' : 'Default',
                speakerNotice: null,
              }
            : null,
        );
      }

      // Ensure remote audio remains unmuted and playing after switching output
      audioEl.muted = false;
      audioEl.volume = 1;
      if (remoteStreamRef.current && audioEl.paused) {
        await audioEl.play().catch(() => {});
      }

      if (speakerNoticeTimerRef.current !== null) {
        window.clearTimeout(speakerNoticeTimerRef.current);
        speakerNoticeTimerRef.current = null;
      }
    } catch {
      showSpeakerNotice(
        audioRoutingLimited
          ? ANDROID_PWA_AUDIO_ROUTE_NOTICE
          : 'Could not switch audio output in this browser. Use your device’s audio output control instead.',
      );
    }
  }, [applyRouteStateToUi, audioRoutingLimited, primeRemoteAudioElement, showSpeakerNotice]);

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
      toggleSpeaker,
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
      toggleMute,
      toggleSpeaker,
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
