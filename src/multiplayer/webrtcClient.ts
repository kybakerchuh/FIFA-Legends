import { InputState } from '../engine/footballEngine';
import { H2HSnapshot } from '../types/game';

export type H2HDataMessage =
  | { type: 'input'; input: InputState }
  | { type: 'snapshot'; snapshot: H2HSnapshot }
  | { type: 'request_powerplay' }
  | {
      type: 'fulltime';
      summary: {
        homeGoals: number;
        awayGoals: number;
        homeShots: number;
        awayShots: number;
        homePossessionPct: number;
      };
    }
  | { type: 'leave' };

export interface WebRTCH2HCallbacks {
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (msg: string) => void;
  onMessage?: (msg: H2HDataMessage) => void;
  onLocalIceBatch?: (candidates: string[]) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

export class WebRTCH2HClient {
  private pc: RTCPeerConnection;
  private dc: RTCDataChannel | null = null;
  private callbacks: WebRTCH2HCallbacks = {};
  private localIceList: string[] = [];
  private seenRemoteIce = new Set<string>();
  private queuedRemoteIce: RTCIceCandidateInit[] = [];
  private remoteDescSet = false;
  private iceFlushTimer: number | null = null;
  private closed = false;

  constructor(callbacks: WebRTCH2HCallbacks = {}) {
    this.callbacks = callbacks;
    this.pc = new RTCPeerConnection(RTC_CONFIG);

    this.pc.onicecandidate = (e) => {
      if (e.candidate && this.localIceList.length < 15) {
        const serialized = JSON.stringify(e.candidate.toJSON());
        if (serialized.length <= 600 && !this.localIceList.includes(serialized)) {
          this.localIceList.push(serialized);
          this.scheduleIceFlush();
        }
      }
    };

    this.pc.oniceconnectionstatechange = () => {
      if (this.closed) return;
      const state = this.pc.iceConnectionState;
      if (state === 'failed') {
        this.callbacks.onError?.(
          'Direct peer-to-peer connection failed. Your school or network Wi-Fi may block WebRTC P2P traffic.'
        );
      } else if (state === 'closed') {
        this.callbacks.onClose?.();
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (this.closed) return;
      const state = this.pc.connectionState;
      if (state === 'failed') {
        this.callbacks.onError?.(
          'Peer-to-peer connection failed. Try another Wi-Fi network or use same-device 2P Versus.'
        );
      } else if (state === 'disconnected' || state === 'closed') {
        if (!this.dc || this.dc.readyState !== 'open') {
          this.callbacks.onClose?.();
        }
      }
    };
  }

  public setCallbacks(next: WebRTCH2HCallbacks) {
    this.callbacks = next;
  }

  public isOpen(): boolean {
    return !this.closed && this.dc?.readyState === 'open';
  }

  private scheduleIceFlush() {
    if (this.iceFlushTimer !== null) return;
    this.iceFlushTimer = window.setTimeout(() => {
      this.iceFlushTimer = null;
      if (!this.closed) {
        this.callbacks.onLocalIceBatch?.([...this.localIceList]);
      }
    }, 220);
  }

  private attachDataChannel(channel: RTCDataChannel) {
    this.dc = channel;
    channel.onopen = () => {
      if (!this.closed) this.callbacks.onOpen?.();
    };
    channel.onclose = () => {
      if (!this.closed) this.callbacks.onClose?.();
    };
    channel.onerror = () => {
      if (!this.closed) {
        this.callbacks.onError?.('Data channel error during Head-to-Head match.');
      }
    };
    channel.onmessage = (evt) => {
      if (this.closed) return;
      try {
        const parsed = JSON.parse(String(evt.data)) as H2HDataMessage;
        this.callbacks.onMessage?.(parsed);
      } catch {
        // ignore malformed packet
      }
    };
  }

  public async createHostOffer(): Promise<string> {
    const channel = this.pc.createDataChannel('ost-h2h', { ordered: true });
    this.attachDataChannel(channel);
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    return JSON.stringify(offer);
  }

  public async acceptHostOffer(offerSdpJson: string): Promise<{ answerSdp: string; initialIce: string[] }> {
    this.pc.ondatachannel = (e) => {
      this.attachDataChannel(e.channel);
    };
    const offer = JSON.parse(offerSdpJson) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
    this.remoteDescSet = true;
    await this.flushQueuedRemoteIce();

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    return {
      answerSdp: JSON.stringify(answer),
      initialIce: [...this.localIceList],
    };
  }

  public async applyGuestAnswer(answerSdpJson: string): Promise<void> {
    if (this.remoteDescSet) return;
    const answer = JSON.parse(answerSdpJson) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
    this.remoteDescSet = true;
    await this.flushQueuedRemoteIce();
  }

  public async addRemoteIceCandidates(iceJsonList: string[]): Promise<void> {
    for (const raw of iceJsonList) {
      if (!raw || this.seenRemoteIce.has(raw)) continue;
      this.seenRemoteIce.add(raw);
      try {
        const candidate = JSON.parse(raw) as RTCIceCandidateInit;
        if (this.remoteDescSet) {
          await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
        } else {
          this.queuedRemoteIce.push(candidate);
        }
      } catch {
        // ignore invalid ICE candidate
      }
    }
  }

  private async flushQueuedRemoteIce() {
    while (this.queuedRemoteIce.length > 0) {
      const c = this.queuedRemoteIce.shift();
      if (c) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(c));
        } catch {
          // ignore
        }
      }
    }
  }

  public send(msg: H2HDataMessage) {
    if (this.closed || !this.dc || this.dc.readyState !== 'open') return;
    try {
      this.dc.send(JSON.stringify(msg));
    } catch {
      // ignore transient send errors
    }
  }

  public close() {
    if (this.closed) return;
    this.closed = true;
    if (this.iceFlushTimer !== null) {
      clearTimeout(this.iceFlushTimer);
      this.iceFlushTimer = null;
    }
    try {
      this.dc?.close();
    } catch {
      // ignore
    }
    try {
      this.pc.close();
    } catch {
      // ignore
    }
  }
}
