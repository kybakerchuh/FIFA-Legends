export type TopicId =
  | 'all'
  | 'lazy-way'
  | 'data-analysis'
  | 'polynomials'
  | 'functions'
  | 'quadratics'
  | 'exponentials'
  | 'linear'
  | 'systems'
  | 'simplifying-expressions'
  | 'equations-inequalities';

export interface TopicMeta {
  id: TopicId;
  title: string;
  shortTitle: string;
  playbookSection: string;
  summary: string;
}

export type DiagramSpec =
  | {
      kind: 'boxplot';
      title: string;
      min: number;
      q1: number;
      median: number;
      q3: number;
      max: number;
      axisMin: number;
      axisMax: number;
      step: number;
      compare?: {
        label: string;
        min: number;
        q1: number;
        median: number;
        q3: number;
        max: number;
      };
      primaryLabel?: string;
    }
  | {
      kind: 'dotplot';
      title: string;
      axisMin: number;
      axisMax: number;
      points: number[];
      compareLabel?: string;
      comparePoints?: number[];
      primaryLabel?: string;
    }
  | {
      kind: 'twoway';
      title: string;
      rowHeaders: [string, string];
      colHeaders: [string, string];
      values: [[number | string, number | string], [number | string, number | string]];
      showTotals?: boolean;
    }
  | {
      kind: 'scatter';
      title: string;
      xLabel: string;
      yLabel: string;
      xMax: number;
      yMax: number;
      points: [number, number][];
      line?: { m: number; b: number };
    }
  | {
      kind: 'graph';
      title: string;
      xMin: number;
      xMax: number;
      yMin: number;
      yMax: number;
      curves: {
        color: string;
        label?: string;
        fn: 'linear' | 'quadratic' | 'exponential';
        a: number;
        b: number;
        c?: number;
      }[];
      highlightPoints?: { x: number; y: number; label?: string }[];
    };

export interface OstQuestion {
  id: string;
  topic: Exclude<TopicId, 'all'>;
  prompt: string;
  math?: string;
  choices: string[];
  correctIndex: number;
  playbookTip: string;
  explanation: string;
  diagram?: DiagramSpec;
}

export type MatchControlMode = 'solo' | 'coop' | 'versus' | 'online';
export type CompetitionMode = 'quick' | 'career' | 'tournament' | 'weekly' | 'shootout' | 'h2h';

export interface KitDef {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  unlockCost: number;
  unlockRequirement?: string;
}

export interface TrophyDef {
  id: string;
  name: string;
  description: string;
  tier: 'Rising' | 'Star' | 'Legends';
}

export interface TeamDef {
  id: string;
  name: string;
  short: string;
  rating: number;
  form: number; // -3 to +3
  primary: string;
  secondary: string;
  accent: string;
  tierLabel: string;
}

export interface CareerStage {
  tier: number;
  tierName: string;
  opponents: {
    teamId: string;
    challengeText: string;
    rewardCoins: number;
    rewardKitId?: string;
    rewardTrophyId?: string;
  }[];
}

export interface SquadUpgrades {
  pace: number;
  shooting: number;
  passing: number;
  defense: number;
}

export interface TopicStatEntry {
  correct: number;
  incorrect: number;
}

export interface WeeklyLeagueState {
  division: 'Rising' | 'Star' | 'Legends';
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  points: number;
}

export interface TournamentState {
  active: boolean;
  round: number; // 0 = QF, 1 = SF, 2 = Final, 3 = Won
  wins: number;
  cupName: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  photoURL?: string;
  correctCount: number;
  incorrectCount: number;
  streak: number;
  bestStreak: number;
  coins: number;
  matchesPlayed: number;
  matchesWon: number;
  goalsScored: number;
  careerTier: number;
  careerMatchIndex: number;
  equippedKit: string;
  unlockedKits: string[];
  trophies: string[];
  squadUpgrades: SquadUpgrades;
  topicStats: Record<string, TopicStatEntry>;
  weeklyLeague: WeeklyLeagueState;
  tournamentState: TournamentState;
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  photoURL?: string;
  correctCount: number;
  incorrectCount: number;
  accuracy: number;
  score: number;
  matchesWon: number;
  trophiesCount: number;
  division: 'Rising' | 'Star' | 'Legends';
  isPublic: boolean;
}

