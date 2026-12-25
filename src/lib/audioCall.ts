import {
  get,
  onChildAdded,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  set,
  update,
  type Database,
} from 'firebase/database';
import { getSharedRtdb } from './firebaseRtdb.ts';
import type {
  ActiveCallMarker,
  CallHistoryRecord,
  CallIceCandidatePayload,
  CallRenegotiationPayload,
  CallScreenShareState,
  CallSdpPayload,
  CallSessionRecord,
  CallStatus,
  IncomingCallRecord,
} from './types.ts';

/**
 * STRICT DIRECT P2P ONLY:
 * - STUN servers only for NAT traversal / public endpoint discovery.
 * - NO TURN servers, NO media relay servers, NO credentials.
 * - Audio streams travel directly between peers via WebRTC.
 */
export const STUN_ONLY_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:stun3.l.google.com:19302',
      ],
    },
  ],
  iceTransportPolicy: 'all',
  iceCandidatePoolSize: 4,
};

export const DIRECT_P2P_FAILED_MESSAGE = 'Direct P2P connection failed. Please try again.';
export const RING_TIMEOUT_MS = 45_000;
export const CONNECT_TIMEOUT_MS = 22_000;
export const STALE_CALL_MS = 75_000;

function getRtdb(): Database | null {
  return getSharedRtdb();
}

export function isWebRtcAudioSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.RTCPeerConnection !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

/**
 * Runtime check for native browser screen capture (getDisplayMedia).
 * Does not claim support when running inside WebViews or browsers that omit it.
 */
export function isScreenShareSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function')
  );
}

/**
 * Defensively reject any relay ICE candidate so strict direct P2P is enforced.
 */
export function isRelayCandidate(candidateStr: string | undefined | null): boolean {
  if (!candidateStr) return false;
  return /\btyp\s+relay\b/i.test(candidateStr);
}

/**
 * Verifies the active RTCPeerConnection transport uses direct P2P (no relay pair).
 */
export async function checkSelectedPairIsDirect(pc: RTCPeerConnection): Promise<{
  isDirect: boolean;
  localType?: string;
  remoteType?: string;
}> {
  try {
    const stats = await pc.getStats();
    let selectedPair: Record<string, unknown> | null = null;
    const candidates = new Map<string, Record<string, unknown>>();

    stats.forEach((report) => {
      const rec = report as unknown as Record<string, unknown>;
      if (rec.type === 'local-candidate' || rec.type === 'remote-candidate') {
        candidates.set(String(rec.id), rec);
      }
      if (
        rec.type === 'candidate-pair' &&
        (rec.selected === true || (rec.nominated === true && rec.state === 'succeeded'))
      ) {
        selectedPair = rec;
      }
    });

    if (!selectedPair) return { isDirect: true };
    const local = candidates.get(String((selectedPair as Record<string, unknown>).localCandidateId));
    const remote = candidates.get(String((selectedPair as Record<string, unknown>).remoteCandidateId));
    const localType = typeof local?.candidateType === 'string' ? local.candidateType : undefined;
    const remoteType = typeof remote?.candidateType === 'string' ? remote.candidateType : undefined;

    if (localType === 'relay' || remoteType === 'relay') {
      return { isDirect: false, localType, remoteType };
    }
    return { isDirect: true, localType, remoteType };
  } catch {
    return { isDirect: true };
  }
}

export async function requestMicrophoneStream(): Promise<MediaStream> {
  if (!isWebRtcAudioSupported()) {
    throw new Error('Audio calling is not supported on this device or browser.');
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 48000,
      },
      video: false,
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      throw new Error('Microphone permission denied. Please allow microphone access to make calls.');
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new Error('No microphone found on this device.');
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      throw new Error('Your microphone is busy in another app. Close it and try again.');
    }
    throw new Error('Could not access your microphone. Please check device permissions.');
  }
}

export function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Ignore track stop errors
    }
  });
}

// ---------------------------------------------------------------------------
// Firebase RTDB Signaling Helpers (metadata only — never audio)
// ---------------------------------------------------------------------------

export function generateCallId(callerUid: string, calleeUid: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  const a = callerUid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  const b = calleeUid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  return `call_${Date.now()}_${a}_${b}_${randomPart}`;
}

