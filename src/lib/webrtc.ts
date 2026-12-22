/**
 * WebRTC DataChannel-only P2P file transfer manager.
 *
 * STRICT SCOPE: NO audio calling, NO video calling, NO MediaStream tracks.
 * Transfers files directly between online devices in 16 KB chunks using
 * Firestore conversation signals solely to exchange DataChannel SDP/ICE.
 */

import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import type { P2PTransferState, SignalKind, WebRTCSignal } from './types.ts';
import { generateId } from './utils.ts';

const CHUNK_SIZE = 16 * 1024; // 16 KB safe across browsers
const MAX_BUFFERED_AMOUNT = 512 * 1024; // 512 KB backpressure cap
const CONNECT_TIMEOUT_MS = 14000;

interface FileMetaPayload {
  name: string;
  size: number;
  mimeType: string;
}

function getIceServers(): RTCIceServer[] {
  const stunUrl = import.meta.env.VITE_WEBRTC_STUN_URL || 'stun:stun.l.google.com:19302';
  const servers: RTCIceServer[] = [{ urls: stunUrl }];

  const turnUrl = import.meta.env.VITE_WEBRTC_TURN_URL;
  const turnUser = import.meta.env.VITE_WEBRTC_TURN_USERNAME;
  const turnCred = import.meta.env.VITE_WEBRTC_TURN_CREDENTIAL;
  if (turnUrl && turnUser && turnCred) {
    servers.push({ urls: turnUrl, username: turnUser, credential: turnCred });
  }
  return servers;
}

