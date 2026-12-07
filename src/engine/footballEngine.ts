import { soundEngine } from '../audio/soundEngine';
import { H2HSnapshot, KitDef, MatchControlMode, SquadUpgrades, TeamDef } from '../types/game';

export const WORLD_W = 1200;
export const WORLD_H = 720;
export const PITCH_L = 90;
export const PITCH_R = 1110;
export const PITCH_T = 70;
export const PITCH_B = 650;
export const PITCH_CX = (PITCH_L + PITCH_R) / 2;
export const PITCH_CY = (PITCH_T + PITCH_B) / 2;
export const GOAL_TOP = 295;
export const GOAL_BOT = 425;
export const GOAL_DEPTH = 44;

export interface PlayerEntity {
  id: string;
  team: 'home' | 'away';
  role: 'gk' | 'def' | 'mid' | 'fwd';
  number: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  homeX: number;
  homeY: number;
  facingX: number;
  facingY: number;
  stamina: number; // 0..100
  stride: number;
  tackleTimer: number;
  tackleCooldown: number;
  skillTimer: number;
  skillCooldown: number;
  stunTimer: number;
  kickCooldown: number;
  gkHoldTimer: number;
  skinColor: string;
  hairColor: string;
  hairStyle: 'quiff' | 'afro' | 'bald' | 'ponytail' | 'fade';
  hasBeard: boolean;
  bootColor: string;
}

export interface BallEntity {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
  ownerId: string | null;
  lastTouchTeam: 'home' | 'away' | null;
  trail: { x: number; y: number; z: number }[];
}

export interface InputState {
  moveX: number;
  moveY: number;
  sprint: boolean;
  passPressed: boolean;
  throughPressed: boolean;
  shootHeld: boolean;
  shootReleased: boolean;
  switchPressed: boolean;
  tacklePressed: boolean;
  skillPressed?: boolean;
}

export interface NetRipple {
  y: number;
  strength: number;
  time: number;
}

export interface PitchParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

export interface PitchCallout {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface EngineStats {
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
  ostPowerCharge: number; // 0..100
  homeBoostTimer: number;
  awayBoostTimer: number;
  shotCharge: number;
  p2ShotCharge: number;
}

export interface FootballEngineOptions {
  homeKit: KitDef;
  awayTeam: TeamDef;
  upgrades: SquadUpgrades;
  controlMode: MatchControlMode;
  halfDurationSec: number;
  initialBoostSec?: number;
  onGoal: (team: 'home' | 'away') => void;
  onHalftime: () => void;
  onFulltime: () => void;
}

const SKIN_TONES = ['#f5cba7', '#e0ac69', '#c68642', '#8d5524', '#f1c27d'];
const HAIR_COLORS = ['#3b1f0e', '#1e1b18', '#5c3317', '#0f172a', '#d9a441'];
const HAIR_STYLES: PlayerEntity['hairStyle'][] = ['quiff', 'afro', 'bald', 'ponytail', 'fade'];
const BOOT_COLORS = ['#ffffff', '#fde047', '#38bdf8', '#fb923c', '#f43f5e'];

export class FootballEngine {
  public players: PlayerEntity[] = [];
  public ball: BallEntity;
  public stats: EngineStats;
  public p1Id = 'home-3';
  public p2Id: string | null = null;
  public cam = { x: PITCH_CX, y: PITCH_CY, zoom: 1.0, shake: 0 };
  public leftNetRipple: NetRipple | null = null;
  public rightNetRipple: NetRipple | null = null;
  public particles: PitchParticle[] = [];
  public callouts: PitchCallout[] = [];

  private opts: FootballEngineOptions;
  private p1Buffer: { action: 'pass' | 'through' | 'tackle' | 'switch' | 'skill' | null; timer: number } = { action: null, timer: 0 };
  private p2Buffer: { action: 'pass' | 'through' | 'tackle' | 'switch' | 'skill' | null; timer: number } = { action: null, timer: 0 };
  private p1WasShooting = false;
  private p2WasShooting = false;
  private aiDecisionTimer = 0;
  private homePressingAiId: string | null = null;
  private awayPressingAiId: string | null = null;
  private aiOffBallState = new Map<string, { targetX: number; targetY: number; laneSign: number }>();
  private camLeadVx = 0;
  private camLeadVy = 0;
  private remoteLastSeq = -1;
  private remoteSnapAge = 0;
  private remoteLastRecvMs = 0;
  private remoteClockOffsetMs: number | null = null;
  private remotePrevHostClockSec: number | null = null;
  private remoteInterpDelayMs = 48;
  private remoteRenderClockMs = 0;
  private remoteResetEdge = false;
  private remoteSwitchedControlled = false;
  private remoteTimeline: Array<{
    recvMs: number;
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
    players: Map<string, { x: number; y: number; vx: number; vy: number; fx: number; fy: number }>;
  }> = [];
  private remoteBallTarget = { x: PITCH_CX, y: PITCH_CY, z: 0, vx: 0, vy: 0, vz: 0 };
  private remotePlayerTargets = new Map<string, { x: number; y: number; vx: number; vy: number }>();
  private remotePrevOwner: string | null = null;
  private remotePrevPlaybackOwnerId: string | null = null;
  private remotePrevP2Id: string | null = null;
  private remoteReleasedP2Timers = new Map<string, number>();
  private guestIdleTimer = 0;
  private guestLocalTackleTimer = 0;
  private guestLocalTackleCd = 0;
  private guestLocalSkillTimer = 0;
  private guestLocalSkillCd = 0;
  private guestLocalWasShooting = false;
  private guestLocalKickGraceTimer = 0;
  private guestLocalSwitchGraceTimer = 0;
  private guestLocalSwitchCd = 0;
  private guestExpectedP2Id: string | null = null;

  constructor(opts: FootballEngineOptions) {
    this.opts = opts;
    this.ball = {
      x: PITCH_CX,
      y: PITCH_CY,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      spin: 0,
      ownerId: null,
      lastTouchTeam: null,
      trail: [],
    };
    this.stats = {
      homeGoals: 0,
      awayGoals: 0,
      homeShots: 0,
      awayShots: 0,
      homePossessionTicks: 1,
      awayPossessionTicks: 1,
      clockSec: 0,
      half: 1,
      phase: 'kickoff',
      goalScorerTeam: null,
      phaseTimer: 1.1,
      ostPowerCharge: 35,
      homeBoostTimer: opts.initialBoostSec ?? 0,
      awayBoostTimer: 0,
      shotCharge: 0,
      p2ShotCharge: 0,
    };
    this.spawnTeams();
    if (opts.controlMode === 'coop') {
      this.p2Id = 'home-2';
    } else if (opts.controlMode === 'versus' || opts.controlMode === 'online') {
      this.p2Id = 'away-3';
    }
  }

  private spawnTeams() {
    const homeSpots: { role: PlayerEntity['role']; x: number; y: number; num: number }[] = [
      { role: 'gk', x: PITCH_L + 34, y: PITCH_CY, num: 1 },
      { role: 'def', x: PITCH_CX - 255, y: PITCH_CY, num: 4 },
      { role: 'mid', x: PITCH_CX - 125, y: PITCH_CY - 85, num: 8 },
      { role: 'fwd', x: PITCH_CX - 52, y: PITCH_CY + 14, num: 10 },
    ];
    const awaySpots: { role: PlayerEntity['role']; x: number; y: number; num: number }[] = [
      { role: 'gk', x: PITCH_R - 34, y: PITCH_CY, num: 1 },
      { role: 'def', x: PITCH_CX + 255, y: PITCH_CY, num: 5 },
      { role: 'mid', x: PITCH_CX + 125, y: PITCH_CY + 85, num: 7 },
      { role: 'fwd', x: PITCH_CX + 58, y: PITCH_CY - 14, num: 9 },
    ];

    this.players = [];
    homeSpots.forEach((s, idx) => {
      this.players.push({
        id: `home-${idx}`,
        team: 'home',
        role: s.role,
        number: s.num,
        x: s.x,
        y: s.y,
        vx: 0,
        vy: 0,
        homeX: s.x,
        homeY: s.y,
        facingX: 1,
        facingY: 0,
        stamina: 100,
        stride: 0,
        tackleTimer: 0,
        tackleCooldown: 0,
        skillTimer: 0,
        skillCooldown: 0,
        stunTimer: 0,
        kickCooldown: 0,
        gkHoldTimer: 0,
        skinColor: SKIN_TONES[idx % SKIN_TONES.length],
        hairColor: HAIR_COLORS[idx % HAIR_COLORS.length],
        hairStyle: HAIR_STYLES[idx % HAIR_STYLES.length],
        hasBeard: idx === 1 || idx === 3,
        bootColor: BOOT_COLORS[idx % BOOT_COLORS.length],
      });
    });

    awaySpots.forEach((s, idx) => {
      this.players.push({
        id: `away-${idx}`,
        team: 'away',
        role: s.role,
        number: s.num,
        x: s.x,
        y: s.y,
        vx: 0,
        vy: 0,
        homeX: s.x,
        homeY: s.y,
        facingX: -1,
        facingY: 0,
        stamina: 100,
        stride: 0,
        tackleTimer: 0,
        tackleCooldown: 0,
        skillTimer: 0,
        skillCooldown: 0,
        stunTimer: 0,
        kickCooldown: 0,
        gkHoldTimer: 0,
        skinColor: SKIN_TONES[(idx + 2) % SKIN_TONES.length],
        hairColor: HAIR_COLORS[(idx + 1) % HAIR_COLORS.length],
        hairStyle: HAIR_STYLES[(idx + 2) % HAIR_STYLES.length],
        hasBeard: idx === 2 || idx === 3,
        bootColor: BOOT_COLORS[(idx + 1) % BOOT_COLORS.length],
      });
    });
  }

  public resetPositionsForKickoff() {
    this.ball.x = PITCH_CX;
    this.ball.y = PITCH_CY;
    this.ball.z = 0;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.ball.vz = 0;
    this.ball.spin = 0;
    this.ball.ownerId = null;
    this.ball.trail = [];
    this.players.forEach((p) => {
      p.x = p.homeX;
      p.y = p.homeY;
      p.vx = 0;
      p.vy = 0;
      p.tackleTimer = 0;
      p.skillTimer = 0;
      p.stunTimer = 0;
      p.kickCooldown = 0;
      p.gkHoldTimer = 0;
      p.facingX = p.team === 'home' ? 1 : -1;
      p.facingY = 0;
    });
    this.p1Id = 'home-3';
    this.homePressingAiId = null;
    this.awayPressingAiId = null;
    this.aiOffBallState.clear();
    this.camLeadVx = 0;
    this.camLeadVy = 0;
    if (this.opts.controlMode === 'coop') this.p2Id = 'home-2';
    else if (this.opts.controlMode === 'versus' || this.opts.controlMode === 'online') this.p2Id = 'away-3';
  }

  public startSecondHalf() {
    this.stats.half = 2;
    this.stats.clockSec = 0;
    this.stats.phase = 'kickoff';
    this.stats.phaseTimer = 1.0;
    this.players.forEach((p) => {
      p.stamina = Math.min(100, p.stamina + 45);
    });
    this.resetPositionsForKickoff();
    soundEngine.whistle(false);
  }

  public applyOstBoost(seconds = 14, team: 'home' | 'away' = 'home') {
    if (team === 'home') {
      this.stats.homeBoostTimer = Math.max(this.stats.homeBoostTimer, seconds);
    } else {
      this.stats.awayBoostTimer = Math.max(this.stats.awayBoostTimer, seconds);
    }
    this.stats.ostPowerCharge = 0;
    this.players.forEach((p) => {
      if (p.team === team) p.stamina = 100;
    });
  }