export async function isAcceptedFriendForCall(myUid: string, peerUid: string): Promise<boolean> {
  const db = getRtdb();
  if (!db || !myUid || !peerUid || myUid === peerUid) return false;
  try {
    const snap = await get(ref(db, `friends/${myUid}/${peerUid}`));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function isPeerBusyForCall(peerUid: string): Promise<boolean> {
  const db = getRtdb();
  if (!db || !peerUid) return false;
  const now = Date.now();
  try {
    const activeSnap = await get(ref(db, `userActiveCalls/${peerUid}`));
    if (activeSnap.exists()) {
      const marker = activeSnap.val() as ActiveCallMarker;
      if (marker?.callId && now - Number(marker.updatedAt || 0) < STALE_CALL_MS) {
        return true;
      }
    }
  } catch {
    // Continue to incoming check
  }

  try {
    const inSnap = await get(ref(db, `incomingCalls/${peerUid}`));
    if (inSnap.exists()) {
      const inc = inSnap.val() as IncomingCallRecord;
      if (
        inc?.status === 'ringing' &&
        now - Number(inc.createdAt || 0) < RING_TIMEOUT_MS + 5_000
      ) {
        return true;
      }
    }
  } catch {
    // Peer may have an unread incoming call owned by another caller; treat safely
    return false;
  }

  return false;
}

export async function createCallSessionRecord(
  session: CallSessionRecord,
  offer: CallSdpPayload,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Calling service is not configured.');
  const payload: CallSessionRecord = {
    ...session,
    offer: { type: 'offer', sdp: offer.sdp },
  };
  await set(ref(db, `callSessions/${session.id}`), payload);
}

export async function writeIncomingCall(record: IncomingCallRecord): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Calling service is not configured.');
  await set(ref(db, `incomingCalls/${record.calleeUid}`), record);
}

export async function clearIncomingCall(calleeUid: string): Promise<void> {
  const db = getRtdb();
  if (!db || !calleeUid) return;
  await remove(ref(db, `incomingCalls/${calleeUid}`)).catch(() => {});
}

export async function updateCallSessionStatus(
  callId: string,
  status: CallStatus,
  extra?: { endedBy?: string; endReason?: string },
): Promise<void> {
  const db = getRtdb();
  if (!db || !callId) return;
  const now = Date.now();
  const isTerminal =
    status === 'rejected' ||
    status === 'busy' ||
    status === 'missed' ||
    status === 'ended' ||
    status === 'failed';
  const patch: Record<string, unknown> = {
    status,
    updatedAt: now,
  };
  if (isTerminal) {
    patch.endedAt = now;
    if (extra?.endedBy) patch.endedBy = extra.endedBy;
    if (extra?.endReason) patch.endReason = extra.endReason.slice(0, 160);
  }
  await update(ref(db, `callSessions/${callId}`), patch);
}

export async function recordCallConnectedAt(callId: string, connectedAt: number): Promise<void> {
  const db = getRtdb();
  if (!db || !callId) return;
  await update(ref(db, `callSessions/${callId}`), {
    status: 'connected',
    connectedAt,
    updatedAt: connectedAt,
  }).catch(() => {});
}

export async function writeCallHistoryRecord(record: CallHistoryRecord): Promise<void> {
  const db = getRtdb();
  if (!db || !record.convId || !record.callId) return;
  const histRef = ref(db, `callHistory/${record.convId}/${record.callId}`);
  try {
    const existingSnap = await get(histRef);
    if (existingSnap.exists()) {
      const existing = existingSnap.val() as Partial<CallHistoryRecord>;
      // Never downgrade an already-connected call record back to missed/cancelled/failed
      if (existing.status === 'connected' && record.status !== 'connected') {
        return;
      }
      // If both sides wrote the same connected record, preserve the longer verified duration / earlier connectedAt
      if (existing.status === 'connected' && record.status === 'connected') {
        const nextConnectedAt =
          typeof existing.connectedAt === 'number' && typeof record.connectedAt === 'number'
            ? Math.min(existing.connectedAt, record.connectedAt)
            : (existing.connectedAt ?? record.connectedAt ?? null);
        const nextEndedAt = Math.max(Number(existing.endedAt || 0), record.endedAt);
        const nextDuration =
          nextConnectedAt !== null
            ? Math.max(0, Math.round((nextEndedAt - nextConnectedAt) / 1000))
            : Math.max(Number(existing.durationSec || 0), record.durationSec);
        await update(histRef, {
          connectedAt: nextConnectedAt,
          endedAt: nextEndedAt,
          durationSec: Math.min(86400, nextDuration),
          countedAsConnected: true,
        });
        return;
      }
      // Already written with same non-connected status (e.g., rejected/missed) — skip duplicate write
      if (existing.status === record.status) {
        return;
      }
    }
    const safeEndedAt = Math.max(record.startedAt, record.endedAt);
    const isConnected = record.status === 'connected';
    const safeDuration =
      isConnected && typeof record.connectedAt === 'number'
        ? Math.min(86400, Math.max(0, Math.round((safeEndedAt - record.connectedAt) / 1000)))
        : 0;
    const payload: CallHistoryRecord = {
      callId: record.callId,
      convId: record.convId,
      callerUid: record.callerUid,
      calleeUid: record.calleeUid,
      status: record.status,
      startedAt: record.startedAt,
      connectedAt: isConnected ? (record.connectedAt ?? record.startedAt) : null,
      endedAt: safeEndedAt,
      durationSec: isConnected ? safeDuration : 0,
      countedAsConnected: isConnected,
      createdAt: record.createdAt || record.startedAt,
    };
    await set(histRef, payload);
  } catch {
    // Non-fatal: call teardown must never fail if history write hits a transient network issue
  }
}

export function subscribeCallHistory(
  convId: string,
  onUpdate: (records: CallHistoryRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db || !convId) {
    onUpdate([]);
    return () => {};
  }
  const histRef = ref(db, `callHistory/${convId}`);
  return onValue(
    histRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, CallHistoryRecord>;
      const list = Object.values(raw)
        .filter((r) => r && typeof r.callId === 'string' && typeof r.startedAt === 'number')
        .sort((a, b) => a.startedAt - b.startedAt);
      onUpdate(list);
    },
    () => {
      // Keep last known history on transient error
    },
  );
}