async function emitSignal(
  conversationId: string,
  fromUid: string,
  toUid: string,
  transferId: string,
  kind: SignalKind,
  payloadObj: unknown,
): Promise<void> {
  const signalId = generateId('sig');
  const path = `conversations/${conversationId}/signals`;
  try {
    await setDoc(doc(db, path, signalId), {
      id: signalId,
      conversationId,
      fromUid,
      toUid,
      transferId,
      kind,
      payload: typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${signalId}`);
  }
}

export class P2PFileManager {
  private conversationId: string;
  private localUid: string;
  private peerUid: string;
  private onState: (state: P2PTransferState) => void;
  private unsubSignals: Unsubscribe | null = null;
  private pcs = new Map<string, RTCPeerConnection>();
  private channels = new Map<string, RTCDataChannel>();
  private cancelled = new Set<string>();
  private timers = new Map<string, number>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
  private receivedBuffers = new Map<string, ArrayBuffer[]>();
  private receivedMeta = new Map<string, FileMetaPayload>();
  private receivedBytes = new Map<string, number>();

  constructor(
    conversationId: string,
    localUid: string,
    peerUid: string,
    onState: (state: P2PTransferState) => void,
  ) {
    this.conversationId = conversationId;
    this.localUid = localUid;
    this.peerUid = peerUid;
    this.onState = onState;
  }

  start(): void {
    const path = `conversations/${this.conversationId}/signals`;
    const q = query(collection(db, path), where('toUid', '==', this.localUid));
    this.unsubSignals = onSnapshot(
      q,
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const sig = change.doc.data() as WebRTCSignal;
          void this.handleSignal(sig);
          // Clean up consumed signal document asynchronously
          void deleteDoc(doc(db, path, sig.id)).catch(() => {});
        });
      },
      (err) => {
        console.warn('P2P signal listener warning:', err.message);
      },
    );
  }

  destroy(): void {
    if (this.unsubSignals) {
      this.unsubSignals();
      this.unsubSignals = null;
    }
    this.timers.forEach((t) => window.clearTimeout(t));
    this.timers.clear();
    this.channels.forEach((dc) => dc.close());
    this.channels.clear();
    this.pcs.forEach((pc) => pc.close());
    this.pcs.clear();
  }

  cancelTransfer(transferId: string): void {
    this.cancelled.add(transferId);
    this.clearTimer(transferId);
    const meta = this.receivedMeta.get(transferId);
    this.onState({
      transferId,
      conversationId: this.conversationId,
      direction: meta ? 'receive' : 'send',
      fileName: meta?.name || 'File transfer',
      fileSize: meta?.size || 0,
      mimeType: meta?.mimeType || 'application/octet-stream',
      bytesTransferred: this.receivedBytes.get(transferId) || 0,
      progress: 0,
      status: 'cancelled',
    });
    void emitSignal(this.conversationId, this.localUid, this.peerUid, transferId, 'cancel', '{}');
    this.cleanupPeer(transferId);
  }

  async sendFile(file: File): Promise<boolean> {
    const transferId = generateId('p2p');
    const meta: FileMetaPayload = {
      name: file.name,
      size: file.size,
      mimeType: file.type || 'application/octet-stream',
    };

    this.onState({
      transferId,
      conversationId: this.conversationId,
      direction: 'send',
      fileName: meta.name,
      fileSize: meta.size,
      mimeType: meta.mimeType,
      bytesTransferred: 0,
      progress: 0,
      status: 'connecting',
    });

    if (typeof RTCPeerConnection === 'undefined') {
      this.onState({
        transferId,
        conversationId: this.conversationId,
        direction: 'send',
        fileName: meta.name,
        fileSize: meta.size,
        mimeType: meta.mimeType,
        bytesTransferred: 0,
        progress: 0,
        status: 'fallback',
        error: 'WebRTC is unavailable in this browser. Switching to cloud upload.',
      });
      return false;
    }

    return new Promise<boolean>((resolve) => {
      const pc = new RTCPeerConnection({ iceServers: getIceServers() });
      this.pcs.set(transferId, pc);

      const timer = window.setTimeout(() => {
        if (this.cancelled.has(transferId)) {
          resolve(false);
          return;
        }
        this.onState({
          transferId,
          conversationId: this.conversationId,
          direction: 'send',
          fileName: meta.name,
          fileSize: meta.size,
          mimeType: meta.mimeType,
          bytesTransferred: 0,
          progress: 0,
          status: 'fallback',
          error: 'Peer unreachable directly. Use cloud fallback upload.',
        });
        this.cleanupPeer(transferId);
        resolve(false);
      }, CONNECT_TIMEOUT_MS);
      this.timers.set(transferId, timer);

      const channel = pc.createDataChannel('file-transfer', { ordered: true });
      channel.binaryType = 'arraybuffer';
      channel.bufferedAmountLowThreshold = MAX_BUFFERED_AMOUNT / 2;
      this.channels.set(transferId, channel);

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          void emitSignal(
            this.conversationId,
            this.localUid,
            this.peerUid,
            transferId,
            'ice',
            e.candidate.toJSON(),
          );
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          if (!this.cancelled.has(transferId)) {
            this.clearTimer(transferId);
            this.onState({
              transferId,
              conversationId: this.conversationId,
              direction: 'send',
              fileName: meta.name,
              fileSize: meta.size,
              mimeType: meta.mimeType,
              bytesTransferred: 0,
              progress: 0,
              status: 'fallback',
              error: 'Direct P2P connection dropped. Cloud fallback ready.',
            });
            this.cleanupPeer(transferId);
            resolve(false);
          }
        }
      };

      channel.onopen = async () => {
        this.clearTimer(transferId);
        if (this.cancelled.has(transferId)) {
          this.cleanupPeer(transferId);
          resolve(false);
          return;
        }

        try {
          channel.send(JSON.stringify({ kind: 'meta', ...meta }));
          const buffer = await file.arrayBuffer();
          let offset = 0;

          while (offset < buffer.byteLength) {
            if (this.cancelled.has(transferId) || channel.readyState !== 'open') {
              this.cleanupPeer(transferId);
              resolve(false);
              return;
            }
            if (channel.bufferedAmount > MAX_BUFFERED_AMOUNT) {
              await new Promise<void>((resLow) => {
                const handler = () => {
                  channel.removeEventListener('bufferedamountlow', handler);
                  resLow();
                };
                channel.addEventListener('bufferedamountlow', handler);
              });
            }

            const slice = buffer.slice(offset, offset + CHUNK_SIZE);
            channel.send(slice);
            offset += slice.byteLength;

            this.onState({
              transferId,
              conversationId: this.conversationId,
              direction: 'send',
              fileName: meta.name,
              fileSize: meta.size,
              mimeType: meta.mimeType,
              bytesTransferred: offset,
              progress: Math.min(100, Math.round((offset / Math.max(1, meta.size)) * 100)),
              status: 'transferring',
            });
          }

          channel.send(JSON.stringify({ kind: 'done' }));
          this.onState({
            transferId,
            conversationId: this.conversationId,
            direction: 'send',
            fileName: meta.name,
            fileSize: meta.size,
            mimeType: meta.mimeType,
            bytesTransferred: meta.size,
            progress: 100,
            status: 'completed',
          });
          window.setTimeout(() => this.cleanupPeer(transferId), 1500);
          resolve(true);
        } catch (err) {
          this.onState({
            transferId,
            conversationId: this.conversationId,
            direction: 'send',
            fileName: meta.name,
            fileSize: meta.size,
            mimeType: meta.mimeType,
            bytesTransferred: 0,
            progress: 0,
            status: 'fallback',
            error: err instanceof Error ? err.message : 'Transfer error.',
          });
          this.cleanupPeer(transferId);
          resolve(false);
        }
      };

      void (async () => {
        try {
          await emitSignal(this.conversationId, this.localUid, this.peerUid, transferId, 'file_meta', meta);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await emitSignal(this.conversationId, this.localUid, this.peerUid, transferId, 'offer', offer);
        } catch {
          this.clearTimer(transferId);
          this.onState({
            transferId,
            conversationId: this.conversationId,
            direction: 'send',
            fileName: meta.name,
            fileSize: meta.size,
            mimeType: meta.mimeType,
            bytesTransferred: 0,
            progress: 0,
            status: 'fallback',
            error: 'Could not start P2P handshake.',
          });
          this.cleanupPeer(transferId);
          resolve(false);
        }
      })();
    });
  }

  private async handleSignal(sig: WebRTCSignal): Promise<void> {
    const { transferId, kind, payload, fromUid } = sig;
    if (kind === 'cancel') {
      this.cancelled.add(transferId);
      this.clearTimer(transferId);
      const meta = this.receivedMeta.get(transferId);
      this.onState({
        transferId,
        conversationId: this.conversationId,
        direction: meta ? 'receive' : 'send',
        fileName: meta?.name || 'File transfer',
        fileSize: meta?.size || 0,
        mimeType: meta?.mimeType || 'application/octet-stream',
        bytesTransferred: this.receivedBytes.get(transferId) || 0,
        progress: 0,
        status: 'cancelled',
      });
      this.cleanupPeer(transferId);
      return;
    }

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(payload || '{}');
    } catch {
      return;
    }

    if (kind === 'file_meta') {
      const meta = parsed as unknown as FileMetaPayload;
      this.receivedMeta.set(transferId, meta);
      this.receivedBuffers.set(transferId, []);
      this.receivedBytes.set(transferId, 0);
      this.onState({
        transferId,
        conversationId: this.conversationId,
        direction: 'receive',
        fileName: meta.name,
        fileSize: meta.size,
        mimeType: meta.mimeType,
        bytesTransferred: 0,
        progress: 0,
        status: 'connecting',
      });
      return;
    }

    if (kind === 'offer') {
      const pc = new RTCPeerConnection({ iceServers: getIceServers() });
      this.pcs.set(transferId, pc);

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          void emitSignal(
            this.conversationId,
            this.localUid,
            fromUid,
            transferId,
            'ice',
            e.candidate.toJSON(),
          );
        }
      };

      pc.ondatachannel = (event) => {
        const dc = event.channel;
        dc.binaryType = 'arraybuffer';
        this.channels.set(transferId, dc);

        dc.onmessage = (msgEvent) => {
          if (this.cancelled.has(transferId)) return;
          if (typeof msgEvent.data === 'string') {
            try {
              const ctrl = JSON.parse(msgEvent.data) as {
                kind?: string;
                name?: string;
                size?: number;
                mimeType?: string;
              };
              if (ctrl.kind === 'meta') {
                this.receivedMeta.set(transferId, {
                  name: ctrl.name || 'file',
                  size: ctrl.size || 0,
                  mimeType: ctrl.mimeType || 'application/octet-stream',
                });
                this.receivedBuffers.set(transferId, []);
                this.receivedBytes.set(transferId, 0);
              } else if (ctrl.kind === 'done') {
                const meta = this.receivedMeta.get(transferId) || {
                  name: 'received-file',
                  size: 0,
                  mimeType: 'application/octet-stream',
                };
                const chunks = this.receivedBuffers.get(transferId) || [];
                const blob = new Blob(chunks, { type: meta.mimeType });
                const downloadUrl = URL.createObjectURL(blob);
                this.onState({
                  transferId,
                  conversationId: this.conversationId,
                  direction: 'receive',
                  fileName: meta.name,
                  fileSize: meta.size || blob.size,
                  mimeType: meta.mimeType,
                  bytesTransferred: blob.size,
                  progress: 100,
                  status: 'completed',
                  downloadUrl,
                });
                this.cleanupPeer(transferId);
              }
            } catch {
              // ignore malformed control frame
            }
          } else if (msgEvent.data instanceof ArrayBuffer) {
            const chunks = this.receivedBuffers.get(transferId) || [];
            chunks.push(msgEvent.data);
            this.receivedBuffers.set(transferId, chunks);
            const total = (this.receivedBytes.get(transferId) || 0) + msgEvent.data.byteLength;
            this.receivedBytes.set(transferId, total);
            const meta = this.receivedMeta.get(transferId);
            if (meta) {
              this.onState({
                transferId,
                conversationId: this.conversationId,
                direction: 'receive',
                fileName: meta.name,
                fileSize: meta.size,
                mimeType: meta.mimeType,
                bytesTransferred: total,
                progress: Math.min(100, Math.round((total / Math.max(1, meta.size)) * 100)),
                status: 'transferring',
              });
            }
          }
        };
      };

      await pc.setRemoteDescription(new RTCSessionDescription(parsed as unknown as RTCSessionDescriptionInit));
      const queued = this.pendingIce.get(transferId) || [];
      for (const ice of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
      }
      this.pendingIce.delete(transferId);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await emitSignal(this.conversationId, this.localUid, fromUid, transferId, 'answer', answer);
      return;
    }

    if (kind === 'answer') {
      const pc = this.pcs.get(transferId);
      if (!pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(parsed as unknown as RTCSessionDescriptionInit));
      const queued = this.pendingIce.get(transferId) || [];
      for (const ice of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
      }
      this.pendingIce.delete(transferId);
      return;
    }

    if (kind === 'ice') {
      const pc = this.pcs.get(transferId);
      const init = parsed as unknown as RTCIceCandidateInit;
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(init)).catch(() => {});
      } else {
        const list = this.pendingIce.get(transferId) || [];
        list.push(init);
        this.pendingIce.set(transferId, list);
      }
    }
  }

  private clearTimer(transferId: string): void {
    const t = this.timers.get(transferId);
    if (t) {
      window.clearTimeout(t);
      this.timers.delete(transferId);
    }
  }

  private cleanupPeer(transferId: string): void {
    this.clearTimer(transferId);
    const dc = this.channels.get(transferId);
    if (dc) {
      dc.close();
      this.channels.delete(transferId);
    }
    const pc = this.pcs.get(transferId);
    if (pc) {
      pc.close();
      this.pcs.delete(transferId);
    }
  }
}