  private spawnBurst(x: number, y: number, color: string, count: number, speed = 120) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = speed * (0.45 + Math.random() * 0.75);
      this.particles.push({
        x,
        y,
        z: 2 + Math.random() * 6,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        vz: 45 + Math.random() * 85,
        color,
        size: 2.2 + Math.random() * 2.4,
        life: 0.48 + Math.random() * 0.25,
        maxLife: 0.72,
      });
    }
    if (this.particles.length > 90) {
      this.particles.splice(0, this.particles.length - 90);
    }
  }

  private addCallout(x: number, y: number, text: string, color = '#fde047') {
    this.callouts.push({
      x,
      y,
      text,
      color,
      life: 1.05,
      maxLife: 1.05,
    });
    if (this.callouts.length > 6) {
      this.callouts.shift();
    }
  }

  private updateEffects(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.z = Math.max(0, pt.z + pt.vz * dt);
      pt.vz -= 360 * dt;
      pt.vx *= Math.pow(0.15, dt);
      pt.vy *= Math.pow(0.15, dt);
    }
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life -= dt;
      c.y -= 24 * dt;
      if (c.life <= 0) {
        this.callouts.splice(i, 1);
      }
    }
  }

  public update(dtRaw: number, p1Input: InputState, p2Input?: InputState) {
    const dt = Math.min(0.033, dtRaw);

    this.updateEffects(dt);

    if (this.leftNetRipple) {
      this.leftNetRipple.time += dt;
      this.leftNetRipple.strength *= Math.pow(0.08, dt);
      if (this.leftNetRipple.strength < 0.4) this.leftNetRipple = null;
    }
    if (this.rightNetRipple) {
      this.rightNetRipple.time += dt;
      this.rightNetRipple.strength *= Math.pow(0.08, dt);
      if (this.rightNetRipple.strength < 0.4) this.rightNetRipple = null;
    }

    if (this.stats.homeBoostTimer > 0) {
      this.stats.homeBoostTimer = Math.max(0, this.stats.homeBoostTimer - dt);
    }
    if (this.stats.awayBoostTimer > 0) {
      this.stats.awayBoostTimer = Math.max(0, this.stats.awayBoostTimer - dt);
    }

    if (this.stats.phase === 'halftime' || this.stats.phase === 'fulltime') {
      this.updateCamera(dt);
      return;
    }

    if (this.stats.phase === 'kickoff') {
      this.stats.phaseTimer -= dt;
      this.updateCamera(dt);
      if (this.stats.phaseTimer <= 0) {
        this.stats.phase = 'playing';
        soundEngine.whistle(false);
      }
      return;
    }

    if (this.stats.phase === 'goal') {
      this.stats.phaseTimer -= dt;
      this.updateBallPhysics(dt, true);
      this.players.forEach((p) => {
        if (p.team === this.stats.goalScorerTeam) {
          p.y += Math.sin(this.stats.phaseTimer * 12 + p.number) * 65 * dt;
          p.stride += dt * 10;
        }
      });
      this.updateCamera(dt);
      if (this.stats.phaseTimer <= 0) {
        this.resetPositionsForKickoff();
        this.stats.phase = 'kickoff';
        this.stats.phaseTimer = 0.85;
      }
      return;
    }

    // Playing phase
    this.stats.clockSec += dt;
    this.stats.ostPowerCharge = Math.min(100, this.stats.ostPowerCharge + dt * 3.8);

    if (this.stats.clockSec >= this.opts.halfDurationSec) {
      if (this.stats.half === 1) {
        this.stats.phase = 'halftime';
        soundEngine.whistle(true);
        this.opts.onHalftime();
      } else {
        this.stats.phase = 'fulltime';
        soundEngine.whistle(true);
        this.opts.onFulltime();
      }
      return;
    }

    // Possession tracking
    if (this.ball.ownerId) {
      if (this.ball.ownerId.startsWith('home')) this.stats.homePossessionTicks++;
      else this.stats.awayPossessionTicks++;
    }

    // Auto-switch to home teammate if they gain possession
    if (this.ball.ownerId?.startsWith('home') && this.ball.ownerId !== this.p1Id && this.ball.ownerId !== this.p2Id) {
      this.p1Id = this.ball.ownerId;
    }
    if (
      (this.opts.controlMode === 'versus' || this.opts.controlMode === 'online') &&
      this.ball.ownerId?.startsWith('away') &&
      this.ball.ownerId !== this.p2Id
    ) {
      this.p2Id = this.ball.ownerId;
    }

    this.handleHumanControl(dt, this.p1Id, p1Input, this.p1Buffer, true);
    if (this.p2Id && p2Input) {
      this.handleHumanControl(dt, this.p2Id, p2Input, this.p2Buffer, false);
    }

    this.aiDecisionTimer -= dt;
    const runAiDecision = this.aiDecisionTimer <= 0;
    if (runAiDecision) this.aiDecisionTimer = 0.09;

    this.players.forEach((p) => {
      if (p.kickCooldown > 0) p.kickCooldown = Math.max(0, p.kickCooldown - dt);
      if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
      if (p.skillCooldown > 0) p.skillCooldown = Math.max(0, p.skillCooldown - dt);
      if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - dt);
      if (p.gkHoldTimer > 0) p.gkHoldTimer = Math.max(0, p.gkHoldTimer - dt);

      if (p.id === this.p1Id || p.id === this.p2Id) {
        if (p.stunTimer > 0) {
          p.vx *= Math.pow(0.12, dt);
          p.vy *= Math.pow(0.12, dt);
        }
        this.integratePlayer(p, dt);
        return;
      }
      this.updateAiPlayer(p, dt, runAiDecision);
      if (p.stunTimer > 0) {
        p.vx *= Math.pow(0.12, dt);
        p.vy *= Math.pow(0.12, dt);
      }
      this.integratePlayer(p, dt);
    });

    this.resolvePlayerCollisions();
    this.updateBallPhysics(dt, false);
    this.updateCamera(dt);
  }

  private handleHumanControl(
    dt: number,
    playerId: string,
    input: InputState,
    buffer: { action: 'pass' | 'through' | 'tackle' | 'switch' | 'skill' | null; timer: number },
    isP1: boolean
  ) {
    let player = this.players.find((p) => p.id === playerId);
    if (!player) return;

    // Input buffering (180ms window for crisp FC one-touch combos)
    if (input.passPressed) buffer = { action: 'pass', timer: 0.18 };
    else if (input.throughPressed) buffer = { action: 'through', timer: 0.18 };
    else if (input.skillPressed) buffer = { action: 'skill', timer: 0.18 };
    else if (input.tacklePressed) buffer = { action: 'tackle', timer: 0.18 };
    else if (input.switchPressed) buffer = { action: 'switch', timer: 0.18 };
    else if (buffer.timer > 0) {
      buffer.timer = Math.max(0, buffer.timer - dt);
      if (buffer.timer === 0) buffer.action = null;
    }

    if (isP1) this.p1Buffer = buffer;
    else this.p2Buffer = buffer;

    // Switch player action: cleanly hand off control without carrying over stale AI chase velocity
    if (buffer.action === 'switch' && this.ball.ownerId !== playerId) {
      this.switchControlledPlayer(player.team, isP1);
      buffer.action = null;
      buffer.timer = 0;
      const nextId = isP1 ? this.p1Id : this.p2Id;
      const switchedPlayer = this.players.find((p) => p.id === nextId);
      if (switchedPlayer && switchedPlayer.id !== player.id) {
        player = switchedPlayer;
        if (Math.hypot(input.moveX, input.moveY) <= 0.05) {
          player.vx *= 0.35;
          player.vy *= 0.35;
        }
      }
    }

    const hasBall = this.ball.ownerId === player.id;
    const isHome = player.team === 'home';
    const paceBonus = isHome ? this.opts.upgrades.pace * 6 : 0;
    const boostMult =
      (isHome && this.stats.homeBoostTimer > 0) || (!isHome && this.stats.awayBoostTimer > 0)
        ? 1.18
        : 1.0;

    if (player.tackleTimer > 0) {
      player.tackleTimer = Math.max(0, player.tackleTimer - dt);
    } else if (player.skillTimer > 0) {
      player.skillTimer = Math.max(0, player.skillTimer - dt);
    } else if (player.stunTimer <= 0) {
      const mag = Math.hypot(input.moveX, input.moveY);
      const nx = mag > 0.05 ? input.moveX / Math.max(1, mag) : 0;
      const ny = mag > 0.05 ? input.moveY / Math.max(1, mag) : 0;

      const sprinting = input.sprint && player.stamina > 4 && mag > 0.1;
      if (sprinting) {
        player.stamina = Math.max(0, player.stamina - dt * 24);
      } else {
        player.stamina = Math.min(100, player.stamina + dt * 18);
      }

      const baseSpeed = (234 + paceBonus) * boostMult;
      const maxSpeed = sprinting ? baseSpeed * 1.33 : baseSpeed;
      const accel = 2150;

      if (mag > 0.05) {
        player.vx += (nx * maxSpeed - player.vx) * Math.min(1, (accel * dt) / maxSpeed);
        player.vy += (ny * maxSpeed - player.vy) * Math.min(1, (accel * dt) / maxSpeed);
        const turnAlpha = Math.min(1, dt * 20);
        const fx = player.facingX + (nx - player.facingX) * turnAlpha;
        const fy = player.facingY + (ny - player.facingY) * turnAlpha;
        const flen = Math.hypot(fx, fy) || 1;
        player.facingX = fx / flen;
        player.facingY = fy / flen;
        if (sprinting && Math.random() < dt * 14) {
          this.particles.push({
            x: player.x - nx * 8,
            y: player.y + 11,
            z: 1,
            vx: -nx * 35 + (Math.random() - 0.5) * 20,
            vy: -ny * 20 + (Math.random() - 0.5) * 20,
            vz: 20,
            color: 'rgba(134, 239, 172, 0.65)',
            size: 2.2,
            life: 0.25,
            maxLife: 0.25,
          });
        }
      } else {
        player.vx *= Math.pow(0.0006, dt);
        player.vy *= Math.pow(0.0006, dt);
      }
    }

    // Actions while in possession
    if (hasBall) {
      const wasShooting = isP1 ? this.p1WasShooting : this.p2WasShooting;
      if (buffer.action === 'skill' && player.skillCooldown <= 0 && player.stunTimer <= 0) {
        this.performSkillMove(player);
        buffer.action = null;
        buffer.timer = 0;
      } else if (input.shootHeld) {
        const prev = isP1 ? this.stats.shotCharge : this.stats.p2ShotCharge;
        const next = Math.min(1, prev + dt * 1.95);
        if (isP1) {
          this.stats.shotCharge = next;
          this.p1WasShooting = true;
        } else {
          this.stats.p2ShotCharge = next;
          this.p2WasShooting = true;
        }
      } else if (wasShooting || input.shootReleased) {
        const charge = isP1 ? this.stats.shotCharge : this.stats.p2ShotCharge;
        this.performShot(player, Math.max(0.32, charge));
        if (isP1) {
          this.stats.shotCharge = 0;
          this.p1WasShooting = false;
        } else {
          this.stats.p2ShotCharge = 0;
          this.p2WasShooting = false;
        }
      } else if (buffer.action === 'pass' || buffer.action === 'through') {
        this.performPass(player, buffer.action === 'through');
        buffer.action = null;
        buffer.timer = 0;
      }
    } else {
      if (isP1) {
        this.stats.shotCharge = 0;
        this.p1WasShooting = false;
      } else {
        this.stats.p2ShotCharge = 0;
        this.p2WasShooting = false;
      }
      // Defending: pass switches to best defender, explicit tackle button lunges along input/facing (never on shoot release)
      if (buffer.action === 'tackle' && player.tackleCooldown <= 0 && player.stunTimer <= 0) {
        this.performTackle(player, input.moveX, input.moveY);
        buffer.action = null;
        buffer.timer = 0;
      } else if (buffer.action === 'pass') {
        this.switchControlledPlayer(player.team, isP1);
        buffer.action = null;
        buffer.timer = 0;
        const nextId = isP1 ? this.p1Id : this.p2Id;
        const switchedPlayer = this.players.find((p) => p.id === nextId);
        if (switchedPlayer && Math.hypot(input.moveX, input.moveY) <= 0.05) {
          switchedPlayer.vx *= 0.35;
          switchedPlayer.vy *= 0.35;
        }
      }
    }
  }

  private performSkillMove(player: PlayerEntity) {
    const goalDir = player.team === 'home' ? 1 : -1;
    // Lateral step-over cut toward open space or away from nearest defender
    const nearestDef = this.players
      .filter((o) => o.team !== player.team && o.role !== 'gk')
      .sort((a, b) => Math.hypot(a.x - player.x, a.y - player.y) - Math.hypot(b.x - player.x, b.y - player.y))[0];

    let cutY = player.facingY;
    if (nearestDef && Math.hypot(nearestDef.x - player.x, nearestDef.y - player.y) < 95) {
      cutY = player.y <= nearestDef.y ? -0.68 : 0.68;
    } else if (Math.abs(cutY) < 0.2) {
      cutY = player.y > PITCH_CY ? -0.58 : 0.58;
    }

    const dirX = Math.abs(player.facingX) > 0.25 ? player.facingX : goalDir * 0.85;
    const len = Math.hypot(dirX, cutY) || 1;
    const nx = dirX / len;
    const ny = cutY / len;

    player.vx = nx * 410;
    player.vy = ny * 410;
    player.facingX = nx;
    player.facingY = ny;
    player.skillTimer = 0.22;
    player.skillCooldown = 0.85;
    player.stamina = Math.max(0, player.stamina - 8);

    // Ankle-break any nearby defender trying to dive in
    this.players.forEach((opp) => {
      if (opp.team !== player.team && opp.role !== 'gk') {
        if (Math.hypot(opp.x - player.x, opp.y - player.y) < 52) {
          opp.stunTimer = Math.max(opp.stunTimer, 0.34);
        }
      }
    });

    this.spawnBurst(player.x, player.y + 8, '#38bdf8', 9, 135);
    this.addCallout(player.x, player.y - 36, 'SKILL!', '#38bdf8');
    soundEngine.skill();
  }

  private switchControlledPlayer(team: 'home' | 'away', isP1: boolean) {
    const currentId = isP1 ? this.p1Id : this.p2Id;
    const otherId = isP1 ? this.p2Id : this.p1Id;
    const ownGoalX = team === 'home' ? PITCH_L : PITCH_R;
    const candidates = this.players.filter(
      (p) => p.team === team && p.role !== 'gk' && p.id !== currentId && p.id !== otherId
    );
    if (candidates.length === 0) return;

    // FC-style smart switching: prefer players close to ball AND goal-side of the ball
    candidates.sort((a, b) => {
      const da = Math.hypot(a.x - this.ball.x, a.y - this.ball.y);
      const db = Math.hypot(b.x - this.ball.x, b.y - this.ball.y);
      const goalSideA = Math.abs(a.x - ownGoalX) < Math.abs(this.ball.x - ownGoalX) ? -32 : 0;
      const goalSideB = Math.abs(b.x - ownGoalX) < Math.abs(this.ball.x - ownGoalX) ? -32 : 0;
      return da + goalSideA - (db + goalSideB);
    });

    if (isP1) this.p1Id = candidates[0].id;
    else this.p2Id = candidates[0].id;
  }

  public getPassTarget(carrier: PlayerEntity): PlayerEntity | null {
    const teammates = this.players.filter((p) => p.team === carrier.team && p.id !== carrier.id);
    let best: PlayerEntity | null = null;
    let bestScore = -Infinity;

    teammates.forEach((tm) => {
      const dx = tm.x - carrier.x;
      const dy = tm.y - carrier.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 25) return;
      const dot = (dx / dist) * carrier.facingX + (dy / dist) * carrier.facingY;
      const score = dot * 2.35 - dist / 430 + (tm.role === 'gk' ? -1.45 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = tm;
      }
    });
    return best;
  }

  private performPass(carrier: PlayerEntity, isThrough: boolean) {
    const target = this.getPassTarget(carrier);
    const passStat = carrier.team === 'home' ? this.opts.upgrades.passing * 14 : 0;
    let dirX = carrier.facingX;
    let dirY = carrier.facingY;
    let speed = 530 + passStat;

    if (target) {
      const lead = isThrough ? 0.38 : 0.16;
      const tx = target.x + target.vx * lead + (isThrough ? (carrier.team === 'home' ? 88 : -88) : 0);
      const ty = Math.max(PITCH_T + 24, Math.min(PITCH_B - 24, target.y + target.vy * lead));
      const dx = tx - this.ball.x;
      const dy = ty - this.ball.y;
      const d = Math.hypot(dx, dy) || 1;
      dirX = dx / d;
      dirY = dy / d;
      speed = Math.min(760, Math.max(430, d * 1.54 + (isThrough ? 120 : 40)));
    }

    this.ball.ownerId = null;
    this.ball.vx = dirX * speed;
    this.ball.vy = dirY * speed;
    this.ball.vz = isThrough ? 140 : 42;
    this.ball.spin = 0;
    carrier.kickCooldown = 0.21;
    soundEngine.kick(0.45);
  }

  private performShot(carrier: PlayerEntity, charge: number) {
    const goalX = carrier.team === 'home' ? PITCH_R : PITCH_L;
    const isHome = carrier.team === 'home';
    const shootStat = isHome ? this.opts.upgrades.shooting * 18 : 0;
    const boosted =
      (isHome && this.stats.homeBoostTimer > 0) || (!isHome && this.stats.awayBoostTimer > 0);

    // EA FC Timed Finishing green sweet spot (66% - 88%)
    const greenTimed =
      (carrier.id === this.p1Id || carrier.id === this.p2Id) &&
      charge >= 0.66 &&
      charge <= 0.88;
    const overcharged = charge > 0.94;

    // Aim assist toward open corner based on facingY, or away from opposing GK
    const oppGk = this.players.find((p) => p.team !== carrier.team && p.role === 'gk');
    let aimOffsetY = Math.max(-52, Math.min(52, carrier.facingY * 58));
    if (Math.abs(carrier.facingY) < 0.25 && oppGk) {
      aimOffsetY = oppGk.y >= PITCH_CY ? -42 : 42;
    }
    if (overcharged) {
      aimOffsetY += (Math.random() - 0.5) * 32;
    }

    const targetY = PITCH_CY + aimOffsetY;
    const dx = goalX - this.ball.x;
    const dy = targetY - this.ball.y;
    const dist = Math.hypot(dx, dy) || 1;

    const timingMult = greenTimed ? 1.22 : overcharged ? 1.05 : 1.0;
    const power = (575 + charge * 355 + shootStat) * (boosted ? 1.15 : 1) * timingMult;
    this.ball.ownerId = null;
    this.ball.vx = (dx / dist) * power;
    this.ball.vy = (dy / dist) * power;
    this.ball.vz = (90 + charge * 175) * (overcharged ? 1.28 : 1);

    // Finesse curl into the corner
    const curlDir = aimOffsetY >= 0 ? -1 : 1;
    this.ball.spin = curlDir * (greenTimed ? 250 : charge * (boosted ? 210 : 115));
    carrier.kickCooldown = 0.25;

    if (isHome) this.stats.homeShots++;
    else this.stats.awayShots++;

    if (greenTimed) {
      this.spawnBurst(this.ball.x, this.ball.y, '#4ade80', 12, 165);
      this.addCallout(carrier.x, carrier.y - 40, 'GREEN TIMING!', '#4ade80');
      this.cam.shake = Math.max(this.cam.shake, 9);
    } else {
      this.cam.shake = Math.max(this.cam.shake, 4 + charge * 6.5);
    }
    soundEngine.kick(greenTimed ? 1.0 : 0.75 + charge * 0.25);
  }

  private performTackle(player: PlayerEntity, moveX = 0, moveY = 0) {
    const defStat = player.team === 'home' ? this.opts.upgrades.defense * 16 : 0;
    const dx = this.ball.x - player.x;
    const dy = this.ball.y - player.y;
    const dist = Math.hypot(dx, dy);
    const inputMag = Math.hypot(moveX, moveY);
    let tx = inputMag > 0.1 ? moveX / inputMag : player.facingX;
    let ty = inputMag > 0.1 ? moveY / inputMag : player.facingY;
    const flen = Math.hypot(tx, ty) || 1;
    tx /= flen;
    ty /= flen;
    if (dist < 64 && dist > 1) {
      const bnx = dx / dist;
      const bny = dy / dist;
      const dot = tx * bnx + ty * bny;
      if (dot >= 0.45) {
        const bx = tx * 0.65 + bnx * 0.35;
        const by = ty * 0.65 + bny * 0.35;
        const blen = Math.hypot(bx, by) || 1;
        tx = bx / blen;
        ty = by / blen;
      }
    }
    const lungeSpeed = 440 + defStat;
    player.vx = tx * lungeSpeed;
    player.vy = ty * lungeSpeed;
    player.facingX = tx;
    player.facingY = ty;
    player.tackleTimer = 0.17;
    player.tackleCooldown = 0.48;
    this.spawnBurst(player.x, player.y + 12, '#86efac', 6, 85);
    soundEngine.kick(0.28);
  }

  private updateAiPlayer(p: PlayerEntity, dt: number, decide: boolean) {
    const isHome = p.team === 'home';
    const oppSkill = (this.opts.awayTeam.rating - 60) / 35; // ~0.05..0.9
    const teamMult = isHome ? 1 + this.opts.upgrades.pace * 0.015 : 0.88 + oppSkill * 0.24;

    if (p.role === 'gk') {
      // FC-style angle narrowing with smooth lateral tracking & natural ball-watching stance
      const baseGoalX = isHome ? PITCH_L + 26 : PITCH_R - 26;
      const distFromGoalLine = Math.abs(this.ball.x - baseGoalX);
      const threat = Math.max(0, Math.min(1, (340 - distFromGoalLine) / 220));
      const stepOut = (isHome ? 20 : -20) * threat;
      const goalX = baseGoalX + stepOut;
      const targetY = Math.max(GOAL_TOP + 16, Math.min(GOAL_BOT - 16, this.ball.y * 0.64 + PITCH_CY * 0.36));
      const dx = goalX - p.x;
      const dy = targetY - p.y;
      const gkBlend = Math.min(1, dt * 8.5);
      p.vx += (dx * 5.6 - p.vx) * gkBlend;
      p.vy += (dy * 5.2 - p.vy) * gkBlend;

      const bdx = this.ball.x - p.x;
      const bdy = this.ball.y - p.y;
      const bdist = Math.hypot(bdx, bdy) || 1;
      const lookFx = (isHome ? 1 : -1) * 0.72 + (bdx / bdist) * 0.28;
      const lookFy = (bdy / bdist) * 0.28;
      const lookLen = Math.hypot(lookFx, lookFy) || 1;
      const gkTurn = Math.min(1, dt * 8);
      const fx = p.facingX + (lookFx / lookLen - p.facingX) * gkTurn;
      const fy = p.facingY + (lookFy / lookLen - p.facingY) * gkTurn;
      const flen = Math.hypot(fx, fy) || 1;
      p.facingX = fx / flen;
      p.facingY = fy / flen;

      if (this.ball.ownerId === p.id && p.gkHoldTimer <= 0) {
        this.performPass(p, false);
      }
      return;
    }

    if (p.tackleTimer > 0) {
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      return;
    }
    if (p.skillTimer > 0) {
      p.skillTimer = Math.max(0, p.skillTimer - dt);
      return;
    }
    if (p.stunTimer > 0) return;

    const hasBall = this.ball.ownerId === p.id;
    if (hasBall) {
      const goalX = isHome ? PITCH_R : PITCH_L;
      const distToGoal = Math.hypot(goalX - p.x, PITCH_CY - p.y);
      const dx = goalX - p.x;
      const dy = (PITCH_CY + Math.sin(this.stats.clockSec * 2 + p.number) * 58) - p.y;
      const d = Math.hypot(dx, dy) || 1;
      p.facingX = dx / d;
      p.facingY = dy / d;
      const speed = 224 * teamMult;
      p.vx += (p.facingX * speed - p.vx) * Math.min(1, dt * 8);
      p.vy += (p.facingY * speed - p.vy) * Math.min(1, dt * 8);

      if (decide) {
        if (distToGoal < 285) {
          this.performShot(p, 0.45 + Math.random() * 0.38);
        } else {
          const nearestOpp = this.players
            .filter((o) => o.team !== p.team)
            .reduce((min, o) => Math.min(min, Math.hypot(o.x - p.x, o.y - p.y)), 999);
          if (nearestOpp < 78 && Math.random() < 0.74) {
            this.performPass(p, Math.random() < 0.4);
          }
        }
      }
      return;
    }

    // Off-ball FIFA AI: smoothed tactical lanes, spacing triangles, goal-side jockeying & cover shadows
    let aiState = this.aiOffBallState.get(p.id);
    if (!aiState) {
      aiState = {
        targetX: p.x,
        targetY: p.y,
        laneSign: p.y >= PITCH_CY ? 1 : -1,
      };
      this.aiOffBallState.set(p.id, aiState);
    }

    const teamHasBall = Boolean(this.ball.ownerId?.startsWith(p.team));
    const attackDir = isHome ? 1 : -1;
    const carrier = this.ball.ownerId ? this.players.find((m) => m.id === this.ball.ownerId) : undefined;
    const ownGoalX = isHome ? PITCH_L + 48 : PITCH_R - 48;

    let desiredX = p.homeX + (this.ball.x - PITCH_CX) * 0.42;
    let desiredY = p.homeY + (this.ball.y - PITCH_CY) * 0.34;
    let paceMode: 'sprint' | 'support' | 'jockey' = 'support';
    let jockeyBall = false;
    let urgentPress = false;

    if (teamHasBall && carrier) {
      const carrierProgress = isHome
        ? (carrier.x - PITCH_L) / (PITCH_R - PITCH_L)
        : (PITCH_R - carrier.x) / (PITCH_R - PITCH_L);

      // Update lane preference with generous hysteresis so runs never whip across pitch
      if (carrier.y < PITCH_CY - 62) aiState.laneSign = 1;
      else if (carrier.y > PITCH_CY + 62) aiState.laneSign = -1;

      if (p.role === 'fwd') {
        const stretchDist = carrierProgress < 0.65 ? 165 + (1 - carrierProgress) * 45 : 108;
        const rawFwdX = carrier.x + attackDir * stretchDist;
        desiredX = isHome
          ? Math.min(PITCH_R - 86, Math.max(PITCH_CX - 110, rawFwdX))
          : Math.max(PITCH_L + 86, Math.min(PITCH_CX + 110, rawFwdX));

        // Curve away from nearest defender into open half-space / back-post lane
        let laneY = PITCH_CY + aiState.laneSign * (carrierProgress > 0.72 ? 105 : 130);
        const blocker = this.players
          .filter((o) => o.team !== p.team && o.role !== 'gk')
          .sort((a, b) => Math.hypot(a.x - desiredX, a.y - laneY) - Math.hypot(b.x - desiredX, b.y - laneY))[0];
        if (blocker && Math.hypot(blocker.x - desiredX, blocker.y - laneY) < 76) {
          laneY += (laneY >= blocker.y ? 1 : -1) * 34;
        }
        desiredY = laneY;
        if (Math.hypot(desiredX - p.x, desiredY - p.y) > 95) {
          paceMode = 'sprint';
        }
      } else if (p.role === 'mid') {
        // Offer an open diagonal triangle passing option (avoiding carrier & forward lane)
        const fwdMate = this.players.find((m) => m.team === p.team && m.role === 'fwd' && m.id !== p.id);
        let triSign = aiState.laneSign;
        if (carrier.y > PITCH_CY + 55) triSign = -1;
        else if (carrier.y < PITCH_CY - 55) triSign = 1;
        else if (fwdMate && Math.abs(fwdMate.x - (carrier.x + attackDir * 85)) < 140) {
          triSign = fwdMate.y >= PITCH_CY ? -1 : 1;
        }
        aiState.laneSign = triSign;

        if (carrier.role === 'gk') {
          desiredX = carrier.x + attackDir * 175;
          desiredY = PITCH_CY + triSign * 92;
        } else {
          const depthOffset = carrierProgress > 0.74 ? -42 : 76;
          desiredX = carrier.x + attackDir * depthOffset;
          desiredY = Math.max(PITCH_T + 56, Math.min(PITCH_B - 56, carrier.y + triSign * 126));
        }
      } else {
        // Defender acts as composed pivot / recycle option behind play without over-pushing
        const maxPushX = isHome ? PITCH_R - 245 : PITCH_L + 245;
        const minBackX = isHome ? PITCH_L + 95 : PITCH_R - 95;
        const pivotX =
          carrier.role === 'gk'
            ? p.homeX + attackDir * 35
            : carrier.x - attackDir * 145;
        desiredX = isHome
          ? Math.min(maxPushX, Math.max(minBackX, pivotX))
          : Math.max(maxPushX, Math.min(minBackX, pivotX));
        desiredY = PITCH_CY + (PITCH_CY - carrier.y) * 0.28 + aiState.laneSign * 34;
      }

      // Teammate anti-bunching separation so attacking teammates spread into clear passing lanes
      for (const mate of this.players) {
        if (mate.team !== p.team || mate.id === p.id || mate.role === 'gk') continue;
        const mdx = desiredX - mate.x;
        const mdy = desiredY - mate.y;
        const mdist = Math.hypot(mdx, mdy);
        const minSpace = mate.id === carrier.id ? 92 : 112;
        if (mdist > 1 && mdist < minSpace) {
          const push = (minSpace - mdist) * 0.58;
          desiredX += (mdx / mdist) * push;
          desiredY += (mdy / mdist) * push;
        }
      }
    } else {
      // Defending / Loose ball: assign closest AI presser with 38px hysteresis + cover shadow teammate
      const predBallX = this.ball.x + this.ball.vx * 0.16;
      const predBallY = this.ball.y + this.ball.vy * 0.16;
      const teamOutfield = this.players
        .filter((m) => m.team === p.team && m.role !== 'gk' && m.id !== this.p1Id && m.id !== this.p2Id)
        .sort(
          (a, b) =>
            Math.hypot(a.x - predBallX, a.y - predBallY) -
            Math.hypot(b.x - predBallX, b.y - predBallY)
        );
      let closest = teamOutfield[0];
      const currentPressId = isHome ? this.homePressingAiId : this.awayPressingAiId;
      const prevPresser = currentPressId
        ? teamOutfield.find((m) => m.id === currentPressId)
        : undefined;
      if (prevPresser && closest && prevPresser.id !== closest.id) {
        const prevDist = Math.hypot(prevPresser.x - predBallX, prevPresser.y - predBallY);
        const bestDist = Math.hypot(closest.x - predBallX, closest.y - predBallY);
        if (prevDist - bestDist < 38) {
          closest = prevPresser;
        }
      }
      if (isHome) this.homePressingAiId = closest?.id ?? null;
      else this.awayPressingAiId = closest?.id ?? null;

      const cover = teamOutfield.find((m) => m.id !== closest?.id);
      const isLooseBall = !this.ball.ownerId;

      if (closest && closest.id === p.id) {
        if (isLooseBall) {
          desiredX = this.ball.x + this.ball.vx * 0.22;
          desiredY = this.ball.y + this.ball.vy * 0.22;
          paceMode = 'sprint';
          urgentPress = true;
        } else {
          // Goal-side contain/jockey approach instead of blindly trailing behind the carrier
          const distToBallNow = Math.hypot(this.ball.x - p.x, this.ball.y - p.y);
          const btgX = ownGoalX - this.ball.x;
          const btgY = PITCH_CY - this.ball.y;
          const btgLen = Math.hypot(btgX, btgY) || 1;
          const shade = distToBallNow > 30 ? Math.min(18, distToBallNow * 0.24) : 0;
          desiredX = this.ball.x + this.ball.vx * 0.08 + (btgX / btgLen) * shade;
          desiredY = this.ball.y + this.ball.vy * 0.08 + (btgY / btgLen) * shade;
          jockeyBall = true;
          urgentPress = distToBallNow < 42;
          paceMode = distToBallNow > 95 ? 'sprint' : distToBallNow > 32 ? 'jockey' : 'support';

          const bdx = this.ball.x - p.x;
          const bdy = this.ball.y - p.y;
          const distBall = Math.hypot(bdx, bdy);
          const alignedWithBall =
            distBall > 1 ? (bdx / distBall) * p.facingX + (bdy / distBall) * p.facingY > 0.2 : false;
          if (
            distBall < 58 &&
            alignedWithBall &&
            this.ball.ownerId &&
            !this.ball.ownerId.startsWith(p.team) &&
            p.tackleCooldown <= 0 &&
            decide
          ) {
            const chance = distBall < 26 ? 1.0 : isHome ? 0.62 : 0.48 + oppSkill * 0.35;
            if (Math.random() < chance) {
              this.performTackle(p, bdx, bdy);
            }
          }
        }
      } else if (cover && cover.id === p.id) {
        if (isLooseBall && this.ball.lastTouchTeam === p.team && closest) {
          // Teammate is collecting loose ball -> drift into nearby attacking triangle
          desiredX = predBallX + attackDir * 90;
          desiredY = PITCH_CY + aiState.laneSign * 118;
        } else {
          // Zonal cover shadow blended with goal-side marking of most dangerous off-ball attacker
          const coverX = this.ball.x * 0.50 + ownGoalX * 0.50;
          const coverY = this.ball.y * 0.58 + PITCH_CY * 0.42;
          const dangerousOpp = this.players
            .filter((o) => o.team !== p.team && o.role !== 'gk' && o.id !== this.ball.ownerId)
            .sort((a, b) => (isHome ? a.x - b.x : b.x - a.x))[0];
          if (dangerousOpp) {
            const markX = dangerousOpp.x + (ownGoalX - dangerousOpp.x) * 0.24;
            const markY = dangerousOpp.y + (PITCH_CY - dangerousOpp.y) * 0.16;
            desiredX = coverX * 0.55 + markX * 0.45;
            desiredY = coverY * 0.55 + markY * 0.45;
          } else {
            desiredX = coverX;
            desiredY = coverY;
          }
          if (Math.hypot(desiredX - p.x, desiredY - p.y) > 125) {
            paceMode = 'sprint';
          }
        }
      }
    }

    desiredX = Math.max(PITCH_L + 35, Math.min(PITCH_R - 35, desiredX));
    desiredY = Math.max(PITCH_T + 28, Math.min(PITCH_B - 28, desiredY));

    // Exponentially damp tactical target so runs curve organically with zero abrupt U-turns
    const targetSmoothRate = urgentPress ? 14 : 5.2;
    const targetAlpha = Math.min(1, dt * targetSmoothRate);
    aiState.targetX += (desiredX - aiState.targetX) * targetAlpha;
    aiState.targetY += (desiredY - aiState.targetY) * targetAlpha;

    const dx = aiState.targetX - p.x;
    const dy = aiState.targetY - p.y;
    const dist = Math.hypot(dx, dy);

    const toBallX = this.ball.x - p.x;
    const toBallY = this.ball.y - p.y;
    const toBallDist = Math.hypot(toBallX, toBallY) || 1;
    const ballFx = toBallX / toBallDist;
    const ballFy = toBallY / toBallDist;

    if (dist > 8) {
      const baseSpeed =
        (paceMode === 'sprint' ? 232 : paceMode === 'jockey' ? 172 : 186) * teamMult;
      const arrivalScale = dist < 44 && !urgentPress ? Math.max(0.32, (dist - 8) / 36) : 1.0;
      const speed = baseSpeed * arrivalScale;
      const nx = dx / dist;
      const ny = dy / dist;
      const steerRate = paceMode === 'sprint' ? 6.8 : jockeyBall ? 7.6 : 5.6;
      const steerAlpha = Math.min(1, dt * steerRate);
      p.vx += (nx * speed - p.vx) * steerAlpha;
      p.vy += (ny * speed - p.vy) * steerAlpha;

      // Body orientation: square up to ball when jockeying/settling, otherwise open slightly along run
      let goalFx = nx;
      let goalFy = ny;
      const curSpd = Math.hypot(p.vx, p.vy);
      if (jockeyBall && dist < 85) {
        goalFx = ballFx * 0.8 + nx * 0.2;
        goalFy = ballFy * 0.8 + ny * 0.2;
      } else if (dist < 42 || curSpd < 65) {
        goalFx = ballFx;
        goalFy = ballFy;
      } else {
        goalFx = nx * 0.86 + ballFx * 0.14;
        goalFy = ny * 0.86 + ballFy * 0.14;
      }
      const glen = Math.hypot(goalFx, goalFy) || 1;
      const turnAlpha = Math.min(1, dt * 10);
      const fx = p.facingX + (goalFx / glen - p.facingX) * turnAlpha;
      const fy = p.facingY + (goalFy / glen - p.facingY) * turnAlpha;
      const flen = Math.hypot(fx, fy) || 1;
      p.facingX = fx / flen;
      p.facingY = fy / flen;
    } else {
      p.vx *= Math.pow(0.02, dt);
      p.vy *= Math.pow(0.02, dt);
      const turnAlpha = Math.min(1, dt * 9);
      const fx = p.facingX + (ballFx - p.facingX) * turnAlpha;
      const fy = p.facingY + (ballFy - p.facingY) * turnAlpha;
      const flen = Math.hypot(fx, fy) || 1;
      p.facingX = fx / flen;
      p.facingY = fy / flen;
    }
  }

  private integratePlayer(p: PlayerEntity, dt: number) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.x = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, p.x));
    p.y = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, p.y));
    const speed = Math.hypot(p.vx, p.vy);
    p.stride += speed * dt * 0.045;
  }

  private completeSteal(challenger: PlayerEntity, carrier: PlayerEntity, isLungeTackle: boolean) {
    this.ball.ownerId = challenger.id;
    this.ball.lastTouchTeam = challenger.team;
    challenger.tackleTimer = 0;
    const spd = Math.hypot(challenger.vx, challenger.vy);
    if (spd > 250) {
      challenger.vx = (challenger.vx / spd) * 245;
      challenger.vy = (challenger.vy / spd) * 245;
    }
    carrier.stunTimer = isLungeTackle ? 0.18 : 0.14;
    carrier.kickCooldown = 0.28;

    if (challenger.role !== 'gk') {
      if (challenger.team === 'home' && challenger.id !== this.p1Id && challenger.id !== this.p2Id) {
        this.p1Id = challenger.id;
      } else if (
        (this.opts.controlMode === 'versus' || this.opts.controlMode === 'online') &&
        challenger.team === 'away' &&
        challenger.id !== this.p2Id
      ) {
        this.p2Id = challenger.id;
      }
    }

    this.spawnBurst(this.ball.x, this.ball.y, '#86efac', 7, 110);
    if (isLungeTackle) {
      this.addCallout(challenger.x, challenger.y - 36, 'TACKLE!', '#4ade80');
    } else {
      this.addCallout(challenger.x, challenger.y - 36, 'STEAL!', '#38bdf8');
    }
    soundEngine.kick(0.38);
  }

  private resolvePlayerCollisions() {
    for (let i = 0; i < this.players.length; i++) {
      for (let j = i + 1; j < this.players.length; j++) {
        const a = this.players[i];
        const b = this.players[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const minDist = 21;
        const nx = dx / dist;
        const ny = dy / dist;

        // Check active tackles (28px poke reach) & front/ball-side standing steals (23px)
        if (a.team !== b.team) {
          if (this.ball.ownerId === b.id) {
            const aTackling = a.tackleTimer > 0 && b.skillTimer <= 0 && b.stunTimer <= 0 && dist < 28;
            const bDistToBall = Math.hypot(this.ball.x - a.x, this.ball.y - a.y);
            const ballSideDot = nx * a.facingX + ny * a.facingY;
            const aStandingSteal =
              dist < 23 &&
              a.kickCooldown <= 0 &&
              a.stunTimer <= 0 &&
              b.kickCooldown <= 0 &&
              b.skillTimer <= 0 &&
              b.role !== 'gk' &&
              (bDistToBall < 19 || ballSideDot > 0.1);
            if (aTackling || aStandingSteal) {
              this.completeSteal(a, b, aTackling);
            }
          } else if (this.ball.ownerId === a.id) {
            const bTackling = b.tackleTimer > 0 && a.skillTimer <= 0 && a.stunTimer <= 0 && dist < 28;
            const aDistToBall = Math.hypot(this.ball.x - b.x, this.ball.y - b.y);
            const ballSideDot = -nx * b.facingX + -ny * b.facingY;
            const bStandingSteal =
              dist < 23 &&
              b.kickCooldown <= 0 &&
              b.stunTimer <= 0 &&
              a.kickCooldown <= 0 &&
              a.skillTimer <= 0 &&
              a.role !== 'gk' &&
              (aDistToBall < 19 || ballSideDot > 0.1);
            if (bTackling || bStandingSteal) {
              this.completeSteal(b, a, bTackling);
            }
          }
        }

        if (dist < minDist) {
          const push = (minDist - dist) * 0.38;
          const slide = push * 0.22;
          const px = -ny;
          const py = nx;
          a.x = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, a.x - nx * push - px * slide));
          a.y = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, a.y - ny * push - py * slide));
          b.x = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, b.x + nx * push + px * slide));
          b.y = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, b.y + ny * push + py * slide));
        }
      }
    }
  }

  private updateBallPhysics(dt: number, celebrating: boolean) {
    if (this.ball.ownerId && !celebrating) {
      const owner = this.players.find((p) => p.id === this.ball.ownerId);
      if (owner) {
        const dribbleTouch = 14 + Math.abs(Math.sin(owner.stride)) * 3.8;
        const targetBx = owner.x + owner.facingX * dribbleTouch;
        const targetBy = owner.y + owner.facingY * dribbleTouch;
        const gap = Math.hypot(targetBx - this.ball.x, targetBy - this.ball.y);
        if (gap > 2 && gap < 60) {
          const cushion = Math.min(1, dt * 24);
          this.ball.x += (targetBx - this.ball.x) * cushion;
          this.ball.y += (targetBy - this.ball.y) * cushion;
        } else {
          this.ball.x = targetBx;
          this.ball.y = targetBy;
        }
        this.ball.z = 0;
        this.ball.vx = owner.vx;
        this.ball.vy = owner.vy;
        this.ball.vz = 0;
        this.ball.lastTouchTeam = owner.team;
        this.ball.trail = [];
        return;
      }
      this.ball.ownerId = null;
    }

    // Free ball motion
    this.ball.trail.push({ x: this.ball.x, y: this.ball.y, z: this.ball.z });
    if (this.ball.trail.length > 9) this.ball.trail.shift();

    // Subtle Magnus curve from spin
    if (Math.abs(this.ball.spin) > 5) {
      const speed = Math.hypot(this.ball.vx, this.ball.vy) || 1;
      const perpX = -this.ball.vy / speed;
      const perpY = this.ball.vx / speed;
      this.ball.vx += perpX * this.ball.spin * dt;
      this.ball.vy += perpY * this.ball.spin * dt;
      this.ball.spin *= Math.pow(0.45, dt);
    }

    this.ball.x += this.ball.vx * dt;
    this.ball.y += this.ball.vy * dt;
    this.ball.z += this.ball.vz * dt;
    this.ball.vz -= 540 * dt; // Gravity

    if (this.ball.z <= 0) {
      this.ball.z = 0;
      if (Math.abs(this.ball.vz) > 45) {
        this.ball.vz = -this.ball.vz * 0.56;
      } else {
        this.ball.vz = 0;
      }
      // Turf drag
      this.ball.vx *= Math.pow(0.24, dt);
      this.ball.vy *= Math.pow(0.24, dt);
    } else {
      // Air drag
      this.ball.vx *= Math.pow(0.72, dt);
      this.ball.vy *= Math.pow(0.72, dt);
    }

    // Touchlines (top/bottom)
    if (this.ball.y < PITCH_T + 8) {
      this.ball.y = PITCH_T + 8;
      this.ball.vy = Math.abs(this.ball.vy) * 0.72;
    } else if (this.ball.y > PITCH_B - 8) {
      this.ball.y = PITCH_B - 8;
      this.ball.vy = -Math.abs(this.ball.vy) * 0.72;
    }

    if (celebrating) {
      // Keep inside goal net during celebration
      if (this.ball.x < PITCH_L - GOAL_DEPTH + 10) {
        this.ball.x = PITCH_L - GOAL_DEPTH + 10;
        this.ball.vx = Math.abs(this.ball.vx) * 0.3;
      } else if (this.ball.x > PITCH_R + GOAL_DEPTH - 10) {
        this.ball.x = PITCH_R + GOAL_DEPTH - 10;
        this.ball.vx = -Math.abs(this.ball.vx) * 0.3;
      }
      return;
    }

    // Goal detection & posts
    const inGoalMouthY = this.ball.y > GOAL_TOP + 8 && this.ball.y < GOAL_BOT - 8;
    const nearTopPost = Math.abs(this.ball.y - GOAL_TOP) <= 10;
    const nearBotPost = Math.abs(this.ball.y - GOAL_BOT) <= 10;

    if (this.ball.x <= PITCH_L && (nearTopPost || nearBotPost) && this.ball.x >= PITCH_L - 14) {
      this.ball.vx = Math.abs(this.ball.vx) * 0.8 + 90;
      this.cam.shake = 9;
      this.addCallout(PITCH_L + 30, this.ball.y - 16, 'WOODWORK!', '#f87171');
      soundEngine.postHit();
    } else if (this.ball.x >= PITCH_R && (nearTopPost || nearBotPost) && this.ball.x <= PITCH_R + 14) {
      this.ball.vx = -Math.abs(this.ball.vx) * 0.8 - 90;
      this.cam.shake = 9;
      this.addCallout(PITCH_R - 30, this.ball.y - 16, 'WOODWORK!', '#f87171');
      soundEngine.postHit();
    }

    if (this.ball.x < PITCH_L - 8 && inGoalMouthY) {
      this.triggerGoal('away');
      this.leftNetRipple = { y: this.ball.y, strength: 16, time: 0 };
      return;
    }
    if (this.ball.x > PITCH_R + 8 && inGoalMouthY) {
      this.triggerGoal('home');
      this.rightNetRipple = { y: this.ball.y, strength: 16, time: 0 };
      return;
    }

    // End lines outside goal
    if (this.ball.x < PITCH_L + 8 && !inGoalMouthY) {
      this.ball.x = PITCH_L + 8;
      this.ball.vx = Math.abs(this.ball.vx) * 0.65;
    } else if (this.ball.x > PITCH_R - 8 && !inGoalMouthY) {
      this.ball.x = PITCH_R - 8;
      this.ball.vx = -Math.abs(this.ball.vx) * 0.65;
    }

    // Ball pickup, GK diving parries & one-touch controls
    if (this.ball.z < 28) {
      const ballSpeed = Math.hypot(this.ball.vx, this.ball.vy);
      for (const p of this.players) {
        if (p.kickCooldown > 0 || p.stunTimer > 0) continue;
        const catchRadius = p.role === 'gk' ? 32 : 22;
        const dist = Math.hypot(this.ball.x - p.x, this.ball.y - p.y);
        if (dist < catchRadius) {
          // FC-style Goalkeeper diving parry on scorching shots
          if (p.role === 'gk' && ballSpeed > 520 && this.ball.lastTouchTeam !== p.team && Math.random() < 0.62) {
            const outDir = p.team === 'home' ? 1 : -1;
            const deflectY = (this.ball.y >= p.y ? 1 : -1) * (220 + Math.random() * 140);
            this.ball.vx = outDir * (260 + Math.random() * 120);
            this.ball.vy = deflectY;
            this.ball.vz = 95;
            this.ball.spin = 0;
            this.ball.lastTouchTeam = p.team;
            p.kickCooldown = 0.34;
            this.cam.shake = Math.max(this.cam.shake, 7);
            this.spawnBurst(p.x, p.y, '#fde047', 10, 140);
            this.addCallout(p.x, p.y - 36, 'GREAT SAVE!', '#fde047');
            soundEngine.save();
            break;
          }

          this.ball.ownerId = p.id;
          this.ball.lastTouchTeam = p.team;

          if (p.role === 'gk') {
            p.gkHoldTimer = 0.42;
            if (ballSpeed > 340) {
              this.addCallout(p.x, p.y - 34, 'SAFE HANDS', '#38bdf8');
              soundEngine.save();
            }
            break;
          }

          // Auto-switch on pickup
          if (p.team === 'home' && p.id !== this.p1Id && p.id !== this.p2Id) {
            this.p1Id = p.id;
          } else if (
            (this.opts.controlMode === 'versus' || this.opts.controlMode === 'online') &&
            p.team === 'away' &&
            p.id !== this.p2Id
          ) {
            this.p2Id = p.id;
          }

          // FC-style One-Touch Pass when buffered just before receiving!
          const buf = p.id === this.p1Id ? this.p1Buffer : p.id === this.p2Id ? this.p2Buffer : null;
          if (buf && (buf.action === 'pass' || buf.action === 'through') && buf.timer > 0) {
            this.performPass(p, buf.action === 'through');
            buf.action = null;
            buf.timer = 0;
          }
          break;
        }
      }
    }
  }

  private triggerGoal(scoringTeam: 'home' | 'away') {
    if (scoringTeam === 'home') this.stats.homeGoals++;
    else this.stats.awayGoals++;
    this.stats.phase = 'goal';
    this.stats.goalScorerTeam = scoringTeam;
    this.stats.phaseTimer = 2.1;
    this.ball.vx *= 0.35;
    this.ball.vy *= 0.35;
    this.cam.shake = 12;
    this.spawnBurst(this.ball.x, this.ball.y, '#fde047', 18, 190);
    this.spawnBurst(this.ball.x, this.ball.y, '#38bdf8', 14, 165);
    soundEngine.goal();
    this.opts.onGoal(scoringTeam);
  }

  private updateCamera(dt: number) {
    const leadSmooth = Math.min(1, dt * 5.0);
    this.camLeadVx += (this.ball.vx - this.camLeadVx) * leadSmooth;
    this.camLeadVy += (this.ball.vy - this.camLeadVy) * leadSmooth;
    const leadX = this.ball.x + Math.max(-92, Math.min(92, this.camLeadVx * 0.14));
    const leadY = this.ball.y + Math.max(-64, Math.min(64, this.camLeadVy * 0.1));

    const nearBox = this.ball.x < PITCH_L + 230 || this.ball.x > PITCH_R - 230;
    const targetZoom = this.stats.phase === 'goal' ? 1.24 : nearBox ? 1.11 : 1.02;

    this.cam.x += (leadX - this.cam.x) * Math.min(1, dt * 5.4);
    this.cam.y += (leadY - this.cam.y) * Math.min(1, dt * 5.4);
    this.cam.zoom += (targetZoom - this.cam.zoom) * Math.min(1, dt * 3.0);

    if (this.cam.shake > 0.1) {
      this.cam.shake *= Math.pow(0.015, dt);
    } else {
      this.cam.shake = 0;
    }
  }

  public exportSnapshot(seq: number): H2HSnapshot {
    const r = (n: number) => Math.round(n * 10) / 10;
    const rMs = (n: number) => Math.round(n * 1000) / 1000;
    const t = typeof performance !== 'undefined' ? Math.round(performance.now()) : Date.now();
    return {
      seq,
      t,
      ball: {
        x: r(this.ball.x),
        y: r(this.ball.y),
        z: r(this.ball.z),
        vx: r(this.ball.vx),
        vy: r(this.ball.vy),
        vz: r(this.ball.vz),
        ownerId: this.ball.ownerId,
        lastTouchTeam: this.ball.lastTouchTeam,
      },
      players: this.players.map((p) => [
        p.id,
        r(p.x),
        r(p.y),
        r(p.vx),
        r(p.vy),
        r(p.facingX),
        r(p.facingY),
        Math.round(p.stamina),
        r(p.tackleTimer),
        r(p.stunTimer),
        r(p.kickCooldown),
        r(p.skillTimer),
      ]),
      p1Id: this.p1Id,
      p2Id: this.p2Id,
      stats: {
        homeGoals: this.stats.homeGoals,
        awayGoals: this.stats.awayGoals,
        homeShots: this.stats.homeShots,
        awayShots: this.stats.awayShots,
        homePossessionTicks: this.stats.homePossessionTicks,
        awayPossessionTicks: this.stats.awayPossessionTicks,
        clockSec: rMs(this.stats.clockSec),
        half: this.stats.half,
        phase: this.stats.phase,
        goalScorerTeam: this.stats.goalScorerTeam,
        phaseTimer: r(this.stats.phaseTimer),
        ostPowerCharge: Math.round(this.stats.ostPowerCharge),
        homeBoostTimer: r(this.stats.homeBoostTimer),
        awayBoostTimer: r(this.stats.awayBoostTimer),
        shotCharge: r(this.stats.shotCharge),
        p2ShotCharge: r(this.stats.p2ShotCharge),
      },
    };
  }

  public ingestRemoteSnapshot(
    snap: H2HSnapshot,
    recvMsRaw?: number,
    guestInput?: InputState,
    isPaused = false
  ) {
    if (this.remoteLastSeq >= 0 && snap.seq <= this.remoteLastSeq) return;

    const recvMs = recvMsRaw ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const prevPhase = this.stats.phase;
    const isFirstSnap = this.remoteLastSeq < 0;
    const isResetEdge =
      isFirstSnap ||
      (prevPhase !== snap.stats.phase &&
        (snap.stats.phase === 'kickoff' || snap.stats.phase === 'halftime'));
    if (isResetEdge) {
      this.remoteResetEdge = true;
      this.remotePrevHostClockSec = null;
      this.guestLocalKickGraceTimer = 0;
      this.guestLocalWasShooting = false;
      this.guestLocalSwitchGraceTimer = 0;
      this.guestExpectedP2Id = null;
    }

    const activeGuestP2 = this.guestExpectedP2Id ?? this.remotePrevP2Id;
    if (
      !isResetEdge &&
      this.guestLocalSwitchGraceTimer > 0 &&
      (snap.p2Id === this.guestExpectedP2Id || snap.ball.ownerId?.startsWith('away'))
    ) {
      this.guestLocalSwitchGraceTimer = 0;
      this.guestExpectedP2Id = null;
    }

    const effectiveSnapP2Id =
      !isResetEdge && this.guestLocalSwitchGraceTimer > 0 && this.guestExpectedP2Id
        ? this.guestExpectedP2Id
        : snap.p2Id;
    const switchedControlled =
      this.remotePrevP2Id !== null && effectiveSnapP2Id !== this.remotePrevP2Id;

    if (switchedControlled) {
      this.remoteSwitchedControlled = true;
      if (this.remotePrevP2Id) {
        this.remoteReleasedP2Timers.set(this.remotePrevP2Id, 0.35);
      }
    }

    // Strip burst/arrival jitter using Host monotonic timestamp t or Host clockSec delta + asymmetric min-filter
    let sampleTimeMs = recvMs;
    const hasHostClock = typeof snap.t === 'number' && Number.isFinite(snap.t);
    const prevFrame = this.remoteTimeline[this.remoteTimeline.length - 1];
    if (hasHostClock) {
      const rawOffset = recvMs - snap.t!;
      if (
        this.remoteClockOffsetMs === null ||
        rawOffset < this.remoteClockOffsetMs - 1500 ||
        rawOffset > this.remoteClockOffsetMs + 2500
      ) {
        this.remoteClockOffsetMs = rawOffset;
      } else if (rawOffset < this.remoteClockOffsetMs) {
        this.remoteClockOffsetMs = this.remoteClockOffsetMs * 0.72 + rawOffset * 0.28;
      } else {
        this.remoteClockOffsetMs = this.remoteClockOffsetMs * 0.97 + rawOffset * 0.03;
      }
      sampleTimeMs = snap.t! + this.remoteClockOffsetMs;
    } else if (
      prevFrame &&
      !isResetEdge &&
      prevPhase === 'playing' &&
      snap.stats.phase === 'playing' &&
      this.remotePrevHostClockSec !== null
    ) {
      const simDeltaMs = (snap.stats.clockSec - this.remotePrevHostClockSec) * 1000;
      if (simDeltaMs >= 16 && simDeltaMs <= 1200) {
        const arrivalGap = sampleTimeMs - prevFrame.recvMs;
        if (arrivalGap < simDeltaMs * 0.65) {
          sampleTimeMs = Math.min(recvMs + 320, prevFrame.recvMs + simDeltaMs);
        }
      }
    }
    this.remotePrevHostClockSec = snap.stats.clockSec;

    if (prevFrame && !isResetEdge && sampleTimeMs <= prevFrame.recvMs + 2) {
      sampleTimeMs = prevFrame.recvMs + 4;
    }

    if (isFirstSnap && !hasHostClock) {
      // Firestore / low-rate relay snapshots lack sub-frame Host timestamps; buffer slightly above one relay interval
      this.remoteInterpDelayMs = Math.max(this.remoteInterpDelayMs, 165);
    }

    if (prevFrame && !isResetEdge) {
      const rawGapMs = sampleTimeMs - prevFrame.recvMs;
      if (rawGapMs >= 14) {
        const gapMs = Math.min(300, rawGapMs);
        const targetDelay = hasHostClock
          ? Math.max(44, Math.min(130, gapMs * 1.12 + 20))
          : Math.max(145, Math.min(235, gapMs * 0.96 + 26));
        const alpha = targetDelay > this.remoteInterpDelayMs ? 0.22 : 0.06;
        this.remoteInterpDelayMs = this.remoteInterpDelayMs * (1 - alpha) + targetDelay * alpha;
      }
    }

    this.remoteLastRecvMs = recvMs;
    this.remoteLastSeq = snap.seq;
    this.remoteSnapAge = 0;
    this.remotePrevP2Id = effectiveSnapP2Id;

    // Trigger goal celebration audio, confetti & net ripple on phase edge
    if (prevPhase !== 'goal' && snap.stats.phase === 'goal') {
      soundEngine.goal();
      this.cam.shake = 12;
      this.spawnBurst(snap.ball.x, snap.ball.y, '#fde047', 18, 190);
      if (snap.stats.goalScorerTeam === 'home') {
        this.rightNetRipple = { y: snap.ball.y, strength: 16, time: 0 };
      } else {
        this.leftNetRipple = { y: snap.ball.y, strength: 16, time: 0 };
      }
    } else if (prevPhase === 'kickoff' && snap.stats.phase === 'playing') {
      soundEngine.whistle(false);
    } else if (
      this.remotePrevOwner &&
      !snap.ball.ownerId &&
      this.remotePrevOwner !== activeGuestP2 &&
      Math.hypot(snap.ball.vx, snap.ball.vy) > 360
    ) {
      const kickSpd = Math.hypot(snap.ball.vx, snap.ball.vy);
      soundEngine.kick(Math.min(1, kickSpd / 850));
    }
    this.remotePrevOwner = snap.ball.ownerId;

    this.remoteBallTarget = {
      x: snap.ball.x,
      y: snap.ball.y,
      z: snap.ball.z,
      vx: snap.ball.vx,
      vy: snap.ball.vy,
      vz: snap.ball.vz,
    };
    if (isResetEdge) {
      this.ball.x = snap.ball.x;
      this.ball.y = snap.ball.y;
      this.ball.z = snap.ball.z;
      this.ball.vx = snap.ball.vx;
      this.ball.vy = snap.ball.vy;
      this.ball.vz = snap.ball.vz;
      this.ball.ownerId = snap.ball.ownerId;
      this.ball.lastTouchTeam = snap.ball.lastTouchTeam;
      this.ball.trail = [];
    }

    const framePlayers = new Map<
      string,
      { x: number; y: number; vx: number; vy: number; fx: number; fy: number }
    >();
    const byId = new Map<string, H2HSnapshot['players'][number]>();
    for (const row of snap.players) {
      byId.set(row[0], row);
      framePlayers.set(row[0], {
        x: Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, row[1])),
        y: Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, row[2])),
        vx: row[3],
        vy: row[4],
        fx: row[5],
        fy: row[6],
      });
    }

    const newFrame = {
      recvMs: sampleTimeMs,
      ball: {
        x: snap.ball.x,
        y: snap.ball.y,
        z: snap.ball.z,
        vx: snap.ball.vx,
        vy: snap.ball.vy,
        vz: snap.ball.vz,
        ownerId: snap.ball.ownerId,
        lastTouchTeam: snap.ball.lastTouchTeam,
      },
      players: framePlayers,
    };

    if (isResetEdge) {
      this.remoteTimeline = [newFrame];
      this.remoteRenderClockMs = sampleTimeMs - this.remoteInterpDelayMs;
    } else {
      this.remoteTimeline.push(newFrame);
      if (this.remoteTimeline.length > 16) {
        this.remoteTimeline.shift();
      }
      if (this.remoteRenderClockMs === 0 || isPaused) {
        this.remoteRenderClockMs = sampleTimeMs - this.remoteInterpDelayMs;
      }
    }

    const guestSteering = Boolean(guestInput && Math.hypot(guestInput.moveX, guestInput.moveY) > 0.05);
    const guestMovingOrCoasting = guestSteering || this.guestIdleTimer < 0.32;

    this.players.forEach((p) => {
      const row = byId.get(p.id);
      if (!row) return;
      const [, tx, ty, vx, vy, fx, fy, stamina, tackleT, stunT, kickC, skillT] = row;
      this.remotePlayerTargets.set(p.id, {
        x: Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, tx)),
        y: Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, ty)),
        vx,
        vy,
      });
      const isControlledGuest =
        p.id === effectiveSnapP2Id &&
        !isPaused &&
        !switchedControlled &&
        snap.stats.phase === 'playing';
      const guestSettledIdle = isControlledGuest && !guestSteering && Math.hypot(p.vx, p.vy) < 40;
      const localPredicting =
        isControlledGuest &&
        (guestMovingOrCoasting || guestSettledIdle || stunT > 0 || tackleT > 0 || (skillT ?? 0) > 0);
      if (isResetEdge) {
        p.x = tx;
        p.y = ty;
        p.vx = vx;
        p.vy = vy;
      } else if (switchedControlled && p.id === effectiveSnapP2Id) {
        if (guestSteering) {
          p.vx *= 0.4;
          p.vy *= 0.4;
        } else {
          p.vx = vx * 0.35;
          p.vy = vy * 0.35;
        }
      } else if (isControlledGuest && stunT > 0 && p.stunTimer <= 0) {
        p.vx *= 0.7;
        p.vy *= 0.7;
      }
      if (!localPredicting) {
        if (isResetEdge) {
          p.facingX = fx;
          p.facingY = fy;
        }
        p.stamina = stamina;
      } else if (guestSettledIdle) {
        p.stamina = stamina;
      }
      if (isControlledGuest && snap.ball.ownerId === p.id && tackleT === 0) {
        this.guestLocalTackleTimer = 0;
        p.tackleTimer = 0;
      } else if (isControlledGuest && this.guestLocalTackleCd > 0.25) {
        p.tackleTimer = Math.max(this.guestLocalTackleTimer, 0);
      } else {
        p.tackleTimer = tackleT;
      }
      if (isControlledGuest && this.guestLocalSkillCd > 0.35) {
        p.skillTimer = Math.max(this.guestLocalSkillTimer, 0);
      } else {
        p.skillTimer = skillT ?? 0;
      }
      p.stunTimer = stunT;
      if (isControlledGuest && this.guestLocalKickGraceTimer > 0) {
        p.kickCooldown = Math.max(p.kickCooldown, kickC);
      } else {
        p.kickCooldown = kickC;
      }
    });

    const prevLocalShotCharge = this.stats.p2ShotCharge;
    this.p1Id = snap.p1Id;
    this.p2Id = effectiveSnapP2Id;
    this.stats = { ...snap.stats };
    if (
      !isResetEdge &&
      !isPaused &&
      guestInput?.shootHeld &&
      this.guestLocalWasShooting &&
      snap.ball.ownerId === effectiveSnapP2Id
    ) {
      this.stats.p2ShotCharge = Math.max(prevLocalShotCharge, snap.stats.p2ShotCharge);
    } else if (!isResetEdge && this.guestLocalKickGraceTimer > 0) {
      this.stats.p2ShotCharge = 0;
    }
  }

  private predictGuestPass(carrier: PlayerEntity, isThrough: boolean) {
    const target = this.getPassTarget(carrier);
    let dirX = carrier.facingX;
    let dirY = carrier.facingY;
    let speed = 530;

    if (target) {
      const lead = isThrough ? 0.38 : 0.16;
      const tx = target.x + target.vx * lead + (isThrough ? -88 : 0);
      const ty = Math.max(PITCH_T + 24, Math.min(PITCH_B - 24, target.y + target.vy * lead));
      const dx = tx - this.ball.x;
      const dy = ty - this.ball.y;
      const d = Math.hypot(dx, dy) || 1;
      dirX = dx / d;
      dirY = dy / d;
      speed = Math.min(760, Math.max(430, d * 1.54 + (isThrough ? 120 : 40)));
    }

    this.ball.ownerId = null;
    this.ball.lastTouchTeam = 'away';
    this.ball.vx = dirX * speed;
    this.ball.vy = dirY * speed;
    this.ball.vz = isThrough ? 140 : 42;
    this.ball.spin = 0;
    carrier.kickCooldown = 0.21;
    soundEngine.kick(0.45);
  }

  private predictGuestShot(carrier: PlayerEntity, charge: number) {
    const goalX = PITCH_L;
    const boosted = this.stats.awayBoostTimer > 0;
    const greenTimed = charge >= 0.66 && charge <= 0.88;
    const overcharged = charge > 0.94;

    const oppGk = this.players.find((p) => p.team !== carrier.team && p.role === 'gk');
    let aimOffsetY = Math.max(-52, Math.min(52, carrier.facingY * 58));
    if (Math.abs(carrier.facingY) < 0.25 && oppGk) {
      aimOffsetY = oppGk.y >= PITCH_CY ? -42 : 42;
    }

    const targetY = PITCH_CY + aimOffsetY;
    const dx = goalX - this.ball.x;
    const dy = targetY - this.ball.y;
    const dist = Math.hypot(dx, dy) || 1;

    const timingMult = greenTimed ? 1.22 : overcharged ? 1.05 : 1.0;
    const power = (575 + charge * 355) * (boosted ? 1.15 : 1) * timingMult;
    this.ball.ownerId = null;
    this.ball.lastTouchTeam = 'away';
    this.ball.vx = (dx / dist) * power;
    this.ball.vy = (dy / dist) * power;
    this.ball.vz = (90 + charge * 175) * (overcharged ? 1.28 : 1);

    const curlDir = aimOffsetY >= 0 ? -1 : 1;
    this.ball.spin = curlDir * (greenTimed ? 250 : charge * (boosted ? 210 : 115));
    carrier.kickCooldown = 0.25;

    if (greenTimed) {
      this.spawnBurst(this.ball.x, this.ball.y, '#4ade80', 12, 165);
      this.addCallout(carrier.x, carrier.y - 40, 'GREEN TIMING!', '#4ade80');
      this.cam.shake = Math.max(this.cam.shake, 9);
    } else {
      this.cam.shake = Math.max(this.cam.shake, 4 + charge * 6.5);
    }
    soundEngine.kick(greenTimed ? 1.0 : 0.75 + charge * 0.25);
  }

  public stepRemotePlayback(
    dtRaw: number,
    guestInput?: InputState,
    isPaused = false
  ) {
    const dt = Math.min(0.04, Math.max(0.004, dtRaw));
    const isResetEdge = this.remoteResetEdge;
    const switchedControlled = this.remoteSwitchedControlled;
    this.remoteResetEdge = false;
    this.remoteSwitchedControlled = false;

    this.updateEffects(dt);

    if (this.leftNetRipple) {
      this.leftNetRipple.time += dt;
      this.leftNetRipple.strength *= Math.pow(0.08, dt);
      if (this.leftNetRipple.strength < 0.4) this.leftNetRipple = null;
    }
    if (this.rightNetRipple) {
      this.rightNetRipple.time += dt;
      this.rightNetRipple.strength *= Math.pow(0.08, dt);
      if (this.rightNetRipple.strength < 0.4) this.rightNetRipple = null;
    }

    if (!isPaused && this.stats.phase === 'playing') {
      this.stats.clockSec = Math.min(this.opts.halfDurationSec, this.stats.clockSec + dt);
    }

    // Advance interpolation clock strictly monotonically toward (latestSampleMs - remoteInterpDelayMs)
    const latestFrame = this.remoteTimeline[this.remoteTimeline.length - 1] ?? null;
    if (latestFrame) {
      const oldestFrame = this.remoteTimeline[0] ?? latestFrame;
      const desiredClock = latestFrame.recvMs - this.remoteInterpDelayMs;
      if (isPaused || isResetEdge) {
        this.remoteRenderClockMs = desiredClock;
      } else {
        this.remoteSnapAge = Math.min(0.85, this.remoteSnapAge + dt);
        const clockDiff = desiredClock - this.remoteRenderClockMs;
        if (clockDiff > 1600 || this.remoteRenderClockMs < oldestFrame.recvMs - 650) {
          this.remoteRenderClockMs = Math.max(this.remoteRenderClockMs, desiredClock);
        } else {
          const rate = Math.max(0.80, Math.min(1.25, 1 + clockDiff / 560));
          const nextClock = this.remoteRenderClockMs + dt * 1000 * rate;
          const maxClock = Math.max(this.remoteRenderClockMs, latestFrame.recvMs + 620);
          this.remoteRenderClockMs = Math.min(maxClock, Math.max(this.remoteRenderClockMs, nextClock));
        }
      }
    }

    // Locate interpolation bracket [frameA, frameB] for buffered playback
    const timeline = this.remoteTimeline;
    let frameA = latestFrame;
    let frameB = frameA;
    let interpT = 0;
    let extrapSec = 0;

    if (timeline.length >= 2) {
      const renderMs = this.remoteRenderClockMs;
      if (renderMs <= timeline[0].recvMs) {
        frameA = timeline[0];
        frameB = timeline[0];
      } else if (renderMs >= timeline[timeline.length - 1].recvMs) {
        frameA = timeline[timeline.length - 1];
        frameB = frameA;
        extrapSec = Math.min(0.62, Math.max(0, (renderMs - frameA.recvMs) / 1000));
      } else {
        for (let i = 0; i < timeline.length - 1; i++) {
          if (renderMs >= timeline[i].recvMs && renderMs <= timeline[i + 1].recvMs) {
            frameA = timeline[i];
            frameB = timeline[i + 1];
            const span = Math.max(1, frameB.recvMs - frameA.recvMs);
            interpT = Math.max(0, Math.min(1, (renderMs - frameA.recvMs) / span));
            break;
          }
        }
      }
    }

    if (this.guestLocalKickGraceTimer > 0) {
      this.guestLocalKickGraceTimer = Math.max(0, this.guestLocalKickGraceTimer - dt);
    }
    if (this.guestLocalSwitchGraceTimer > 0) {
      this.guestLocalSwitchGraceTimer = Math.max(0, this.guestLocalSwitchGraceTimer - dt);
      if (this.guestLocalSwitchGraceTimer === 0) {
        this.guestExpectedP2Id = null;
      }
    }
    if (this.guestLocalSwitchCd > 0) {
      this.guestLocalSwitchCd = Math.max(0, this.guestLocalSwitchCd - dt);
    }

    // Immediate local player switch prediction when defending/off-ball
    if (
      !isPaused &&
      guestInput &&
      this.stats.phase === 'playing' &&
      this.ball.ownerId !== this.p2Id &&
      this.guestLocalSwitchCd <= 0 &&
      (guestInput.switchPressed ||
        (guestInput.passPressed && this.guestLocalKickGraceTimer <= 0))
    ) {
      const prevId = this.p2Id;
      this.switchControlledPlayer('away', false);
      if (this.p2Id && this.p2Id !== prevId) {
        this.guestExpectedP2Id = this.p2Id;
        this.guestLocalSwitchGraceTimer = 0.42;
        this.guestLocalSwitchCd = 0.22;
        if (prevId) {
          this.remoteReleasedP2Timers.set(prevId, 0.35);
        }
      }
    }

    // Reconcile players every render frame without fighting local RTT prediction
    this.players.forEach((p) => {
      const target = this.remotePlayerTargets.get(p.id);
      if (!target) return;

      const isLocalGuest =
        !isPaused &&
        p.id === this.p2Id &&
        Boolean(guestInput) &&
        this.stats.phase === 'playing';

      if (this.guestLocalTackleTimer > 0 && p.id === this.p2Id) {
        this.guestLocalTackleTimer = Math.max(0, this.guestLocalTackleTimer - dt);
      }
      if (this.guestLocalTackleCd > 0 && p.id === this.p2Id) {
        this.guestLocalTackleCd = Math.max(0, this.guestLocalTackleCd - dt);
      }
      if (this.guestLocalSkillTimer > 0 && p.id === this.p2Id) {
        this.guestLocalSkillTimer = Math.max(0, this.guestLocalSkillTimer - dt);
      }
      if (this.guestLocalSkillCd > 0 && p.id === this.p2Id) {
        this.guestLocalSkillCd = Math.max(0, this.guestLocalSkillCd - dt);
      }

      if (isLocalGuest && guestInput) {
        const localHasBall =
          this.ball.ownerId === p.id && this.guestLocalKickGraceTimer <= 0;
        if (localHasBall) {
          if (
            guestInput.skillPressed &&
            this.guestLocalSkillCd <= 0 &&
            p.stunTimer <= 0
          ) {
            const dirX = Math.abs(p.facingX) > 0.25 ? p.facingX : -0.85;
            let cutY = p.facingY;
            if (Math.abs(cutY) < 0.2) cutY = p.y > PITCH_CY ? -0.58 : 0.58;
            const len = Math.hypot(dirX, cutY) || 1;
            p.vx = (dirX / len) * 410;
            p.vy = (cutY / len) * 410;
            p.facingX = dirX / len;
            p.facingY = cutY / len;
            p.skillTimer = 0.22;
            this.guestLocalSkillTimer = 0.22;
            this.guestLocalSkillCd = 0.9;
            this.spawnBurst(p.x, p.y + 8, '#38bdf8', 9, 135);
            this.addCallout(p.x, p.y - 36, 'SKILL!', '#38bdf8');
            soundEngine.skill();
          } else if (guestInput.shootHeld) {
            this.stats.p2ShotCharge = Math.min(1, this.stats.p2ShotCharge + dt * 1.95);
            this.guestLocalWasShooting = true;
          } else if (this.guestLocalWasShooting || guestInput.shootReleased) {
            const charge = Math.max(0.32, this.stats.p2ShotCharge);
            this.predictGuestShot(p, charge);
            this.stats.p2ShotCharge = 0;
            this.guestLocalWasShooting = false;
            this.guestLocalKickGraceTimer = 0.42;
          } else if (guestInput.passPressed || guestInput.throughPressed) {
            this.predictGuestPass(p, Boolean(guestInput.throughPressed));
            this.stats.p2ShotCharge = 0;
            this.guestLocalWasShooting = false;
            this.guestLocalKickGraceTimer = 0.42;
          }
        } else {
          this.guestLocalWasShooting = false;
          this.stats.p2ShotCharge = 0;
          if (
            this.guestLocalKickGraceTimer <= 0 &&
            guestInput.tacklePressed &&
            this.guestLocalTackleCd <= 0 &&
            p.stunTimer <= 0
          ) {
            const bdx = this.ball.x - p.x;
            const bdy = this.ball.y - p.y;
            const bdist = Math.hypot(bdx, bdy);
            const inMag = Math.hypot(guestInput.moveX, guestInput.moveY);
            let tx = inMag > 0.1 ? guestInput.moveX / inMag : p.facingX;
            let ty = inMag > 0.1 ? guestInput.moveY / inMag : p.facingY;
            const flen = Math.hypot(tx, ty) || 1;
            tx /= flen;
            ty /= flen;
            if (bdist < 64 && bdist > 1) {
              const bnx = bdx / bdist;
              const bny = bdy / bdist;
              const dot = tx * bnx + ty * bny;
              if (dot >= 0.45) {
                const bx = tx * 0.65 + bnx * 0.35;
                const by = ty * 0.65 + bny * 0.35;
                const blen = Math.hypot(bx, by) || 1;
                tx = bx / blen;
                ty = by / blen;
              }
            }
            p.vx = tx * 440;
            p.vy = ty * 440;
            p.facingX = tx;
            p.facingY = ty;
            p.tackleTimer = 0.17;
            this.guestLocalTackleTimer = 0.17;
            this.guestLocalTackleCd = 0.48;
            this.spawnBurst(p.x, p.y + 12, '#86efac', 6, 85);
            soundEngine.kick(0.28);
          }
        }

        const activeTackle = p.tackleTimer > 0 || this.guestLocalTackleTimer > 0;
        const activeSkill = p.skillTimer > 0 || this.guestLocalSkillTimer > 0;
        const steeringLocked = p.stunTimer > 0 || activeTackle || activeSkill;
        const mag = steeringLocked ? 0 : Math.hypot(guestInput.moveX, guestInput.moveY);
        const nx = mag > 0.05 ? guestInput.moveX / Math.max(1, mag) : 0;
        const ny = mag > 0.05 ? guestInput.moveY / Math.max(1, mag) : 0;
        const sprinting = !steeringLocked && guestInput.sprint && p.stamina > 4 && mag > 0.1;
        if (sprinting) {
          p.stamina = Math.max(0, p.stamina - dt * 24);
        } else {
          p.stamina = Math.min(100, p.stamina + dt * 18);
        }

        const boostMult = this.stats.awayBoostTimer > 0 ? 1.18 : 1.0;
        const baseSpeed = 234 * boostMult;
        const maxSpeed = sprinting ? baseSpeed * 1.33 : baseSpeed;
        const accel = 2150;

        if (p.stunTimer > 0) {
          p.vx *= Math.pow(0.12, dt);
          p.vy *= Math.pow(0.12, dt);
        } else if (activeTackle || activeSkill) {
          // Maintain dash/lunge momentum cleanly matching Host physics
          p.vx *= Math.pow(0.65, dt);
          p.vy *= Math.pow(0.65, dt);
        } else if (mag > 0.05) {
          this.guestIdleTimer = 0;
          p.vx += (nx * maxSpeed - p.vx) * Math.min(1, (accel * dt) / maxSpeed);
          p.vy += (ny * maxSpeed - p.vy) * Math.min(1, (accel * dt) / maxSpeed);
          const turnAlpha = Math.min(1, dt * 20);
          const fx = p.facingX + (nx - p.facingX) * turnAlpha;
          const fy = p.facingY + (ny - p.facingY) * turnAlpha;
          const flen = Math.hypot(fx, fy) || 1;
          p.facingX = fx / flen;
          p.facingY = fy / flen;
        } else {
          this.guestIdleTimer += dt;
          p.vx *= Math.pow(0.0006, dt);
          p.vy *= Math.pow(0.0006, dt);
        }

        p.x = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, p.x + p.vx * dt));
        p.y = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, p.y + p.vy * dt));

        // Soft local body separation (allow tackling smoothly through challenges without pre-bouncing off)
        if (!activeTackle) {
          for (const other of this.players) {
            if (other.id === p.id) continue;
            const sdx = p.x - other.x;
            const sdy = p.y - other.y;
            const sdist = Math.hypot(sdx, sdy) || 0.01;
            if (sdist < 21) {
              const push = (21 - sdist) * 0.35;
              const onx = sdx / sdist;
              const ony = sdy / sdist;
              const slide = push * 0.22;
              p.x = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, p.x + onx * push - ony * slide));
              p.y = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, p.y + ony * push + onx * slide));
            }
          }
        }

        const rawAuth = latestFrame?.players.get(p.id) ?? target;
        const leadSec = Math.min(0.22, this.remoteSnapAge * 0.65 + this.remoteInterpDelayMs * 0.0004);
        const authX = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, rawAuth.x + rawAuth.vx * leadSec));
        const authY = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, rawAuth.y + rawAuth.vy * leadSec));
        const rawErr = Math.hypot(rawAuth.x - p.x, rawAuth.y - p.y);

        if (isResetEdge || rawErr > 720) {
          p.x = rawAuth.x;
          p.y = rawAuth.y;
        } else if (rawErr > 480 && !steeringLocked && !switchedControlled) {
          const softPull = Math.min(180 * dt, (rawErr - 400) * (1 - Math.exp(-1.1 * dt)));
          p.x += ((rawAuth.x - p.x) / rawErr) * softPull;
          p.y += ((rawAuth.y - p.y) / rawErr) * softPull;
        } else if (!steeringLocked && mag > 0.05 && !switchedControlled) {
          const dx = authX - p.x;
          const dy = authY - p.y;
          const along = dx * nx + dy * ny;
          const perpX = dx - along * nx;
          const perpY = dy - along * ny;
          const perpErr = Math.hypot(perpX, perpY);
          const dot = rawAuth.vx * nx + rawAuth.vy * ny;
          const cross = Math.abs(rawAuth.vx * ny - rawAuth.vy * nx);
          const authAligned = dot > maxSpeed * 0.85 && cross < maxSpeed * 0.30;
          if (perpErr > 56 && authAligned) {
            const perpAlpha = 1 - Math.exp(-1.15 * dt);
            const scale = (perpErr - 44) / perpErr;
            p.x += perpX * scale * perpAlpha;
            p.y += perpY * scale * perpAlpha;
          }

          const maxForwardLead = maxSpeed * 1.2 + 170;
          if (along > 72 && authAligned) {
            const catchAlpha = 1 - Math.exp(-1.45 * dt);
            p.x += nx * (along - 52) * catchAlpha;
            p.y += ny * (along - 52) * catchAlpha;
          } else if (along < -maxForwardLead) {
            const excess = along + maxForwardLead;
            const pullAlpha = 1 - Math.exp(-0.75 * dt);
            p.x += nx * excess * pullAlpha;
            p.y += ny * excess * pullAlpha;
          }
        } else if (
          !steeringLocked &&
          this.guestIdleTimer > 1.05 &&
          Math.hypot(p.vx, p.vy) < 15 &&
          Math.hypot(rawAuth.vx, rawAuth.vy) < 20
        ) {
          const settleDx = rawAuth.x - p.x;
          const settleDy = rawAuth.y - p.y;
          if (Math.hypot(settleDx, settleDy) > 68) {
            const idleAlpha = 1 - Math.exp(-0.85 * dt);
            p.x += settleDx * idleAlpha;
            p.y += settleDy * idleAlpha;
          }
        }
      } else {
        // Remote AI / opponent players: smooth buffered interpolation of pos, velocity & body facing
        let sampleX = target.x;
        let sampleY = target.y;
        let sampleVx = target.vx;
        let sampleVy = target.vy;
        let sampleFx = p.facingX;
        let sampleFy = p.facingY;
        let isBracketed = false;
        if (frameA && frameB) {
          const pA = frameA.players.get(p.id);
          const pB = frameB.players.get(p.id);
          if (pA && pB && frameA !== frameB) {
            isBracketed = true;
            sampleX = pA.x + (pB.x - pA.x) * interpT;
            sampleY = pA.y + (pB.y - pA.y) * interpT;
            sampleVx = pA.vx + (pB.vx - pA.vx) * interpT;
            sampleVy = pA.vy + (pB.vy - pA.vy) * interpT;
            sampleFx = pA.fx + (pB.fx - pA.fx) * interpT;
            sampleFy = pA.fy + (pB.fy - pA.fy) * interpT;
          } else if (pA) {
            const dampFactor = extrapSec > 0 ? (1 - Math.exp(-2.2 * extrapSec)) / 2.2 : 0;
            const velDecay = extrapSec > 0 ? Math.exp(-2.2 * extrapSec) : 1;
            sampleX = pA.x + pA.vx * dampFactor;
            sampleY = pA.y + pA.vy * dampFactor;
            sampleVx = pA.vx * velDecay;
            sampleVy = pA.vy * velDecay;
            sampleFx = pA.fx;
            sampleFy = pA.fy;
          }
        }
        sampleX = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, sampleX));
        sampleY = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, sampleY));

        const sflen = Math.hypot(sampleFx, sampleFy) || 1;
        const nfx = sampleFx / sflen;
        const nfy = sampleFy / sflen;
        if (isResetEdge) {
          p.vx = sampleVx;
          p.vy = sampleVy;
          p.facingX = nfx;
          p.facingY = nfy;
        } else {
          const kinAlpha = 1 - Math.exp((isBracketed ? -16 : -12) * dt);
          p.vx += (sampleVx - p.vx) * kinAlpha;
          p.vy += (sampleVy - p.vy) * kinAlpha;
          const fx = p.facingX + (nfx - p.facingX) * kinAlpha;
          const fy = p.facingY + (nfy - p.facingY) * kinAlpha;
          const flen = Math.hypot(fx, fy) || 1;
          p.facingX = fx / flen;
          p.facingY = fy / flen;
        }

        const dx = sampleX - p.x;
        const dy = sampleY - p.y;
        const err = Math.hypot(dx, dy);
        if (isResetEdge || err > 520) {
          p.x = sampleX;
          p.y = sampleY;
          this.remoteReleasedP2Timers.delete(p.id);
        } else if (err > 0.01) {
          const releaseLeft = this.remoteReleasedP2Timers.get(p.id) ?? 0;
          let rate = isBracketed ? -16 : -13;
          if (releaseLeft > 0) {
            const nextLeft = releaseLeft - dt;
            if (nextLeft <= 0) this.remoteReleasedP2Timers.delete(p.id);
            else this.remoteReleasedP2Timers.set(p.id, nextLeft);
            rate = -7;
          }
          const blend = 1 - Math.exp(rate * dt);
          const maxStep = (releaseLeft > 0 ? 380 : 580) * dt;
          const step = Math.min(maxStep, err * blend);
          const ratio = step / err;
          p.x += dx * ratio;
          p.y += dy * ratio;
        }
      }

      p.x = Math.max(PITCH_L - 12, Math.min(PITCH_R + 12, p.x));
      p.y = Math.max(PITCH_T - 10, Math.min(PITCH_B + 10, p.y));
      p.stride += Math.hypot(p.vx, p.vy) * dt * 0.045;
    });

    // Reconcile ball smoothly using timeline-aligned ownership + Guest local kick prediction
    const prevPlaybackOwnerId = this.remotePrevPlaybackOwnerId;
    const hostStillShowsP2Carrying =
      this.guestLocalKickGraceTimer > 0 &&
      (!frameA ||
        frameA.ball.ownerId === this.p2Id ||
        (this.guestExpectedP2Id !== null && frameA.ball.ownerId === this.guestExpectedP2Id));
    let playbackOwnerId = frameA ? frameA.ball.ownerId : this.ball.ownerId;
    if (hostStillShowsP2Carrying) {
      playbackOwnerId = null;
      this.ball.ownerId = null;
      this.ball.lastTouchTeam = 'away';
    } else if (frameA) {
      if (this.guestLocalKickGraceTimer > 0) {
        this.guestLocalKickGraceTimer = 0;
      }
      this.ball.ownerId = frameA.ball.ownerId;
      this.ball.lastTouchTeam = frameA.ball.lastTouchTeam;
    }
    this.remotePrevPlaybackOwnerId = playbackOwnerId;
    const owner =
      playbackOwnerId && this.stats.phase !== 'goal'
        ? this.players.find((pl) => pl.id === playbackOwnerId)
        : undefined;

    if (hostStillShowsP2Carrying) {
      // Advance Guest's locally predicted pass/shot smoothly while Host processes the input
      if (this.ball.spin !== 0 && this.ball.vz >= 0) {
        const speed = Math.hypot(this.ball.vx, this.ball.vy) || 1;
        this.ball.vx += (-this.ball.vy / speed) * this.ball.spin * dt * 0.45;
        this.ball.vy += (this.ball.vx / speed) * this.ball.spin * dt * 0.45;
      }
      this.ball.x = Math.max(PITCH_L - 8, Math.min(PITCH_R + 8, this.ball.x + this.ball.vx * dt));
      this.ball.y = Math.max(PITCH_T + 8, Math.min(PITCH_B - 8, this.ball.y + this.ball.vy * dt));
      if (this.ball.z > 0 || this.ball.vz > 0) {
        this.ball.z = Math.max(0, this.ball.z + this.ball.vz * dt);
        this.ball.vz -= 420 * dt;
        if (this.ball.z === 0 && this.ball.vz < 0) {
          this.ball.vz = Math.abs(this.ball.vz) > 75 ? -this.ball.vz * 0.45 : 0;
        }
      }
      const drag = Math.pow(this.ball.z > 4 ? 0.58 : 0.28, dt);
      this.ball.vx *= drag;
      this.ball.vy *= drag;
      if (Math.hypot(this.ball.vx, this.ball.vy) > 120) {
        this.ball.trail.push({ x: this.ball.x, y: this.ball.y, z: this.ball.z });
        if (this.ball.trail.length > 9) this.ball.trail.shift();
      }
    } else if (owner) {
      const dribbleTouch = 14 + Math.abs(Math.sin(owner.stride)) * 4.2;
      const bx = owner.x + owner.facingX * dribbleTouch;
      const by = owner.y + owner.facingY * dribbleTouch;
      const ballJump = Math.hypot(bx - this.ball.x, by - this.ball.y);
      if (isResetEdge || ballJump > 520) {
        this.ball.x = bx;
        this.ball.y = by;
        this.ball.z = 0;
      } else if (ballJump > 0.01) {
        const blendRate = ballJump > 22 ? -20 : -28;
        const lockBlend = 1 - Math.exp(blendRate * dt);
        let step = ballJump * lockBlend;
        if (ballJump > 22) {
          step = Math.min(step, 1050 * dt);
        }
        const ratio = step / ballJump;
        this.ball.x += (bx - this.ball.x) * ratio;
        this.ball.y += (by - this.ball.y) * ratio;
        this.ball.z += (0 - this.ball.z) * lockBlend;
      }
      this.ball.vx = owner.vx;
      this.ball.vy = owner.vy;
      this.ball.vz = 0;
      this.ball.trail = [];
    } else {
      let bx = this.remoteBallTarget.x;
      let by = this.remoteBallTarget.y;
      let bz = this.remoteBallTarget.z;
      let bvx = this.remoteBallTarget.vx;
      let bvy = this.remoteBallTarget.vy;
      let bvz = this.remoteBallTarget.vz;

      if (frameA && frameB) {
        if (frameA !== frameB) {
          const ba = frameA.ball;
          const bb = frameB.ball;
          bx = ba.x + (bb.x - ba.x) * interpT;
          by = ba.y + (bb.y - ba.y) * interpT;
          bz = ba.z + (bb.z - ba.z) * interpT;
          bvx = ba.vx + (bb.vx - ba.vx) * interpT;
          bvy = ba.vy + (bb.vy - ba.vy) * interpT;
          bvz = ba.vz + (bb.vz - ba.vz) * interpT;
        } else {
          const ba = frameA.ball;
          const dampFactor = extrapSec > 0 ? (1 - Math.exp(-1.8 * extrapSec)) / 1.8 : 0;
          bx = Math.max(PITCH_L - 8, Math.min(PITCH_R + 8, ba.x + ba.vx * dampFactor));
          by = Math.max(PITCH_T + 8, Math.min(PITCH_B - 8, ba.y + ba.vy * dampFactor));
          bz = Math.max(0, ba.z + ba.vz * dampFactor);
          bvx = ba.vx;
          bvy = ba.vy;
          bvz = ba.vz;
        }
      }

      const ballSpeed = Math.hypot(bvx, bvy);
      const ballJump = Math.hypot(bx - this.ball.x, by - this.ball.y);
      if (isResetEdge || ballJump > 520) {
        this.ball.x = bx;
        this.ball.y = by;
        this.ball.z = bz;
        this.ball.trail = [];
      } else if (ballJump > 0.01) {
        const vxUnit = ballSpeed > 180 ? bvx / ballSpeed : 0;
        const vyUnit = ballSpeed > 180 ? bvy / ballSpeed : 0;
        const alongVel = ballSpeed > 180 ? (bx - this.ball.x) * vxUnit + (by - this.ball.y) * vyUnit : 0;
        const wasP2PassOrShot = prevPlaybackOwnerId === this.p2Id || alongVel < -14;
        if (ballSpeed > 180 && alongVel < -14 && wasP2PassOrShot) {
          // Host snapshot ball is still behind Guest's locally predicted kick spot: glide forward onto shot line instead of snapping backward
          const forwardAdvance = Math.min(ballSpeed * 0.65, 520) * dt;
          const dx = bx - this.ball.x;
          const dy = by - this.ball.y;
          const perpX = dx - alongVel * vxUnit;
          const perpY = dy - alongVel * vyUnit;
          const perpAlpha = 1 - Math.exp(-12 * dt);
          this.ball.x += vxUnit * forwardAdvance + perpX * perpAlpha;
          this.ball.y += vyUnit * forwardAdvance + perpY * perpAlpha;
          this.ball.z += (bz - this.ball.z) * perpAlpha;
        } else {
          const alpha = 1 - Math.exp(-18 * dt);
          const maxCatchup = Math.max(950, ballSpeed * 1.45) * dt;
          const step = Math.min(maxCatchup, ballJump * alpha);
          const ratio = step / ballJump;
          this.ball.x += (bx - this.ball.x) * ratio;
          this.ball.y += (by - this.ball.y) * ratio;
          this.ball.z += (bz - this.ball.z) * alpha;
        }
      }
      this.ball.vx = bvx;
      this.ball.vy = bvy;
      this.ball.vz = bvz;

      if (Math.hypot(this.ball.vx, this.ball.vy) > 120) {
        this.ball.trail.push({ x: this.ball.x, y: this.ball.y, z: this.ball.z });
        if (this.ball.trail.length > 9) this.ball.trail.shift();
      } else {
        this.ball.trail = [];
      }
    }

    this.updateCamera(dt);
  }

  public applyRemoteSnapshot(
    snap: H2HSnapshot,
    dtRaw: number,
    guestInput?: InputState,
    isPaused = false
  ) {
    this.ingestRemoteSnapshot(snap, undefined, guestInput, isPaused);
    this.stepRemotePlayback(dtRaw, guestInput, isPaused);
  }
}