export async function setCallAnswer(callId: string, answer: CallSdpPayload): Promise<void> {
  const db = getRtdb();
  if (!db || !callId) return;
  await update(ref(db, `callSessions/${callId}`), {
    answer: { type: 'answer', sdp: answer.sdp },
    status: 'connecting',
    updatedAt: Date.now(),
  });
}

export async function updateCallScreenShare(
  callId: string,
  state: Omit<CallScreenShareState, 'updatedAt'>,
): Promise<void> {
  const db = getRtdb();
  if (!db || !callId) return;
  const payload: CallScreenShareState = {
    active: state.active,
    sharerUid: state.sharerUid,
    updatedAt: Date.now(),
  };
  await set(ref(db, `callSessions/${callId}/screenShare`), payload).catch(() => {});
}

export async function writeCallRenegotiation(
  callId: string,
  payload: Omit<CallRenegotiationPayload, 'updatedAt'>,
): Promise<void> {
  const db = getRtdb();
  if (!db || !callId) return;
  const full: CallRenegotiationPayload = {
    fromUid: payload.fromUid,
    type: payload.type,
    sdp: payload.sdp,
    seq: payload.seq,
    sharing: payload.sharing,
    updatedAt: Date.now(),
  };
  await set(ref(db, `callSessions/${callId}/renegotiation`), full);
}

export async function addCallIceCandidate(
  callId: string,
  role: 'caller' | 'callee',
  candidate: RTCIceCandidate,
): Promise<void> {
  const db = getRtdb();
  if (!db || !callId || !candidate?.candidate) return;
  if (isRelayCandidate(candidate.candidate)) return;

  const bucket = role === 'caller' ? 'callerCandidates' : 'calleeCandidates';
  const payload: CallIceCandidatePayload = {
    candidate: candidate.candidate,
    sdpMid: candidate.sdpMid ?? null,
    sdpMLineIndex: candidate.sdpMLineIndex ?? null,
  };
  await push(ref(db, `callSessions/${callId}/${bucket}`), payload).catch(() => {});
}

export async function setMyActiveCall(
  uid: string,
  callId: string,
  peerUid: string,
): Promise<() => void> {
  const db = getRtdb();
  if (!db || !uid) return () => {};
  const activeRef = ref(db, `userActiveCalls/${uid}`);
  const marker: ActiveCallMarker = {
    callId,
    peerUid,
    updatedAt: Date.now(),
  };
  await set(activeRef, marker).catch(() => {});
  const disc = onDisconnect(activeRef);
  void disc.remove().catch(() => {});
  return () => {
    void disc.cancel().catch(() => {});
  };
}

export async function heartbeatMyActiveCall(
  uid: string,
  callId: string,
  peerUid: string,
): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  await update(ref(db, `userActiveCalls/${uid}`), {
    callId,
    peerUid,
    updatedAt: Date.now(),
  }).catch(() => {});
}

export async function clearMyActiveCall(uid: string): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  await remove(ref(db, `userActiveCalls/${uid}`)).catch(() => {});
}

