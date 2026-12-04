import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  LogIn,
  Radio,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { OST_TOPICS } from '../data/ostQuestions';
import {
  createH2HRoom,
  enableH2HRelay,
  finishH2HRoom,
  generateRoomCode,
  getH2HRoomFromServer,
  isValidRoomCodeFormat,
  joinH2HRoom,
  normalizeRoomCode,
  pushH2HIceCandidates,
  subscribeH2HRoom,
} from '../firebase/h2hRooms';
import {
  FirestoreRelayClient,
  H2HLinkClient,
  WebRTCH2HClient,
} from '../multiplayer/webrtcClient';
import { H2HRole, H2HRoomDoc, SquadUpgrades, TopicId } from '../types/game';

interface H2HLobbyModalProps {
  authUid: string | null;
  playerName: string;
  equippedKitId: string;
  upgrades: SquadUpgrades;
  selectedTopic: TopicId;
  halfDurationSec: number;
  onSignIn: () => void;
  onClose: () => void;
  onConnected: (session: {
    role: H2HRole;
    room: H2HRoomDoc;
    rtcClient: H2HLinkClient;
  }) => void;
}

export const H2HLobbyModal: React.FC<H2HLobbyModalProps> = ({
  authUid,
  playerName,
  equippedKitId,
  upgrades,
  selectedTopic,
  halfDurationSec,
  onSignIn,
  onClose,
  onConnected,
}) => {
  const [tab, setTab] = useState<'host' | 'join'>('host');
  const [joinCode, setJoinCode] = useState('');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [roomDoc, setRoomDoc] = useState<H2HRoomDoc | null>(null);
  const [stage, setStage] = useState<
    'idle' | 'creating' | 'waiting' | 'joining' | 'connecting' | 'error'
  >('idle');
  const [statusMsg, setStatusMsg] = useState('');
  const [copied, setCopied] = useState(false);

  const rtcRef = useRef<WebRTCH2HClient | null>(null);
  const relayRef = useRef<FirestoreRelayClient | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const connectTimerRef = useRef<number | null>(null);
  const handedOffRef = useRef(false);
  const activatingRelayRef = useRef(false);
  const canPushIceRef = useRef(false);
  const latestRoomRef = useRef<H2HRoomDoc | null>(null);
  const answerAppliedRef = useRef(false);

  const cleanupPending = (markFinished: boolean) => {
    if (connectTimerRef.current !== null) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    if (unsubRef.current) {
      unsubRef.current();
      unsubRef.current = null;
    }
    canPushIceRef.current = false;
    activatingRelayRef.current = false;
    if (!handedOffRef.current) {
      rtcRef.current?.close();
      rtcRef.current = null;
      relayRef.current?.close();
      relayRef.current = null;
      if (markFinished && roomCode) {
        finishH2HRoom(roomCode);
      }
    }
  };

  useEffect(() => {
    return () => {
      if (!handedOffRef.current) {
        if (connectTimerRef.current !== null) clearTimeout(connectTimerRef.current);
        unsubRef.current?.();
        rtcRef.current?.close();
        relayRef.current?.close();
      }
    };
  }, []);

  const lobbySyncHandlerRef = useRef<((updated: H2HRoomDoc) => void) | null>(null);

  useEffect(() => {
    if (!roomCode || (stage !== 'waiting' && stage !== 'connecting')) return;
    const id = window.setInterval(async () => {
      if (handedOffRef.current || activatingRelayRef.current) return;
      try {
        const fresh = await getH2HRoomFromServer(roomCode);
        if (fresh && !handedOffRef.current) {
          lobbySyncHandlerRef.current?.(fresh);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2000);
    return () => clearInterval(id);
  }, [roomCode, stage]);

  const handoffUnifiedClient = async (
    code: string,
    role: H2HRole,
    alreadyRelay: boolean,
    attachOpenP2P: WebRTCH2HClient | null
  ) => {
    if (handedOffRef.current || activatingRelayRef.current) return;
    activatingRelayRef.current = true;
    if (connectTimerRef.current !== null) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }

    const relay = relayRef.current ?? new FirestoreRelayClient(code, role);
    relayRef.current = relay;

    const p2pToAttach = attachOpenP2P ?? rtcRef.current;
    rtcRef.current = null;
    if (p2pToAttach) {
      relay.attachP2P(p2pToAttach);
    }

    // Ensure Firestore status is 'relay' so subcollection fallback is always permitted if WS drops
    if (!alreadyRelay && latestRoomRef.current?.status !== 'relay') {
      void enableH2HRelay(code);
    }

    let latest = latestRoomRef.current;
    if (!latest || !latest.guestUid) {
      try {
        const fresh = await getH2HRoomFromServer(code);
        if (fresh) {
          latestRoomRef.current = fresh;
          latest = fresh;
        }
      } catch {
        // ignore
      }
    }

    if (!latest || latest.status === 'finished') {
      activatingRelayRef.current = false;
      unsubRef.current?.();
      unsubRef.current = null;
      relay.close();
      relayRef.current = null;
      setStage('error');
      setStatusMsg(latest?.status === 'finished' ? 'Match room was closed.' : 'Lost room state while connecting. Please retry.');
      return;
    }

    unsubRef.current?.();
    unsubRef.current = null;
    handedOffRef.current = true;
    onConnected({
      role,
      room: { ...latest, status: alreadyRelay || latest.status === 'relay' ? 'relay' : latest.status },
      rtcClient: relay,
    });
  };

  const activateRelayFallback = async (
    code: string,
    role: H2HRole,
    alreadyEnabled = false
  ) => {
    if (handedOffRef.current || activatingRelayRef.current) return;
    setStatusMsg('Connecting low-latency match relay...');
    if (!alreadyEnabled) {
      const enabled = await enableH2HRelay(code);
      if (!enabled && latestRoomRef.current?.status !== 'relay') {
        try {
          const fresh = await getH2HRoomFromServer(code);
          if (fresh) latestRoomRef.current = fresh;
        } catch {
          // ignore
        }
        if (latestRoomRef.current?.status !== 'relay') {
          if (latestRoomRef.current?.status === 'finished') {
            unsubRef.current?.();
            unsubRef.current = null;
            rtcRef.current?.close();
            rtcRef.current = null;
            relayRef.current?.close();
            relayRef.current = null;
            setStage('error');
            setStatusMsg('Match room was closed.');
            return;
          }
        }
      }
    }
    await handoffUnifiedClient(code, role, true, null);
  };

  const startRelayFallbackTimer = (role: H2HRole, code: string, delayMs: number) => {
    if (connectTimerRef.current !== null) clearTimeout(connectTimerRef.current);
    connectTimerRef.current = window.setTimeout(() => {
      if (handedOffRef.current) return;
      void activateRelayFallback(code, role, false);
    }, delayMs);
  };

  const handleCreateRoom = async () => {
    if (!authUid) return;
    cleanupPending(true);
    answerAppliedRef.current = false;
    canPushIceRef.current = false;
    activatingRelayRef.current = false;
    setStage('creating');
    setStatusMsg('Creating room & preparing live connection...');

    const code = generateRoomCode();
    const relay = new FirestoreRelayClient(code, 'host');
    relayRef.current = relay;

    const rtc = new WebRTCH2HClient({
      onLocalIceBatch: (cands) => {
        if (canPushIceRef.current) {
          pushH2HIceCandidates(code, 'host', cands);
        }
      },
      onP2PFailed: () => {
        if (answerAppliedRef.current && !handedOffRef.current) {
          void activateRelayFallback(code, 'host', false);
        }
      },
      onError: (msg) => {
        if (!handedOffRef.current && !activatingRelayRef.current) {
          setStage('error');
          setStatusMsg(msg);
        }
      },
      onOpen: () => {
        if (handedOffRef.current || activatingRelayRef.current) return;
        const latest = latestRoomRef.current;
        if (!latest || latest.status === 'relay') return;
        void handoffUnifiedClient(code, 'host', false, rtc);
      },
    });
    rtcRef.current = rtc;

    try {
      const { offerSdp, initialIce } = await rtc.createHostOffer();
      const created = await createH2HRoom({
        roomCode: code,
        hostName: playerName,
        hostKitId: equippedKitId,
        hostUpgrades: upgrades,
        topicId: selectedTopic,
        halfDurationSec,
        offerSdp,
        hostIce: initialIce,
      });
      canPushIceRef.current = true;
      const latestIce = rtc.getLocalIceCandidates();
      if (latestIce.length > initialIce.length) {
        void pushH2HIceCandidates(code, 'host', latestIce);
      }

      latestRoomRef.current = created;
      setRoomDoc(created);
      setRoomCode(code);
      setStage('waiting');
      setStatusMsg('Share this code with your opponent on their device.');

      const handleHostRoomUpdate = async (updated: H2HRoomDoc) => {
        if (!updated || handedOffRef.current) return;
        latestRoomRef.current = updated;
        setRoomDoc(updated);

        if (updated.status === 'relay') {
          void activateRelayFallback(code, 'host', true);
          return;
        }

        if (updated.guestIce && updated.guestIce.length > 0) {
          await rtc.addRemoteIceCandidates(updated.guestIce);
        }

        if (updated.status === 'ready' && updated.answerSdp && !answerAppliedRef.current) {
          answerAppliedRef.current = true;
          setStage('connecting');
          setStatusMsg(`${updated.guestName || 'Opponent'} joined! Connecting live pitch...`);
          try {
            await rtc.applyGuestAnswer(updated.answerSdp);
          } catch {
            void activateRelayFallback(code, 'host', false);
            return;
          }
          // Fast-path: if server WebSocket /ws-h2h already links both devices, launch immediately (P2P stays attached)
          const wsReady = await relay.waitForWsPeer(500);
          if (wsReady && !handedOffRef.current) {
            void handoffUnifiedClient(code, 'host', false, rtc);
            return;
          }
          startRelayFallbackTimer('host', code, 1400);
        }

        if (updated.status === 'finished' && !handedOffRef.current) {
          setStage('error');
          setStatusMsg('Match room was closed.');
        }
      };
      lobbySyncHandlerRef.current = (u) => {
        void handleHostRoomUpdate(u);
      };

      unsubRef.current = subscribeH2HRoom(
        code,
        (updated) => {
          if (updated) void handleHostRoomUpdate(updated);
        },
        (err) => {
          setStage('error');
          setStatusMsg(err.message);
        }
      );
    } catch (err) {
      rtc.close();
      relay.close();
      relayRef.current = null;
      setStage('error');
      setStatusMsg(err instanceof Error ? err.message : 'Could not create room.');
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUid) return;
    const code = normalizeRoomCode(joinCode);
    if (!isValidRoomCodeFormat(code)) {
      setStage('error');
      setStatusMsg('Enter a valid 6-character room code.');
      return;
    }

    cleanupPending(false);
    canPushIceRef.current = false;
    activatingRelayRef.current = false;
    setStage('joining');
    setStatusMsg(`Looking up room ${code}...`);

    try {
      const existing = await getH2HRoomFromServer(code);
      if (!existing) {
        setStage('error');
        setStatusMsg(`Room "${code}" was not found. Double-check the code with your classmate.`);
        return;
      }
      if (existing.status !== 'waiting' || existing.guestUid) {
        setStage('error');
        setStatusMsg(`Room "${code}" is already full or finished.`);
        return;
      }
      if (existing.hostUid === authUid) {
        setStage('error');
        setStatusMsg('You cannot join your own room with the same Google account. Use a second account on the other device.');
        return;
      }

      latestRoomRef.current = existing;
      setRoomCode(code);
      setRoomDoc(existing);

      const relay = new FirestoreRelayClient(code, 'guest');
      relayRef.current = relay;

      const rtc = new WebRTCH2HClient({
        onLocalIceBatch: (cands) => {
          if (canPushIceRef.current) {
            pushH2HIceCandidates(code, 'guest', cands);
          }
        },
        onP2PFailed: () => {
          if (!handedOffRef.current) {
            void activateRelayFallback(code, 'guest', false);
          }
        },
        onError: (msg) => {
          if (!handedOffRef.current && !activatingRelayRef.current) {
            setStage('error');
            setStatusMsg(msg);
          }
        },
        onOpen: () => {
          if (handedOffRef.current || activatingRelayRef.current) return;
          const latest = latestRoomRef.current;
          if (!latest || latest.status === 'relay') return;
          void handoffUnifiedClient(code, 'guest', false, rtc);
        },
      });
      rtcRef.current = rtc;

      const { answerSdp, initialIce } = await rtc.acceptHostOffer(existing.offerSdp);
      if (existing.hostIce && existing.hostIce.length > 0) {
        await rtc.addRemoteIceCandidates(existing.hostIce);
      }

      await joinH2HRoom({
        roomCode: code,
        guestName: playerName,
        guestKitId: equippedKitId,
        answerSdp,
        guestIce: initialIce,
      });

      canPushIceRef.current = true;
      const latestIce = rtc.getLocalIceCandidates();
      if (latestIce.length > initialIce.length) {
        void pushH2HIceCandidates(code, 'guest', latestIce);
      }

      setStage('connecting');
      setStatusMsg(`Connected to ${existing.hostName}'s room! Joining live pitch...`);

      // Fast-path: if server WebSocket /ws-h2h links both devices, launch immediately (P2P stays attached)
      const wsReady = await relay.waitForWsPeer(550);
      if (wsReady && !handedOffRef.current) {
        void handoffUnifiedClient(code, 'guest', false, rtc);
        return;
      }

      startRelayFallbackTimer('guest', code, 1400);

      const handleGuestRoomUpdate = async (updated: H2HRoomDoc) => {
        if (!updated || handedOffRef.current) return;
        latestRoomRef.current = updated;
        setRoomDoc(updated);
        if (updated.status === 'relay') {
          void activateRelayFallback(code, 'guest', true);
          return;
        }
        if (updated.hostIce && updated.hostIce.length > 0) {
          await rtc.addRemoteIceCandidates(updated.hostIce);
        }
        if (updated.status === 'finished' && !handedOffRef.current) {
          setStage('error');
          setStatusMsg('Host closed the room before kickoff.');
        }
      };
      lobbySyncHandlerRef.current = (u) => {
        void handleGuestRoomUpdate(u);
      };

      unsubRef.current = subscribeH2HRoom(
        code,
        (updated) => {
          if (updated) void handleGuestRoomUpdate(updated);
        },
        (err) => {
          setStage('error');
          setStatusMsg(err.message);
        }
      );
    } catch (err) {
      rtcRef.current?.close();
      relayRef.current?.close();
      relayRef.current = null;
      setStage('error');
      setStatusMsg(err instanceof Error ? err.message : 'Could not join room.');
    }
  };

  const handleCopyCode = () => {
    if (!roomCode) return;
    navigator.clipboard?.writeText(roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const topicTitle = OST_TOPICS.find((t) => t.id === selectedTopic)?.shortTitle ?? 'All Topics';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#070b1a]/85 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-[#14204a] border border-indigo-600/80 rounded-2xl p-6 space-y-5 shadow-2xl my-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="font-menu inline-flex items-center gap-1.5 text-xs font-bold text-cyan-300">
              <Radio className="w-3.5 h-3.5" />
              2-Device Live 5v5 Match
            </div>
            <h2 className="font-menu text-2xl font-black text-white mt-0.5">
              Head-to-Head Arena
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              cleanupPending(true);
              onClose();
            }}
            className="p-1.5 rounded-lg bg-indigo-800 hover:bg-indigo-700 text-indigo-200"
            aria-label="Close Head-to-Head lobby"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!authUid ? (
          <div className="bg-[#0b1332]/85 border border-indigo-800 rounded-xl p-5 text-center space-y-4">
            <Users className="w-9 h-9 text-cyan-300 mx-auto" />
            <div className="space-y-1">
              <div className="font-menu text-base font-bold text-white">Google Sign-In Required</div>
              <p className="text-xs text-indigo-200/85">
                Both students must sign in with their own Google account to create or join a live 2-device room code.
              </p>
            </div>
            <button
              type="button"
              onClick={onSignIn}
              className="font-menu inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
            >
              <LogIn className="w-4 h-4" />
              Sign in with Google
            </button>
          </div>
        ) : (
          <>
            {/* Host / Join Tabs */}
            <div className="flex bg-[#0b1332] p-1 rounded-xl border border-indigo-800 gap-1">
              <button
                type="button"
                disabled={stage === 'waiting' || stage === 'connecting'}
                onClick={() => {
                  setTab('host');
                  setStage('idle');
                  setStatusMsg('');
                }}
                className={`font-menu flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
                  tab === 'host'
                    ? 'bg-cyan-400 text-indigo-950'
                    : 'text-indigo-200 hover:text-white'
                }`}
              >
                Create Room (Host)
              </button>
              <button
                type="button"
                disabled={stage === 'waiting' || stage === 'connecting'}
                onClick={() => {
                  setTab('join');
                  setStage('idle');
                  setStatusMsg('');
                }}
                className={`font-menu flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
                  tab === 'join'
                    ? 'bg-cyan-400 text-indigo-950'
                    : 'text-indigo-200 hover:text-white'
                }`}
              >
                Join with Code
              </button>
            </div>

            {tab === 'host' ? (
              <div className="space-y-4">
                <div className="bg-[#0b1332]/85 border border-indigo-800 rounded-xl p-3.5 text-xs text-indigo-200 flex items-center justify-between">
                  <div>
                    <div className="text-indigo-300">OST Topic</div>
                    <div className="font-menu font-bold text-white mt-0.5">{topicTitle}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-indigo-300 font-sans">Half Length</div>
                    <div className="font-bold text-amber-300 mt-0.5">{halfDurationSec}s</div>
                  </div>
                </div>

                {roomCode && (stage === 'waiting' || stage === 'connecting') ? (
                  <div className="bg-[#0b1332] border border-cyan-400/50 rounded-xl p-5 text-center space-y-3">
                    <div className="font-menu text-xs font-bold text-indigo-300 uppercase tracking-wider">
                      Room Code
                    </div>
                    <div className="flex items-center justify-center gap-3">
                      <span className="font-mono text-4xl font-black tracking-[0.22em] text-cyan-300">
                        {roomCode}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className="p-2 rounded-lg bg-indigo-800 hover:bg-indigo-700 text-indigo-100"
                        title="Copy room code"
                      >
                        {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </div>
                    <div className="flex items-center justify-center gap-2 text-xs text-indigo-200">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-300" />
                      <span>{statusMsg}</span>
                    </div>
                    {roomDoc?.guestName && (
                      <div className="text-xs text-amber-300 font-semibold">
                        Challenger: {roomDoc.guestName}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={stage === 'creating'}
                    onClick={handleCreateRoom}
                    className="font-menu w-full py-3.5 px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
                  >
                    {stage === 'creating' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Generating Room Code...
                      </>
                    ) : (
                      <>
                        <Wifi className="w-4 h-4" />
                        Create Head-to-Head Room
                      </>
                    )}
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleJoinRoom} className="space-y-4">
                <div>
                  <label className="font-menu block text-xs font-bold text-indigo-200 mb-1.5">
                    Enter Host&apos;s 6-Character Room Code
                  </label>
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                    placeholder="e.g. K7M4P9"
                    maxLength={6}
                    disabled={stage === 'joining' || stage === 'connecting'}
                    className="w-full bg-[#0b1332] border border-indigo-700 focus:border-cyan-400 rounded-xl px-4 py-3 text-center font-mono text-2xl font-black tracking-[0.25em] text-white outline-none uppercase"
                  />
                </div>

                {(stage === 'joining' || stage === 'connecting') ? (
                  <div className="bg-[#0b1332] border border-indigo-800 rounded-xl p-4 flex items-center justify-center gap-2 text-xs text-indigo-200">
                    <Loader2 className="w-4 h-4 animate-spin text-cyan-300" />
                    <span>{statusMsg}</span>
                  </div>
                ) : (
                  <button
                    type="submit"
                    disabled={joinCode.length !== 6}
                    className="font-menu w-full py-3.5 px-5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:bg-indigo-900 disabled:text-indigo-400 text-indigo-950 font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
                  >
                    <Wifi className="w-4 h-4" />
                    Join Match
                  </button>
                )}
              </form>
            )}

            {stage === 'error' && statusMsg && (
              <div className="rounded-xl bg-rose-950/60 border border-rose-700/70 p-3.5 text-xs text-rose-100 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div>{statusMsg}</div>
                </div>
              </div>
            )}

            <p className="text-[11px] text-indigo-300 leading-relaxed">
              Before kickoff and at halftime/power plays, both players solve the same OST question. The soccer match waits until <strong className="text-white">both players finish and accept</strong> the prompt to continue.
            </p>
          </>
        )}
      </div>
    </div>
  );
};