export interface MatchConfig {
  competitionMode: CompetitionMode;
  controlMode: MatchControlMode;
  topicId: TopicId;
  opponent: TeamDef;
  halfDurationSec: number;
  isHome: boolean;
  challengeText?: string;
  rewardCoins?: number;
  rewardKitId?: string;
  rewardTrophyId?: string;
  h2hRole?: 'host' | 'guest';
  h2hRoomCode?: string;
  h2hHomeName?: string;
  h2hAwayName?: string;
  h2hHomeKit?: KitDef;
}

export interface MatchSummary {
  homeGoals: number;
  awayGoals: number;
  homeShots: number;
  awayShots: number;
  homePossessionPct: number;
  ostCorrect: number;
  ostIncorrect: number;
  coinsEarned: number;
  won: boolean;
  draw: boolean;
  simulated?: boolean;
  h2hGuestPerspective?: boolean;
  h2hOpponentName?: string;
}

export type H2HRole = 'host' | 'guest';
export type H2HGateMode = 'none' | 'warmup' | 'halftime' | 'powerplay';

export interface H2HGateAck {
  roundId: number;
  done: boolean;
  correct: boolean;
  accepted: boolean;
}

export interface H2HGateAckDoc {
  uid: string;
  role: H2HRole;
  roundId: number;
  done: boolean;
  correct: boolean;
  accepted: boolean;
}

export interface H2HGateState {
  roundId: number;
  mode: H2HGateMode;
  questionId: string;
  hostDone: boolean;
  hostCorrect: boolean;
  hostAccepted: boolean;
  guestDone: boolean;
  guestCorrect: boolean;
  guestAccepted: boolean;
}

export interface H2HGuestRelayAction {
  seq: number;
  kind: 'pass' | 'through' | 'shootRel' | 'switch' | 'tackle' | 'skill' | 'powerplay' | 'leave';
}

export interface H2HGuestRelayPacket {
  seq: number;
  moveX: number;
  moveY: number;
  sprint: boolean;
  shootHeld: boolean;
  actions: H2HGuestRelayAction[];
}

export interface H2HRelayPlayerState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number;
  fy: number;
  st: number;
  tt: number;
  su: number;
  kc: number;
  sk: number;
}

export interface H2HHostRelayPacket {
  seq: number;
  ball: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    ownerId: string | null;
    lastTouchTeam: 'home' | 'away' | null;
  };
  players: H2HRelayPlayerState[];
  p1Id: string;
  p2Id: string;
  stats: H2HSnapshot['stats'];
  evSeq: number;
  evType: 'none' | 'fulltime' | 'leave';
  evSummary: {
    homeGoals: number;
    awayGoals: number;
    homeShots: number;
    awayShots: number;
    homePossessionPct: number;
  };
}

export interface H2HRoomDoc {
  roomCode: string;
  hostUid: string;
  hostName: string;
  hostKitId: string;
  hostUpgrades: SquadUpgrades;
  guestUid: string;
  guestName: string;
  guestKitId: string;
  topicId: TopicId;
  halfDurationSec: number;
  status: 'waiting' | 'ready' | 'relay' | 'finished';
  offerSdp: string;
  answerSdp: string;
  hostIce: string[];
  guestIce: string[];
  gate: H2HGateState;
  hostGateAck?: H2HGateAck;
  guestGateAck?: H2HGateAck;
  hostRelay?: H2HHostRelayPacket;
  guestRelay?: H2HGuestRelayPacket;
}

export interface H2HSnapshot {
  seq: number;
  t?: number;
  ball: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    ownerId: string | null;
    lastTouchTeam: 'home' | 'away' | null;
  };
  // [id, x, y, vx, vy, fx, fy, stamina, tackleTimer, stunTimer, kickCooldown, skillTimer?]
  players: [string, number, number, number, number, number, number, number, number, number, number, number?][];
  p1Id: string;
  p2Id: string | null;
  stats: {
    homeGoals: number;
    awayGoals: number;
    homeShots: number;
    awayShots: number;
    homePossessionTicks: number;
    awayPossessionTicks: number;
    clockSec: number;
    half: 1 | 2;
    phase: 'kickoff' | 'playing' | 'goal' | 'halftime' | 'fulltime';
    goalScorerTeam: 'home' | 'away' | null;
    phaseTimer: number;
    ostPowerCharge: number;
    homeBoostTimer: number;
    awayBoostTimer: number;
    shotCharge: number;
    p2ShotCharge: number;
  };
}