export function subscribeIncomingCall(
  myUid: string,
  onIncoming: (record: IncomingCallRecord | null) => void,
): () => void {
  const db = getRtdb();
  if (!db || !myUid) {
    onIncoming(null);
    return () => {};
  }
  const incRef = ref(db, `incomingCalls/${myUid}`);
  return onValue(
    incRef,
    (snap) => {
      onIncoming(snap.exists() ? (snap.val() as IncomingCallRecord) : null);
    },
    () => {
      onIncoming(null);
    },
  );
}

export function subscribeCallSession(
  callId: string,
  onSession: (session: CallSessionRecord | null) => void,
): () => void {
  const db = getRtdb();
  if (!db || !callId) {
    onSession(null);
    return () => {};
  }
  const sRef = ref(db, `callSessions/${callId}`);
  return onValue(
    sRef,
    (snap) => {
      onSession(snap.exists() ? (snap.val() as CallSessionRecord) : null);
    },
    () => {
      // Ignore transient listener error during teardown
    },
  );
}

export function subscribeRemoteCandidates(
  callId: string,
  remoteRole: 'caller' | 'callee',
  onCandidate: (cand: CallIceCandidatePayload, key: string) => void,
): () => void {
  const db = getRtdb();
  if (!db || !callId) return () => {};
  const bucket = remoteRole === 'caller' ? 'callerCandidates' : 'calleeCandidates';
  const cRef = ref(db, `callSessions/${callId}/${bucket}`);
  return onChildAdded(
    cRef,
    (snap) => {
      const val = snap.val() as CallIceCandidatePayload | null;
      if (!val?.candidate || isRelayCandidate(val.candidate)) return;
      onCandidate(val, snap.key || val.candidate);
    },
    () => {},
  );
}

export async function getCallSessionOnce(callId: string): Promise<CallSessionRecord | null> {
  const db = getRtdb();
  if (!db || !callId) return null;
  try {
    const snap = await get(ref(db, `callSessions/${callId}`));
    return snap.exists() ? (snap.val() as CallSessionRecord) : null;
  } catch {
    return null;
  }
}

export async function cleanupCallSignaling(callId: string, calleeUid?: string): Promise<void> {
  const db = getRtdb();
  if (!db) return;
  const tasks: Promise<unknown>[] = [];
  if (callId) {
    tasks.push(remove(ref(db, `callSessions/${callId}`)).catch(() => {}));
  }
  if (calleeUid) {
    tasks.push(remove(ref(db, `incomingCalls/${calleeUid}`)).catch(() => {}));
  }
  await Promise.all(tasks);
}

export function registerIncomingCallDisconnectCleanup(calleeUid: string): () => void {
  const db = getRtdb();
  if (!db || !calleeUid) return () => {};
  const disc = onDisconnect(ref(db, `incomingCalls/${calleeUid}`));
  void disc.remove().catch(() => {});
  return () => {
    void disc.cancel().catch(() => {});
  };
}

// ---------------------------------------------------------------------------
// Synthesized Local Ringtone (Web Audio API — zero external audio files)
// ---------------------------------------------------------------------------

export function startLocalRingtone(mode: 'incoming' | 'outgoing'): () => void {
  if (typeof window === 'undefined') return () => {};
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return () => {};

  let stopped = false;
  let timer: number | null = null;
  let ctx: AudioContext | null = null;

  try {
    ctx = new AudioCtx();
  } catch {
    return () => {};
  }

  const playBurst = () => {
    if (stopped || !ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.connect(ctx.destination);

    if (mode === 'outgoing') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      gain.gain.exponentialRampToValueAtTime(0.045, now + 0.05);
      gain.gain.setValueAtTime(0.045, now + 0.85);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 1.0);
    } else {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(523.25, now); // C5
      osc2.frequency.setValueAtTime(659.25, now + 0.16); // E5
      gain.gain.exponentialRampToValueAtTime(0.06, now + 0.04);
      gain.gain.setValueAtTime(0.06, now + 0.35);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
      osc1.connect(gain);
      osc2.connect(gain);
      osc1.start(now);
      osc1.stop(now + 0.22);
      osc2.start(now + 0.16);
      osc2.stop(now + 0.58);
    }
  };

  playBurst();
  timer = window.setInterval(playBurst, mode === 'outgoing' ? 2800 : 2200);

  return () => {
    stopped = true;
    if (timer !== null) window.clearInterval(timer);
    if (ctx) {
      void ctx.close().catch(() => {});
      ctx = null;
    }
  };
}
