import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Coins,
  FastForward,
  LogIn,
  LogOut,
  Maximize2,
  Minimize2,
  Play,
  Radio,
  Shield,
  Sparkles,
  Target,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import { soundEngine } from './audio/soundEngine';
import { useFullscreen } from './hooks/useFullscreen';
import { H2HLobbyModal } from './components/H2HLobbyModal';
import { H2HOstModal } from './components/H2HOstModal';
import { LeaderboardView } from './components/LeaderboardView';
import { MathExpr } from './components/MathExpr';
import { OstDrillView } from './components/OstDrillView';
import { OstQuestionModal } from './components/OstQuestionModal';
import { PenaltyShootout } from './components/PenaltyShootout';
import { PitchCanvas } from './components/PitchCanvas';
import { CAREER_TIERS, KITS, OPPONENT_TEAMS, TROPHIES, WEEKLY_CLUBS } from './data/leagueData';
import { OST_QUESTIONS, OST_TOPICS, getQuestionsForTopic, pickNextQuestion } from './data/ostQuestions';
import { FootballEngine, InputState } from './engine/footballEngine';
import { simulateMatchResult } from './engine/matchSimulator';
import {
  createDefaultProfile,
  FirestoreErrorInfo,
  loadOrCreateUserProfile,
  saveUserProfile,
  signInWithGoogle,
  signOutUser,
  subscribeAuth,
  subscribeLeaderboard,
} from './firebase/firebase';
import {
  enableH2HRelay,
  finishH2HRoom,
  getH2HRoomFromServer,
  getH2HRoundAcksFromServer,
  getHostRelayFromServer,
  mergeRoomGate,
  pushH2HGateRound,
  respondH2HGate,
  subscribeH2HRoom,
  subscribeH2HRoundAcks,
} from './firebase/h2hRooms';
import { FirestoreRelayClient, H2HLinkClient } from './multiplayer/webrtcClient';
import {
  CompetitionMode,
  H2HGateAckDoc,
  H2HGateState,
  H2HRole,
  H2HRoomDoc,
  H2HSnapshot,
  LeaderboardEntry,
  MatchConfig,
  MatchControlMode,
  MatchSummary,
  OstQuestion,
  TeamDef,
  TopicId,
  UserProfile,
} from './types/game';

type NavTab = 'play' | 'career' | 'league' | 'drill' | 'leaderboard';

const LOCAL_STORAGE_KEY = 'ost_legends_guest_profile_v1';

function loadGuestProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      return { ...createDefaultProfile(), ...parsed };
    }
  } catch {
    // ignore corrupted local storage
  }
  return createDefaultProfile();
}

function gatesEqual(a: H2HGateState | null, b: H2HGateState | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.roundId === b.roundId &&
    a.mode === b.mode &&
    a.questionId === b.questionId &&
    a.hostDone === b.hostDone &&
    a.hostCorrect === b.hostCorrect &&
    a.hostAccepted === b.hostAccepted &&
    a.guestDone === b.guestDone &&
    a.guestCorrect === b.guestCorrect &&
    a.guestAccepted === b.guestAccepted
  );
}

function formatH2HGateError(err: unknown): string {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();
  if (lower.includes('quota exceeded')) {
    return 'Daily Firestore quota reached. Please try again tomorrow.';
  }

  let parsed: FirestoreErrorInfo | null = null;
  try {
    const candidate = JSON.parse(rawMsg) as Partial<FirestoreErrorInfo>;
    if (candidate && typeof candidate.error === 'string' && candidate.operationType) {
      parsed = candidate as FirestoreErrorInfo;
    }
  } catch {
    // plain text error
  }

  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    if (parsed) {
      const verified = parsed.authInfo?.emailVerified;
      const op = parsed.operationType;
      const path = parsed.path ?? 'room';
      if (verified === false) {
        return 'Your Google account email is not verified. Sign in with a verified Google account to play H2H.';
      }
      return `Room permission denied (${op} ${path}, verified=${String(verified)}). Leave and start a new room.`;
    }
    return 'Room permission mismatch or session expired. Leave and start a new room.';
  }

  return 'Could not confirm with the match server. Check connection and tap Retry.';
}

