import {
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  H2HGateAckDoc,
  H2HGateMode,
  H2HGateState,
  H2HGuestRelayPacket,
  H2HHostRelayPacket,
  H2HRole,
  H2HRoomDoc,
  SquadUpgrades,
  TopicId,
} from '../types/game';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function isValidRoomCodeFormat(code: string): boolean {
  return /^[A-Z0-9]{6}$/.test(code);
}

function clampUpgrades(u: SquadUpgrades): SquadUpgrades {
  return {
    pace: Math.max(0, Math.min(10, Math.round(u.pace))),
    shooting: Math.max(0, Math.min(10, Math.round(u.shooting))),
    passing: Math.max(0, Math.min(10, Math.round(u.passing))),
    defense: Math.max(0, Math.min(10, Math.round(u.defense))),
  };
}

export async function createH2HRoom(params: {
  roomCode: string;
  hostName: string;
  hostKitId: string;
  hostUpgrades: SquadUpgrades;
  topicId: TopicId;
  halfDurationSec: number;
  offerSdp: string;
  hostIce?: string[];
}): Promise<H2HRoomDoc> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google to host a Head-to-Head room.');
  const code = normalizeRoomCode(params.roomCode);
  if (!isValidRoomCodeFormat(code)) throw new Error('Invalid room code format.');

  const path = `h2h_rooms/${code}`;
  const ref = doc(db, 'h2h_rooms', code);

  const initialGate: H2HGateState = {
    roundId: 0,
    mode: 'none',
    questionId: '',
    hostDone: false,
    hostCorrect: false,
    hostAccepted: false,
    guestDone: false,
    guestCorrect: false,
    guestAccepted: false,
  };

  const safeHostIce = (params.hostIce || [])
    .filter((s) => typeof s === 'string' && s.length <= 600)
    .slice(0, 15);

  const docData: H2HRoomDoc = {
    roomCode: code,
    hostUid: user.uid,
    hostName: (params.hostName || 'Host').slice(0, 80),
    hostKitId: (params.hostKitId || 'emerald-home').slice(0, 40),
    hostUpgrades: clampUpgrades(params.hostUpgrades),
    guestUid: '',
    guestName: '',
    guestKitId: '',
    topicId: params.topicId,
    halfDurationSec: [45, 60, 90].includes(params.halfDurationSec) ? params.halfDurationSec : 45,
    status: 'waiting',
    offerSdp: params.offerSdp.slice(0, 20000),
    answerSdp: '',
    hostIce: safeHostIce,
    guestIce: [],
    gate: initialGate,
  };

  try {
    await setDoc(ref, {
      ...docData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  return docData;
}

export async function getH2HRoom(roomCode: string): Promise<H2HRoomDoc | null> {
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCodeFormat(code)) return null;
  const path = `h2h_rooms/${code}`;
  const ref = doc(db, 'h2h_rooms', code);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return snap.data() as H2HRoomDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function getH2HRoomFromServer(roomCode: string): Promise<H2HRoomDoc | null> {
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCodeFormat(code)) return null;
  const path = `h2h_rooms/${code}`;
  const ref = doc(db, 'h2h_rooms', code);
  try {
    const snap = await getDocFromServer(ref);
    if (!snap.exists()) return null;
    return snap.data() as H2HRoomDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function joinH2HRoom(params: {
  roomCode: string;
  guestName: string;
  guestKitId: string;
  answerSdp: string;
  guestIce: string[];
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google to join a Head-to-Head room.');
  const code = normalizeRoomCode(params.roomCode);
  const path = `h2h_rooms/${code}`;
  const ref = doc(db, 'h2h_rooms', code);

  const safeIce = params.guestIce
    .filter((s) => typeof s === 'string' && s.length <= 600)
    .slice(0, 15);

  try {
    await updateDoc(ref, {
      guestUid: user.uid,
      guestName: (params.guestName || 'Challenger').slice(0, 80),
      guestKitId: (params.guestKitId || 'crimson-fire').slice(0, 40),
      answerSdp: params.answerSdp.slice(0, 20000),
      guestIce: safeIce,
      status: 'ready',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function pushH2HIceCandidates(
  roomCode: string,
  role: H2HRole,
  candidates: string[]
): Promise<void> {
  const code = normalizeRoomCode(roomCode);
  const path = `h2h_rooms/${code}`;
  const ref = doc(db, 'h2h_rooms', code);
  const safeIce = candidates
    .filter((s) => typeof s === 'string' && s.length <= 600)
    .slice(0, 15);
  const field = role === 'host' ? 'hostIce' : 'guestIce';

  try {
    await updateDoc(ref, {
      [field]: safeIce,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    // Ignore errors if room was already finished/closed
    console.warn('ICE update skipped:', err, path);
  }
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      // Do not retry permanent permission/validation errors
      if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
        throw err;
      }
      if (attempt < maxAttempts) {
        await new Promise((res) => setTimeout(res, 180 * attempt));
      }
    }
  }
  throw lastErr;
}

export async function pushH2HGateRound(
  roomCode: string,
  roundId: number,
  mode: Exclude<H2HGateMode, 'none'>,
  questionId: string
): Promise<H2HGateState | null> {
  const code = normalizeRoomCode(roomCode);
  const path = `h2h_rooms/${code}`;
  const ref = doc(db, 'h2h_rooms', code);

  const buildGate = (rId: number): H2HGateState => ({
    roundId: rId,
    mode,
    questionId: questionId.slice(0, 40),
    hostDone: false,
    hostCorrect: false,
    hostAccepted: false,
    guestDone: false,
    guestCorrect: false,
    guestAccepted: false,
  });

  try {
    const gate = buildGate(roundId);
    try {
      await withRetry(() =>
        updateDoc(ref, {
          gate,
          updatedAt: serverTimestamp(),
        })
      );
      return gate;
    } catch {
      // Check server state in case roundId was already pushed or differed from local cache
      const snap = await getDocFromServer(ref);
      if (!snap.exists()) return null;
      const data = snap.data() as H2HRoomDoc;
      if (data.status === 'finished') return data.gate;
      if (data.gate && data.gate.mode !== 'none' && data.gate.roundId >= roundId) {
        return data.gate;
      }
      const nextRound = (data.gate?.roundId ?? 0) + 1;
      const correctedGate = buildGate(nextRound);
      await updateDoc(ref, {
        gate: correctedGate,
        updatedAt: serverTimestamp(),
      });
      return correctedGate;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function mergeRoomGate(room: H2HRoomDoc): H2HGateState {
  const base = room.gate;
  const hAck = room.hostGateAck && room.hostGateAck.roundId === base.roundId ? room.hostGateAck : null;
  const gAck = room.guestGateAck && room.guestGateAck.roundId === base.roundId ? room.guestGateAck : null;
  return {
    ...base,
    hostDone: Boolean(base.hostDone || hAck?.done),
    hostCorrect: Boolean(base.hostCorrect || hAck?.correct),
    hostAccepted: Boolean(base.hostAccepted || hAck?.accepted),
    guestDone: Boolean(base.guestDone || gAck?.done),
    guestCorrect: Boolean(base.guestCorrect || gAck?.correct),
    guestAccepted: Boolean(base.guestAccepted || gAck?.accepted),
  };
}

const gateRespondSeqMap = new Map<string, number>();
const gateAcceptedRoundSet = new Set<string>();

export async function respondH2HGate(
  roomCode: string,
  role: H2HRole,
  expectedRoundId: number,
  update: { done: boolean; correct: boolean; accepted: boolean }
): Promise<H2HGateAckDoc | null> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google to continue the Head-to-Head match.');
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCodeFormat(code)) throw new Error('Invalid room code format.');
  const safeRoundId = Math.max(1, Math.min(100, Math.round(expectedRoundId)));
  const ackId = `${safeRoundId}_${role}`;
  const path = `h2h_rooms/${code}/acks/${ackId}`;
  const ackRef = doc(db, 'h2h_rooms', code, 'acks', ackId);
  const roomRef = doc(db, 'h2h_rooms', code);

  const roundKey = `${code}:${role}:${safeRoundId}`;
  const nextSeq = (gateRespondSeqMap.get(roundKey) ?? 0) + 1;
  gateRespondSeqMap.set(roundKey, nextSeq);
  if (update.accepted) {
    gateAcceptedRoundSet.add(roundKey);
  }

  const writeSubAck = async (): Promise<H2HGateAckDoc | null> => {
    let writtenAck: H2HGateAckDoc | null = null;
    await withRetry(async () => {
      if (
        ((gateRespondSeqMap.get(roundKey) ?? 0) > nextSeq || gateAcceptedRoundSet.has(roundKey)) &&
        !update.accepted
      ) {
        return;
      }
      const effectiveAccepted = Boolean(update.accepted || gateAcceptedRoundSet.has(roundKey));
      const payload: H2HGateAckDoc = {
        uid: user.uid,
        role,
        roundId: safeRoundId,
        done: Boolean(update.done),
        correct: Boolean(update.correct),
        accepted: effectiveAccepted,
      };
      if (effectiveAccepted) {
        try {
          await updateDoc(ackRef, {
            done: payload.done,
            correct: payload.correct,
            accepted: payload.accepted,
            updatedAt: serverTimestamp(),
          });
        } catch (updateErr) {
          const errMsg = updateErr instanceof Error ? updateErr.message.toLowerCase() : String(updateErr).toLowerCase();
          if (errMsg.includes('not-found') || errMsg.includes('no document to update')) {
            await setDoc(ackRef, {
              ...payload,
              updatedAt: serverTimestamp(),
            });
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ackRef, {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      }
      writtenAck = payload;
    });
    return writtenAck;
  };

  const writeRoomAck = async (): Promise<void> => {
    if (
      ((gateRespondSeqMap.get(roundKey) ?? 0) > nextSeq || gateAcceptedRoundSet.has(roundKey)) &&
      !update.accepted
    ) {
      return;
    }
    const effectiveAccepted = Boolean(update.accepted || gateAcceptedRoundSet.has(roundKey));
    const ackField = role === 'host' ? 'hostGateAck' : 'guestGateAck';
    await withRetry(
      () =>
        updateDoc(roomRef, {
          [ackField]: {
            roundId: safeRoundId,
            done: Boolean(update.done),
            correct: Boolean(update.correct),
            accepted: effectiveAccepted,
          },
          updatedAt: serverTimestamp(),
        }),
      2
    );
  };

  const [subRes, roomRes] = await Promise.allSettled([writeSubAck(), writeRoomAck()]);
  if (subRes.status === 'fulfilled') {
    if (subRes.value) return subRes.value;
    if (roomRes.status === 'fulfilled') {
      return {
        uid: user.uid,
        role,
        roundId: safeRoundId,
        done: Boolean(update.done),
        correct: Boolean(update.correct),
        accepted: Boolean(update.accepted || gateAcceptedRoundSet.has(roundKey)),
      };
    }
    return null;
  }
  if (roomRes.status === 'fulfilled') {
    return {
      uid: user.uid,
      role,
      roundId: safeRoundId,
      done: Boolean(update.done),
      correct: Boolean(update.correct),
      accepted: Boolean(update.accepted || gateAcceptedRoundSet.has(roundKey)),
    };
  }
  handleFirestoreError(subRes.reason, OperationType.WRITE, path);
}

export function subscribeH2HRoundAcks(
  roomCode: string,
  roundId: number,
  onAck: (role: H2HRole, ack: H2HGateAckDoc) => void,
  onError?: (err: Error) => void
): () => void {
  const code = normalizeRoomCode(roomCode);
  const safeRoundId = Math.max(1, Math.min(100, Math.round(roundId)));
  if (!auth.currentUser || !isValidRoomCodeFormat(code) || safeRoundId < 1) {
    return () => {};
  }

  const unsubs = (['host', 'guest'] as H2HRole[]).map((r) => {
    const ackId = `${safeRoundId}_${r}`;
    const path = `h2h_rooms/${code}/acks/${ackId}`;
    const ackRef = doc(db, 'h2h_rooms', code, 'acks', ackId);
    return onSnapshot(
      ackRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as H2HGateAckDoc;
        if (data.roundId === safeRoundId) {
          onAck(r, data);
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, path);
        } catch (e) {
          if (onError && e instanceof Error) onError(e);
        }
      }
    );
  });

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function getH2HRoundAcksFromServer(
  roomCode: string,
  roundId: number
): Promise<{ host: H2HGateAckDoc | null; guest: H2HGateAckDoc | null }> {
  const code = normalizeRoomCode(roomCode);
  const safeRoundId = Math.max(1, Math.min(100, Math.round(roundId)));
  if (!auth.currentUser || !isValidRoomCodeFormat(code) || safeRoundId < 1) {
    return { host: null, guest: null };
  }

  const hostRef = doc(db, 'h2h_rooms', code, 'acks', `${safeRoundId}_host`);
  const guestRef = doc(db, 'h2h_rooms', code, 'acks', `${safeRoundId}_guest`);
  const [hostRes, guestRes] = await Promise.allSettled([
    getDocFromServer(hostRef),
    getDocFromServer(guestRef),
  ]);

  const parse = (res: PromiseSettledResult<Awaited<ReturnType<typeof getDocFromServer>>>) => {
    if (res.status !== 'fulfilled' || !res.value.exists()) return null;
    const data = res.value.data() as H2HGateAckDoc;
    return data.roundId === safeRoundId ? data : null;
  };

  return {
    host: parse(hostRes),
    guest: parse(guestRes),
  };
}

export async function enableH2HRelay(roomCode: string): Promise<boolean> {
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCodeFormat(code)) return false;
  const ref = doc(db, 'h2h_rooms', code);
  try {
    await withRetry(
      () =>
        updateDoc(ref, {
          status: 'relay',
          updatedAt: serverTimestamp(),
        }),
      2
    );
    return true;
  } catch (err) {
    try {
      const snap = await getDocFromServer(ref);
      if (snap.exists() && (snap.data() as H2HRoomDoc).status === 'relay') {
        return true;
      }
    } catch {
      // ignore fallback read error
    }
    console.warn('Enable H2H relay failed:', err);
    return false;
  }
}

const createdRelayDocKeys = new Set<string>();

async function writeRelaySubDoc(
  roomCode: string,
  peerRole: H2HRole,
  payload: H2HHostRelayPacket | H2HGuestRelayPacket
): Promise<void> {
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCodeFormat(code) || !auth.currentUser) return;
  const ref = doc(db, 'h2h_rooms', code, 'relay', peerRole);
  const cacheKey = `${code}:${peerRole}`;

  try {
    if (!createdRelayDocKeys.has(cacheKey)) {
      await setDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      createdRelayDocKeys.add(cacheKey);
      return;
    }

    try {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } catch (updateErr) {
      const msg = updateErr instanceof Error ? updateErr.message.toLowerCase() : String(updateErr).toLowerCase();
      if (msg.includes('not-found') || msg.includes('no document to update')) {
        await setDoc(ref, {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        createdRelayDocKeys.add(cacheKey);
      } else {
        throw updateErr;
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (msg.includes('permission-denied')) {
      console.warn(`${peerRole} relay write denied:`, err);
    }
  }
}

export async function pushHostRelayPacket(
  roomCode: string,
  packet: H2HHostRelayPacket
): Promise<void> {
  await writeRelaySubDoc(roomCode, 'host', packet);
}

export async function pushGuestRelayPacket(
  roomCode: string,
  packet: H2HGuestRelayPacket
): Promise<void> {
  await writeRelaySubDoc(roomCode, 'guest', packet);
}

export function subscribeH2HRelayChannel(
  roomCode: string,
  peerRole: H2HRole,
  onPacket: (packet: H2HHostRelayPacket | H2HGuestRelayPacket) => void,
  onError?: (err: Error) => void
): () => void {
  const code = normalizeRoomCode(roomCode);
  if (!auth.currentUser || !isValidRoomCodeFormat(code)) {
    return () => {};
  }
  const path = `h2h_rooms/${code}/relay/${peerRole}`;
  const ref = doc(db, 'h2h_rooms', code, 'relay', peerRole);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      onPacket(snap.data() as H2HHostRelayPacket | H2HGuestRelayPacket);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (e) {
        if (onError && e instanceof Error) onError(e);
      }
    }
  );
}

export async function getHostRelayFromServer(
  roomCode: string
): Promise<H2HHostRelayPacket | null> {
  const code = normalizeRoomCode(roomCode);
  if (!auth.currentUser || !isValidRoomCodeFormat(code)) return null;
  const ref = doc(db, 'h2h_rooms', code, 'relay', 'host');
  try {
    const snap = await getDocFromServer(ref);
    if (!snap.exists()) return null;
    return snap.data() as H2HHostRelayPacket;
  } catch {
    return null;
  }
}


export async function finishH2HRoom(roomCode: string): Promise<void> {
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCodeFormat(code)) return;
  const ref = doc(db, 'h2h_rooms', code);
  try {
    await updateDoc(ref, {
      status: 'finished',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if already finished or user signed out
  }
}

export function subscribeH2HRoom(
  roomCode: string,
  onData: (room: H2HRoomDoc | null) => void,
  onError?: (err: Error) => void
) {
  const code = normalizeRoomCode(roomCode);
  const path = `h2h_rooms/${code}`;
  const ref = doc(db, 'h2h_rooms', code);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as H2HRoomDoc);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (e) {
        if (onError && e instanceof Error) onError(e);
      }
    }
  );
}
