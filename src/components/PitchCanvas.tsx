import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Gamepad2, Keyboard, Maximize2, Minimize2, Pause, Play, Volume2, VolumeX, X, Zap } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import {
  BallEntity,
  FootballEngine,
  GOAL_BOT,
  GOAL_DEPTH,
  GOAL_TOP,
  InputState,
  PITCH_B,
  PITCH_CX,
  PITCH_CY,
  PITCH_L,
  PITCH_R,
  PITCH_T,
  PlayerEntity,
  WORLD_H,
  WORLD_W,
} from '../engine/footballEngine';
import { H2HLinkClient } from '../multiplayer/webrtcClient';
import { H2HRole, H2HSnapshot, KitDef, MatchConfig, MatchSummary, SquadUpgrades } from '../types/game';
import { isLightKitColor, resolveContrastAwayTeam, ResolvedTeamKit } from '../utils/kitContrast';

interface PitchCanvasProps {
  config: MatchConfig;
  homeKit: KitDef;
  upgrades: SquadUpgrades;
  initialBoostSec: number;
  paused: boolean;
  onTriggerOstPowerPlay: () => void;
  onHalftime: () => void;
  onFulltime: (summary: MatchSummary) => void;
  onExitMatch: () => void;
  engineRefOut?: React.MutableRefObject<FootballEngine | null>;
  ostSessionStats: { correct: number; incorrect: number };
  h2hRole?: H2HRole;
  rtcClient?: H2HLinkClient | null;
  remoteP2InputRef?: React.MutableRefObject<InputState>;
  remoteSnapshotRef?: React.MutableRefObject<H2HSnapshot | null>;
  remoteSnapshotQueueRef?: React.MutableRefObject<Array<{ snapshot: H2HSnapshot; recvMs: number }>>;
  h2hOpponentDisconnected?: boolean;
  h2hSyncMessage?: string | null;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

function readGamepadsSafe(): (Gamepad | null)[] {
  try {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return [];
    return Array.from(navigator.getGamepads() ?? []);
  } catch {
    return [];
  }
}

export const PitchCanvas: React.FC<PitchCanvasProps> = ({
  config,
  homeKit,
  upgrades,
  initialBoostSec,
  paused,
  onTriggerOstPowerPlay,
  onHalftime,
  onFulltime,
  onExitMatch,
  engineRefOut,
  ostSessionStats,
  h2hRole,
  rtcClient,
  remoteP2InputRef,
  remoteSnapshotRef,
  remoteSnapshotQueueRef,
  h2hOpponentDisconnected,
  h2hSyncMessage = null,
  isFullscreen = false,
  onToggleFullscreen,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<FootballEngine | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const ostStatsRef = useRef(ostSessionStats);
  ostStatsRef.current = ostSessionStats;

  const resolvedAwayTeam = useMemo(
    () => resolveContrastAwayTeam(homeKit, config.opponent),
    [homeKit, config.opponent]
  );
  const resolvedAwayRef = useRef<ResolvedTeamKit>(resolvedAwayTeam);
  resolvedAwayRef.current = resolvedAwayTeam;

  const [hud, setHud] = useState({
    homeGoals: 0,
    awayGoals: 0,
    clockSec: 0,
    half: 1 as 1 | 2,
    phase: 'kickoff' as string,
    goalTeam: null as 'home' | 'away' | null,
    ostCharge: 35,
    boostTimer: initialBoostSec,
  });
  const [muted, setMuted] = useState(soundEngine.muted);
  const [gamepadConnected, setGamepadConnected] = useState(false);
  const [showTouchControls, setShowTouchControls] = useState(() =>
    typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0)
  );
  const [manualPause, setManualPause] = useState(false);
  const manualPauseRef = useRef(manualPause);
  manualPauseRef.current = manualPause;
  const [keyPreset, setKeyPreset] = useState<'wasd' | 'arrows'>('wasd');
  const keyPresetRef = useRef<'wasd' | 'arrows'>('wasd');
  keyPresetRef.current = keyPreset;
  const rtcClientRef = useRef<H2HLinkClient | null | undefined>(rtcClient);
  rtcClientRef.current = rtcClient;
  const onHalftimeRef = useRef(onHalftime);
  onHalftimeRef.current = onHalftime;
  const onFulltimeRef = useRef(onFulltime);
  onFulltimeRef.current = onFulltime;
  const onTriggerOstPowerPlayRef = useRef(onTriggerOstPowerPlay);
  onTriggerOstPowerPlayRef.current = onTriggerOstPowerPlay;
  const [showControlsGuide, setShowControlsGuide] = useState(false);

  // Touch & Keyboard refs
  const keysRef = useRef<Set<string>>(new Set());
  const prevKeysRef = useRef<Set<string>>(new Set());
  const touchStickRef = useRef<{ x: number; y: number; active: boolean; startX: number; startY: number }>({
    x: 0,
    y: 0,
    active: false,
    startX: 0,
    startY: 0,
  });
  const touchBtnsRef = useRef({
    pass: false,
    through: false,
    shoot: false,
    sprint: false,
    switchBtn: false,
    skill: false,
    wasShoot: false,
  });

  useEffect(() => {
    const engine = new FootballEngine({
      homeKit,
      awayTeam: config.opponent,
      upgrades,
      controlMode: config.controlMode,
      halfDurationSec: config.halfDurationSec,
      initialBoostSec,
      onGoal: () => {},
      onHalftime: () => {
        onHalftimeRef.current();
      },
      onFulltime: () => {
        const st = engine.stats;
        const totalTicks = Math.max(1, st.homePossessionTicks + st.awayPossessionTicks);
        const poss = Math.round((st.homePossessionTicks / totalTicks) * 100);
        const won = st.homeGoals > st.awayGoals;
        const draw = st.homeGoals === st.awayGoals;
        const coinsEarned =
          (won ? 90 : draw ? 50 : 30) +
          st.homeGoals * 15 +
          ostStatsRef.current.correct * 20;

        const activeRtc = rtcClientRef.current;
        if (h2hRole === 'host' && activeRtc?.isOpen()) {
          activeRtc.send({
            type: 'fulltime',
            summary: {
              homeGoals: st.homeGoals,
              awayGoals: st.awayGoals,
              homeShots: st.homeShots,
              awayShots: st.awayShots,
              homePossessionPct: poss,
            },
          });
        }

        onFulltimeRef.current({
          homeGoals: st.homeGoals,
          awayGoals: st.awayGoals,
          homeShots: st.homeShots,
          awayShots: st.awayShots,
          homePossessionPct: poss,
          ostCorrect: ostStatsRef.current.correct,
          ostIncorrect: ostStatsRef.current.incorrect,
          coinsEarned,
          won,
          draw,
        });
      },
    });
    engineRef.current = engine;
    if (engineRefOut) engineRefOut.current = engine;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        !pausedRef.current &&
        !manualPauseRef.current &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)
      ) {
        e.preventDefault();
      }
      keysRef.current.add(e.code);
      if (config.controlMode === 'solo' || config.controlMode === 'online') {
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && keyPresetRef.current !== 'arrows') {
          keyPresetRef.current = 'arrows';
          setKeyPreset('arrows');
        } else if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code) && keyPresetRef.current !== 'wasd') {
          keyPresetRef.current = 'wasd';
          setKeyPreset('wasd');
        }
      }
      if (e.code === 'KeyT' && engine.stats.ostPowerCharge >= 100 && !pausedRef.current) {
        onTriggerOstPowerPlayRef.current();
      }
      if (e.code === 'Escape' && config.competitionMode !== 'h2h') {
        setManualPause((p) => !p);
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };
    const handleBlur = () => {
      keysRef.current.clear();
      touchStickRef.current.active = false;
      touchStickRef.current.x = 0;
      touchStickRef.current.y = 0;
      touchBtnsRef.current.sprint = false;
      touchBtnsRef.current.shoot = false;
    };
    const handleGamepad = () => {
      const gps = readGamepadsSafe();
      setGamepadConnected(gps.some((g) => Boolean(g && g.connected)));
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('gamepadconnected', handleGamepad);
    window.addEventListener('gamepaddisconnected', handleGamepad);
    handleGamepad();

    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;
    let netSyncTimer = 0;
    let snapshotSeq = 0;
    let inputSeq = 0;
    let lastSentMoveX = 0;
    let lastSentMoveY = 0;
    let lastSentSprint = false;
    let lastSentShootHeld = false;
    let lastSentWasRelay = false;
    let lastHostPhase = engine.stats.phase;
    let lastHostOwner = engine.ball.ownerId;
    let lastWasPaused = pausedRef.current;
    let prevGpButtons: boolean[] = [];

    const readInputs = (): { p1: InputState; p2?: InputState } => {
      const k = keysRef.current;
      const pk = prevKeysRef.current;
      const justPressed = (code: string) => k.has(code) && !pk.has(code);
      const justReleased = (code: string) => !k.has(code) && pk.has(code);

      let mx = 0;
      let my = 0;
      const singlePlayer = config.controlMode === 'solo' || config.controlMode === 'online';
      const useArrows = singlePlayer && keyPresetRef.current === 'arrows';

      if (useArrows) {
        if (k.has('ArrowLeft')) mx -= 1;
        if (k.has('ArrowRight')) mx += 1;
        if (k.has('ArrowUp')) my -= 1;
        if (k.has('ArrowDown')) my += 1;
      } else {
        if (k.has('KeyA')) mx -= 1;
        if (k.has('KeyD')) mx += 1;
        if (k.has('KeyW')) my -= 1;
        if (k.has('KeyS')) my += 1;
      }

      if (touchStickRef.current.active) {
        mx += touchStickRef.current.x;
        my += touchStickRef.current.y;
      }

      let gpPass = false;
      let gpThrough = false;
      let gpShootHeld = false;
      let gpShootJust = false;
      let gpShootRel = false;
      let gpSprint = false;
      let gpSwitch = false;
      let gpSkill = false;

      const gps = readGamepadsSafe();
      const gp = gps.find((g) => g && g.connected);
      if (gp) {
        const ax = gp.axes[0] ?? 0;
        const ay = gp.axes[1] ?? 0;
        if (Math.abs(ax) > 0.18) mx = ax;
        if (Math.abs(ay) > 0.18) my = ay;
        const btn = (idx: number) => Boolean(gp.buttons[idx]?.pressed);
        const btnJust = (idx: number) => btn(idx) && !prevGpButtons[idx];
        const btnRel = (idx: number) => !btn(idx) && Boolean(prevGpButtons[idx]);

        gpPass = btnJust(0); // A / Cross
        gpThrough = btnJust(3); // Y / Triangle
        gpShootHeld = btn(2) || btn(1); // X / Square or B / Circle
        gpShootJust = btnJust(2) || btnJust(1);
        gpShootRel = btnRel(2) || btnRel(1);
        gpSprint = btn(7) || btn(6); // RT / LT
        gpSwitch = btnJust(4); // LB / L1
        gpSkill = btnJust(5); // RB / R1
        prevGpButtons = gp.buttons.map((b) => b.pressed);
      }

      const tb = touchBtnsRef.current;
      const tbShootJust = tb.shoot && !tb.wasShoot;
      const tbShootRel = !tb.shoot && tb.wasShoot;
      tb.wasShoot = tb.shoot;

      const p1: InputState = {
        moveX: Math.max(-1, Math.min(1, mx)),
        moveY: Math.max(-1, Math.min(1, my)),
        sprint: k.has('ShiftLeft') || (singlePlayer && k.has('ShiftRight')) || tb.sprint || gpSprint,
        passPressed: justPressed('KeyE') || tb.pass || gpPass,
        throughPressed: justPressed('KeyQ') || tb.through || gpThrough,
        shootHeld: k.has('Space') || tb.shoot || gpShootHeld,
        shootReleased: justReleased('Space') || tbShootRel || gpShootRel,
        switchPressed: justPressed('Tab') || tb.switchBtn || gpSwitch,
        tacklePressed: justPressed('Space') || tbShootJust || gpShootJust,
        skillPressed:
          (useArrows ? justPressed('KeyS') : justPressed('KeyC')) ||
          tb.skill ||
          gpSkill,
      };

      tb.pass = false;
      tb.through = false;
      tb.switchBtn = false;
      tb.skill = false;

      let p2: InputState | undefined;
      if (config.controlMode === 'coop' || config.controlMode === 'versus') {
        let p2x = 0;
        let p2y = 0;
        if (k.has('ArrowLeft')) p2x -= 1;
        if (k.has('ArrowRight')) p2x += 1;
        if (k.has('ArrowUp')) p2y -= 1;
        if (k.has('ArrowDown')) p2y += 1;
        p2 = {
          moveX: p2x,
          moveY: p2y,
          sprint: k.has('ShiftRight'),
          passPressed: justPressed('Comma'),
          throughPressed: justPressed('Slash'),
          shootHeld: k.has('Period'),
          shootReleased: justReleased('Period'),
          switchPressed: justPressed('Semicolon'),
          tacklePressed: justPressed('Period'),
          skillPressed: justPressed('KeyM') || justPressed('Backslash'),
        };
      }

      prevKeysRef.current = new Set(k);
      return { p1, p2 };
    };

    const loop = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000));
      lastTime = now;
      netSyncTimer += dt;

      const activeRtc = rtcClientRef.current;
      const isRelay = Boolean(activeRtc?.isRelayMode());
      const isLowLatency = activeRtc?.isLowLatency ? activeRtc.isLowLatency() : !isRelay;
      const minSyncGap = isLowLatency ? 0.012 : 0.135;

      if (pausedRef.current !== lastWasPaused) {
        lastWasPaused = pausedRef.current;
        if (pausedRef.current) {
          keysRef.current.clear();
          prevKeysRef.current.clear();
          touchStickRef.current.active = false;
          touchStickRef.current.x = 0;
          touchStickRef.current.y = 0;
          touchBtnsRef.current.sprint = false;
          touchBtnsRef.current.shoot = false;
          touchBtnsRef.current.wasShoot = false;
          const zeroInput: InputState = {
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
          if (remoteP2InputRef) {
            remoteP2InputRef.current = { ...zeroInput };
          }
          if (h2hRole === 'guest' && activeRtc?.isOpen()) {
            lastSentMoveX = 0;
            lastSentMoveY = 0;
            lastSentSprint = false;
            lastSentShootHeld = false;
            netSyncTimer = 0;
            activeRtc.send({ type: 'input', input: zeroInput, seq: ++inputSeq });
          }
        } else {
          netSyncTimer = minSyncGap;
          lastSentMoveX = 999;
        }
      }

      if (h2hRole === 'guest') {
        let latestP1: InputState = {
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
        if (!pausedRef.current) {
          const { p1 } = readInputs();
          latestP1 = p1;
          const hasDiscreteEvent =
            p1.passPressed ||
            p1.throughPressed ||
            p1.shootReleased ||
            p1.switchPressed ||
            p1.tacklePressed ||
            Boolean(p1.skillPressed);
          const continuousChanged =
            Math.abs(p1.moveX - lastSentMoveX) > 0.04 ||
            Math.abs(p1.moveY - lastSentMoveY) > 0.04 ||
            p1.sprint !== lastSentSprint ||
            p1.shootHeld !== lastSentShootHeld;
          const hasActiveMotion =
            Math.hypot(p1.moveX, p1.moveY) > 0.05 || p1.sprint || p1.shootHeld;
          const wasActiveMotion =
            Math.hypot(lastSentMoveX, lastSentMoveY) > 0.05 || lastSentSprint || lastSentShootHeld;
          const justStopped = wasActiveMotion && !hasActiveMotion;
          const changeMinGap = isLowLatency ? 0.01 : 0.1;
          const heartbeatGap = isLowLatency
            ? 0.025
            : hasActiveMotion
            ? 0.18
            : 0.7;

          if (activeRtc?.isOpen()) {
            if (hasDiscreteEvent || justStopped) {
              netSyncTimer = 0;
              lastSentMoveX = p1.moveX;
              lastSentMoveY = p1.moveY;
              lastSentSprint = p1.sprint;
              lastSentShootHeld = p1.shootHeld;
              activeRtc.send({ type: 'input', input: p1, seq: ++inputSeq });
            } else if (
              (continuousChanged && netSyncTimer >= changeMinGap) ||
              netSyncTimer >= heartbeatGap
            ) {
              netSyncTimer = 0;
              lastSentMoveX = p1.moveX;
              lastSentMoveY = p1.moveY;
              lastSentSprint = p1.sprint;
              lastSentShootHeld = p1.shootHeld;
              activeRtc.sendFast({ type: 'input', input: p1, seq: ++inputSeq });
            }
          }
        }
        if (remoteSnapshotQueueRef?.current && remoteSnapshotQueueRef.current.length > 0) {
          const items = remoteSnapshotQueueRef.current.splice(
            0,
            remoteSnapshotQueueRef.current.length
          );
          for (const item of items) {
            engine.ingestRemoteSnapshot(item.snapshot, item.recvMs, latestP1, pausedRef.current);
          }
        } else if (remoteSnapshotRef?.current) {
          engine.ingestRemoteSnapshot(remoteSnapshotRef.current, now, latestP1, pausedRef.current);
        }
        if (remoteSnapshotRef?.current) {
          engine.stepRemotePlayback(dt, latestP1, pausedRef.current);
        }
      } else {
        if (!pausedRef.current && !manualPauseRef.current) {
          const { p1, p2 } = readInputs();
          let effectiveP2 = p2;
          if (h2hRole === 'host' && remoteP2InputRef) {
            effectiveP2 = { ...remoteP2InputRef.current };
            remoteP2InputRef.current.passPressed = false;
            remoteP2InputRef.current.throughPressed = false;
            remoteP2InputRef.current.shootReleased = false;
            remoteP2InputRef.current.switchPressed = false;
            remoteP2InputRef.current.tacklePressed = false;
            remoteP2InputRef.current.skillPressed = false;
          }
          engine.update(dt, p1, effectiveP2);
        }

        if (h2hRole === 'host' && activeRtc?.isOpen()) {
          const phaseChanged = engine.stats.phase !== lastHostPhase;
          const ownerChanged = engine.ball.ownerId !== lastHostOwner;
          const modeSwitchedToRelay = isRelay && !lastSentWasRelay;
          const suppressPausedRelay =
            pausedRef.current &&
            isRelay &&
            snapshotSeq > 0 &&
            !modeSwitchedToRelay &&
            !phaseChanged &&
            !ownerChanged;
          if (
            !suppressPausedRelay &&
            (modeSwitchedToRelay || netSyncTimer >= minSyncGap || phaseChanged || ownerChanged)
          ) {
            netSyncTimer = 0;
            lastSentWasRelay = isRelay;
            lastHostPhase = engine.stats.phase;
            lastHostOwner = engine.ball.ownerId;
            const snap = engine.exportSnapshot(++snapshotSeq);
            if (phaseChanged && (engine.stats.phase === 'goal' || engine.stats.phase === 'halftime')) {
              activeRtc.send({ type: 'snapshot', snapshot: snap });
            } else {
              activeRtc.sendFast({ type: 'snapshot', snapshot: snap });
            }
          }
        }
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          renderPitch(ctx, canvas.width, canvas.height, engine, homeKit, resolvedAwayRef.current, h2hRole);
        }
      }

      hudTimer += dt;
      if (hudTimer >= 0.1) {
        hudTimer = 0;
        setHud({
          homeGoals: engine.stats.homeGoals,
          awayGoals: engine.stats.awayGoals,
          clockSec: engine.stats.clockSec,
          half: engine.stats.half,
          phase: engine.stats.phase,
          goalTeam: engine.stats.goalScorerTeam,
          ostCharge: Math.floor(engine.stats.ostPowerCharge),
          boostTimer: h2hRole === 'guest' ? engine.stats.awayBoostTimer : engine.stats.homeBoostTimer,
        });
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('gamepadconnected', handleGamepad);
      window.removeEventListener('gamepaddisconnected', handleGamepad);
    };
  }, [config, homeKit, upgrades, initialBoostSec, engineRefOut, h2hRole, remoteP2InputRef, remoteSnapshotRef, remoteSnapshotQueueRef]);

  const remainingSec = Math.max(0, Math.ceil(config.halfDurationSec - hud.clockSec));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  const clockLabel = `${mins}:${secs.toString().padStart(2, '0')}`;

  return (
    <div
      className={
        isFullscreen
          ? 'relative w-full max-w-none h-full flex flex-col justify-between mx-auto select-none'
          : 'relative w-full max-w-[1220px] mx-auto select-none'
      }
    >
      {/* Compact Top-Center Broadcast Scoreboard HUD */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2 px-1 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs text-indigo-200">
          {config.competitionMode === 'h2h' ? (
            <span className="font-menu inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-400/60 text-cyan-200 font-bold">
              Live H2H · {config.h2hRoomCode}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setManualPause((p) => !p)}
              className="font-menu inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-800/65 hover:bg-indigo-700/80 border border-indigo-600/60 text-white font-bold transition-colors"
            >
              {manualPause ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {manualPause ? 'Resume' : 'Pause'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              soundEngine.muted = !soundEngine.muted;
              setMuted(soundEngine.muted);
            }}
            className="p-1.5 rounded-lg bg-indigo-800/65 hover:bg-indigo-700/80 border border-indigo-600/60 text-white"
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setShowTouchControls((s) => !s)}
            className="font-menu px-2.5 py-1.5 rounded-lg bg-indigo-800/50 hover:bg-indigo-700/70 border border-indigo-500/50 text-white font-bold backdrop-blur-xs transition-colors"
          >
            {showTouchControls ? 'Hide Pad' : 'On-Screen Pad'}
          </button>
          <button
            type="button"
            onClick={() => setShowControlsGuide((v) => !v)}
            className={`font-menu inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-bold backdrop-blur-xs transition-colors ${
              showControlsGuide
                ? 'bg-amber-400/25 border-amber-400 text-amber-200'
                : 'bg-indigo-800/50 hover:bg-indigo-700/70 border-indigo-500/50 text-white'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Keys</span>
          </button>
          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="font-menu inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-800/50 hover:bg-indigo-700/70 border border-cyan-400/50 text-cyan-200 font-bold backdrop-blur-xs transition-colors"
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
            </button>
          )}
          {gamepadConnected && (
            <span className="font-menu inline-flex items-center gap-1 text-cyan-300 font-bold">
              <Gamepad2 className="w-4 h-4" /> Controller Ready
            </span>
          )}
        </div>

        {/* Center Scoreboard */}
        <div className="flex items-center bg-[#14204a] border border-indigo-600/80 rounded-xl overflow-hidden shadow-lg font-mono tabular-nums">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-indigo-900/85">
            <span
              className="w-3 h-3 rounded-sm"
              style={{ backgroundColor: homeKit.primary }}
            />
            <span className="font-sans text-xs font-bold text-white tracking-wide truncate max-w-[90px]">
              {config.competitionMode === 'h2h'
                ? h2hRole === 'host'
                  ? `${config.h2hHomeName || 'HOST'} (YOU)`
                  : config.h2hHomeName || 'HOST'
                : 'YOU'}
            </span>
            <span className="text-base font-bold text-white">{hud.homeGoals}</span>
          </div>
          <div className="px-3 py-1.5 bg-[#0b1332] text-center border-x border-indigo-700">
            <span className="text-[11px] text-cyan-300 font-semibold mr-1.5">H{hud.half}</span>
            <span className="text-sm font-bold text-amber-300">{clockLabel}</span>
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 bg-indigo-900/85">
            <span className="text-base font-bold text-white">{hud.awayGoals}</span>
            <span className="font-sans text-xs font-bold text-white tracking-wide truncate max-w-[90px]">
              {config.competitionMode === 'h2h'
                ? h2hRole === 'guest'
                  ? `${config.h2hAwayName || 'YOU'} (YOU)`
                  : config.h2hAwayName || config.opponent.short
                : config.opponent.short}
            </span>
            <span
              className="w-3 h-3 rounded-sm border"
              style={{
                backgroundColor: resolvedAwayTeam.primary,
                borderColor: resolvedAwayTeam.isWhiteClashKit
                  ? resolvedAwayTeam.accent
                  : 'rgba(255,255,255,0.2)',
                borderWidth: resolvedAwayTeam.isWhiteClashKit ? '2px' : '1px',
              }}
            />
          </div>
        </div>

        {/* Right OST Power-Play Trigger */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={hud.ostCharge < 100}
            onClick={onTriggerOstPowerPlay}
            className={`font-menu inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all tabular-nums ${
              hud.boostTimer > 0
                ? 'bg-amber-400 text-indigo-950 shadow-md shadow-amber-400/30'
                : hud.ostCharge >= 100
                ? 'bg-cyan-400 hover:bg-cyan-300 text-indigo-950'
                : 'bg-indigo-900/80 text-indigo-300 border border-indigo-700/60 cursor-not-allowed'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            {hud.boostTimer > 0
              ? `POWER PLAY ${Math.ceil(hud.boostTimer)}s`
              : hud.ostCharge >= 100
              ? 'OST POWER PLAY (T)'
              : `POWER PLAY ${hud.ostCharge}%`}
          </button>
          <button
            type="button"
            onClick={onExitMatch}
            className="font-menu px-3 py-1.5 rounded-lg bg-indigo-800 hover:bg-rose-800 border border-indigo-600/60 text-indigo-100 hover:text-white text-xs font-bold transition-colors"
          >
            Quit
          </button>
        </div>
      </div>

      {/* Pitch Canvas Viewport */}
      <div className={isFullscreen ? 'flex-1 min-h-0 flex items-center justify-center' : ''}>
        <div
          className={`relative rounded-2xl overflow-hidden border border-indigo-600/70 bg-[#0b1332] shadow-2xl aspect-[5/3] ${
            isFullscreen ? 'w-[min(100%,calc((100dvh-96px)*1.6667))] mx-auto' : 'w-full'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={1200}
            height={720}
            className="w-full h-full block"
          />

        {/* Dramatic Goal Celebration Banner */}
        {hud.phase === 'goal' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="bg-[#0b1332]/90 border-2 border-amber-400 px-8 py-4 rounded-2xl text-center shadow-2xl transform scale-105">
              <div className="font-menu text-4xl sm:text-5xl font-black tracking-tight text-amber-300">
                GOAL!
              </div>
              <div className="text-sm font-semibold text-white mt-1">
                {hud.goalTeam === 'home' ? 'Your Squad Strikes!' : `${config.opponent.name} Scores`}
              </div>
            </div>
          </div>
        )}

        {/* Opponent Disconnected Overlay */}
        {h2hOpponentDisconnected && (
          <div className="absolute inset-0 bg-[#070b1a]/85 backdrop-blur-xs flex flex-col items-center justify-center gap-4 p-4 text-center">
            <div className="font-menu text-2xl sm:text-3xl font-black text-white">
              Opponent Disconnected
            </div>
            <p className="text-xs sm:text-sm text-indigo-200 max-w-md">
              The live connection with your opponent closed. You can return to the Hub to start a new room.
            </p>
            <button
              type="button"
              onClick={onExitMatch}
              className="font-menu px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
            >
              Exit to Hub
            </button>
          </div>
        )}

        {/* H2H Sync Status Overlay */}
        {h2hSyncMessage && !h2hOpponentDisconnected && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <div className="bg-[#0b1332]/90 border border-cyan-400/60 px-6 py-3.5 rounded-2xl text-center shadow-2xl">
              <div className="font-menu text-base sm:text-lg font-extrabold text-cyan-200">
                {h2hSyncMessage}
              </div>
              <div className="text-xs text-indigo-200 mt-1">
                Match will begin automatically as soon as both devices sync.
              </div>
            </div>
          </div>
        )}

        {/* Pause Overlay */}
        {manualPause && !paused && !h2hOpponentDisconnected && (
          <div className="absolute inset-0 bg-[#070b1a]/80 backdrop-blur-xs flex flex-col items-center justify-center gap-4">
            <div className="font-menu text-3xl font-black text-white">Match Paused</div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setManualPause(false)}
                className="font-menu px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-sm transition-colors"
              >
                Resume Match
              </button>
                <button
                  type="button"
                  onClick={onExitMatch}
                  className="font-menu px-5 py-2.5 rounded-xl bg-indigo-800 hover:bg-indigo-700 border border-indigo-600/60 text-white font-bold text-sm transition-colors"
                >
                  Exit to Hub
                </button>
              </div>
            </div>
          )}

          {/* Chromebook & Keyboard Controls Guide Overlay */}
          {showControlsGuide && !paused && !h2hOpponentDisconnected && (
            <div className="absolute inset-0 z-20 bg-[#070b1a]/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
              <div className="w-full max-w-2xl rounded-2xl bg-[#111c42]/95 border border-cyan-400/50 p-4 sm:p-5 shadow-2xl space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Keyboard className="w-5 h-5 text-cyan-300" />
                    <h3 className="font-menu text-lg sm:text-xl font-black text-amber-300">
                      Chromebook &amp; Keyboard Controls
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowControlsGuide(false)}
                    className="p-1.5 rounded-lg bg-indigo-800/70 hover:bg-indigo-700 text-white"
                    aria-label="Close Controls Guide"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {config.controlMode === 'solo' || config.controlMode === 'online' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl bg-[#0b1332]/90 border border-cyan-400/40 p-3 space-y-2">
                      <div className="font-menu text-cyan-300 font-bold text-sm">
                        WASD Controls
                      </div>
                      <div className="grid grid-cols-2 gap-y-1.5 gap-x-2">
                        <span className="text-indigo-200">Move</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-indigo-500/60 font-mono text-white font-bold">W A S D</kbd>
                        <span className="text-amber-300 font-semibold">Turbo</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-amber-400/50 font-mono text-white font-bold">Shift</kbd>
                        <span className="text-emerald-300 font-semibold">Pass / Switch</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-emerald-400/50 font-mono text-white font-bold">E</kbd>
                        <span className="text-rose-300 font-semibold">Shoot / Tackle</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-rose-400/50 font-mono text-white font-bold">Space</kbd>
                        <span className="text-fuchsia-300 font-semibold">Skill (S moves down)</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-fuchsia-400/50 font-mono text-white font-bold">C</kbd>
                        <span className="text-cyan-300 font-semibold">Thru</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-cyan-400/50 font-mono text-white font-bold">Q</kbd>
                        <span className="text-indigo-200">Switch Player</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-indigo-500/60 font-mono text-white font-bold">Tab</kbd>
                        <span className="text-amber-300 font-semibold">OST Power Play</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-amber-400/50 font-mono text-white font-bold">T</kbd>
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#0b1332]/90 border border-indigo-600/50 p-3 space-y-2">
                      <div className="font-menu text-amber-300 font-bold text-sm">
                        Arrow Keys Controls
                      </div>
                      <div className="grid grid-cols-2 gap-y-1.5 gap-x-2">
                        <span className="text-indigo-200">Move</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-indigo-500/60 font-mono text-white font-bold">↑ ↓ ← →</kbd>
                        <span className="text-amber-300 font-semibold">Turbo</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-amber-400/50 font-mono text-white font-bold">Shift</kbd>
                        <span className="text-emerald-300 font-semibold">Pass / Switch</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-emerald-400/50 font-mono text-white font-bold">E</kbd>
                        <span className="text-rose-300 font-semibold">Shoot / Tackle</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-rose-400/50 font-mono text-white font-bold">Space</kbd>
                        <span className="text-fuchsia-300 font-semibold">Skill</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-fuchsia-400/50 font-mono text-white font-bold">S</kbd>
                        <span className="text-cyan-300 font-semibold">Thru</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-cyan-400/50 font-mono text-white font-bold">Q</kbd>
                        <span className="text-indigo-200">Switch Player</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-indigo-500/60 font-mono text-white font-bold">Tab</kbd>
                        <span className="text-amber-300 font-semibold">OST Power Play</span>
                        <kbd className="justify-self-end px-2 py-0.5 rounded bg-indigo-900 border border-amber-400/50 font-mono text-white font-bold">T</kbd>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl bg-[#0b1332]/90 border border-cyan-400/40 p-3 space-y-1.5">
                      <div className="font-menu text-cyan-300 font-bold text-sm">Player 1 (Left Side)</div>
                      <p className="text-indigo-100">Move: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">WASD</kbd> · Turbo: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">LShift</kbd></p>
                      <p className="text-indigo-100">Pass: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">E</kbd> · Shoot: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">Space</kbd> · Thru: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">Q</kbd> · Skill: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">C</kbd></p>
                    </div>
                    <div className="rounded-xl bg-[#0b1332]/90 border border-amber-400/40 p-3 space-y-1.5">
                      <div className="font-menu text-amber-300 font-bold text-sm">Player 2 (Right Side)</div>
                      <p className="text-indigo-100">Move: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">Arrows</kbd> · Turbo: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">RShift</kbd></p>
                      <p className="text-indigo-100">Pass: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">,</kbd> · Shoot: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">.</kbd> · Thru: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">/</kbd> · Skill: <kbd className="px-1.5 py-0.5 rounded bg-indigo-900 font-mono">M</kbd></p>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-indigo-200 pt-1">
                  <span>Tip: Hold Shoot into the green zone for a Timed Shot! Touchscreen &amp; gamepads also work automatically.</span>
                  <button
                    type="button"
                    onClick={() => setShowControlsGuide(false)}
                    className="font-menu px-4 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-indigo-950 font-extrabold text-xs"
                  >
                    Got It
                  </button>
                </div>
              </div>
            </div>
          )}

        {/* Transparent On-Screen Controls Overlay (Touchscreen & Trackpad Friendly) */}
        {showTouchControls && !paused && !manualPause && (
          <div className="absolute inset-x-0 bottom-3 px-4 flex items-end justify-between pointer-events-none select-none">
            {/* Transparent Virtual Left Stick */}
            <div
              className="pointer-events-auto w-28 h-28 rounded-full bg-transparent border-2 border-white/25 relative touch-none flex items-center justify-center"
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                const rect = e.currentTarget.getBoundingClientRect();
                touchStickRef.current.active = true;
                touchStickRef.current.startX = rect.left + rect.width / 2;
                touchStickRef.current.startY = rect.top + rect.height / 2;
                touchStickRef.current.x = Math.max(-1, Math.min(1, (e.clientX - touchStickRef.current.startX) / 42));
                touchStickRef.current.y = Math.max(-1, Math.min(1, (e.clientY - touchStickRef.current.startY) / 42));
              }}
              onPointerMove={(e) => {
                if (!touchStickRef.current.active) return;
                touchStickRef.current.x = Math.max(-1, Math.min(1, (e.clientX - touchStickRef.current.startX) / 42));
                touchStickRef.current.y = Math.max(-1, Math.min(1, (e.clientY - touchStickRef.current.startY) / 42));
              }}
              onPointerUp={() => {
                touchStickRef.current.active = false;
                touchStickRef.current.x = 0;
                touchStickRef.current.y = 0;
              }}
              onPointerCancel={() => {
                touchStickRef.current.active = false;
                touchStickRef.current.x = 0;
                touchStickRef.current.y = 0;
              }}
            >
              <div className="w-11 h-11 rounded-full bg-white/15 border border-white/40 shadow-sm pointer-events-none" />
            </div>

            {/* Transparent Action Buttons */}
            <div className="pointer-events-auto flex flex-col items-end gap-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    touchBtnsRef.current.skill = true;
                  }}
                  className="font-menu w-14 h-11 rounded-xl bg-transparent hover:bg-white/10 border-2 border-fuchsia-300/60 text-fuchsia-200/95 font-bold text-xs active:scale-95 transition-transform drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] touch-none"
                >
                  SKILL
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    touchBtnsRef.current.through = true;
                  }}
                  className="font-menu w-14 h-11 rounded-xl bg-transparent hover:bg-white/10 border-2 border-cyan-300/60 text-cyan-200/95 font-bold text-xs active:scale-95 transition-transform drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] touch-none"
                >
                  THRU
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    touchBtnsRef.current.sprint = true;
                  }}
                  onPointerUp={() => { touchBtnsRef.current.sprint = false; }}
                  onPointerLeave={() => { touchBtnsRef.current.sprint = false; }}
                  onPointerCancel={() => { touchBtnsRef.current.sprint = false; }}
                  className="font-menu w-14 h-11 rounded-xl bg-transparent hover:bg-white/10 border-2 border-amber-300/60 text-amber-200/95 font-bold text-xs active:scale-95 transition-transform drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] touch-none"
                >
                  TURBO
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    touchBtnsRef.current.pass = true;
                  }}
                  className="font-menu w-14 h-14 rounded-full bg-transparent hover:bg-white/10 border-2 border-emerald-300/65 text-emerald-200/95 font-black text-xs active:scale-95 transition-transform drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] touch-none"
                >
                  PASS
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    touchBtnsRef.current.shoot = true;
                  }}
                  onPointerUp={() => { touchBtnsRef.current.shoot = false; }}
                  onPointerLeave={() => { touchBtnsRef.current.shoot = false; }}
                  onPointerCancel={() => { touchBtnsRef.current.shoot = false; }}
                  className="font-menu w-14 h-14 rounded-full bg-transparent hover:bg-white/10 border-2 border-rose-400/70 text-rose-200/95 font-black text-xs active:scale-95 transition-transform drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] touch-none"
                >
                  SHOOT
                </button>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>

      {/* Scannable Chromebook Keycap Controls Bar */}
      <div className="mt-2 rounded-xl bg-[#0a1128]/90 border border-indigo-700/70 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        {config.controlMode === 'solo' || config.controlMode === 'online' ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {/* Layout preset toggle (both always work, toggle shows preferred keys clearly) */}
            <div className="inline-flex rounded-lg bg-[#0d1530] border border-indigo-600/60 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setKeyPreset('wasd')}
                className={`font-menu px-2 py-0.5 rounded-md font-bold transition-colors ${
                  keyPreset === 'wasd' ? 'bg-cyan-400 text-indigo-950' : 'text-indigo-200 hover:text-white'
                }`}
              >
                WASD
              </button>
              <button
                type="button"
                onClick={() => setKeyPreset('arrows')}
                className={`font-menu px-2 py-0.5 rounded-md font-bold transition-colors ${
                  keyPreset === 'arrows' ? 'bg-cyan-400 text-indigo-950' : 'text-indigo-200 hover:text-white'
                }`}
              >
                Arrows
              </button>
            </div>

            {keyPreset === 'wasd' ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs">
                <span className="inline-flex items-center gap-1 text-indigo-100">
                  <span className="text-indigo-300 font-semibold">Move</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-indigo-500/70 font-mono font-bold text-white">WASD</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-amber-300 font-semibold">Turbo</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-amber-400/60 font-mono font-bold text-white">Shift</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-emerald-300 font-semibold">Pass</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-emerald-400/60 font-mono font-bold text-white">E</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-rose-300 font-semibold">Shoot</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-rose-400/60 font-mono font-bold text-white">Space</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-fuchsia-300 font-semibold">Skill</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-fuchsia-400/60 font-mono font-bold text-white">C</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-cyan-300 font-semibold">Thru</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-cyan-400/60 font-mono font-bold text-white">Q</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-indigo-300 font-semibold">Switch</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-indigo-500/70 font-mono font-bold text-white">Tab</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-amber-300 font-semibold">Power Play</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-amber-400/60 font-mono font-bold text-white">T</kbd>
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs">
                <span className="inline-flex items-center gap-1 text-indigo-100">
                  <span className="text-indigo-300 font-semibold">Move</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-indigo-500/70 font-mono font-bold text-white">↑↓←→</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-amber-300 font-semibold">Turbo</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-amber-400/60 font-mono font-bold text-white">Shift</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-emerald-300 font-semibold">Pass</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-emerald-400/60 font-mono font-bold text-white">E</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-rose-300 font-semibold">Shoot</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-rose-400/60 font-mono font-bold text-white">Space</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-fuchsia-300 font-semibold">Skill</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-fuchsia-400/60 font-mono font-bold text-white">S</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-cyan-300 font-semibold">Thru</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-cyan-400/60 font-mono font-bold text-white">Q</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-indigo-300 font-semibold">Switch</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-indigo-500/70 font-mono font-bold text-white">Tab</kbd>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-amber-300 font-semibold">Power Play</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#14204a] border border-amber-400/60 font-mono font-bold text-white">T</kbd>
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs text-indigo-100">
            <span>
              <strong className="text-cyan-300">P1:</strong>{' '}
              <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-indigo-500/70 font-mono">WASD</kbd>{' '}
              Turbo <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-amber-400/60 font-mono">LShift</kbd>{' '}
              Pass <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-emerald-400/60 font-mono">E</kbd>{' '}
              Shoot <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-rose-400/60 font-mono">Space</kbd>{' '}
              Thru <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-cyan-400/60 font-mono">Q</kbd>{' '}
              Skill <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-fuchsia-400/60 font-mono">C</kbd>
            </span>
            <span>
              <strong className="text-amber-300">P2:</strong>{' '}
              <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-indigo-500/70 font-mono">Arrows</kbd>{' '}
              Turbo <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-amber-400/60 font-mono">RShift</kbd>{' '}
              Pass <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-emerald-400/60 font-mono">,</kbd>{' '}
              Shoot <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-rose-400/60 font-mono">.</kbd>{' '}
              Thru <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-cyan-400/60 font-mono">/</kbd>{' '}
              Skill <kbd className="px-1 py-0.5 rounded bg-[#14204a] border border-fuchsia-400/60 font-mono">M</kbd>
            </span>
          </div>
        )}

        <div className="flex items-center gap-2.5 ml-auto">
          <button
            type="button"
            onClick={() => setShowControlsGuide((v) => !v)}
            className="font-menu text-[11px] font-bold px-2 py-0.5 rounded-md bg-indigo-800/70 hover:bg-indigo-700 border border-indigo-500/60 text-cyan-200 transition-colors"
          >
            All Keys
          </button>
          <div className="font-mono tabular-nums text-[11px] text-cyan-300 font-semibold">
            OST: {ostSessionStats.correct}✓ · {ostSessionStats.incorrect}✗
          </div>
        </div>
      </div>
    </div>
  );
};

let cachedPitchCanvas: HTMLCanvasElement | null = null;

function getPitchBgCanvas(): HTMLCanvasElement | null {
  if (cachedPitchCanvas) return cachedPitchCanvas;
  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = WORLD_W;
  off.height = WORLD_H;
  const octx = off.getContext('2d');
  if (!octx) return null;

  // Stadium Perimeter Track & Turf Surround
  octx.fillStyle = '#122234';
  octx.fillRect(20, 20, WORLD_W - 40, WORLD_H - 40);

  // Perimeter Advertising / OST Boards
  const boards = ['FIFA LEGENDS', 'ALGEBRA 1 OST', 'PLAYBOOK ARENA', 'LEGENDS CUP', 'LOCK IN'];
  const boardW = (PITCH_R - PITCH_L) / boards.length;
  boards.forEach((label, i) => {
    const bx = PITCH_L + i * boardW;
    octx.fillStyle = i % 2 === 0 ? '#0f172a' : '#1e293b';
    octx.fillRect(bx + 2, PITCH_T - 26, boardW - 4, 20);
    octx.strokeStyle = '#334155';
    octx.lineWidth = 1;
    octx.strokeRect(bx + 2, PITCH_T - 26, boardW - 4, 20);
    octx.fillStyle = i % 2 === 0 ? '#34d399' : '#fde047';
    octx.font = 'bold 10px Outfit, sans-serif';
    octx.textAlign = 'center';
    octx.fillText(label, bx + boardW / 2, PITCH_T - 12);
  });

  // Alternating Mowed Grass Turf Stripes
  const stripeCount = 12;
  const stripeW = (PITCH_R - PITCH_L) / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    octx.fillStyle = i % 2 === 0 ? '#197b36' : '#1e8a3f';
    octx.fillRect(PITCH_L + i * stripeW, PITCH_T, stripeW + 0.5, PITCH_B - PITCH_T);
  }

  // Pitch Chalk Markings
  octx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  octx.lineWidth = 3;
  octx.strokeRect(PITCH_L, PITCH_T, PITCH_R - PITCH_L, PITCH_B - PITCH_T);

  // Halfway Line & Center Circle
  octx.beginPath();
  octx.moveTo(PITCH_CX, PITCH_T);
  octx.lineTo(PITCH_CX, PITCH_B);
  octx.stroke();

  octx.beginPath();
  octx.arc(PITCH_CX, PITCH_CY, 78, 0, Math.PI * 2);
  octx.stroke();

  octx.fillStyle = '#ffffff';
  octx.beginPath();
  octx.arc(PITCH_CX, PITCH_CY, 4.5, 0, Math.PI * 2);
  octx.fill();

  // Penalty Boxes & 6-Yard Boxes
  octx.strokeRect(PITCH_L, PITCH_CY - 145, 138, 290);
  octx.strokeRect(PITCH_L, PITCH_CY - 75, 52, 150);
  octx.strokeRect(PITCH_R - 138, PITCH_CY - 145, 138, 290);
  octx.strokeRect(PITCH_R - 52, PITCH_CY - 75, 52, 150);

  // Penalty Arcs
  octx.beginPath();
  octx.arc(PITCH_L + 98, PITCH_CY, 64, -0.88, 0.88);
  octx.stroke();
  octx.beginPath();
  octx.arc(PITCH_R - 98, PITCH_CY, 64, Math.PI - 0.88, Math.PI + 0.88);
  octx.stroke();

  cachedPitchCanvas = off;
  return off;
}

function renderPitch(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  engine: FootballEngine,
  homeKit: KitDef,
  awayTeam: ResolvedTeamKit,
  h2hRole?: H2HRole
) {
  // Background stadium floor (covers full viewport so clearRect is unnecessary)
  ctx.fillStyle = '#0b1320';
  ctx.fillRect(0, 0, viewW, viewH);

  ctx.save();
  const shakeX = (Math.random() - 0.5) * engine.cam.shake;
  const shakeY = (Math.random() - 0.5) * engine.cam.shake;

  // Dynamic broadcast camera transform
  ctx.translate(viewW / 2 + shakeX, viewH / 2 + shakeY);
  ctx.scale(engine.cam.zoom, engine.cam.zoom);
  const clampedCamX = Math.max(460, Math.min(WORLD_W - 460, engine.cam.x));
  const clampedCamY = Math.max(290, Math.min(WORLD_H - 290, engine.cam.y));
  ctx.translate(-clampedCamX, -clampedCamY);

  const pitchBg = getPitchBgCanvas();
  if (pitchBg) {
    ctx.drawImage(pitchBg, 0, 0);
  }

  // Goals & Deforming Nets
  drawGoalNet(ctx, 'left', engine.leftNetRipple);
  drawGoalNet(ctx, 'right', engine.rightNetRipple);

  // Pass / Shot Target Reticle for active local human carrier
  const carrier = engine.players.find((p) => p.id === engine.ball.ownerId);
  const showReticle =
    carrier &&
    (h2hRole === 'guest'
      ? carrier.id === engine.p2Id
      : h2hRole === 'host'
      ? carrier.id === engine.p1Id
      : carrier.id === engine.p1Id || carrier.id === engine.p2Id);
  if (showReticle && carrier) {
    const passTarget = engine.getPassTarget(carrier);
    if (passTarget) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(carrier.x, carrier.y);
      ctx.lineTo(passTarget.x, passTarget.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(passTarget.x, passTarget.y + 10, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Goal corner aim target when in range
    const goalX = carrier.team === 'home' ? PITCH_R : PITCH_L;
    if (Math.abs(goalX - carrier.x) < 360) {
      const aimY = PITCH_CY + Math.max(-48, Math.min(48, carrier.facingY * 54));
      ctx.save();
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(goalX, aimY, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Depth-sort players and ball by y
  const drawItems: { y: number; draw: () => void }[] = engine.players.map((p) => {
    const isMyPlayer = h2hRole === 'guest' ? p.id === engine.p2Id : p.id === engine.p1Id;
    const isOtherHuman = h2hRole === 'guest' ? p.id === engine.p1Id : p.id === engine.p2Id;
    const charge =
      p.id === engine.p1Id
        ? engine.stats.shotCharge
        : p.id === engine.p2Id
        ? engine.stats.p2ShotCharge
        : 0;
    const boosted =
      (p.team === 'home' && engine.stats.homeBoostTimer > 0) ||
      (p.team === 'away' && engine.stats.awayBoostTimer > 0);

    return {
      y: p.y,
      draw: () =>
        drawPlayer(
          ctx,
          p,
          p.team === 'home' ? homeKit : awayTeam,
          isMyPlayer,
          isOtherHuman,
          charge,
          boosted
        ),
    };
  });

  drawItems.push({
    y: engine.ball.y,
    draw: () => drawBall(ctx, engine.ball),
  });

  drawItems.sort((a, b) => a.y - b.y).forEach((item) => item.draw());

  // Turf / Timed Shot / Goal Celebration Particles
  for (const pt of engine.particles) {
    const alpha = Math.max(0, Math.min(1, pt.life / pt.maxLife));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y - pt.z, pt.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Arcade Pitch Callouts ("GREEN TIMING!", "SKILL!", "GREAT SAVE!")
  for (const co of engine.callouts) {
    const progress = 1 - co.life / co.maxLife;
    const alpha = Math.max(0, Math.min(1, co.life / (co.maxLife * 0.45)));
    const cy = co.y - progress * 22;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '900 13px "Comic Sans MS", "Comic Neue", Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(7, 11, 26, 0.92)';
    ctx.strokeText(co.text, co.x, cy);
    ctx.fillStyle = co.color;
    ctx.fillText(co.text, co.x, cy);
    ctx.restore();
  }

  ctx.restore();

  // EA FC-Style Tactical Pitch Radar Mini-Map (screen space bottom-center)
  drawTacticalRadar(ctx, viewW, viewH, engine, homeKit, awayTeam, h2hRole);
}

function drawTacticalRadar(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  engine: FootballEngine,
  homeKit: KitDef,
  awayTeam: ResolvedTeamKit,
  h2hRole?: H2HRole
) {
  const rw = 166;
  const rh = 94;
  const rx = (viewW - rw) / 2;
  const ry = viewH - rh - 10;
  const pitchW = PITCH_R - PITCH_L;
  const pitchH = PITCH_B - PITCH_T;

  ctx.save();
  ctx.fillStyle = 'rgba(11, 19, 50, 0.72)';
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(rx, ry, rw, rh, 8);
  ctx.fill();
  ctx.stroke();

  // Pitch markings inside radar
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(rx + 6, ry + 6, rw - 12, rh - 12);
  ctx.beginPath();
  ctx.moveTo(rx + rw / 2, ry + 6);
  ctx.lineTo(rx + rw / 2, ry + rh - 6);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(rx + rw / 2, ry + rh / 2, 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeRect(rx + 6, ry + rh / 2 - 20, 18, 40);
  ctx.strokeRect(rx + rw - 24, ry + rh / 2 - 20, 18, 40);

  const mapX = (wx: number) => rx + 6 + ((wx - PITCH_L) / pitchW) * (rw - 12);
  const mapY = (wy: number) => ry + 6 + ((wy - PITCH_T) / pitchH) * (rh - 12);

  for (const p of engine.players) {
    const px = Math.max(rx + 4, Math.min(rx + rw - 4, mapX(p.x)));
    const py = Math.max(ry + 4, Math.min(ry + rh - 4, mapY(p.y)));
    const isMyPlayer = h2hRole === 'guest' ? p.id === engine.p2Id : p.id === engine.p1Id;

    if (isMyPlayer) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(px, py, 5.2, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle =
      p.role === 'gk'
        ? '#84cc16'
        : p.team === 'home'
        ? homeKit.primary
        : awayTeam.primary;
    ctx.beginPath();
    ctx.arc(px, py, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle =
      p.role !== 'gk' && p.team === 'away' && awayTeam.isWhiteClashKit
        ? awayTeam.accent
        : '#070b1a';
    ctx.lineWidth =
      p.role !== 'gk' && p.team === 'away' && awayTeam.isWhiteClashKit ? 1.4 : 0.8;
    ctx.stroke();
  }

  // Ball dot on radar
  const bx = Math.max(rx + 4, Math.min(rx + rw - 4, mapX(engine.ball.x)));
  const by = Math.max(ry + 4, Math.min(ry + rh - 4, mapY(engine.ball.y)));
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(bx, by, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.restore();
}

function drawGoalNet(
  ctx: CanvasRenderingContext2D,
  side: 'left' | 'right',
  ripple: { y: number; strength: number; time: number } | null
) {
  const xFront = side === 'left' ? PITCH_L : PITCH_R;
  const dir = side === 'left' ? -1 : 1;
  const xBack = xFront + dir * GOAL_DEPTH;

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.moveTo(xFront, GOAL_TOP);

  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const gy = GOAL_TOP + (i / steps) * (GOAL_BOT - GOAL_TOP);
    let offset = 0;
    if (ripple) {
      const dist = Math.abs(gy - ripple.y);
      offset = dir * Math.max(0, 1 - dist / 65) * ripple.strength * Math.cos(ripple.time * 18);
    }
    ctx.lineTo(xBack + offset, gy);
  }
  ctx.lineTo(xFront, GOAL_BOT);
  ctx.closePath();
  ctx.fill();

  // Net mesh lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  for (let i = 1; i < steps; i++) {
    const gy = GOAL_TOP + (i / steps) * (GOAL_BOT - GOAL_TOP);
    let offset = 0;
    if (ripple) {
      const dist = Math.abs(gy - ripple.y);
      offset = dir * Math.max(0, 1 - dist / 65) * ripple.strength * Math.cos(ripple.time * 18);
    }
    ctx.beginPath();
    ctx.moveTo(xFront, gy);
    ctx.lineTo(xBack + offset, gy);
    ctx.stroke();
  }

  // Goalposts & Frame
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(xFront, GOAL_TOP);
  ctx.lineTo(xBack, GOAL_TOP);
  ctx.lineTo(xBack, GOAL_BOT);
  ctx.lineTo(xFront, GOAL_BOT);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(xFront, GOAL_TOP, 5, 0, Math.PI * 2);
  ctx.arc(xFront, GOAL_BOT, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  p: PlayerEntity,
  kit: { primary: string; secondary: string; accent: string },
  isP1: boolean,
  isP2: boolean,
  shotCharge: number,
  boosted: boolean
) {
  ctx.save();
  ctx.translate(p.x, p.y);

  const speed = Math.hypot(p.vx, p.vy);
  const moveFactor = Math.min(1, speed / 170);
  const swing = Math.sin(p.stride) * 6.5 * moveFactor;
  const bob = Math.abs(Math.cos(p.stride)) * 2.2 * moveFactor;
  const faceAngle = Math.atan2(p.facingY, p.facingX);
  const lookX = Math.max(-1, Math.min(1, p.facingX));
  const lookY = Math.max(-1, Math.min(1, p.facingY));
  const facingBack = lookY < -0.38;
  const kickAnim = p.kickCooldown > 0.12 ? Math.min(1, (p.kickCooldown - 0.12) / 0.16) : 0;

  // Soft layered diagonal stadium floodlight shadow (matches Mini Football lighting)
  ctx.save();
  ctx.fillStyle = 'rgba(4, 10, 18, 0.20)';
  ctx.beginPath();
  ctx.ellipse(-6, 14, 21, 9, -0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(4, 10, 18, 0.28)';
  ctx.beginPath();
  ctx.ellipse(-3, 14.5, 14, 6.5, -0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Active Control Ring + Directional Arrow (Mini Football crescent + chevron)
  if (isP1 || isP2) {
    const ringColor = isP1 ? (boosted ? '#fde047' : '#4ade80') : '#f472b6';
    ctx.save();
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(0, 13, 23, 11.5, 0, faceAngle - 1.35, faceAngle + 1.35);
    ctx.stroke();

    // Inner bright highlight rim
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(0, 13, 20.5, 9.8, 0, faceAngle - 1.0, faceAngle + 1.0);
    ctx.stroke();

    // Directional aim chevron outside ring
    const arrowDist = 29;
    const ax = Math.cos(faceAngle) * arrowDist;
    const ay = 13 + Math.sin(faceAngle) * (arrowDist * 0.52);
    ctx.translate(ax, ay);
    ctx.rotate(faceAngle);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-3.5, -5);
    ctx.lineTo(-1.2, 0);
    ctx.lineTo(-3.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Stamina arc on opposite side
    if (p.stamina < 98) {
      ctx.strokeStyle = p.stamina > 30 ? '#38bdf8' : '#ef4444';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.ellipse(
        0,
        13,
        26,
        13.2,
        0,
        faceAngle + Math.PI - 0.95,
        faceAngle + Math.PI - 0.95 + (1.9 * p.stamina) / 100
      );
      ctx.stroke();
    }

    // Skill move aura ring
    if (p.skillTimer > 0) {
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, 12, 27, 13.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // EA FC Timed-Finishing Shot Charge Bar above player
    if (shotCharge > 0.02) {
      const barW = 44;
      const barX = -22;
      const barY = -60;
      const innerW = barW - 3;
      const inGreenZone = shotCharge >= 0.66 && shotCharge <= 0.88;
      const overcharged = shotCharge > 0.92;

      ctx.fillStyle = 'rgba(11, 19, 50, 0.94)';
      ctx.beginPath();
      ctx.roundRect(barX, barY, barW, 8, 3);
      ctx.fill();

      // Highlighted green sweet-spot zone (66% - 88%)
      ctx.fillStyle = 'rgba(34, 197, 94, 0.35)';
      ctx.fillRect(barX + 1.5 + innerW * 0.66, barY + 1.5, innerW * 0.22, 5);

      ctx.fillStyle = inGreenZone ? '#22c55e' : overcharged ? '#ef4444' : '#fde047';
      ctx.beginPath();
      ctx.roundRect(barX + 1.5, barY + 1.5, innerW * shotCharge, 5, 2);
      ctx.fill();

      // Sweet-spot bracket ticks
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(barX + 1.5 + innerW * 0.66, barY, 1.2, 8);
      ctx.fillRect(barX + 1.5 + innerW * 0.88, barY, 1.2, 8);
    }
  }

  // Scale up stylized 3D player body cleanly
  const lean = p.tackleTimer > 0 ? lookX * 0.36 : lookX * 0.11 * moveFactor;
  ctx.translate(0, -bob);
  ctx.rotate(lean);
  ctx.scale(1.22, 1.22);

  const isGK = p.role === 'gk';
  const jerseyColor = isGK ? '#84cc16' : kit.primary;
  const trimColor = isGK ? '#14532d' : kit.secondary;
  const accentColor = isGK ? '#fef08a' : kit.accent;
  const isWhiteJersey = !isGK && isLightKitColor(jerseyColor);
  const skinDark = shadeHex(p.skinColor, -30);
  const skinLight = shadeHex(p.skinColor, 26);

  // --- LEGS, KNEE SOCKS & CHUNKY 3D CLEATS ---
  const drawLeg = (side: -1 | 1, strideOffset: number, isKickingLeg: boolean) => {
    const kickExt = isKickingLeg ? kickAnim * 5.5 : 0;
    const lx = side * 4.4 + strideOffset * lookX * 0.68 + lookX * kickExt;
    const ly = 2.5 + strideOffset * (0.42 + Math.abs(lookY) * 0.32) - kickExt * 0.35;

    // Muscular thigh with 3D shading
    const thighGrad = ctx.createLinearGradient(lx - 2.5, 0, lx + 2.5, 0);
    thighGrad.addColorStop(0, p.skinColor);
    thighGrad.addColorStop(1, skinDark);
    ctx.fillStyle = thighGrad;
    ctx.beginPath();
    ctx.roundRect(lx - 2.4, 0, 4.8, Math.max(4.5, ly + 2.5), 2);
    ctx.fill();

    // High knee sock with subtle ambient seam
    const sockGrad = ctx.createLinearGradient(lx - 2.8, 0, lx + 2.8, 0);
    sockGrad.addColorStop(0, shadeHex(jerseyColor, 16));
    sockGrad.addColorStop(0.65, jerseyColor);
    sockGrad.addColorStop(1, shadeHex(jerseyColor, -28));
    ctx.fillStyle = sockGrad;
    ctx.beginPath();
    ctx.roundRect(lx - 2.7, ly + 0.5, 5.4, 6.2, 1.8);
    ctx.fill();

    // Folded sock cuff double stripe
    ctx.fillStyle = accentColor;
    ctx.fillRect(lx - 2.6, ly + 0.7, 5.2, 1.4);
    ctx.fillStyle = isWhiteJersey ? shadeHex(accentColor, -35) : '#ffffff';
    ctx.fillRect(lx - 2.6, ly + 2.4, 5.2, 0.9);

    // Chunky 3D Football Cleat + White Midsole
    const bx = lx + lookX * 1.8;
    const by = ly + 7.8;
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.ellipse(bx, by + 1.0, 4.4, 2.0, 0, 0, Math.PI * 2);
    ctx.fill();

    const bootGrad = ctx.createLinearGradient(bx - 3, by - 2, bx + 3, by + 2);
    bootGrad.addColorStop(0, shadeHex(p.bootColor, 22));
    bootGrad.addColorStop(1, shadeHex(p.bootColor, -26));
    ctx.fillStyle = bootGrad;
    ctx.beginPath();
    ctx.ellipse(bx, by - 0.1, 4.1, 2.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Tiny lace highlight
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.beginPath();
    ctx.ellipse(bx + lookX * 0.7, by - 0.8, 1.4, 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
  };

  if (swing >= 0) {
    drawLeg(-1, -swing, false);
    drawLeg(1, swing, true);
  } else {
    drawLeg(1, swing, true);
    drawLeg(-1, -swing, false);
  }

  // --- SHORTS (3D Cylindrical Shading) ---
  const shortsGrad = ctx.createLinearGradient(-9, -2, 9, 6);
  shortsGrad.addColorStop(0, shadeHex(trimColor, 18));
  shortsGrad.addColorStop(0.55, trimColor);
  shortsGrad.addColorStop(1, shadeHex(trimColor, -28));
  ctx.fillStyle = shortsGrad;
  ctx.beginPath();
  ctx.roundRect(-9.2, -2.2, 18.4, 8.2, 3.2);
  ctx.fill();

  // Shorts center seam & side trim
  ctx.strokeStyle = 'rgba(8, 15, 28, 0.25)';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(0, 2.5);
  ctx.lineTo(0, 6);
  ctx.stroke();

  ctx.fillStyle = accentColor;
  ctx.fillRect(-8.8, isWhiteJersey ? 3.8 : 4.2, 7.2, isWhiteJersey ? 1.8 : 1.3);
  ctx.fillRect(1.6, isWhiteJersey ? 3.8 : 4.2, 7.2, isWhiteJersey ? 1.8 : 1.3);

  // --- ARTICULATED ARMS (BACK/SIDE SWING + WRIST TAPE / GK GLOVES) ---
  const drawArm = (side: -1 | 1, armSwing: number) => {
    const isFarSide = (lookX > 0.35 && side === -1) || (lookX < -0.35 && side === 1);
    ctx.save();
    ctx.translate(side * (isFarSide ? 8.2 : 9.8), -12.5);
    ctx.rotate(side * 0.26 + armSwing * 0.085);

    // Sleeve with cuff band
    const sleeveGrad = ctx.createLinearGradient(-3, 0, 3, 6);
    sleeveGrad.addColorStop(0, shadeHex(jerseyColor, 20));
    sleeveGrad.addColorStop(1, shadeHex(jerseyColor, -25));
    ctx.fillStyle = sleeveGrad;
    ctx.beginPath();
    ctx.roundRect(-2.9, -1.2, 5.8, 6.2, 2.6);
    ctx.fill();

    ctx.fillStyle = accentColor;
    ctx.fillRect(-2.7, 3.6, 5.4, 1.3);

    // Forearm (3D shaded skin)
    const armGrad = ctx.createLinearGradient(-2.2, 4, 2.2, 10);
    armGrad.addColorStop(0, skinLight);
    armGrad.addColorStop(0.5, p.skinColor);
    armGrad.addColorStop(1, skinDark);
    ctx.fillStyle = armGrad;
    ctx.beginPath();
    ctx.roundRect(-2.1, 4.4, 4.2, 5.4, 2.1);
    ctx.fill();

    // Athletic wrist tape for forwards/mids
    if (!isGK && (p.role === 'fwd' || p.role === 'mid')) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(-2.1, 7.9, 4.2, 1.5);
    }

    // Hand or Padded Goalkeeper Glove
    if (isGK) {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(0, 10.6, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#84cc16';
      ctx.beginPath();
      ctx.arc(0, 10.8, 2.0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = p.skinColor;
      ctx.beginPath();
      ctx.arc(0, 10.2, 2.35, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  drawArm(-1, swing);
  drawArm(1, -swing);

  // --- ATHLETIC 3D V-TAPERED JERSEY TORSO ---
  const torsoGrad = ctx.createLinearGradient(-11, -15, 11, 1);
  torsoGrad.addColorStop(0, shadeHex(jerseyColor, 26));
  torsoGrad.addColorStop(0.45, jerseyColor);
  torsoGrad.addColorStop(1, shadeHex(jerseyColor, -34));

  ctx.fillStyle = torsoGrad;
  ctx.beginPath();
  ctx.moveTo(-10.8, -14.2);
  ctx.quadraticCurveTo(0, -16.4, 10.8, -14.2);
  ctx.lineTo(9.0, 0.2);
  ctx.quadraticCurveTo(0, 1.4, -9.0, 0.2);
  ctx.closePath();
  ctx.fill();

  // Subtle vertical jersey stripe texture + side accent panels for white kits
  ctx.fillStyle = isWhiteJersey ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.11)';
  ctx.fillRect(-5.2, -14.5, 2.4, 14.5);
  ctx.fillRect(2.8, -14.5, 2.4, 14.5);
  if (isWhiteJersey) {
    ctx.fillStyle = accentColor;
    ctx.fillRect(-9.6, -13.4, 1.6, 13.0);
    ctx.fillRect(8.0, -13.4, 1.6, 13.0);
  }

  // V-neck collar & subtle rim seam
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(-4.3, -14.8);
  ctx.lineTo(0, -10.4);
  ctx.lineTo(4.3, -14.8);
  ctx.lineTo(2.7, -14.8);
  ctx.lineTo(0, -12.0);
  ctx.lineTo(-2.7, -14.8);
  ctx.closePath();
  ctx.fill();

  // Subtle shoulder ambient shadow (or crisp torso rim for white clash jerseys)
  ctx.strokeStyle = isWhiteJersey ? 'rgba(15, 23, 42, 0.22)' : 'rgba(8, 15, 28, 0.24)';
  ctx.lineWidth = isWhiteJersey ? 1.0 : 0.8;
  ctx.beginPath();
  ctx.moveTo(-10.6, -14.0);
  ctx.quadraticCurveTo(0, -16.2, 10.6, -14.0);
  ctx.stroke();

  if (facingBack) {
    // Bold readable back-of-shirt number
    ctx.fillStyle = isGK ? '#0f172a' : isWhiteJersey ? shadeHex(accentColor, -20) : '#ffffff';
    ctx.font = 'bold 9.5px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(p.number), 0, -3.5);
  } else {
    // Small embroidered club crest on left chest + front kit number
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.arc(4.6 - lookX * 1.4, -8.8, 2.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isWhiteJersey ? '#ffffff' : trimColor;
    ctx.beginPath();
    ctx.arc(4.6 - lookX * 1.4, -8.8, 1.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isGK
      ? '#0f172a'
      : isWhiteJersey
      ? shadeHex(accentColor, -20)
      : 'rgba(255,255,255,0.92)';
    ctx.font = 'bold 7.5px IBM Plex Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(p.number), -lookX * 1.5, -2.8);
  }

  // --- OVERSIZED CHIBI 3D-SCULPTED HEAD (Mini Football Hero Card Style) ---
  const headY = -25.2;
  const headR = 11.4;

  // Neck cylinder shadow connecting torso to head
  ctx.fillStyle = skinDark;
  ctx.beginPath();
  ctx.roundRect(-3.2, -16.2, 6.4, 4.2, 1.5);
  ctx.fill();

  // Ears (shifted with horizontal facing)
  ctx.fillStyle = p.skinColor;
  ctx.beginPath();
  ctx.ellipse(-headR + 0.6 - lookX * 0.9, headY + 1.4, 2.3, 3.0, 0, 0, Math.PI * 2);
  ctx.ellipse(headR - 0.6 - lookX * 0.9, headY + 1.4, 2.3, 3.0, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = skinDark;
  ctx.beginPath();
  ctx.arc(-headR + 0.8 - lookX * 0.9, headY + 1.6, 1.1, 0, Math.PI * 2);
  ctx.arc(headR - 0.8 - lookX * 0.9, headY + 1.6, 1.1, 0, Math.PI * 2);
  ctx.fill();

  // Sculpted slightly rounded-jaw cranium with smooth 3D gradient (NO black outline)
  const headGrad = ctx.createRadialGradient(
    -3.2 + lookX * 2.5,
    headY - 4.5,
    1.8,
    0,
    headY,
    headR + 2
  );
  headGrad.addColorStop(0, skinLight);
  headGrad.addColorStop(0.35, p.skinColor);
  headGrad.addColorStop(0.85, shadeHex(p.skinColor, -22));
  headGrad.addColorStop(1, skinDark);

  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.moveTo(-headR, headY - 1);
  ctx.bezierCurveTo(-headR, headY - headR - 1.5, headR, headY - headR - 1.5, headR, headY - 1);
  ctx.bezierCurveTo(headR, headY + 8.5, 5.8, headY + headR + 0.8, 0, headY + headR + 0.8);
  ctx.bezierCurveTo(-5.8, headY + headR + 0.8, -headR, headY + 8.5, -headR, headY - 1);
  ctx.closePath();
  ctx.fill();

  if (facingBack) {
    // Back of head covered smoothly in sculpted hair
    const backHair = ctx.createLinearGradient(-headR, headY - headR, headR, headY + headR);
    backHair.addColorStop(0, shadeHex(p.hairColor, 20));
    backHair.addColorStop(1, shadeHex(p.hairColor, -24));
    ctx.fillStyle = p.hairStyle === 'bald' ? headGrad : backHair;
    ctx.beginPath();
    ctx.arc(0, headY - 1, headR + (p.hairStyle === 'afro' ? 2.4 : 0.4), 0, Math.PI * 2);
    ctx.fill();

    if (p.hairStyle === 'ponytail') {
      ctx.fillStyle = shadeHex(p.hairColor, -12);
      ctx.beginPath();
      ctx.ellipse(0, headY + 3, 4.2, 6.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = accentColor;
      ctx.fillRect(-2.8, headY - 2.2, 5.6, 1.5);
    }
  } else {
    // Soft rosy athletic cheek warmth
    const fx = lookX * 3.0;
    const fy = headY + 1.0 + lookY * 1.1;

    ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
    ctx.beginPath();
    ctx.ellipse(fx - 5.2, fy + 3.2, 2.2, 1.3, 0, 0, Math.PI * 2);
    ctx.ellipse(fx + 5.2, fy + 3.2, 2.2, 1.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sculpted Jaw Beard + Mustache (matching Hero Card in IMG_6984)
    if (p.hasBeard) {
      const beardGrad = ctx.createLinearGradient(0, fy + 2, 0, headY + headR + 1);
      beardGrad.addColorStop(0, shadeHex(p.hairColor, 8));
      beardGrad.addColorStop(1, shadeHex(p.hairColor, -22));
      ctx.fillStyle = beardGrad;
      ctx.beginPath();
      ctx.moveTo(-headR + 0.4, headY + 0.8);
      ctx.quadraticCurveTo(-headR + 1.5, headY + headR + 1.4, 0, headY + headR + 1.4);
      ctx.quadraticCurveTo(headR - 1.5, headY + headR + 1.4, headR - 0.4, headY + 0.8);
      ctx.quadraticCurveTo(fx + 5.5, fy + 5.2, fx + 3.0, fy + 4.4);
      ctx.quadraticCurveTo(fx, fy + 3.3, fx - 3.0, fy + 4.4);
      ctx.quadraticCurveTo(fx - 5.5, fy + 5.2, -headR + 0.4, headY + 0.8);
      ctx.closePath();
      ctx.fill();

      // Lip/mouth opening inside beard
      ctx.fillStyle = p.skinColor;
      ctx.beginPath();
      ctx.ellipse(fx, fy + 5.8, 2.6, 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(fx, fy + 5.7, 1.8, 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Confident athletic smirk/smile
      ctx.strokeStyle = shadeHex(p.skinColor, -52);
      ctx.lineWidth = 1.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(fx, fy + 4.8, 2.2, 0.2, Math.PI - 0.2);
      ctx.stroke();
    }

    // Real 3D Stylized Eyes (Sclera + Colored Iris + Pupil + Specular Catchlight)
    const eyeSpan = 3.2;
    const drawEye = (ex: number) => {
      // White sclera
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(ex, fy - 0.4, 1.95, 2.15, 0, 0, Math.PI * 2);
      ctx.fill();

      // Iris
      ctx.fillStyle = '#3b2416';
      ctx.beginPath();
      ctx.arc(ex + lookX * 0.45, fy - 0.35, 1.18, 0, Math.PI * 2);
      ctx.fill();

      // Pupil
      ctx.fillStyle = '#090d16';
      ctx.beginPath();
      ctx.arc(ex + lookX * 0.5, fy - 0.35, 0.65, 0, Math.PI * 2);
      ctx.fill();

      // Bright catchlight
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 0.35, fy - 0.95, 0.45, 0, Math.PI * 2);
      ctx.fill();
    };
    drawEye(fx - eyeSpan);
    drawEye(fx + eyeSpan);

    // Expressive sculpted eyebrows (angled confidently inward)
    ctx.strokeStyle = p.hairStyle === 'bald' ? '#475569' : shadeHex(p.hairColor, -14);
    ctx.lineWidth = 1.65;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(fx - 5.1, fy - 3.6);
    ctx.quadraticCurveTo(fx - 3.3, fy - 4.1, fx - 1.5, fy - 3.0);
    ctx.moveTo(fx + 1.5, fy - 3.0);
    ctx.quadraticCurveTo(fx + 3.3, fy - 4.1, fx + 5.1, fy - 3.6);
    ctx.stroke();

    // Sculpted 3D Nose Bridge + Shadow
    ctx.fillStyle = skinDark;
    ctx.beginPath();
    ctx.ellipse(fx + lookX * 0.5, fy + 2.3, 1.35, 1.0, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = skinLight;
    ctx.beginPath();
    ctx.ellipse(fx + lookX * 0.35, fy + 1.8, 0.85, 0.65, 0, 0, Math.PI * 2);
    ctx.fill();

    // Layered 3D Hairstyles (with highlight sheen & zero ink outline)
    const hairGrad = ctx.createLinearGradient(-headR, headY - headR - 5, headR, headY);
    hairGrad.addColorStop(0, shadeHex(p.hairColor, 28));
    hairGrad.addColorStop(0.55, p.hairColor);
    hairGrad.addColorStop(1, shadeHex(p.hairColor, -26));
    ctx.fillStyle = hairGrad;

    if (p.hairStyle === 'quiff') {
      // Hero-style swept pompadour wave + sideburns
      ctx.beginPath();
      ctx.moveTo(-headR + 0.4, headY + 0.5);
      ctx.lineTo(-headR + 0.2, headY - 4);
      ctx.quadraticCurveTo(-headR + 1.5, headY - headR - 6.2, 2.8, headY - headR - 4.2);
      ctx.quadraticCurveTo(headR + 1.6, headY - headR + 0.5, headR - 0.3, headY - 2.5);
      ctx.lineTo(headR - 0.4, headY + 0.5);
      ctx.quadraticCurveTo(headR - 2.2, headY - 5.2, 2, headY - 6.4);
      ctx.quadraticCurveTo(-4.5, headY - 7.8, -headR + 1.8, headY - 3.0);
      ctx.closePath();
      ctx.fill();

      // Glossy top wave highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.beginPath();
      ctx.ellipse(-1.5, headY - headR + 0.2, 5.2, 1.9, -0.18, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.hairStyle === 'afro') {
      ctx.beginPath();
      ctx.arc(-5.5, headY - 6.5, 6.2, 0, Math.PI * 2);
      ctx.arc(0, headY - 9.2, 6.8, 0, Math.PI * 2);
      ctx.arc(5.5, headY - 6.5, 6.2, 0, Math.PI * 2);
      ctx.arc(0, headY - 5.5, headR + 0.8, Math.PI, 0);
      ctx.fill();
    } else if (p.hairStyle === 'ponytail') {
      ctx.beginPath();
      ctx.arc(0, headY - 2.8, headR + 0.2, Math.PI * 0.98, Math.PI * 2.02);
      ctx.quadraticCurveTo(0, headY - 7.2, -headR, headY - 2.8);
      ctx.fill();
      // Trailing bouncy ponytail
      ctx.fillStyle = shadeHex(p.hairColor, -10);
      ctx.beginPath();
      ctx.ellipse(-lookX * 10.5 - 1.5, headY - 3.5 + swing * 0.2, 5.4, 3.0, -0.35 * (lookX || 1), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.hairStyle === 'fade') {
      // Taper fade dome
      ctx.beginPath();
      ctx.roundRect(-8.8, headY - headR - 2.2, 17.6, 7.6, 3.6);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(-5.5, headY - headR - 0.8, 11, 2.0);
    } else {
      // Bald specular stadium sheen
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.beginPath();
      ctx.ellipse(-3.2, headY - 6.6, 3.6, 1.8, -0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Overhead Chevron for Controlled Player
  if (isP1 || isP2) {
    ctx.fillStyle = isP1 ? (boosted ? '#fde047' : '#4ade80') : '#f472b6';
    ctx.beginPath();
    ctx.moveTo(0, -40.5);
    ctx.lineTo(-5.2, -47);
    ctx.lineTo(0, -45.2);
    ctx.lineTo(5.2, -47);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function shadeHex(hex: string, amount: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  const r = Math.max(0, Math.min(255, (num >> 16) + amount));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 0xff) + amount));
  const b = Math.max(0, Math.min(255, (num & 0xff) + amount));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function drawBall(ctx: CanvasRenderingContext2D, ball: BallEntity) {
  const speed = Math.hypot(ball.vx, ball.vy);
  const fastTrail = speed > 260;

  // Purple-white arcade power trail matching Mini Football shot streak (IMG_6984)
  ball.trail.forEach((pt, idx) => {
    const ratio = (idx + 1) / ball.trail.length;
    const alpha = ratio * (fastTrail ? 0.45 : 0.25);
    ctx.fillStyle = fastTrail
      ? `rgba(168, 85, 247, ${alpha})`
      : `rgba(255, 255, 255, ${alpha})`;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y - pt.z, 6.2 * ratio, 0, Math.PI * 2);
    ctx.fill();
  });

  // Ground shadow with height offset
  const shadowScale = Math.max(0.45, 1 - ball.z / 120);
  ctx.fillStyle = `rgba(4, 10, 18, ${0.36 * shadowScale})`;
  ctx.beginPath();
  ctx.ellipse(ball.x - 1.5, ball.y + 4.5, 8.8 * shadowScale, 4.6 * shadowScale, -0.15, 0, Math.PI * 2);
  ctx.fill();

  // 3D Shaded Soccer Ball Sphere
  const r = 7.8 * (1 + Math.min(0.3, ball.z / 140));
  const by = ball.y - ball.z;

  const ballGrad = ctx.createRadialGradient(ball.x - r * 0.35, by - r * 0.35, 1, ball.x, by, r);
  ballGrad.addColorStop(0, '#ffffff');
  ballGrad.addColorStop(0.65, '#f1f5f9');
  ballGrad.addColorStop(1, '#94a3b8');

  ctx.fillStyle = ballGrad;
  ctx.beginPath();
  ctx.arc(ball.x, by, r, 0, Math.PI * 2);
  ctx.fill();

  // Classic spinning pentagon panels clipped to sphere
  ctx.save();
  ctx.beginPath();
  ctx.arc(ball.x, by, r - 0.3, 0, Math.PI * 2);
  ctx.clip();

  ctx.fillStyle = '#1e293b';
  const px = Math.sin(ball.x * 0.08) * 3.0;
  const py = Math.cos(ball.y * 0.08) * 2.5;
  ctx.beginPath();
  ctx.arc(ball.x + px, by + py, r * 0.36, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(ball.x + px - r * 0.72, by + py + r * 0.4, r * 0.25, 0, Math.PI * 2);
  ctx.arc(ball.x + px + r * 0.72, by + py - r * 0.4, r * 0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