export default function App() {
  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const [activeTab, setActiveTab] = useState<NavTab>('play');
  const [selectedTopic, setSelectedTopic] = useState<TopicId>('all');
  const [controlMode, setControlMode] = useState<MatchControlMode>('solo');
  const [halfDurationSec, setHalfDurationSec] = useState<number>(45);
  const [selectedOpponentId, setSelectedOpponentId] = useState<string>(OPPONENT_TEAMS[0].id);

  // Auth & Profile
  const [authUid, setAuthUid] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile>(() => loadGuestProfile());

  // Leaderboard
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lbLoading, setLbLoading] = useState(true);

  // Match / Shootout / Sim State
  const [activeMatch, setActiveMatch] = useState<MatchConfig | null>(null);
  const [shootoutConfig, setShootoutConfig] = useState<{ topicId: TopicId; opponent: TeamDef } | null>(null);
  const [ostModal, setOstModal] = useState<{
    mode: 'warmup' | 'halftime' | 'powerplay';
    question: OstQuestion;
  } | null>(null);
  const [initialBoostSec, setInitialBoostSec] = useState(0);
  const [matchOstStats, setMatchOstStats] = useState({ correct: 0, incorrect: 0 });
  const [matchSummary, setMatchSummary] = useState<{
    summary: MatchSummary;
    config: MatchConfig;
    newUnlocks: string[];
  } | null>(null);

  // Simulate Tactical Duel State
  const [simDuel, setSimDuel] = useState<{
    config: MatchConfig;
    step: number; // 0, 1, 2
    correct: number;
    incorrect: number;
    question: OstQuestion;
    selectedIdx: number | null;
  } | null>(null);

  const engineRef = useRef<FootballEngine | null>(null);
  const askedQuestionsRef = useRef<Set<string>>(new Set());

  // 2-Device Online Head-to-Head State
  const [showH2HLobby, setShowH2HLobby] = useState(false);
  const [h2hSession, setH2hSession] = useState<{
    role: H2HRole;
    roomCode: string;
    hostName: string;
    guestName: string;
    topicId: TopicId;
    rtcClient: H2HLinkClient;
  } | null>(null);
  const [h2hGate, setH2hGate] = useState<H2HGateState | null>(null);
  const [h2hResolvedRound, setH2hResolvedRound] = useState<number>(0);
  const [h2hLocalGate, setH2hLocalGate] = useState<{
    roundId: number;
    done: boolean;
    correct: boolean;
    accepted: boolean;
  } | null>(null);
  const [h2hPeerGate, setH2hPeerGate] = useState<{
    roundId: number;
    role: H2HRole;
    done: boolean;
    correct: boolean;
    accepted: boolean;
  } | null>(null);
  const [h2hRoundAcks, setH2hRoundAcks] = useState<{
    roundId: number;
    host: H2HGateAckDoc | null;
    guest: H2HGateAckDoc | null;
  } | null>(null);
  const [h2hGateAcceptPending, setH2hGateAcceptPending] = useState(false);
  const [h2hGateError, setH2hGateError] = useState<string | null>(null);
  const [h2hSyncError, setH2hSyncError] = useState<string | null>(null);
  const [h2hOpponentDisconnected, setH2hOpponentDisconnected] = useState(false);
  const [h2hGuestLiveSync, setH2hGuestLiveSync] = useState(false);

  const remoteP2InputRef = useRef<InputState>({
    moveX: 0,
    moveY: 0,
    sprint: false,
    passPressed: false,
    throughPressed: false,
    shootHeld: false,
    shootReleased: false,
    switchPressed: false,
    tacklePressed: false,
  });
  const remoteSnapshotRef = useRef<H2HSnapshot | null>(null);
  const remoteSnapshotQueueRef = useRef<Array<{ snapshot: H2HSnapshot; recvMs: number }>>([]);
  const lastSnapshotSeqRef = useRef<number>(0);
  const lastGuestInputSeqRef = useRef<number>(0);
  const resolvedGateRoundRef = useRef<number>(0);
  const gateCounterRef = useRef<number>(0);
  const gatePushInFlightRef = useRef<number | null>(null);
  const h2hGateRef = useRef<H2HGateState | null>(null);
  h2hGateRef.current = h2hGate;
  const h2hLocalGateRef = useRef<{
    roundId: number;
    done: boolean;
    correct: boolean;
    accepted: boolean;
  } | null>(null);
  h2hLocalGateRef.current = h2hLocalGate;
  const handleRoomSnapshotRef = useRef<((updated: H2HRoomDoc) => void) | null>(null);
  const h2hUnsubRef = useRef<(() => void) | null>(null);
  const h2hSessionRef = useRef(h2hSession);
  h2hSessionRef.current = h2hSession;
  const activeMatchRef = useRef(activeMatch);
  activeMatchRef.current = activeMatch;
  const matchOstStatsRef = useRef(matchOstStats);
  matchOstStatsRef.current = matchOstStats;
  const matchSummaryRef = useRef(matchSummary);
  matchSummaryRef.current = matchSummary;

  // Subscribe to Auth
  useEffect(() => {
    const unsub = subscribeAuth(async (user) => {
      if (user) {
        setAuthUid(user.uid);
        try {
          const guestDraft = loadGuestProfile();
          const loaded = await loadOrCreateUserProfile(
            user,
            guestDraft.correctCount > 0 || guestDraft.matchesPlayed > 0 ? guestDraft : undefined
          );
          setProfile(loaded);
          setAuthError(null);
        } catch (err) {
          console.error(err);
          setAuthError('Could not load cloud save. Playing with local profile.');
        }
      } else {
        setAuthUid(null);
        setProfile(loadGuestProfile());
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Subscribe to Leaderboard
  useEffect(() => {
    const unsub = subscribeLeaderboard(
      (rows) => {
        setLeaderboard(rows);
        setLbLoading(false);
      },
      () => {
        setLbLoading(false);
      }
    );
    return () => unsub();
  }, []);

  // Persist profile whenever updated
  const persistProfile = useCallback(
    (next: UserProfile) => {
      setProfile(next);
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      if (authUid) {
        saveUserProfile(next).catch((err) => console.error('Cloud save error:', err));
      }
    },
    [authUid]
  );

  const equippedKit = useMemo(
    () => KITS.find((k) => k.id === profile.equippedKit) ?? KITS[0],
    [profile.equippedKit]
  );

  const squadOverall = useMemo(() => {
    const u = profile.squadUpgrades;
    return Math.round(62 + (u.pace + u.shooting + u.passing + u.defense) * 2.1);
  }, [profile.squadUpgrades]);

  const totalAnswers = profile.correctCount + profile.incorrectCount;
  const overallAccuracy = totalAnswers > 0 ? Math.round((profile.correctCount / totalAnswers) * 100) : 0;

  // Record OST Answer across any mode
  const recordOstAnswer = useCallback(
    (topic: Exclude<TopicId, 'all'>, correct: boolean) => {
      setProfile((prev) => {
        const nextCorrect = prev.correctCount + (correct ? 1 : 0);
        const nextIncorrect = prev.incorrectCount + (correct ? 0 : 1);
        const nextStreak = correct ? prev.streak + 1 : 0;
        const nextBest = Math.max(prev.bestStreak, nextStreak);
        const prevTopic = prev.topicStats[topic] ?? { correct: 0, incorrect: 0 };
        const nextTrophies = [...prev.trophies];
        if (nextBest >= 5 && !nextTrophies.includes('playbook-ace')) {
          nextTrophies.push('playbook-ace');
        }
        if (nextCorrect >= 30 && !nextTrophies.includes('grad-lockin')) {
          nextTrophies.push('grad-lockin');
        }

        const updated: UserProfile = {
          ...prev,
          correctCount: nextCorrect,
          incorrectCount: nextIncorrect,
          streak: nextStreak,
          bestStreak: nextBest,
          coins: prev.coins + (correct ? 15 : 0),
          trophies: nextTrophies,
          topicStats: {
            ...prev.topicStats,
            [topic]: {
              correct: prevTopic.correct + (correct ? 1 : 0),
              incorrect: prevTopic.incorrect + (correct ? 0 : 1),
            },
          },
        };

        try {
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // ignore
        }
        if (authUid) {
          saveUserProfile(updated).catch((err) => console.error(err));
        }
        return updated;
      });
    },
    [authUid]
  );

  const handleSignIn = async () => {
    try {
      setAuthError(null);
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled.';
      if (msg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setAuthError(
          `Sign-in blocked for "${host}". Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains (Offline/local play still works!).`
        );
      } else {
        setAuthError(msg);
      }
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
  };

  const launchMatchWithWarmup = (cfg: MatchConfig) => {
    setMatchOstStats({ correct: 0, incorrect: 0 });
    setInitialBoostSec(0);
    setMatchSummary(null);
    setActiveMatch(cfg);
    const q = pickNextQuestion(cfg.topicId, askedQuestionsRef.current);
    askedQuestionsRef.current.add(q.id);
    setOstModal({ mode: 'warmup', question: q });
  };

  const startQuickSimDuel = (cfg: MatchConfig) => {
    const q = pickNextQuestion(cfg.topicId, askedQuestionsRef.current);
    askedQuestionsRef.current.add(q.id);
    setSimDuel({
      config: cfg,
      step: 0,
      correct: 0,
      incorrect: 0,
      question: q,
      selectedIdx: null,
    });
  };

  const applyMatchCompletion = useCallback(
    (summary: MatchSummary, cfg: MatchConfig) => {
      const unlocks: string[] = [];
      setProfile((prev) => {
        const nextTrophies = [...prev.trophies];
        const nextKits = [...prev.unlockedKits];
        let nextCareerTier = prev.careerTier;
        let nextCareerMatch = prev.careerMatchIndex;
        let nextWeekly = { ...prev.weeklyLeague };
        let nextTourney = { ...prev.tournamentState };

        if (cfg.competitionMode === 'career' && summary.won) {
          if (cfg.rewardKitId && !nextKits.includes(cfg.rewardKitId)) {
            nextKits.push(cfg.rewardKitId);
            const kitName = KITS.find((k) => k.id === cfg.rewardKitId)?.name ?? cfg.rewardKitId;
            unlocks.push(`Kit Unlocked: ${kitName}`);
          }
          if (cfg.rewardTrophyId && !nextTrophies.includes(cfg.rewardTrophyId)) {
            nextTrophies.push(cfg.rewardTrophyId);
            const tName = TROPHIES.find((t) => t.id === cfg.rewardTrophyId)?.name ?? cfg.rewardTrophyId;
            unlocks.push(`Trophy Earned: ${tName}`);
          }

          const currentStage = CAREER_TIERS[prev.careerTier];
          if (currentStage) {
            if (prev.careerMatchIndex + 1 < currentStage.opponents.length) {
              nextCareerMatch = prev.careerMatchIndex + 1;
            } else if (prev.careerTier + 1 < CAREER_TIERS.length) {
              nextCareerTier = prev.careerTier + 1;
              nextCareerMatch = 0;
            }
          }
        }

        if (cfg.competitionMode === 'weekly' && prev.weeklyLeague.played < 20) {
          const ptsEarned = summary.won ? 3 : summary.draw ? 1 : 0;
          const newPts = prev.weeklyLeague.points + ptsEarned;
          const newDiv =
            newPts >= 40 ? 'Legends' : newPts >= 22 ? 'Star' : 'Rising';
          if (newDiv === 'Star' && !nextTrophies.includes('weekly-star-medal')) {
            nextTrophies.push('weekly-star-medal');
            unlocks.push('Trophy Earned: Star Division Promotion');
          }
          if (newDiv === 'Legends' && !nextTrophies.includes('weekly-legends-chalice')) {
            nextTrophies.push('weekly-legends-chalice');
            unlocks.push('Trophy Earned: Legends Division Chalice');
          }
          nextWeekly = {
            division: newDiv,
            played: prev.weeklyLeague.played + 1,
            won: prev.weeklyLeague.won + (summary.won ? 1 : 0),
            drawn: prev.weeklyLeague.drawn + (summary.draw ? 1 : 0),
            lost: prev.weeklyLeague.lost + (!summary.won && !summary.draw ? 1 : 0),
            gf: prev.weeklyLeague.gf + summary.homeGoals,
            ga: prev.weeklyLeague.ga + summary.awayGoals,
            points: newPts,
          };
        }

        if (cfg.competitionMode === 'tournament') {
          if (summary.won) {
            const nextRound = prev.tournamentState.round + 1;
            if (nextRound >= 3) {
              if (!nextTrophies.includes('ost-legends-trophy')) {
                nextTrophies.push('ost-legends-trophy');
                unlocks.push('Trophy Earned: FIFA LEGENDS Championship');
              }
              if (!nextKits.includes('royal-crest')) {
                nextKits.push('royal-crest');
                unlocks.push('Kit Unlocked: Royal Violet');
              }
              nextTourney = {
                active: false,
                round: 0,
                wins: prev.tournamentState.wins + 1,
                cupName: 'FIFA LEGENDS Cup',
              };
            } else {
              nextTourney = {
                ...prev.tournamentState,
                active: true,
                round: nextRound,
              };
            }
          } else {
            nextTourney = {
              ...prev.tournamentState,
              active: false,
              round: 0,
            };
          }
        }

        const bonusCoins = summary.won ? cfg.rewardCoins ?? 0 : 0;
        const myGoals = summary.h2hGuestPerspective ? summary.awayGoals : summary.homeGoals;
        const updated: UserProfile = {
          ...prev,
          coins: prev.coins + summary.coinsEarned + bonusCoins,
          matchesPlayed: prev.matchesPlayed + 1,
          matchesWon: prev.matchesWon + (summary.won ? 1 : 0),
          goalsScored: prev.goalsScored + myGoals,
          careerTier: nextCareerTier,
          careerMatchIndex: nextCareerMatch,
          unlockedKits: nextKits,
          trophies: nextTrophies,
          weeklyLeague: nextWeekly,
          tournamentState: nextTourney,
        };

        try {
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // ignore
        }
        if (authUid) {
          saveUserProfile(updated).catch((err) => console.error(err));
        }

        return updated;
      });

      setMatchSummary({ summary, config: cfg, newUnlocks: unlocks });
    },
    [authUid]
  );

  const handleUpgradeStat = (stat: keyof UserProfile['squadUpgrades']) => {
    const cur = profile.squadUpgrades[stat];
    const cost = (cur + 1) * 45;
    if (cur >= 10 || profile.coins < cost) return;
    persistProfile({
      ...profile,
      coins: profile.coins - cost,
      squadUpgrades: {
        ...profile.squadUpgrades,
        [stat]: cur + 1,
      },
    });
  };

  const handleBuyOrEquipKit = (kitId: string, cost: number) => {
    if (profile.unlockedKits.includes(kitId)) {
      persistProfile({ ...profile, equippedKit: kitId });
      return;
    }
    if (profile.coins < cost) return;
    persistProfile({
      ...profile,
      coins: profile.coins - cost,
      unlockedKits: [...profile.unlockedKits, kitId],
      equippedKit: kitId,
    });
  };

  // Current career match info
  const currentCareerStage = CAREER_TIERS[profile.careerTier] ?? CAREER_TIERS[0];
  const currentCareerItem =
    currentCareerStage.opponents[profile.careerMatchIndex] ?? currentCareerStage.opponents[0];
  const currentCareerOpponent =
    OPPONENT_TEAMS.find((t) => t.id === currentCareerItem.teamId) ?? OPPONENT_TEAMS[0];

  // Tournament round opponent
  const tourneyOpponents = [
    OPPONENT_TEAMS.find((t) => t.id === 'parabola-athletic') ?? OPPONENT_TEAMS[4],
    OPPONENT_TEAMS.find((t) => t.id === 'exponential-fc') ?? OPPONENT_TEAMS[10],
    OPPONENT_TEAMS.find((t) => t.id === 'legends-prime') ?? OPPONENT_TEAMS[15],
  ];
  const tourneyRoundLabels = ['Quarterfinal', 'Semifinal', 'Championship Final'];
  const currentTourneyOpponent =
    tourneyOpponents[Math.min(2, profile.tournamentState.round)] ?? OPPONENT_TEAMS[OPPONENT_TEAMS.length - 1];

  // Weekly League Standings sorted
  const weeklyStandings = useMemo(() => {
    const rows = WEEKLY_CLUBS.map((club) => {
      if (club.id === 'you') {
        const w = profile.weeklyLeague;
        return {
          id: 'you',
          name: profile.displayName || 'Your Squad',
          played: w.played,
          won: w.won,
          drawn: w.drawn,
          lost: w.lost,
          gd: w.gf - w.ga,
          pts: w.points,
          isYou: true,
        };
      }
      const played = Math.min(20, Math.max(profile.weeklyLeague.played, 1));
      const pRatio = played / 20;
      const pts = Math.round(club.basePts * pRatio);
      const won = Math.floor(pts / 3);
      const drawn = pts % 3;
      const lost = Math.max(0, played - won - drawn);
      const gd = won * 2 - lost;
      return {
        id: club.id,
        name: club.name,
        played,
        won,
        drawn,
        lost,
        gd,
        pts,
        isYou: false,
      };
    });
    return rows.sort((a, b) => b.pts - a.pts || b.gd - a.gd);
  }, [profile.weeklyLeague, profile.displayName]);

  const selectedOpponent =
    OPPONENT_TEAMS.find((t) => t.id === selectedOpponentId) ?? OPPONENT_TEAMS[0];

  const cleanupH2HSession = useCallback((notifyPeer = true) => {
    h2hUnsubRef.current?.();
    h2hUnsubRef.current = null;
    handleRoomSnapshotRef.current = null;
    const cur = h2hSessionRef.current;
    if (cur) {
      if (notifyPeer && cur.rtcClient.isOpen()) {
        cur.rtcClient.send({ type: 'leave' });
      }
      cur.rtcClient.close();
      finishH2HRoom(cur.roomCode);
    }
    setH2hSession(null);
    setH2hGate(null);
    h2hGateRef.current = null;
    setH2hResolvedRound(0);
    setH2hLocalGate(null);
    h2hLocalGateRef.current = null;
    setH2hPeerGate(null);
    setH2hRoundAcks(null);
    setH2hGateAcceptPending(false);
    setH2hGateError(null);
    setH2hSyncError(null);
    setH2hOpponentDisconnected(false);
    setH2hGuestLiveSync(false);
    remoteSnapshotRef.current = null;
    remoteSnapshotQueueRef.current = [];
    lastSnapshotSeqRef.current = 0;
    lastGuestInputSeqRef.current = 0;
    resolvedGateRoundRef.current = 0;
    gateCounterRef.current = 0;
    gatePushInFlightRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      h2hUnsubRef.current?.();
      h2hSessionRef.current?.rtcClient.close();
    };
  }, []);

  const applyServerGate = useCallback((nextGate: H2HGateState | null) => {
    if (!nextGate) return;
    const prev = h2hGateRef.current;
    if (prev && nextGate.roundId < prev.roundId) {
      return;
    }
    const monotonicGate: H2HGateState =
      prev && prev.roundId === nextGate.roundId
        ? {
            ...nextGate,
            hostDone: Boolean(prev.hostDone || nextGate.hostDone),
            hostCorrect: Boolean(prev.hostCorrect || nextGate.hostCorrect),
            hostAccepted: Boolean(prev.hostAccepted || nextGate.hostAccepted),
            guestDone: Boolean(prev.guestDone || nextGate.guestDone),
            guestCorrect: Boolean(prev.guestCorrect || nextGate.guestCorrect),
            guestAccepted: Boolean(prev.guestAccepted || nextGate.guestAccepted),
          }
        : nextGate;

    if (monotonicGate.mode !== 'none' && monotonicGate.roundId > 0) {
      setH2hSyncError(null);
    }
    if (monotonicGate.roundId > gateCounterRef.current) {
      gateCounterRef.current = monotonicGate.roundId;
    }
    if (!gatesEqual(prev, monotonicGate)) {
      if (prev?.roundId !== monotonicGate.roundId) {
        setH2hGateAcceptPending(false);
        setH2hGateError(null);
        setH2hRoundAcks(null);
      }
      h2hGateRef.current = monotonicGate;
      setH2hGate(monotonicGate);
    }
  }, []);

  const triggerH2HGateProblem = useCallback(
    (mode: 'warmup' | 'halftime' | 'powerplay') => {
      const cur = h2hSessionRef.current;
      if (!cur || cur.role !== 'host') return;
      const existingGate = h2hGateRef.current;
      if (
        existingGate &&
        existingGate.mode !== 'none' &&
        existingGate.roundId > resolvedGateRoundRef.current
      ) {
        return;
      }
      if (gatePushInFlightRef.current !== null) {
        return;
      }
      const baseRound = existingGate?.roundId ?? gateCounterRef.current;
      const nextRound = baseRound + 1;
      gateCounterRef.current = nextRound;
      gatePushInFlightRef.current = nextRound;
      const q = pickNextQuestion(cur.topicId, askedQuestionsRef.current);
      askedQuestionsRef.current.add(q.id);
      pushH2HGateRound(cur.roomCode, nextRound, mode, q.id)
        .then((pushed) => {
          setH2hSyncError(null);
          if (pushed) {
            applyServerGate(pushed);
            if (cur.rtcClient.isOpen()) {
              cur.rtcClient.send({ type: 'gate_state', gate: pushed });
            }
          }
        })
        .catch((err) => {
          console.error('Failed to push H2H gate:', err);
          gateCounterRef.current = baseRound;
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
            setH2hSyncError('Account session expired or room permission denied. Tap Quit and rejoin.');
          } else {
            setH2hSyncError('Retrying Kickoff OST Question sync...');
          }
        })
        .finally(() => {
          if (gatePushInFlightRef.current === nextRound) {
            gatePushInFlightRef.current = null;
          }
        });
    },
    [applyServerGate]
  );

  const handleH2HConnected = useCallback(
    ({
      role,
      room,
      rtcClient,
    }: {
      role: H2HRole;
      room: H2HRoomDoc;
      rtcClient: H2HLinkClient;
    }) => {
      setShowH2HLobby(false);
      setMatchOstStats({ correct: 0, incorrect: 0 });
      setInitialBoostSec(0);
      setMatchSummary(null);
      setH2hOpponentDisconnected(false);
      setH2hResolvedRound(0);
      setH2hLocalGate(null);
      h2hLocalGateRef.current = null;
      setH2hPeerGate(null);
      setH2hRoundAcks(null);
      setH2hGateAcceptPending(false);
      setH2hGateError(null);
      setH2hSyncError(null);
      setH2hGuestLiveSync(false);
      remoteSnapshotRef.current = null;
      remoteSnapshotQueueRef.current = [];
      lastSnapshotSeqRef.current = 0;
      lastGuestInputSeqRef.current = 0;
      resolvedGateRoundRef.current = 0;
      gateCounterRef.current = room.gate?.roundId ?? 0;
      gatePushInFlightRef.current = null;
      remoteP2InputRef.current = {
        moveX: 0,
        moveY: 0,
        sprint: false,
        passPressed: false,
        throughPressed: false,
        shootHeld: false,
        shootReleased: false,
        switchPressed: false,
        tacklePressed: false,
        skillPressed: false,
      };

      const hostKit = KITS.find((k) => k.id === room.hostKitId) ?? KITS[0];
      const guestKit = KITS.find((k) => k.id === room.guestKitId) ?? KITS[1] ?? KITS[0];
      const awayTeamDef: TeamDef = {
        id: 'h2h-away',
        name: room.guestName || 'Challenger',
        short: (room.guestName || 'AWAY').slice(0, 4).toUpperCase(),
        rating: 80,
        form: 0,
        primary: guestKit.primary,
        secondary: guestKit.secondary,
        accent: guestKit.accent,
        tierLabel: 'Head-to-Head',
      };

      const cfg: MatchConfig = {
        competitionMode: 'h2h',
        controlMode: 'online',
        topicId: room.topicId,
        opponent: awayTeamDef,
        halfDurationSec: room.halfDurationSec,
        isHome: role === 'host',
        h2hRole: role,
        h2hRoomCode: room.roomCode,
        h2hHomeName: room.hostName,
        h2hAwayName: room.guestName || 'Challenger',
        h2hHomeKit: hostKit,
      };

      const sessionObj = {
        role,
        roomCode: room.roomCode,
        hostName: room.hostName,
        guestName: room.guestName || 'Challenger',
        topicId: room.topicId,
        rtcClient,
      };
      setH2hSession(sessionObj);
      h2hSessionRef.current = sessionObj;
      const initialMergedGate = mergeRoomGate(room);
      setH2hGate(initialMergedGate);
      h2hGateRef.current = initialMergedGate;
      setActiveMatch(cfg);
      activeMatchRef.current = cfg;

      const attachLinkCallbacks = (client: H2HLinkClient) => {
        client.setCallbacks({
          onMessage: (msg) => {
            if (msg.type === 'input' && role === 'host') {
              const prev = remoteP2InputRef.current;
              const isNewest = msg.seq === undefined || msg.seq >= lastGuestInputSeqRef.current;
              if (msg.seq !== undefined && msg.seq > lastGuestInputSeqRef.current) {
                lastGuestInputSeqRef.current = msg.seq;
              }
              remoteP2InputRef.current = {
                moveX: isNewest ? msg.input.moveX : prev.moveX,
                moveY: isNewest ? msg.input.moveY : prev.moveY,
                sprint: isNewest ? msg.input.sprint : prev.sprint,
                shootHeld: isNewest ? msg.input.shootHeld : prev.shootHeld,
                passPressed: prev.passPressed || msg.input.passPressed,
                throughPressed: prev.throughPressed || msg.input.throughPressed,
                shootReleased: prev.shootReleased || msg.input.shootReleased,
                switchPressed: prev.switchPressed || msg.input.switchPressed,
                tacklePressed: prev.tacklePressed || msg.input.tacklePressed,
                skillPressed: prev.skillPressed || msg.input.skillPressed,
              };
            } else if (msg.type === 'snapshot' && role === 'guest') {
              if (msg.snapshot.seq > lastSnapshotSeqRef.current) {
                lastSnapshotSeqRef.current = msg.snapshot.seq;
                remoteSnapshotRef.current = msg.snapshot;
                remoteSnapshotQueueRef.current.push({
                  snapshot: msg.snapshot,
                  recvMs: performance.now(),
                });
                if (remoteSnapshotQueueRef.current.length > 24) {
                  remoteSnapshotQueueRef.current.shift();
                }
                if (
                  msg.snapshot.seq > 1 ||
                  msg.snapshot.stats.phase !== 'kickoff' ||
                  msg.snapshot.stats.clockSec > 0
                ) {
                  setH2hGuestLiveSync(true);
                }
              }
            } else if (msg.type === 'gate_state' && role === 'guest') {
              applyServerGate(msg.gate);
            } else if (msg.type === 'gate_ack' && msg.role !== role) {
              setH2hPeerGate((prev) => {
                if (prev && prev.roundId === msg.roundId && prev.role === msg.role) {
                  return {
                    roundId: msg.roundId,
                    role: msg.role,
                    done: prev.done || msg.done,
                    correct: prev.correct || msg.correct,
                    accepted: prev.accepted || msg.accepted,
                  };
                }
                return {
                  roundId: msg.roundId,
                  role: msg.role,
                  done: msg.done,
                  correct: msg.correct,
                  accepted: msg.accepted,
                };
              });
            } else if (msg.type === 'request_powerplay' && role === 'host') {
              if ((engineRef.current?.stats.ostPowerCharge ?? 0) >= 100) {
                triggerH2HGateProblem('powerplay');
              }
            } else if (msg.type === 'fulltime' && role === 'guest') {
              const st = msg.summary;
              const won = st.awayGoals > st.homeGoals;
              const draw = st.awayGoals === st.homeGoals;
              const ost = matchOstStatsRef.current;
              const coinsEarned =
                (won ? 90 : draw ? 50 : 30) + st.awayGoals * 15 + ost.correct * 20;
              const guestSummary: MatchSummary = {
                homeGoals: st.homeGoals,
                awayGoals: st.awayGoals,
                homeShots: st.homeShots,
                awayShots: st.awayShots,
                homePossessionPct: st.homePossessionPct,
                ostCorrect: ost.correct,
                ostIncorrect: ost.incorrect,
                coinsEarned,
                won,
                draw,
                h2hGuestPerspective: true,
                h2hOpponentName: room.hostName,
              };
              const curCfg = activeMatchRef.current;
              if (curCfg) applyMatchCompletion(guestSummary, curCfg);
            } else if (msg.type === 'leave') {
              if (!matchSummaryRef.current) {
                setH2hOpponentDisconnected(true);
              }
            }
          },
          onClose: () => {
            if (!matchSummaryRef.current && h2hSessionRef.current?.rtcClient === client) {
              setH2hOpponentDisconnected(true);
            }
          },
          onError: () => {
            if (!matchSummaryRef.current && h2hSessionRef.current?.rtcClient === client) {
              setH2hOpponentDisconnected(true);
            }
          },
        });
      };

      attachLinkCallbacks(rtcClient);

      const handleRoomSnapshot = (updated: H2HRoomDoc) => {
        let activeClient = h2hSessionRef.current?.rtcClient;
        if (updated.status === 'relay' && activeClient && !activeClient.isRelayMode()) {
          const oldClient = activeClient;
          const relay = new FirestoreRelayClient(room.roomCode, role);
          attachLinkCallbacks(relay);
          const baseSession = h2hSessionRef.current ?? sessionObj;
          const nextSession = { ...baseSession, rtcClient: relay };
          h2hSessionRef.current = nextSession;
          setH2hSession(nextSession);
          oldClient.close();
          activeClient = relay;
        }
        activeClient?.ingestRelayRoom?.(updated);

        if (updated.status === 'finished' && !matchSummaryRef.current) {
          setH2hOpponentDisconnected(true);
        }

        applyServerGate(mergeRoomGate(updated));
      };
      handleRoomSnapshotRef.current = handleRoomSnapshot;

      h2hUnsubRef.current?.();
      h2hUnsubRef.current = subscribeH2HRoom(
        room.roomCode,
        (updated) => {
          if (!updated) return;
          handleRoomSnapshot(updated);
        },
        (err) => {
          console.error('H2H room listener error:', err);
        }
      );

      // Host immediately issues Round 1 Kickoff Warmup OST problem so game waits until both finish & accept
      if (role === 'host') {
        triggerH2HGateProblem('warmup');
      }
    },
    [applyMatchCompletion, applyServerGate, triggerH2HGateProblem]
  );

  const mergedH2HGate = useMemo(() => {
    if (!h2hGate || h2hGate.mode === 'none') return h2hGate;
    const r = h2hGate.roundId;
    const loc = h2hLocalGate?.roundId === r ? h2hLocalGate : null;
    const peer = h2hPeerGate?.roundId === r ? h2hPeerGate : null;
    const subAcks = h2hRoundAcks?.roundId === r ? h2hRoundAcks : null;
    const isHost = h2hSession?.role === 'host';
    return {
      ...h2hGate,
      hostDone:
        h2hGate.hostDone ||
        Boolean(subAcks?.host?.done) ||
        (isHost ? Boolean(loc?.done) : Boolean(peer?.role === 'host' && peer.done)),
      hostCorrect:
        h2hGate.hostCorrect ||
        Boolean(subAcks?.host?.correct) ||
        (isHost ? Boolean(loc?.correct) : Boolean(peer?.role === 'host' && peer.correct)),
      hostAccepted:
        h2hGate.hostAccepted ||
        Boolean(subAcks?.host?.accepted) ||
        (isHost ? Boolean(loc?.accepted) : Boolean(peer?.role === 'host' && peer.accepted)),
      guestDone:
        h2hGate.guestDone ||
        Boolean(subAcks?.guest?.done) ||
        (!isHost ? Boolean(loc?.done) : Boolean(peer?.role === 'guest' && peer.done)),
      guestCorrect:
        h2hGate.guestCorrect ||
        Boolean(subAcks?.guest?.correct) ||
        (!isHost ? Boolean(loc?.correct) : Boolean(peer?.role === 'guest' && peer.correct)),
      guestAccepted:
        h2hGate.guestAccepted ||
        Boolean(subAcks?.guest?.accepted) ||
        (!isHost ? Boolean(loc?.accepted) : Boolean(peer?.role === 'guest' && peer.accepted)),
    };
  }, [h2hGate, h2hLocalGate, h2hPeerGate, h2hRoundAcks, h2hSession?.role]);

  useEffect(() => {
    if (
      !mergedH2HGate ||
      mergedH2HGate.mode === 'none' ||
      !mergedH2HGate.hostDone ||
      !mergedH2HGate.hostAccepted ||
      !mergedH2HGate.guestDone ||
      !mergedH2HGate.guestAccepted ||
      resolvedGateRoundRef.current >= mergedH2HGate.roundId
    ) {
      return;
    }

    resolvedGateRoundRef.current = mergedH2HGate.roundId;
    setH2hResolvedRound(mergedH2HGate.roundId);
    setH2hGateAcceptPending(false);
    setH2hGateError(null);

    if (mergedH2HGate.hostCorrect) {
      engineRef.current?.applyOstBoost(15, 'home');
    }
    if (mergedH2HGate.guestCorrect) {
      engineRef.current?.applyOstBoost(15, 'away');
    }
    if (mergedH2HGate.mode === 'halftime') {
      engineRef.current?.startSecondHalf();
    }
  }, [mergedH2HGate]);

  const activeH2HGate =
    h2hSession &&
    mergedH2HGate &&
    mergedH2HGate.mode !== 'none' &&
    mergedH2HGate.roundId > h2hResolvedRound
      ? mergedH2HGate
      : null;

  const activeH2HQuestion = useMemo(() => {
    if (!activeH2HGate?.questionId) return null;
    return OST_QUESTIONS.find((q) => q.id === activeH2HGate.questionId) ?? OST_QUESTIONS[0];
  }, [activeH2HGate]);

  const waitingForInitialH2HGate = Boolean(
    h2hSession && (!mergedH2HGate || mergedH2HGate.roundId === 0 || mergedH2HGate.mode === 'none')
  );

  // Subscribe to isolated /h2h_rooms/{code}/acks/{roundId}_{role} documents while gate is open
  const activeGateRoundId = activeH2HGate?.roundId ?? 0;
  useEffect(() => {
    if (!h2hSession || activeGateRoundId < 1 || h2hOpponentDisconnected || matchSummary) {
      return;
    }

    return subscribeH2HRoundAcks(
      h2hSession.roomCode,
      activeGateRoundId,
      (ackRole, ackDoc) => {
        if (ackDoc.roundId !== activeGateRoundId) return;
        setH2hRoundAcks((prev) => {
          const base =
            prev && prev.roundId === activeGateRoundId
              ? prev
              : { roundId: activeGateRoundId, host: null, guest: null };
          return {
            ...base,
            [ackRole]: ackDoc,
          };
        });
      },
      (err) => {
        console.error('H2H round ack listener error:', err);
      }
    );
  }, [h2hSession, activeGateRoundId, h2hOpponentDisconnected, matchSummary]);

  // Safety poll & WebSocket gate_ack heartbeat while an H2H OST gate is open or guest is syncing live pitch
  const hasActiveH2HGate = Boolean(activeH2HGate);
  const waitingForGuestLiveSync = Boolean(
    h2hSession?.role === 'guest' &&
      !hasActiveH2HGate &&
      !waitingForInitialH2HGate &&
      !h2hGuestLiveSync
  );

  useEffect(() => {
    if (
      !h2hSession ||
      (!hasActiveH2HGate && !waitingForInitialH2HGate && !waitingForGuestLiveSync) ||
      h2hOpponentDisconnected ||
      matchSummary
    ) {
      return;
    }

    let cancelled = false;
    const pollRoom = async () => {
      if (cancelled) return;
      try {
        const curSession = h2hSessionRef.current;
        const localAck = h2hLocalGateRef.current;
        if (
          curSession &&
          curSession.rtcClient.isOpen() &&
          localAck &&
          activeGateRoundId >= 1 &&
          localAck.roundId === activeGateRoundId &&
          localAck.done
        ) {
          curSession.rtcClient.send({
            type: 'gate_ack',
            roundId: activeGateRoundId,
            role: curSession.role,
            done: localAck.done,
            correct: localAck.correct,
            accepted: localAck.accepted,
          });
        }

        const fresh = await getH2HRoomFromServer(h2hSession.roomCode);
        if (!fresh || cancelled) return;
        handleRoomSnapshotRef.current?.(fresh);
        if (
          h2hSession.role === 'host' &&
          (fresh.gate.roundId === 0 || fresh.gate.mode === 'none') &&
          gatePushInFlightRef.current === null
        ) {
          triggerH2HGateProblem('warmup');
        }
        const openRoundId = activeGateRoundId || (fresh.gate.mode !== 'none' ? fresh.gate.roundId : 0);
        if (openRoundId >= 1) {
          const serverAcks = await getH2HRoundAcksFromServer(h2hSession.roomCode, openRoundId);
          if (!cancelled && (serverAcks.host || serverAcks.guest)) {
            setH2hRoundAcks((prev) => {
              const base =
                prev && prev.roundId === openRoundId
                  ? prev
                  : { roundId: openRoundId, host: null, guest: null };
              return {
                roundId: openRoundId,
                host: serverAcks.host ?? base.host,
                guest: serverAcks.guest ?? base.guest,
              };
            });
          }
        }
        if (
          waitingForGuestLiveSync &&
          h2hSession.role === 'guest' &&
          !cancelled &&
          h2hSessionRef.current?.rtcClient.isRelayMode()
        ) {
          const hostRelayDoc = await getHostRelayFromServer(h2hSession.roomCode);
          if (hostRelayDoc && !cancelled) {
            h2hSessionRef.current?.rtcClient.ingestRelayPacket?.('host', hostRelayDoc);
          }
        }
      } catch {
        // Ignore transient poll errors; next interval retries
      }
    };

    const initialTimer = window.setTimeout(() => {
      void pollRoom();
    }, 450);
    const pollId = window.setInterval(() => {
      void pollRoom();
    }, 1200);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(pollId);
    };
  }, [
    h2hSession,
    hasActiveH2HGate,
    activeGateRoundId,
    waitingForInitialH2HGate,
    waitingForGuestLiveSync,
    h2hOpponentDisconnected,
    matchSummary,
    triggerH2HGateProblem,
  ]);

  // Live transport watchdog: ensure Firestore relay status is unlocked if low-latency link isn't delivering
  useEffect(() => {
    if (
      !h2hSession ||
      activeH2HGate ||
      waitingForInitialH2HGate ||
      h2hOpponentDisconnected ||
      matchSummary
    ) {
      return;
    }

    const startSnapSeq = lastSnapshotSeqRef.current;
    const startGuestSeq = lastGuestInputSeqRef.current;
    const delayMs = h2hSession.role === 'guest' ? 1400 : 1800;

    const timer = window.setTimeout(() => {
      const cur = h2hSessionRef.current;
      if (!cur) return;
      const lowLatency = cur.rtcClient.isLowLatency ? cur.rtcClient.isLowLatency() : false;
      const stalled =
        cur.role === 'guest'
          ? lastSnapshotSeqRef.current <= startSnapSeq
          : lastGuestInputSeqRef.current <= startGuestSeq;
      if (!cur.rtcClient.isRelayMode() || (!lowLatency && stalled)) {
        void enableH2HRelay(cur.roomCode);
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    h2hSession,
    activeH2HGate,
    waitingForInitialH2HGate,
    h2hOpponentDisconnected,
    matchSummary,
  ]);

  const fullscreenMatchActive = Boolean(isFullscreen && activeMatch);

  return (
    <div
      className={`min-h-screen bg-[#0d1530] text-slate-50 flex flex-col ${
        isFullscreen ? 'fixed inset-0 z-40 h-dvh overflow-y-auto' : ''
      }`}
    >
      {/* Strict 3-Zone Top Bar (hidden during fullscreen match for maximum pitch view) */}
      {!fullscreenMatchActive && (
        <header className="border-b border-indigo-700/70 bg-[#0a1128]/95 backdrop-blur-sm sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
            {/* Zone 1: Single text element wordmark */}
            <button
              type="button"
              onClick={() => {
                cleanupH2HSession(true);
                setActiveMatch(null);
                setShootoutConfig(null);
                setActiveTab('play');
              }}
              className="font-menu text-xl font-black tracking-tight text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0 transition-colors"
            >
              FIFA LEGENDS
            </button>

            {/* Zone 2: Clean single-line nav links */}
            <nav className="font-menu hidden md:flex items-center gap-6 text-sm font-bold">
              {(
                [
                  ['play', 'Play'],
                  ['career', 'Career'],
                  ['league', 'Cups & League'],
                  ['drill', 'OST Review'],
                  ['leaderboard', 'Leaderboard'],
                ] as [NavTab, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    cleanupH2HSession(true);
                    setActiveMatch(null);
                    setShootoutConfig(null);
                    setActiveTab(id);
                  }}
                  className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                    activeTab === id
                      ? 'text-amber-300 border-b-2 border-amber-400 font-bold'
                      : 'text-indigo-200 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Zone 3: Fullscreen & Account */}
            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={toggleFullscreen}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Mode (Chrome & Mobile)'}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                className="font-menu inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg bg-indigo-800/45 hover:bg-indigo-700/70 border border-indigo-500/50 text-xs font-bold text-cyan-200 whitespace-nowrap shrink-0 transition-colors"
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
              </button>
              {authUid ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="font-menu inline-flex items-center gap-2 px-3 sm:px-4 py-2 rounded-lg bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-xs font-bold text-white whitespace-nowrap shrink-0 transition-colors"
                >
                  <span className="max-w-[100px] sm:max-w-[120px] truncate">{profile.displayName}</span>
                  <LogOut className="w-3.5 h-3.5 text-indigo-300" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={!authReady}
                  className="font-menu inline-flex items-center gap-2 px-3 sm:px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-indigo-950 text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign in with Google</span>
                  <span className="sm:hidden">Sign in</span>
                </button>
              )}
            </div>
          </div>

          {/* Mobile Nav Row */}
          <div className="font-menu md:hidden flex items-center gap-4 px-4 pb-2.5 overflow-x-auto text-xs font-bold border-t border-indigo-800/80 pt-2">
            {(
              [
                ['play', 'Play'],
                ['career', 'Career'],
                ['league', 'Cups & League'],
                ['drill', 'OST Review'],
                ['leaderboard', 'Leaderboard'],
              ] as [NavTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  cleanupH2HSession(true);
                  setActiveMatch(null);
                  setShootoutConfig(null);
                  setActiveTab(id);
                }}
                className={`whitespace-nowrap shrink-0 ${
                  activeTab === id ? 'text-amber-300 font-bold' : 'text-indigo-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </header>
      )}

      {/* Main Content */}
      <main
        className={
          fullscreenMatchActive
            ? 'flex-1 w-full max-w-none h-dvh px-2 sm:px-4 py-1.5 sm:py-2 flex flex-col justify-center overflow-hidden'
            : 'flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8'
        }
      >
        {authError && (
          <div className="mb-5 rounded-xl bg-amber-950/50 border border-amber-700/60 px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between">
            <span>{authError}</span>
            <button type="button" onClick={() => setAuthError(null)} className="underline ml-3">
              Dismiss
            </button>
          </div>
        )}

        {/* Active Live Match */}
        {activeMatch ? (
          <PitchCanvas
            config={activeMatch}
            homeKit={activeMatch.h2hHomeKit ?? equippedKit}
            upgrades={profile.squadUpgrades}
            initialBoostSec={initialBoostSec}
            paused={Boolean(ostModal || matchSummary || activeH2HGate || waitingForInitialH2HGate)}
            engineRefOut={engineRef}
            ostSessionStats={matchOstStats}
            h2hRole={h2hSession?.role}
            rtcClient={h2hSession?.rtcClient}
            remoteP2InputRef={remoteP2InputRef}
            remoteSnapshotRef={remoteSnapshotRef}
            remoteSnapshotQueueRef={remoteSnapshotQueueRef}
            h2hOpponentDisconnected={h2hOpponentDisconnected}
            h2hSyncMessage={
              waitingForInitialH2HGate
                ? h2hSyncError || 'Preparing Kickoff OST Question...'
                : h2hSession?.role === 'guest' &&
                  !activeH2HGate &&
                  !waitingForInitialH2HGate &&
                  !h2hGuestLiveSync
                ? 'Syncing live pitch with host...'
                : null
            }
            isFullscreen={isFullscreen}
            onToggleFullscreen={toggleFullscreen}
            onTriggerOstPowerPlay={() => {
              if (h2hSession) {
                if (h2hSession.role === 'host') {
                  triggerH2HGateProblem('powerplay');
                } else {
                  h2hSession.rtcClient.send({ type: 'request_powerplay' });
                }
                return;
              }
              const q = pickNextQuestion(activeMatch.topicId, askedQuestionsRef.current);
              askedQuestionsRef.current.add(q.id);
              setOstModal({ mode: 'powerplay', question: q });
            }}
            onHalftime={() => {
              if (h2hSession) {
                if (h2hSession.role === 'host') {
                  triggerH2HGateProblem('halftime');
                }
                return;
              }
              const q = pickNextQuestion(activeMatch.topicId, askedQuestionsRef.current);
              askedQuestionsRef.current.add(q.id);
              setOstModal({ mode: 'halftime', question: q });
            }}
            onFulltime={(summary) => {
              applyMatchCompletion(summary, activeMatch);
            }}
            onExitMatch={() => {
              cleanupH2HSession(true);
              setActiveMatch(null);
              setOstModal(null);
            }}
          />
        ) : shootoutConfig ? (
          <PenaltyShootout
            topicId={shootoutConfig.topicId}
            homeKit={equippedKit}
            opponent={shootoutConfig.opponent}
            onRecordAnswer={recordOstAnswer}
            onCancel={() => setShootoutConfig(null)}
            onComplete={(summary) => {
              const cfg: MatchConfig = {
                competitionMode: 'shootout',
                controlMode: 'solo',
                topicId: shootoutConfig.topicId,
                opponent: shootoutConfig.opponent,
                halfDurationSec: 45,
                isHome: true,
              };
              setShootoutConfig(null);
              applyMatchCompletion(summary, cfg);
            }}
          />
        ) : (
          <>
            {/* Compact Player Progress Strip (unboxed clean metadata) */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-6 mb-6 border-b border-indigo-800/80">
              <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm text-indigo-200">
                <span className="font-menu font-bold text-white">{profile.displayName}</span>
                <span aria-hidden="true">·</span>
                <span>Squad OVR <strong className="font-mono text-cyan-400">{squadOverall}</strong></span>
                <span aria-hidden="true">·</span>
                <span>Division <strong className="text-amber-300">{profile.weeklyLeague.division}</strong></span>
                <span aria-hidden="true">·</span>
                <span>{authUid ? 'Synced to Cloud' : 'Guest Mode (Sign in to sync & rank)'}</span>
              </div>
              <div className="flex flex-wrap items-center gap-5 font-mono tabular-nums text-xs sm:text-sm">
                <span className="text-emerald-400 font-semibold">{profile.correctCount} Correct</span>
                <span className="text-rose-400 font-semibold">{profile.incorrectCount} Incorrect</span>
                <span className="text-indigo-100">{overallAccuracy}% Accuracy</span>
                <span className="inline-flex items-center gap-1 text-amber-300 font-bold">
                  <Coins className="w-4 h-4" />
                  {profile.coins}
                </span>
              </div>
            </div>

            {/* TAB 1: PLAY HUB */}
            {activeTab === 'play' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                {/* Left Column: Selectable OST Topic + Controls */}
                <div className="lg:col-span-7 bg-[#14204a] border border-indigo-700/80 rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-5 shadow-xl">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h1 className="font-menu text-2xl sm:text-3xl font-black text-white">
                        Select OST Playbook Topic
                      </h1>
                      <span className="text-xs font-mono text-cyan-300">
                        {getQuestionsForTopic(selectedTopic).length} Questions Ready
                      </span>
                    </div>
                    <p className="text-sm text-indigo-200/85 mb-4">
                      Choose which Algebra 1 OST Playbook topic drives your kickoff boosts, halftime team talks, and power plays.
                    </p>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {OST_TOPICS.map((topic) => {
                        const active = selectedTopic === topic.id;
                        return (
                          <button
                            key={topic.id}
                            type="button"
                            onClick={() => setSelectedTopic(topic.id)}
                            className={`text-left p-2.5 rounded-xl border transition-all ${
                              active
                                ? 'bg-cyan-500/20 border-cyan-400 text-white shadow-sm shadow-cyan-500/20'
                                : 'bg-[#0b1332]/85 border-indigo-800/80 text-indigo-100 hover:border-indigo-500'
                            }`}
                          >
                            <div className="font-menu text-xs font-bold leading-snug break-words">{topic.shortTitle}</div>
                            <div className="text-[11px] text-indigo-300/80 font-mono tabular-nums mt-0.5">
                              {topic.id === 'all'
                                ? `${OST_QUESTIONS.length} Questions`
                                : `${getQuestionsForTopic(topic.id).length} Questions`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Match Settings Row */}
                  <div className="pt-4 border-t border-indigo-800/80 grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="font-menu text-xs font-bold text-indigo-200 mb-2 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-cyan-400" />
                        Player Mode (Keyboard / Gamepad / Touch)
                      </div>
                      <div className="flex bg-[#0b1332] p-1 rounded-xl border border-indigo-800 gap-1">
                        {(
                          [
                            ['solo', 'Solo'],
                            ['coop', '2P Co-op'],
                            ['versus', '2P Versus'],
                          ] as [MatchControlMode, string][]
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setControlMode(mode)}
                            className={`font-menu flex-1 py-1.5 px-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                              controlMode === mode
                                ? 'bg-cyan-400 text-indigo-950'
                                : 'text-indigo-200 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="font-menu text-xs font-bold text-indigo-200 mb-2">Half Length</div>
                      <div className="flex bg-[#0b1332] p-1 rounded-xl border border-indigo-800 gap-1">
                        {[45, 60, 90].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => setHalfDurationSec(sec)}
                            className={`font-menu flex-1 py-1.5 px-2 rounded-lg text-xs font-bold transition-colors ${
                              halfDurationSec === sec
                                ? 'bg-amber-400 text-indigo-950'
                                : 'text-indigo-200 hover:text-white'
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Opponent & Launch */}
                <div className="lg:col-span-5 bg-[#14204a] border border-indigo-700/80 rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-5 shadow-xl">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="font-menu text-xl font-bold text-white">Matchup & Kickoff</h2>
                      <span className="font-menu text-xs text-cyan-300">5v5 Arcade Pitch</span>
                    </div>

                    <div className="space-y-2 max-h-[250px] overflow-y-auto pr-1">
                      {OPPONENT_TEAMS.map((team) => {
                        const selected = team.id === selectedOpponentId;
                        return (
                          <button
                            key={team.id}
                            type="button"
                            onClick={() => setSelectedOpponentId(team.id)}
                            className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border transition-all ${
                              selected
                                ? 'bg-cyan-500/20 border-cyan-400 text-white'
                                : 'bg-[#0b1332]/85 border-indigo-800/80 text-indigo-100 hover:border-indigo-500'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <span
                                className="w-4 h-4 rounded-sm shrink-0 border border-white/25"
                                style={{ backgroundColor: team.primary }}
                              />
                              <div className="text-left">
                                <div className="font-menu text-sm font-bold">{team.name}</div>
                                <div className="text-[11px] text-indigo-300/80">{team.tierLabel}</div>
                              </div>
                            </div>
                            <span className="font-mono tabular-nums text-xs font-bold text-amber-300">
                              OVR {team.rating}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Primary & Secondary Launch Actions */}
                  <div className="space-y-2.5 pt-3 border-t border-indigo-800/80">
                    <button
                      type="button"
                      onClick={() =>
                        launchMatchWithWarmup({
                          competitionMode: 'quick',
                          controlMode,
                          topicId: selectedTopic,
                          opponent: selectedOpponent,
                          halfDurationSec,
                          isHome: true,
                        })
                      }
                      className="font-menu w-full py-3.5 px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-base flex items-center justify-center gap-2 transition-colors shadow-lg shadow-amber-400/20"
                    >
                      <Play className="w-5 h-5 fill-current" />
                      Kick Off vs {selectedOpponent.short}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowH2HLobby(true)}
                      className="font-menu w-full py-2.5 px-4 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/70 text-cyan-200 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                    >
                      <Radio className="w-4 h-4 text-cyan-300" />
                      Head-to-Head vs Classmate (2 Devices)
                    </button>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setShootoutConfig({
                            topicId: selectedTopic,
                            opponent: selectedOpponent,
                          })
                        }
                        className="font-menu py-2.5 px-3 rounded-xl bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Target className="w-4 h-4 text-amber-300" />
                        OST Penalty Shootout
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          startQuickSimDuel({
                            competitionMode: 'quick',
                            controlMode: 'solo',
                            topicId: selectedTopic,
                            opponent: selectedOpponent,
                            halfDurationSec,
                            isHome: true,
                          })
                        }
                        className="font-menu py-2.5 px-3 rounded-xl bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <FastForward className="w-4 h-4 text-cyan-300" />
                        Simulate (OST Duel)
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: CAREER MODE */}
            {activeTab === 'career' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Next Career Match Card */}
                  <div className="lg:col-span-7 bg-[#14204a] border border-indigo-700/80 rounded-2xl p-6 space-y-5 shadow-xl">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-menu text-xs font-bold text-cyan-300">
                          {currentCareerStage.tierName}
                        </div>
                        <h2 className="font-menu text-2xl font-extrabold text-white mt-0.5">
                          Next Fixture: vs {currentCareerOpponent.name}
                        </h2>
                      </div>
                      <span className="font-mono text-sm font-bold text-amber-300">
                        OVR {currentCareerOpponent.rating}
                      </span>
                    </div>

                    <div className="bg-[#0b1332]/85 border border-indigo-800/80 rounded-xl p-4 text-sm text-indigo-100">
                      <div className="text-xs text-indigo-300 mb-1">Match Challenge & Reward</div>
                      <div className="font-medium text-white">{currentCareerItem.challengeText}</div>
                      <div className="text-xs font-mono text-amber-300 mt-2">
                        Win Bonus: +{currentCareerItem.rewardCoins} Coins
                        {currentCareerItem.rewardKitId && ' · Unlocks New Kit'}
                        {currentCareerItem.rewardTrophyId && ' · Unlocks Tier Trophy'}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          launchMatchWithWarmup({
                            competitionMode: 'career',
                            controlMode,
                            topicId: selectedTopic,
                            opponent: currentCareerOpponent,
                            halfDurationSec,
                            isHome: true,
                            challengeText: currentCareerItem.challengeText,
                            rewardCoins: currentCareerItem.rewardCoins,
                            rewardKitId: currentCareerItem.rewardKitId,
                            rewardTrophyId: currentCareerItem.rewardTrophyId,
                          })
                        }
                        className="font-menu inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        Play Career Match
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          startQuickSimDuel({
                            competitionMode: 'career',
                            controlMode: 'solo',
                            topicId: selectedTopic,
                            opponent: currentCareerOpponent,
                            halfDurationSec,
                            isHome: true,
                            challengeText: currentCareerItem.challengeText,
                            rewardCoins: currentCareerItem.rewardCoins,
                            rewardKitId: currentCareerItem.rewardKitId,
                            rewardTrophyId: currentCareerItem.rewardTrophyId,
                          })
                        }
                        className="font-menu inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-white font-bold text-sm transition-colors"
                      >
                        <FastForward className="w-4 h-4 text-cyan-300" />
                        Simulate Match (OST Duel)
                      </button>
                    </div>

                    {/* Tier Roadmap */}
                    <div className="pt-4 border-t border-indigo-800/80 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {CAREER_TIERS.map((st) => {
                        const unlocked = profile.careerTier >= st.tier;
                        const current = profile.careerTier === st.tier;
                        return (
                          <div
                            key={st.tier}
                            className={`p-3 rounded-xl border text-xs ${
                              current
                                ? 'bg-cyan-500/20 border-cyan-400 text-white'
                                : unlocked
                                ? 'bg-[#0b1332]/85 border-indigo-700 text-indigo-200'
                                : 'bg-[#0b1332]/40 border-indigo-900/70 text-indigo-400/70'
                            }`}
                          >
                            <div className="font-menu font-bold">Tier {st.tier + 1}</div>
                            <div className="leading-snug break-words mt-0.5">{st.tierName.split(': ')[1]}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Squad Upgrades */}
                  <div className="lg:col-span-5 bg-[#14204a] border border-indigo-700/80 rounded-2xl p-6 space-y-4 shadow-xl">
                    <div className="flex items-center justify-between">
                      <h3 className="font-menu text-xl font-bold text-white">Squad Upgrades</h3>
                      <span className="font-mono text-sm font-bold text-amber-300">
                        {profile.coins} Coins
                      </span>
                    </div>

                    <div className="space-y-3">
                      {(['pace', 'shooting', 'passing', 'defense'] as const).map((stat) => {
                        const lvl = profile.squadUpgrades[stat];
                        const cost = (lvl + 1) * 45;
                        const maxed = lvl >= 10;
                        return (
                          <div
                            key={stat}
                            className="flex items-center justify-between gap-3 bg-[#0b1332]/85 border border-indigo-800/80 rounded-xl px-4 py-3"
                          >
                            <div>
                              <div className="font-menu capitalize font-bold text-sm text-white">{stat}</div>
                              <div className="font-mono text-xs text-cyan-300">Level {lvl} / 10</div>
                            </div>
                            <button
                              type="button"
                              disabled={maxed || profile.coins < cost}
                              onClick={() => handleUpgradeStat(stat)}
                              className={`font-menu px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                                maxed
                                  ? 'bg-indigo-900 text-indigo-400'
                                  : profile.coins >= cost
                                  ? 'bg-amber-400 hover:bg-amber-300 text-indigo-950'
                                  : 'bg-indigo-900/80 text-indigo-400 cursor-not-allowed'
                              }`}
                            >
                              {maxed ? 'MAX' : `Upgrade (${cost})`}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Kit Locker & Trophy Cabinet */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-[#14204a] border border-indigo-700/80 rounded-2xl p-6 shadow-xl">
                    <h3 className="font-menu text-xl font-bold text-white mb-4">Kit Locker</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {KITS.map((kit) => {
                        const owned = profile.unlockedKits.includes(kit.id);
                        const equipped = profile.equippedKit === kit.id;
                        return (
                          <button
                            key={kit.id}
                            type="button"
                            onClick={() => handleBuyOrEquipKit(kit.id, kit.unlockCost)}
                            className={`p-3 rounded-xl border text-left transition-all ${
                              equipped
                                ? 'bg-cyan-500/20 border-cyan-400'
                                : 'bg-[#0b1332]/85 border-indigo-800/80 hover:border-indigo-500'
                            }`}
                          >
                            <div className="flex items-center gap-2 mb-2">
                              <span
                                className="w-5 h-5 rounded-md border border-white/25"
                                style={{ backgroundColor: kit.primary }}
                              />
                              <span
                                className="w-3 h-5 rounded-sm border border-white/15"
                                style={{ backgroundColor: kit.secondary }}
                              />
                            </div>
                            <div className="font-menu text-xs font-bold text-white">{kit.name}</div>
                            <div className="text-[11px] font-mono text-indigo-300 mt-0.5">
                              {equipped ? 'Equipped' : owned ? 'Equip' : `${kit.unlockCost} Coins`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-[#14204a] border border-indigo-700/80 rounded-2xl p-6 shadow-xl">
                    <h3 className="font-menu text-xl font-bold text-white mb-4">
                      Trophy Cabinet ({profile.trophies.length}/{TROPHIES.length})
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {TROPHIES.map((t) => {
                        const earned = profile.trophies.includes(t.id);
                        return (
                          <div
                            key={t.id}
                            className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                              earned
                                ? 'bg-amber-500/15 border-amber-400/70 text-white'
                                : 'bg-[#0b1332]/60 border-indigo-900/70 text-indigo-400/70'
                            }`}
                          >
                            <Trophy
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                earned ? 'text-amber-300' : 'text-indigo-600'
                              }`}
                            />
                            <div>
                              <div className="font-menu text-xs font-bold">{t.name}</div>
                              <div className="text-[11px] opacity-85">{t.description}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: CUPS & WEEKLY LEAGUE */}
            {activeTab === 'league' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* FIFA LEGENDS Knockout Cup */}
                <div className="lg:col-span-5 bg-[#14204a] border border-indigo-700/80 rounded-2xl p-6 space-y-5 shadow-xl">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-menu text-xs font-bold text-amber-300">8-Team Knockout Bracket</div>
                      <h2 className="font-menu text-2xl font-extrabold text-white">
                        FIFA LEGENDS Cup
                      </h2>
                    </div>
                    <Trophy className="w-7 h-7 text-amber-300" />
                  </div>

                  <div className="space-y-2.5">
                    {tourneyRoundLabels.map((label, idx) => {
                      const active = profile.tournamentState.round === idx;
                      const done = profile.tournamentState.round > idx;
                      const opp = tourneyOpponents[idx];
                      return (
                        <div
                          key={label}
                          className={`p-3.5 rounded-xl border flex items-center justify-between ${
                            active
                              ? 'bg-cyan-500/20 border-cyan-400 text-white'
                              : done
                              ? 'bg-[#0b1332]/85 border-indigo-700 text-cyan-300'
                              : 'bg-[#0b1332]/55 border-indigo-800/80 text-indigo-300'
                          }`}
                        >
                          <div>
                            <div className="font-menu text-xs font-bold">{label}</div>
                            <div className="text-sm font-semibold">vs {opp.name}</div>
                          </div>
                          <span className="font-mono text-xs font-bold">
                            {done ? 'ADVANCED' : `OVR ${opp.rating}`}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="text-xs text-indigo-300 font-mono">
                    Cup Championships Won: <strong className="text-amber-300">{profile.tournamentState.wins}</strong>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        launchMatchWithWarmup({
                          competitionMode: 'tournament',
                          controlMode,
                          topicId: selectedTopic,
                          opponent: currentTourneyOpponent,
                          halfDurationSec,
                          isHome: true,
                          rewardCoins: 120,
                        })
                      }
                      className="font-menu py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Play {tourneyRoundLabels[profile.tournamentState.round]}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        startQuickSimDuel({
                          competitionMode: 'tournament',
                          controlMode: 'solo',
                          topicId: selectedTopic,
                          opponent: currentTourneyOpponent,
                          halfDurationSec,
                          isHome: true,
                          rewardCoins: 120,
                        })
                      }
                      className="font-menu py-3 px-4 rounded-xl bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <FastForward className="w-4 h-4 text-cyan-300" />
                      Simulate Cup Tie
                    </button>
                  </div>
                </div>

                {/* Weekly Ranked League (20-Match Season Block) */}
                <div className="lg:col-span-7 bg-[#14204a] border border-indigo-700/80 rounded-2xl p-6 space-y-5 shadow-xl">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="font-menu text-xs font-bold text-cyan-300">
                        20-Match Season Block · Division: {profile.weeklyLeague.division}
                      </div>
                      <h2 className="font-menu text-2xl font-extrabold text-white">
                        Weekly Ranked League
                      </h2>
                    </div>
                    <div className="font-mono tabular-nums text-xs text-indigo-200">
                      Match {profile.weeklyLeague.played} / 20 · {profile.weeklyLeague.points} pts
                    </div>
                  </div>

                  {/* Standings Table */}
                  <div className="overflow-x-auto border border-indigo-800 rounded-xl">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#0b1332]/90 border-b border-indigo-800 text-indigo-300 font-menu">
                          <th className="py-2.5 px-3">Pos</th>
                          <th className="py-2.5 px-3">Club</th>
                          <th className="py-2.5 px-3 text-right">P</th>
                          <th className="py-2.5 px-3 text-right">W</th>
                          <th className="py-2.5 px-3 text-right">D</th>
                          <th className="py-2.5 px-3 text-right">L</th>
                          <th className="py-2.5 px-3 text-right">GD</th>
                          <th className="py-2.5 px-3 text-right">Pts</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-indigo-800/70 font-mono tabular-nums">
                        {weeklyStandings.map((row, idx) => (
                          <tr key={row.id} className={row.isYou ? 'bg-cyan-500/15 text-white' : 'text-indigo-200'}>
                            <td className="py-2.5 px-3 font-bold">{idx + 1}</td>
                            <td className="py-2.5 px-3 font-sans font-semibold">{row.name}</td>
                            <td className="py-2.5 px-3 text-right">{row.played}</td>
                            <td className="py-2.5 px-3 text-right">{row.won}</td>
                            <td className="py-2.5 px-3 text-right">{row.drawn}</td>
                            <td className="py-2.5 px-3 text-right">{row.lost}</td>
                            <td className="py-2.5 px-3 text-right">{row.gd >= 0 ? `+${row.gd}` : row.gd}</td>
                            <td className="py-2.5 px-3 text-right font-bold text-amber-300">{row.pts}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-indigo-300">
                      Star Tier at 22 pts · Legends Tier at 40 pts
                    </div>
                    {profile.weeklyLeague.played < 20 ? (
                      <div className="flex gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            const opp = OPPONENT_TEAMS[profile.weeklyLeague.played % OPPONENT_TEAMS.length];
                            launchMatchWithWarmup({
                              competitionMode: 'weekly',
                              controlMode,
                              topicId: selectedTopic,
                              opponent: opp,
                              halfDurationSec,
                              isHome: profile.weeklyLeague.played % 2 === 0,
                            });
                          }}
                          className="font-menu px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-xs flex items-center gap-1.5 transition-colors"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Play League Match
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const opp = OPPONENT_TEAMS[profile.weeklyLeague.played % OPPONENT_TEAMS.length];
                            startQuickSimDuel({
                              competitionMode: 'weekly',
                              controlMode: 'solo',
                              topicId: selectedTopic,
                              opponent: opp,
                              halfDurationSec,
                              isHome: profile.weeklyLeague.played % 2 === 0,
                            });
                          }}
                          className="font-menu px-4 py-2.5 rounded-xl bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-white font-bold text-xs flex items-center gap-1.5 transition-colors"
                        >
                          <FastForward className="w-3.5 h-3.5 text-cyan-300" />
                          Simulate Match
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          persistProfile({
                            ...profile,
                            weeklyLeague: {
                              division: 'Rising',
                              played: 0,
                              won: 0,
                              drawn: 0,
                              lost: 0,
                              gf: 0,
                              ga: 0,
                              points: 0,
                            },
                          })
                        }
                        className="font-menu px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-xs"
                      >
                        Start New 20-Match Block
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: OST REVIEW DRILL */}
            {activeTab === 'drill' && (
              <OstDrillView
                selectedTopic={selectedTopic}
                onSelectTopic={setSelectedTopic}
                topicStats={profile.topicStats}
                onRecordAnswer={recordOstAnswer}
              />
            )}

            {/* TAB 5: LEADERBOARD */}
            {activeTab === 'leaderboard' && (
              <LeaderboardView
                entries={leaderboard}
                loading={lbLoading}
                currentUid={authUid}
                profile={profile}
                onSignIn={handleSignIn}
              />
            )}
          </>
        )}
      </main>

      {/* Synchronized 2-Device H2H OST Problem & Acceptance Barrier Modal */}
      {h2hSession &&
        activeH2HGate &&
        activeH2HQuestion &&
        !matchSummary &&
        !h2hOpponentDisconnected && (
          <H2HOstModal
            question={activeH2HQuestion}
            gate={activeH2HGate}
            role={h2hSession.role}
            myName={h2hSession.role === 'host' ? h2hSession.hostName : h2hSession.guestName}
            opponentName={h2hSession.role === 'host' ? h2hSession.guestName : h2hSession.hostName}
            acceptPending={h2hGateAcceptPending}
            syncError={h2hGateError}
            onLeaveMatch={() => {
              cleanupH2HSession(true);
              setActiveMatch(null);
              setOstModal(null);
            }}
            onSubmitAnswer={async (correct) => {
              const roundId = activeH2HGate.roundId;
              if (correct) soundEngine.correct();
              else soundEngine.wrong();
              recordOstAnswer(activeH2HQuestion.topic, correct);
              setMatchOstStats((prev) => ({
                correct: prev.correct + (correct ? 1 : 0),
                incorrect: prev.incorrect + (correct ? 0 : 1),
              }));
              setH2hGateError(null);
              const alreadyAccepted = Boolean(
                h2hLocalGateRef.current?.roundId === roundId && h2hLocalGateRef.current.accepted
              );
              const nextLocal = {
                roundId,
                done: true,
                correct,
                accepted: alreadyAccepted,
              };
              h2hLocalGateRef.current = nextLocal;
              setH2hLocalGate(nextLocal);
              if (h2hSession.rtcClient.isOpen()) {
                h2hSession.rtcClient.send({
                  type: 'gate_ack',
                  roundId,
                  role: h2hSession.role,
                  done: true,
                  correct,
                  accepted: alreadyAccepted,
                });
              }
              try {
                const ackDoc = await respondH2HGate(
                  h2hSession.roomCode,
                  h2hSession.role,
                  roundId,
                  {
                    done: true,
                    correct,
                    accepted: Boolean(
                      h2hLocalGateRef.current?.roundId === roundId && h2hLocalGateRef.current.accepted
                    ),
                  }
                );
                if (ackDoc) {
                  setH2hRoundAcks((prev) => {
                    const base =
                      prev && prev.roundId === roundId
                        ? prev
                        : { roundId, host: null, guest: null };
                    return { ...base, [h2hSession.role]: ackDoc };
                  });
                }
              } catch (err) {
                console.error('Failed to submit H2H answer:', err);
                const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
                if (
                  !h2hSession.rtcClient.isLowLatency?.() &&
                  (msg.includes('permission-denied') ||
                    msg.includes('missing or insufficient permissions') ||
                    msg.includes('quota exceeded'))
                ) {
                  setH2hGateError(formatH2HGateError(err));
                }
              }
            }}
            onAcceptContinue={async (correct) => {
              const roundId = activeH2HGate.roundId;
              setH2hGateAcceptPending(true);
              setH2hGateError(null);
              const optimisticLocal = {
                roundId,
                done: true,
                correct,
                accepted: true,
              };
              h2hLocalGateRef.current = optimisticLocal;
              setH2hLocalGate(optimisticLocal);
              if (h2hSession.rtcClient.isOpen()) {
                h2hSession.rtcClient.send({
                  type: 'gate_ack',
                  roundId,
                  role: h2hSession.role,
                  done: true,
                  correct,
                  accepted: true,
                });
              }
              try {
                const ackDoc = await respondH2HGate(
                  h2hSession.roomCode,
                  h2hSession.role,
                  roundId,
                  {
                    done: true,
                    correct,
                    accepted: true,
                  }
                );
                if (ackDoc) {
                  setH2hRoundAcks((prev) => {
                    const base =
                      prev && prev.roundId === roundId
                        ? prev
                        : { roundId, host: null, guest: null };
                    return { ...base, [h2hSession.role]: ackDoc };
                  });
                }
              } catch (err) {
                console.error('Failed to accept H2H continue:', err);
                if (!h2hSession.rtcClient.isLowLatency?.()) {
                  setH2hLocalGate({
                    roundId,
                    done: true,
                    correct,
                    accepted: false,
                  });
                  h2hLocalGateRef.current = {
                    roundId,
                    done: true,
                    correct,
                    accepted: false,
                  };
                  setH2hGateError(formatH2HGateError(err));
                }
              } finally {
                setH2hGateAcceptPending(false);
              }
            }}
          />
        )}

      {/* 2-Device Head-to-Head Lobby Modal */}
      {showH2HLobby && (
        <H2HLobbyModal
          authUid={authUid}
          playerName={profile.displayName}
          equippedKitId={profile.equippedKit}
          upgrades={profile.squadUpgrades}
          selectedTopic={selectedTopic}
          halfDurationSec={halfDurationSec}
          onSignIn={handleSignIn}
          onClose={() => setShowH2HLobby(false)}
          onConnected={handleH2HConnected}
        />
      )}

      {/* In-Match OST Question Modal (Warmup / Halftime / Power Play) */}
      {ostModal && (
        <OstQuestionModal
          question={ostModal.question}
          contextTitle={
            ostModal.mode === 'warmup'
              ? 'Kickoff Warmup'
              : ostModal.mode === 'halftime'
              ? 'Halftime Team Talk'
              : 'OST Power Play'
          }
          rewardLabel={
            ostModal.mode === 'warmup'
              ? 'Answer right for +15s Kickoff Boost'
              : ostModal.mode === 'halftime'
              ? 'Answer right for +18s Half-2 Surge'
              : 'Answer right for Golden Shot Boost'
          }
          streak={profile.streak}
          onAnswered={(correct) => {
            if (correct) soundEngine.correct();
            else soundEngine.wrong();
            recordOstAnswer(ostModal.question.topic, correct);
            setMatchOstStats((prev) => ({
              correct: prev.correct + (correct ? 1 : 0),
              incorrect: prev.incorrect + (correct ? 0 : 1),
            }));
            if (correct) {
              if (ostModal.mode === 'warmup') {
                setInitialBoostSec(15);
                engineRef.current?.applyOstBoost(15);
              } else {
                engineRef.current?.applyOstBoost(16);
              }
            }
          }}
          onContinue={() => {
            const wasHalftime = ostModal.mode === 'halftime';
            setOstModal(null);
            if (wasHalftime) {
              engineRef.current?.startSecondHalf();
            }
          }}
          onSkip={
            ostModal.mode === 'warmup'
              ? () => {
                  setOstModal(null);
                }
              : undefined
          }
        />
      )}

      {/* Simulate Match 3-Question OST Tactical Duel Modal */}
      {simDuel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#070b1a]/85 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-[#14204a] border border-indigo-600/80 rounded-2xl p-6 space-y-4 my-auto shadow-2xl">
            <div className="flex items-center justify-between text-xs text-indigo-300">
              <span className="font-menu font-bold text-cyan-300">
                Tactical Sim vs {simDuel.config.opponent.name}
              </span>
              <span className="font-mono tabular-nums">
                Question {simDuel.step + 1} / 3 · Score +{simDuel.correct} Edge
              </span>
            </div>

            <h3 className="text-lg font-semibold text-white break-words">{simDuel.question.prompt}</h3>

            {simDuel.question.math && (
              <div className="bg-[#0b1332] border border-indigo-800 rounded-xl px-4 py-3 text-center text-xl font-semibold text-amber-200 break-words">
                <MathExpr expr={simDuel.question.math} inline={false} />
              </div>
            )}

            <div
              className={`grid gap-2.5 ${
                simDuel.question.choices.some((c) => c.trim().length > 26)
                  ? 'grid-cols-1'
                  : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
              {simDuel.question.choices.map((c, idx) => {
                const letter = String.fromCharCode(65 + idx);
                const answered = simDuel.selectedIdx !== null;
                let cls = 'bg-indigo-900/70 hover:bg-indigo-800 border-indigo-700 text-white';
                if (answered) {
                  if (idx === simDuel.question.correctIndex) cls = 'bg-emerald-950 border-emerald-500 text-emerald-100';
                  else if (idx === simDuel.selectedIdx) cls = 'bg-rose-950 border-rose-500 text-rose-100';
                }
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={answered}
                    onClick={() => {
                      const ok = idx === simDuel.question.correctIndex;
                      if (ok) soundEngine.correct();
                      else soundEngine.wrong();
                      recordOstAnswer(simDuel.question.topic, ok);
                      setSimDuel((prev) =>
                        prev
                          ? {
                              ...prev,
                              selectedIdx: idx,
                              correct: prev.correct + (ok ? 1 : 0),
                              incorrect: prev.incorrect + (ok ? 0 : 1),
                            }
                          : null
                      );
                    }}
                    className={`w-full min-w-0 text-left px-3.5 py-3 rounded-xl border text-sm font-medium transition-colors flex items-start gap-3 min-h-[52px] ${cls}`}
                  >
                    <span className="font-mono text-xs font-bold w-6 h-6 mt-0.5 rounded-md bg-[#0b1332]/80 flex items-center justify-center shrink-0">
                      {letter}
                    </span>
                    <span className="flex-1 min-w-0 break-words whitespace-normal leading-relaxed">
                      <MathExpr expr={c} />
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={() => setSimDuel(null)}
                className="font-menu text-xs text-indigo-300 hover:text-white"
              >
                Cancel
              </button>
              {simDuel.selectedIdx !== null && (
                <button
                  type="button"
                  onClick={() => {
                    if (simDuel.step < 2) {
                      const nextQ = pickNextQuestion(simDuel.config.topicId, askedQuestionsRef.current);
                      askedQuestionsRef.current.add(nextQ.id);
                      setSimDuel({
                        ...simDuel,
                        step: simDuel.step + 1,
                        question: nextQ,
                        selectedIdx: null,
                      });
                    } else {
                      const result = simulateMatchResult(
                        squadOverall,
                        simDuel.config.opponent,
                        simDuel.config.isHome,
                        simDuel.correct,
                        simDuel.incorrect
                      );
                      const cfg = simDuel.config;
                      setSimDuel(null);
                      applyMatchCompletion(result, cfg);
                    }
                  }}
                  className="font-menu px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
                >
                  {simDuel.step < 2 ? 'Next Tactical Question' : 'Run Match Simulation'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-Time Match Summary Modal */}
      {matchSummary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#070b1a]/85 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-[#14204a] border border-indigo-600/80 rounded-2xl p-6 space-y-5 text-center shadow-2xl">
            <div className="font-menu text-xs font-bold text-cyan-300">
              {matchSummary.summary.simulated ? 'Simulated Full-Time' : 'Full-Time Whistle'}
            </div>
            <h2 className="font-menu text-3xl font-black text-white">
              {matchSummary.summary.won
                ? 'Victory!'
                : matchSummary.summary.draw
                ? 'Draw Match'
                : 'Tough Defeat'}
            </h2>

            <div className="bg-[#0b1332] border border-indigo-800 rounded-xl py-4 px-6 flex items-center justify-around font-mono tabular-nums">
              <div>
                <div className="text-xs font-sans text-indigo-300">
                  {matchSummary.config.competitionMode === 'h2h'
                    ? matchSummary.config.h2hHomeName || 'HOST'
                    : 'YOU'}
                </div>
                <div className="text-4xl font-bold text-white">{matchSummary.summary.homeGoals}</div>
              </div>
              <div className="text-indigo-500 text-2xl font-bold">-</div>
              <div>
                <div className="text-xs font-sans text-indigo-300">
                  {matchSummary.config.competitionMode === 'h2h'
                    ? matchSummary.config.h2hAwayName || 'AWAY'
                    : matchSummary.config.opponent.short}
                </div>
                <div className="text-4xl font-bold text-white">{matchSummary.summary.awayGoals}</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
              <div className="bg-[#0b1332]/85 border border-indigo-800 rounded-lg p-2.5">
                <div className="text-indigo-300 font-sans">Shots</div>
                <div className="text-white font-bold mt-0.5">
                  {matchSummary.summary.homeShots} - {matchSummary.summary.awayShots}
                </div>
              </div>
              <div className="bg-[#0b1332]/85 border border-indigo-800 rounded-lg p-2.5">
                <div className="text-indigo-300 font-sans">Possession</div>
                <div className="text-white font-bold mt-0.5">{matchSummary.summary.homePossessionPct}%</div>
              </div>
              <div className="bg-[#0b1332]/85 border border-indigo-800 rounded-lg p-2.5">
                <div className="text-indigo-300 font-sans">OST Review</div>
                <div className="text-cyan-300 font-bold mt-0.5">
                  {matchSummary.summary.ostCorrect}✓ / {matchSummary.summary.ostIncorrect}✗
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 text-sm font-mono font-bold text-amber-300">
              <Coins className="w-4 h-4" />
              +{matchSummary.summary.coinsEarned + (matchSummary.summary.won ? matchSummary.config.rewardCoins ?? 0 : 0)} Coins Earned
            </div>

            {matchSummary.newUnlocks.length > 0 && (
              <div className="bg-cyan-500/15 border border-cyan-400/60 rounded-xl p-3 space-y-1 text-xs text-cyan-100">
                {matchSummary.newUnlocks.map((u) => (
                  <div key={u} className="flex items-center justify-center gap-1.5 font-semibold">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>{u}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  cleanupH2HSession(false);
                  setMatchSummary(null);
                  setActiveMatch(null);
                }}
                className="font-menu px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
