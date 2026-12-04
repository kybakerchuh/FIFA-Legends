import { InputState } from '../engine/footballEngine';
import {
  pushGuestRelayPacket,
  pushH2HIceCandidates,
  pushHostRelayPacket,
  subscribeH2HRelayChannel,
} from '../firebase/h2hRooms';
import {
  H2HGateState,
  H2HGuestRelayAction,
  H2HGuestRelayPacket,
  H2HHostRelayPacket,
  H2HRole,
  H2HRoomDoc,
  H2HSnapshot,
} from '../types/game';

export type H2HDataMessage =
  | { type: 'input'; input: InputState; seq?: number }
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
  | { type: 'gate_state'; gate: H2HGateState }
  | {
      type: 'gate_ack';
      roundId: number;
      role: H2HRole;
      done: boolean;
      correct: boolean;
      accepted: boolean;
    }
  | { type: 'leave' };

export interface WebRTCH2HCallbacks {
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (msg: string) => void;
  onP2PFailed?: () => void;
  onMessage?: (msg: H2HDataMessage) => void;
  onLocalIceBatch?: (candidates: string[]) => void;
}

export interface H2HLinkClient {
  setCallbacks: (next: WebRTCH2HCallbacks) => void;
  isOpen: () => boolean;
  isRelayMode: () => boolean;
  isLowLatency?: () => boolean;
  send: (msg: H2HDataMessage) => void;
  sendFast: (msg: H2HDataMessage) => void;
  ingestRelayRoom?: (room: H2HRoomDoc) => void;
  ingestRelayPacket?: (
    sourceRole: H2HRole,
    packet: H2HHostRelayPacket | H2HGuestRelayPacket
  ) => void;
  close: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  bundlePolicy: 'max-bundle',
  iceCandidatePoolSize: 4,
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

export class WebRTCH2HClient implements H2HLinkClient {
  private pc: RTCPeerConnection;
  private dc: RTCDataChannel | null = null;
  private fastDc: RTCDataChannel | null = null;
  private callbacks: WebRTCH2HCallbacks = {};
  private localIceList: string[] = [];
  private seenRemoteIce = new Set<string>();
  private queuedRemoteIce: RTCIceCandidateInit[] = [];
  private remoteDescSet = false;
  private iceFlushTimer: number | null = null;
  private iceGatherResolvers: (() => void)[] = [];
  private opened = false;
  private failedNotified = false;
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
      } else if (!e.candidate) {
        this.resolveIceGatherWaiters();
      }
    };

    this.pc.onicegatheringstatechange = () => {
      if (this.pc.iceGatheringState === 'complete') {
        this.resolveIceGatherWaiters();
      }
    };

    this.pc.oniceconnectionstatechange = () => {
      if (this.closed) return;
      const state = this.pc.iceConnectionState;
      if (state === 'failed') {
        if (!this.opened) {
          if (!this.failedNotified) {
            this.failedNotified = true;
            this.callbacks.onP2PFailed?.();
          }
        } else {
          this.callbacks.onError?.(
            'Peer-to-peer connection lost during the match.'
          );
        }
      } else if (state === 'closed' && this.opened) {
        this.callbacks.onClose?.();
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (this.closed) return;
      const state = this.pc.connectionState;
      if (state === 'failed') {
        if (!this.opened) {
          if (!this.failedNotified) {
            this.failedNotified = true;
            this.callbacks.onP2PFailed?.();
          }
        } else {
          this.callbacks.onError?.('Peer-to-peer connection lost.');
        }
      } else if ((state === 'disconnected' || state === 'closed') && this.opened) {
        if (!this.dc || this.dc.readyState !== 'open') {
          this.callbacks.onClose?.();
        }
      }
    };
  }

  public setCallbacks(next: WebRTCH2HCallbacks) {
    this.callbacks = {
      ...next,
      onLocalIceBatch: next.onLocalIceBatch ?? this.callbacks.onLocalIceBatch,
    };
  }

  public isOpen(): boolean {
    return !this.closed && this.dc?.readyState === 'open';
  }

  public isRelayMode(): boolean {
    return false;
  }

  public isLowLatency(): boolean {
    return !this.closed && this.dc?.readyState === 'open';
  }

  public getLocalIceCandidates(): string[] {
    return [...this.localIceList];
  }

  private resolveIceGatherWaiters() {
    while (this.iceGatherResolvers.length > 0) {
      const resolve = this.iceGatherResolvers.shift();
      resolve?.();
    }
  }

  private waitForInitialIce(timeoutMs = 700): Promise<void> {
    if (this.pc.iceGatheringState === 'complete') {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      this.iceGatherResolvers.push(finish);
    });
  }

  private scheduleIceFlush() {
    if (this.iceFlushTimer !== null) return;
    this.iceFlushTimer = window.setTimeout(() => {
      this.iceFlushTimer = null;
      if (!this.closed && this.localIceList.length > 0) {
        this.callbacks.onLocalIceBatch?.([...this.localIceList]);
      }
    }, 240);
  }

  private attachReliableChannel(channel: RTCDataChannel) {
    this.dc = channel;
    const handleOpen = () => {
      if (this.closed || this.opened) return;
      this.opened = true;
      this.callbacks.onOpen?.();
    };
    channel.onopen = handleOpen;
    channel.onclose = () => {
      if (!this.closed && this.opened) this.callbacks.onClose?.();
    };
    channel.onerror = () => {
      if (!this.closed && this.opened) {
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
    if (channel.readyState === 'open') {
      handleOpen();
    }
  }

  private attachFastChannel(channel: RTCDataChannel) {
    this.fastDc = channel;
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

  public async createHostOffer(): Promise<{ offerSdp: string; initialIce: string[] }> {
    const reliable = this.pc.createDataChannel('ost-h2h', { ordered: true });
    this.attachReliableChannel(reliable);

    const fast = this.pc.createDataChannel('ost-h2h-fast', {
      ordered: false,
      maxRetransmits: 1,
    });
    this.attachFastChannel(fast);

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this.waitForInitialIce(700);

    return {
      offerSdp: JSON.stringify(this.pc.localDescription ?? offer),
      initialIce: [...this.localIceList],
    };
  }

  public async acceptHostOffer(
    offerSdpJson: string
  ): Promise<{ answerSdp: string; initialIce: string[] }> {
    this.pc.ondatachannel = (e) => {
      if (e.channel.label === 'ost-h2h-fast') {
        this.attachFastChannel(e.channel);
      } else {
        this.attachReliableChannel(e.channel);
      }
    };
    const offer = JSON.parse(offerSdpJson) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
    this.remoteDescSet = true;
    await this.flushQueuedRemoteIce();

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this.waitForInitialIce(700);

    return {
      answerSdp: JSON.stringify(this.pc.localDescription ?? answer),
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

  public send(msg: H2HDataMessage): boolean {
    if (this.closed || !this.dc || this.dc.readyState !== 'open') return false;
    try {
      this.dc.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  public sendFast(msg: H2HDataMessage): boolean {
    if (this.closed) return false;
    const target = this.fastDc?.readyState === 'open' ? this.fastDc : this.dc;
    if (!target || target.readyState !== 'open') return false;
    if (target.bufferedAmount > 16384) return false;
    try {
      target.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  public close() {
    if (this.closed) return;
    this.closed = true;
    this.resolveIceGatherWaiters();
    if (this.iceFlushTimer !== null) {
      clearTimeout(this.iceFlushTimer);
      this.iceFlushTimer = null;
    }
    try {
      this.fastDc?.close();
    } catch {
      // ignore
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

export class FirestoreRelayClient implements H2HLinkClient {
  private roomCode: string;
  private role: H2HRole;
  private callbacks: WebRTCH2HCallbacks = {};
  private closed = false;

  // Outbound throttling & single-in-flight queue
  private inFlight = false;
  private dirty = false;
  private pendingImmediate = false;
  private flushTimer: number | null = null;
  private lastFlushMs = 0;

  // Host outbound state
  private latestSnap: H2HSnapshot | null = null;
  private hostEvSeq = 0;
  private hostEvType: 'none' | 'fulltime' | 'leave' = 'none';
  private hostEvSummary = {
    homeGoals: 0,
    awayGoals: 0,
    homeShots: 0,
    awayShots: 0,
    homePossessionPct: 0,
  };

  // Guest outbound state
  private guestSeq = 0;
  private guestActSeq = 0;
  private guestMove = { moveX: 0, moveY: 0, sprint: false, shootHeld: false };
  private guestActions: H2HGuestRelayAction[] = [];

  // Isolated subcollection subscription (watches opposite peer only — zero self-echo)
  private peerUnsub: (() => void) | null = null;

  // Low-latency WebSocket relay (/ws-h2h) with optional P2P bridge & automatic Firestore fallback
  private ws: WebSocket | null = null;
  private wsOpen = false;
  private wsPeerOnline = false;
  private wsReconnectTimer: number | null = null;
  private wsPingTimer: number | null = null;
  private wsPeerWaiters: ((online: boolean) => void)[] = [];
  private p2p: WebRTCH2HClient | null = null;
  private p2pConfirmed = false;
  private p2pOpenedMs = 0;
  private p2pLastInboundMs = 0;
  private p2pPingTimer: number | null = null;

  // Buffered reliable OST gate control messages for instant reconnect/peer replay
  private latestGateState: H2HGateState | null = null;
  private outboundGateAcks = new Map<string, Extract<H2HDataMessage, { type: 'gate_ack' }>>();

  // Inbound deduplication cursors
  private lastInboundHostSeq = 0;
  private lastInboundHostEvSeq = 0;
  private lastInboundGuestSeq = 0;
  private lastInboundGuestActSeq = 0;

  constructor(roomCode: string, role: H2HRole, callbacks: WebRTCH2HCallbacks = {}) {
    this.roomCode = roomCode;
    this.role = role;
    this.callbacks = callbacks;
    this.connectWebSocket();
    if (callbacks.onMessage) {
      this.ensurePeerSubscription();
    }
  }

  public isWsPeerOnline(): boolean {
    return !this.closed && this.wsOpen && this.wsPeerOnline;
  }

  public waitForWsPeer(timeoutMs = 700): Promise<boolean> {
    if (this.isWsPeerOnline()) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = window.setTimeout(() => finish(this.isWsPeerOnline()), timeoutMs);
      this.wsPeerWaiters.push(finish);
    });
  }

  public attachP2P(rtc: WebRTCH2HClient) {
    if (this.closed) {
      rtc.close();
      return;
    }
    if (this.p2p && this.p2p !== rtc) {
      this.p2p.close();
    }
    if (this.p2pPingTimer !== null) {
      clearInterval(this.p2pPingTimer);
      this.p2pPingTimer = null;
    }
    this.p2p = rtc;
    this.p2pConfirmed = false;
    this.p2pOpenedMs = 0;
    this.p2pLastInboundMs = 0;

    const pushPendingLocalIce = rtc.getLocalIceCandidates();
    if (pushPendingLocalIce.length > 0) {
      void pushH2HIceCandidates(this.roomCode, this.role, pushPendingLocalIce);
    }

    const flushOnP2POpen = () => {
      if (this.closed || this.p2p !== rtc || !rtc.isOpen()) return;
      if (this.p2pOpenedMs === 0) {
        this.p2pOpenedMs = performance.now();
      }
      rtc.send({ type: '_ping', t: Date.now() } as unknown as H2HDataMessage);
      if (this.role === 'host' && this.latestGateState) {
        rtc.send({ type: 'gate_state', gate: this.latestGateState });
      }
      for (const ack of this.outboundGateAcks.values()) {
        rtc.send(ack);
      }
      if (this.role === 'host' && this.latestSnap) {
        rtc.send({ type: 'snapshot', snapshot: this.latestSnap });
      }
    };

    rtc.setCallbacks({
      onLocalIceBatch: (candidates) => {
        if (!this.closed && candidates.length > 0) {
          void pushH2HIceCandidates(this.roomCode, this.role, candidates);
        }
      },
      onOpen: flushOnP2POpen,
      onMessage: (msg) => {
        this.p2pConfirmed = true;
        this.p2pLastInboundMs = performance.now();
        const rawType = (msg as { type?: string })?.type;
        if (rawType === '_ping') {
          if (rtc.isOpen()) {
            rtc.send({ type: '_pong', t: Date.now() } as unknown as H2HDataMessage);
          }
          return;
        }
        if (rawType === '_pong') return;
        this.handleInboundWsMessage(msg);
      },
      onP2PFailed: () => {
        if (this.p2p === rtc) {
          this.p2p = null;
          this.p2pConfirmed = false;
          rtc.close();
        }
      },
      onClose: () => {
        if (this.p2p === rtc) {
          this.p2p = null;
          this.p2pConfirmed = false;
        }
      },
      onError: () => {
        if (this.p2p === rtc) {
          this.p2p = null;
          this.p2pConfirmed = false;
          rtc.close();
        }
      },
    });

    if (rtc.isOpen()) {
      flushOnP2POpen();
    }

    this.p2pPingTimer = window.setInterval(() => {
      if (this.closed || this.p2p !== rtc) return;
      if (rtc.isOpen()) {
        rtc.send({ type: '_ping', t: Date.now() } as unknown as H2HDataMessage);
      }
    }, 2000);
  }

  private isHealthyP2P(): boolean {
    if (!this.p2p || !this.p2p.isOpen()) return false;
    const now = performance.now();
    if (this.isWsPeerOnline()) {
      return this.p2pConfirmed && this.p2pLastInboundMs > 0 && now - this.p2pLastInboundMs <= 6000;
    }
    if (this.p2pConfirmed) {
      return this.p2pLastInboundMs > 0 && now - this.p2pLastInboundMs <= 6000;
    }
    return this.p2pOpenedMs > 0 && now - this.p2pOpenedMs <= 2500;
  }

  private resolveWsPeerWaiters(online: boolean) {
    if (!online) return;
    while (this.wsPeerWaiters.length > 0) {
      const fn = this.wsPeerWaiters.shift();
      fn?.(true);
    }
  }

  private connectWebSocket() {
    if (this.closed || typeof window === 'undefined' || !window.location?.host) return;
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return;
    }

    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws-h2h?room=${encodeURIComponent(this.roomCode)}&role=${this.role}`;
      const sock = new WebSocket(url);
      this.ws = sock;

      sock.onopen = () => {
        if (this.closed || this.ws !== sock) {
          sock.close();
          return;
        }
        this.wsOpen = true;
        this.flushControlMessagesOverWs();
        if (this.wsPingTimer !== null) clearInterval(this.wsPingTimer);
        this.wsPingTimer = window.setInterval(() => {
          if (this.wsOpen && this.ws?.readyState === WebSocket.OPEN) {
            try {
              this.ws.send(JSON.stringify({ type: '_ping', t: Date.now() }));
            } catch {
              // ignore
            }
          }
        }, 12000);
      };

      sock.onmessage = (evt) => {
        if (this.closed || this.ws !== sock) return;
        try {
          const data = JSON.parse(String(evt.data)) as
            | { type: '_relay_peer'; peerOnline: boolean }
            | { type: '_pong'; t: number }
            | H2HDataMessage;
          if (!data || typeof data !== 'object') return;
          if (data.type === '_relay_peer') {
            this.wsPeerOnline = Boolean(data.peerOnline);
            if (this.wsPeerOnline) {
              this.resolveWsPeerWaiters(true);
              this.flushControlMessagesOverWs();
              if (this.role === 'host' && this.latestSnap) {
                this.sendOverWs({ type: 'snapshot', snapshot: this.latestSnap });
              }
            }
            return;
          }
          if (data.type === '_pong') return;
          this.handleInboundWsMessage(data as H2HDataMessage);
        } catch {
          // ignore malformed WS frame
        }
      };

      const scheduleReconnect = () => {
        if (this.ws !== sock) return;
        this.wsOpen = false;
        this.wsPeerOnline = false;
        this.ws = null;
        if (this.wsPingTimer !== null) {
          clearInterval(this.wsPingTimer);
          this.wsPingTimer = null;
        }
        if (!this.closed && this.wsReconnectTimer === null) {
          this.wsReconnectTimer = window.setTimeout(() => {
            this.wsReconnectTimer = null;
            this.connectWebSocket();
          }, 450);
        }
      };

      sock.onclose = scheduleReconnect;
      sock.onerror = () => {
        // onclose fires right after
      };
    } catch {
      // Fallback to P2P / Firestore relay
    }
  }

  private sendOverWs(msg: H2HDataMessage): boolean {
    if (!this.wsOpen || !this.wsPeerOnline || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private sendControlOverWs(msg: H2HDataMessage): boolean {
    if (!this.wsOpen || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private flushControlMessagesOverWs() {
    if (this.role === 'host' && this.latestGateState) {
      this.sendControlOverWs({ type: 'gate_state', gate: this.latestGateState });
    }
    for (const ack of this.outboundGateAcks.values()) {
      this.sendControlOverWs(ack);
    }
  }

  private sendOverP2P(msg: H2HDataMessage, reliable: boolean): boolean {
    if (!this.isHealthyP2P() || !this.p2p) return false;
    return reliable ? this.p2p.send(msg) : this.p2p.sendFast(msg);
  }

  private handleInboundWsMessage(msg: H2HDataMessage) {
    if (msg.type === 'snapshot' && this.role === 'guest') {
      if (msg.snapshot.seq > this.lastInboundHostSeq) {
        this.lastInboundHostSeq = msg.snapshot.seq;
        this.callbacks.onMessage?.(msg);
      }
      return;
    }
    if (msg.type === 'input' && this.role === 'host') {
      const seq = msg.seq ?? 0;
      const hasDiscrete =
        msg.input.passPressed ||
        msg.input.throughPressed ||
        msg.input.shootReleased ||
        msg.input.switchPressed ||
        msg.input.tacklePressed ||
        Boolean(msg.input.skillPressed);
      if (seq > this.lastInboundGuestSeq || hasDiscrete) {
        if (seq > this.lastInboundGuestSeq) {
          this.lastInboundGuestSeq = seq;
        }
        this.callbacks.onMessage?.(msg);
      }
      return;
    }
    if (msg.type === 'fulltime' && this.role === 'guest') {
      this.callbacks.onMessage?.(msg);
      return;
    }
    if (msg.type === 'gate_state' && this.role === 'guest') {
      this.callbacks.onMessage?.(msg);
      return;
    }
    if (msg.type === 'request_powerplay' && this.role === 'host') {
      this.callbacks.onMessage?.(msg);
      return;
    }
    if (msg.type === 'leave' || msg.type === 'gate_ack') {
      this.callbacks.onMessage?.(msg);
    }
  }

  private ensurePeerSubscription() {
    if (this.closed || this.peerUnsub) return;
    const watchRole: H2HRole = this.role === 'host' ? 'guest' : 'host';
    this.peerUnsub = subscribeH2HRelayChannel(
      this.roomCode,
      watchRole,
      (packet) => {
        this.ingestRelayPacket(watchRole, packet);
      },
      (err) => {
        console.warn('H2H relay subcollection listener error:', err);
      }
    );
  }

  public setCallbacks(next: WebRTCH2HCallbacks) {
    this.callbacks = next;
    this.connectWebSocket();
    this.ensurePeerSubscription();
  }

  public isOpen(): boolean {
    return !this.closed;
  }

  public isRelayMode(): boolean {
    return true;
  }

  public isLowLatency(): boolean {
    return !this.closed && (this.isWsPeerOnline() || this.isHealthyP2P());
  }

  public send(msg: H2HDataMessage) {
    this.enqueueMessage(msg, true);
  }

  public sendFast(msg: H2HDataMessage) {
    this.enqueueMessage(msg, false);
  }

  private recordAndSendGateAck(msg: Extract<H2HDataMessage, { type: 'gate_ack' }>) {
    const key = `${msg.roundId}_${msg.role}`;
    const prev = this.outboundGateAcks.get(key);
    const merged: Extract<H2HDataMessage, { type: 'gate_ack' }> = {
      type: 'gate_ack',
      roundId: msg.roundId,
      role: msg.role,
      done: Boolean(prev?.done || msg.done),
      correct: Boolean(prev?.correct || msg.correct),
      accepted: Boolean(prev?.accepted || msg.accepted),
    };
    this.outboundGateAcks.set(key, merged);
    this.sendControlOverWs(merged);
    this.sendOverP2P(merged, true);
  }

  private enqueueMessage(msg: H2HDataMessage, immediate: boolean) {
    if (this.closed) return;

    if (msg.type === 'gate_ack') {
      this.recordAndSendGateAck(msg);
      return;
    }

    if (this.role === 'host') {
      if (msg.type === 'gate_state') {
        if (!this.latestGateState || msg.gate.roundId >= this.latestGateState.roundId) {
          this.latestGateState = msg.gate;
        }
        this.sendControlOverWs(msg);
        this.sendOverP2P(msg, true);
        return;
      } else if (msg.type === 'snapshot') {
        this.latestSnap = msg.snapshot;
        if (this.sendOverWs(msg) || this.sendOverP2P(msg, immediate)) {
          return;
        }
      } else if (msg.type === 'fulltime') {
        this.hostEvSeq += 1;
        this.hostEvType = 'fulltime';
        this.hostEvSummary = {
          homeGoals: Math.max(0, Math.round(msg.summary.homeGoals)),
          awayGoals: Math.max(0, Math.round(msg.summary.awayGoals)),
          homeShots: Math.max(0, Math.round(msg.summary.homeShots)),
          awayShots: Math.max(0, Math.round(msg.summary.awayShots)),
          homePossessionPct: Math.max(0, Math.min(100, Math.round(msg.summary.homePossessionPct))),
        };
        this.sendControlOverWs(msg);
        this.sendOverP2P(msg, true);
      } else if (msg.type === 'leave') {
        this.hostEvSeq += 1;
        this.hostEvType = 'leave';
        this.sendControlOverWs(msg);
        this.sendOverP2P(msg, true);
      }
      this.scheduleFlush(immediate);
      return;
    }

    // Guest outbound
    if (msg.type === 'input') {
      this.guestSeq = Math.max(this.guestSeq + 1, Math.round(msg.seq ?? 0));
      const payload: H2HDataMessage = { type: 'input', input: msg.input, seq: this.guestSeq };
      if (this.sendOverWs(payload) || this.sendOverP2P(payload, immediate)) {
        return;
      }
      this.guestMove = {
        moveX: Math.max(-1, Math.min(1, Math.round(msg.input.moveX * 100) / 100)),
        moveY: Math.max(-1, Math.min(1, Math.round(msg.input.moveY * 100) / 100)),
        sprint: Boolean(msg.input.sprint),
        shootHeld: Boolean(msg.input.shootHeld),
      };
      const pushAct = (kind: H2HGuestRelayAction['kind']) => {
        this.guestActSeq += 1;
        this.guestActions.push({ seq: this.guestActSeq, kind });
      };
      if (msg.input.passPressed) pushAct('pass');
      if (msg.input.throughPressed) pushAct('through');
      if (msg.input.shootReleased) pushAct('shootRel');
      if (msg.input.switchPressed) pushAct('switch');
      if (msg.input.tacklePressed) pushAct('tackle');
      if (msg.input.skillPressed) pushAct('skill');
      if (this.guestActions.length > 6) {
        this.guestActions = this.guestActions.slice(-6);
      }
      this.scheduleFlush(immediate);
    } else if (msg.type === 'request_powerplay') {
      if (this.sendControlOverWs(msg) || this.sendOverP2P(msg, true)) return;
      this.guestActSeq += 1;
      this.guestActions.push({ seq: this.guestActSeq, kind: 'powerplay' });
      if (this.guestActions.length > 6) this.guestActions = this.guestActions.slice(-6);
      this.scheduleFlush(true);
    } else if (msg.type === 'leave') {
      this.sendControlOverWs(msg);
      this.sendOverP2P(msg, true);
      this.guestActSeq += 1;
      this.guestActions.push({ seq: this.guestActSeq, kind: 'leave' });
      if (this.guestActions.length > 6) this.guestActions = this.guestActions.slice(-6);
      this.scheduleFlush(true);
    }
  }

  private scheduleFlush(immediate: boolean) {
    if (this.closed) return;
    this.dirty = true;
    if (immediate) this.pendingImmediate = true;
    if (this.inFlight) return;

    const now = performance.now();
    const minIntervalMs = 35;
    const waitMs = immediate || this.pendingImmediate
      ? 0
      : Math.max(0, minIntervalMs - (now - this.lastFlushMs));

    if (waitMs === 0) {
      if (this.flushTimer !== null) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      void this.flushNow();
    } else if (this.flushTimer === null) {
      this.flushTimer = window.setTimeout(() => {
        this.flushTimer = null;
        void this.flushNow();
      }, waitMs);
    }
  }

  private async flushNow() {
    if (this.closed || this.inFlight || !this.dirty) return;
    this.dirty = false;
    this.pendingImmediate = false;
    this.inFlight = true;
    this.lastFlushMs = performance.now();

    try {
      if (this.role === 'host') {
        const snap = this.latestSnap;
        const packet: H2HHostRelayPacket = {
          seq: snap ? Math.max(1, Math.round(snap.seq)) : 0,
          ball: snap
            ? { ...snap.ball }
            : {
                x: 600,
                y: 360,
                z: 0,
                vx: 0,
                vy: 0,
                vz: 0,
                ownerId: null,
                lastTouchTeam: null,
              },
          players: snap
            ? snap.players.slice(0, 12).map((row) => ({
                id: row[0].slice(0, 24),
                x: row[1],
                y: row[2],
                vx: row[3],
                vy: row[4],
                fx: row[5],
                fy: row[6],
                st: row[7],
                tt: row[8],
                su: row[9],
                kc: row[10],
                sk: row[11] ?? 0,
              }))
            : [],
          p1Id: (snap?.p1Id || 'home-3').slice(0, 24),
          p2Id: (snap?.p2Id || '').slice(0, 24),
          stats: snap
            ? { ...snap.stats }
            : {
                homeGoals: 0,
                awayGoals: 0,
                homeShots: 0,
                awayShots: 0,
                homePossessionTicks: 0,
                awayPossessionTicks: 0,
                clockSec: 0,
                half: 1,
                phase: 'kickoff',
                goalScorerTeam: null,
                phaseTimer: 0,
                ostPowerCharge: 0,
                homeBoostTimer: 0,
                awayBoostTimer: 0,
                shotCharge: 0,
                p2ShotCharge: 0,
              },
          evSeq: this.hostEvSeq,
          evType: this.hostEvType,
          evSummary: { ...this.hostEvSummary },
        };
        await pushHostRelayPacket(this.roomCode, packet);
      } else {
        await pushGuestRelayPacket(this.roomCode, {
          seq: Math.max(1, this.guestSeq),
          moveX: this.guestMove.moveX,
          moveY: this.guestMove.moveY,
          sprint: this.guestMove.sprint,
          shootHeld: this.guestMove.shootHeld,
          actions: [...this.guestActions],
        });
      }
    } finally {
      this.inFlight = false;
      if (this.dirty && !this.closed) {
        const flushUrgent = this.pendingImmediate;
        this.pendingImmediate = false;
        this.scheduleFlush(flushUrgent);
      }
    }
  }

  public ingestRelayPacket(
    sourceRole: H2HRole,
    packet: H2HHostRelayPacket | H2HGuestRelayPacket
  ) {
    if (this.closed) return;
    if (sourceRole === 'host' && this.role === 'guest') {
      this.ingestHostPacket(packet as H2HHostRelayPacket);
    } else if (sourceRole === 'guest' && this.role === 'host') {
      this.ingestGuestPacket(packet as H2HGuestRelayPacket);
    }
  }

  public ingestRelayRoom(room: H2HRoomDoc) {
    if (this.closed) return;
    if (this.p2p) {
      if (this.role === 'host') {
        if (room.answerSdp) {
          void this.p2p.applyGuestAnswer(room.answerSdp);
        }
        if (room.guestIce && room.guestIce.length > 0) {
          void this.p2p.addRemoteIceCandidates(room.guestIce);
        }
      } else if (this.role === 'guest') {
        if (room.hostIce && room.hostIce.length > 0) {
          void this.p2p.addRemoteIceCandidates(room.hostIce);
        }
      }
    }
    if (this.role === 'guest' && room.hostRelay) {
      this.ingestHostPacket(room.hostRelay);
    } else if (this.role === 'host' && room.guestRelay) {
      this.ingestGuestPacket(room.guestRelay);
    }
  }

  private ingestHostPacket(hr: H2HHostRelayPacket) {
    if (hr.seq > this.lastInboundHostSeq && hr.players.length > 0) {
      this.lastInboundHostSeq = hr.seq;
      const snapshot: H2HSnapshot = {
        seq: hr.seq,
        ball: { ...hr.ball },
        players: hr.players.map((p) => [
          p.id,
          p.x,
          p.y,
          p.vx,
          p.vy,
          p.fx,
          p.fy,
          p.st,
          p.tt,
          p.su,
          p.kc,
          p.sk,
        ]),
        p1Id: hr.p1Id,
        p2Id: hr.p2Id || null,
        stats: { ...hr.stats },
      };
      this.callbacks.onMessage?.({ type: 'snapshot', snapshot });
    }

    if (hr.evSeq > this.lastInboundHostEvSeq) {
      this.lastInboundHostEvSeq = hr.evSeq;
      if (hr.evType === 'fulltime') {
        this.callbacks.onMessage?.({ type: 'fulltime', summary: { ...hr.evSummary } });
      } else if (hr.evType === 'leave') {
        this.callbacks.onMessage?.({ type: 'leave' });
      }
    }
  }

  private ingestGuestPacket(gr: H2HGuestRelayPacket) {
    let passPressed = false;
    let throughPressed = false;
    let shootReleased = false;
    let switchPressed = false;
    let tacklePressed = false;
    let skillPressed = false;
    let hasInputAct = false;

    const sortedActions = [...(gr.actions || [])].sort((a, b) => a.seq - b.seq);
    for (const act of sortedActions) {
      if (act.seq <= this.lastInboundGuestActSeq) continue;
      this.lastInboundGuestActSeq = act.seq;
      if (act.kind === 'pass') {
        passPressed = true;
        hasInputAct = true;
      } else if (act.kind === 'through') {
        throughPressed = true;
        hasInputAct = true;
      } else if (act.kind === 'shootRel') {
        shootReleased = true;
        hasInputAct = true;
      } else if (act.kind === 'switch') {
        switchPressed = true;
        hasInputAct = true;
      } else if (act.kind === 'tackle') {
        tacklePressed = true;
        hasInputAct = true;
      } else if (act.kind === 'skill') {
        skillPressed = true;
        hasInputAct = true;
      } else if (act.kind === 'powerplay') {
        this.callbacks.onMessage?.({ type: 'request_powerplay' });
      } else if (act.kind === 'leave') {
        this.callbacks.onMessage?.({ type: 'leave' });
      }
    }

    if (gr.seq > this.lastInboundGuestSeq || hasInputAct) {
      this.lastInboundGuestSeq = Math.max(this.lastInboundGuestSeq, gr.seq);
      this.callbacks.onMessage?.({
        type: 'input',
        seq: gr.seq,
        input: {
          moveX: gr.moveX,
          moveY: gr.moveY,
          sprint: gr.sprint,
          shootHeld: gr.shootHeld,
          passPressed,
          throughPressed,
          shootReleased,
          switchPressed,
          tacklePressed,
          skillPressed,
        },
      });
    }
  }

  public close() {
    if (this.closed) return;
    this.closed = true;
    this.dirty = false;
    this.wsOpen = false;
    this.wsPeerOnline = false;
    while (this.wsPeerWaiters.length > 0) {
      const fn = this.wsPeerWaiters.shift();
      fn?.(false);
    }
    if (this.wsReconnectTimer !== null) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.wsPingTimer !== null) {
      clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
    if (this.p2pPingTimer !== null) {
      clearInterval(this.p2pPingTimer);
      this.p2pPingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    if (this.p2p) {
      try {
        this.p2p.close();
      } catch {
        // ignore
      }
      this.p2p = null;
    }
    if (this.peerUnsub) {
      this.peerUnsub();
      this.peerUnsub = null;
    }
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }
}
