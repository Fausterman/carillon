/**
 * CARILLON v1.1 — Symplectic Velocity-Verlet N-body & analytic Keplerian engine.
 * Closes RT-P1..P14, RT-S3, D-1..D-10b, D-V11-3..D-V11-15, RT11-P1.
 * Pure headless ES module. Float64Array authoritative state. Zero per-substep allocations.
 * Named exports only.
 */

import {
  MAX_BODIES,
  WORLD_EXTENT,
  R_CULL,
  MAX_DT_SEC,
  FIXED_DT,
  MAX_SUBSTEPS_PER_FRAME,
  DEFAULT_G,
  DEFAULT_EPS,
  M_STAR_DEFAULT,
  R_STAR_COLLISION,
  R_STAR_SAFE,
  Q_MIN_DEFAULT,
  DEFAULT_LAUNCH_MASS,
  MASS_MIN,
  MASS_MAX,
  SLING_VELOCITY_GAIN,
  MAX_BLUEPRINT_BYTES,
  SPEED_DETENTS,
  SPEED_DETENT_SET,
  PRESET_ID_SET,
  PHYSICS_MODE_SET,
  SCALE_ID_SET,
  VOICE_ID_SET,
  ARCHETYPE_ID_SET,
  DEFAULT_VOICE_FOR_ARCHETYPE,
  ORBIT_GLIDE_DURATION_SEC,
  RATIO_DRIFT_THRESHOLD,
  PREDICTOR_MAX_DISPLAY_POINTS,
  PREDICTOR_MAX_STEPS,
  SECOND_ARM_MIN_DEG,
  SECOND_ARM_MAX_DEG,
  SECOND_ARM_DEFAULT_DEG,
  ARM_DETENT_ANGLES_DEG,
  ARM_SNAP_WINDOW_DEG,
  ARM_RELEASE_WINDOW_DEG,
  ARM_B_GAIN,
  DEDICATION_MAX_CODEPOINTS,
  WAV_DURATION_SEC,
  WAV_SAMPLE_RATE,
  WAV_FADE_IN_SEC,
  WAV_TAIL_FADE_SEC,
  BINARY_STAR_MASS,
  STAR_MASS_MIN,
  STAR_MASS_DEFAULT,
  STAR_MASS_MAX,
  STAR_MASS_STEP,
  MAX_SHOOTING_STARS,
  SHOOTING_STAR_MAX_LIFE_SEC,
  SHOOTING_STAR_FADE_SEC,
  SHOOTING_STAR_EXIT_FACTOR,
  SHOOTING_STAR_AMBIENT_GRACE_SEC,
  SHOOTING_STAR_AMBIENT_MIN_SEC,
  SHOOTING_STAR_AMBIENT_MAX_SEC,
  AMBIENT_COMET_GRACE_SEC,
  AMBIENT_COMET_MIN_SEC,
  AMBIENT_COMET_MAX_SEC,
  EMPTY_SKY_PLUCK_RADII,
  getStellarClass,
} from "./constants.js";
import {
  computeEnergyRaw,
  computeAccelerations,
  computeBarycentre,
  applyGalileanBoost,
  cartesianToElements,
  elementsToCartesian,
  findHillPrimaryIndex,
  solveKeplerElliptic,
  solveKeplerHyperbolic,
  wrapAnglePi,
} from "./math.js";
import {
  computeNoteForRadius,
  getScaleNoteInfo,
  getFigure8TriadDegree,
  classifyOrbitShape,
  computeScaleRingRadii,
} from "./notes.js";
import {
  clampArmBAngleDeg,
  getArmDirection,
  snapArmAngle,
  detectArmCrossingSubstep,
  detectMeridianCrossingSubstep,
  shouldAcceptMeridianCrossing,
  computeMeridianRadiusGate,
  detectClockworkUnwrappedCrossing,
} from "./meridian.js";
import { PRESETS, buildPresetBodies, planetRadiusWorld } from "./presets.js";
import {
  encodeBlueprint as encodeBlueprintRaw,
  decodeBlueprint,
  sanitizeTitle,
  sanitizeDedication,
  sanitizeDedicationWithMeta,
} from "./blueprint.js";

const TWO_PI = Math.PI * 2;
const CAP = MAX_BODIES;

// Deterministic PRNG for Quick Add phase placement
function nextSeededRandom(state) {
  let t = (state.rngState += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Dedicated PRNG for shooting stars so quickAddBody's rngState is never disturbed (Trap T-5).
function nextCometRandom(state) {
  let t = (state.cometRngState += 0x9e3779b9);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const SHOOTING_STAR_TRAIL_MAX = 48;
const SHOOTING_STAR_TRAIL_SAMPLE_SEC = 0.04;

function createShootingStarSlot() {
  return {
    active: false,
    id: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    ageSec: 0,
    maxLifeSec: SHOOTING_STAR_MAX_LIFE_SEC,
    exiting: false,
    exitElapsedSec: 0,
    fadeAlpha: 0,
    trailCount: 0,
    trailX: new Float64Array(SHOOTING_STAR_TRAIL_MAX),
    trailY: new Float64Array(SHOOTING_STAR_TRAIL_MAX),
    trailSampleAccum: 0,
    crossedIds: new Set(),
  };
}

function resetAmbientTimer(state) {
  state.ambientTimerSec = 0;
  const span = SHOOTING_STAR_AMBIENT_MAX_SEC - SHOOTING_STAR_AMBIENT_MIN_SEC;
  state.ambientNextDelaySec = Math.max(
    SHOOTING_STAR_AMBIENT_GRACE_SEC,
    SHOOTING_STAR_AMBIENT_MIN_SEC + nextCometRandom(state) * span,
  );
}

function clearShootingStarsIntoState(state) {
  for (let i = 0; i < state.shootingStars.length; i += 1) {
    const slot = state.shootingStars[i];
    slot.active = false;
    slot.exiting = false;
    slot.exitElapsedSec = 0;
    slot.ageSec = 0;
    slot.fadeAlpha = 0;
    slot.trailCount = 0;
    slot.trailSampleAccum = 0;
    slot.crossedIds.clear();
  }
  resetAmbientTimer(state);
}

function buildActiveShootingStarsSnapshot(state) {
  const out = [];
  for (let i = 0; i < state.shootingStars.length; i += 1) {
    const s = state.shootingStars[i];
    if (!s.active) continue;
    const trail = new Array(s.trailCount);
    for (let k = 0; k < s.trailCount; k += 1) {
      trail[k] = { x: s.trailX[k], y: s.trailY[k] };
    }
    out.push({
      id: s.id,
      x: s.x,
      y: s.y,
      vx: s.vx,
      vy: s.vy,
      ageSec: s.ageSec,
      maxLifeSec: s.maxLifeSec,
      fadeAlpha: s.fadeAlpha,
      trail,
    });
  }
  return out;
}

function spawnShootingStarInState(state, targetOpt = null) {
  let slot = null;
  for (let i = 0; i < state.shootingStars.length; i += 1) {
    if (!state.shootingStars[i].active) {
      slot = state.shootingStars[i];
      break;
    }
  }
  if (!slot) {
    return { ok: false, reason: "pool_full" };
  }

  const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
  const cx = central.starCount > 0 ? central.cx : 0;
  const cy = central.starCount > 0 ? central.cy : 0;
  const rEntry = state.worldExtent * 1.08;
  const bMin = 0.85;
  const bMax = 2.55;
  const defaultB = bMin + nextCometRandom(state) * (bMax - bMin);
  const dirSign = nextCometRandom(state) < 0.5 ? 1 : -1;

  // Validate optional target cue; ignore non-finite or malformed values safely (TC-12.2.11).
  let tx = NaN;
  let ty = NaN;
  if (targetOpt && typeof targetOpt === "object") {
    const candX = Number.isFinite(targetOpt.worldX) ? targetOpt.worldX : targetOpt.x;
    const candY = Number.isFinite(targetOpt.worldY) ? targetOpt.worldY : targetOpt.y;
    if (typeof candX === "number" && Number.isFinite(candX) && typeof candY === "number" && Number.isFinite(candY)) {
      tx = candX;
      ty = candY;
    }
  }

  let sx;
  let sy;
  let dirX;
  let dirY;
  if (Number.isFinite(tx) && Number.isFinite(ty)) {
    const rdx = tx - cx;
    const rdy = ty - cy;
    const rd = Math.hypot(rdx, rdy);
    const phi = nextCometRandom(state) * TWO_PI;
    // Pick a chord heading passing near target while clearing star collision floor by >= 0.85.
    let aimX = tx;
    let aimY = ty;
    if (rd < bMin) {
      const ux = rd > 1e-4 ? rdx / rd : Math.cos(phi);
      const uy = rd > 1e-4 ? rdy / rd : Math.sin(phi);
      aimX = cx + ux * 1.15;
      aimY = cy + uy * 1.15;
    }
    const rx = aimX - cx;
    const ry = aimY - cy;
    const rAim = Math.hypot(rx, ry);
    // Tangent perpendicular to radius vector ensures impact parameter equals rAim >= bMin!
    dirX = dirSign * (-ry / rAim);
    dirY = dirSign * (rx / rAim);
    // Backtrack along chord to entry radius rEntry
    const proj = (aimX - cx) * dirX + (aimY - cy) * dirY;
    const backDist = Math.sqrt(Math.max(1.0, rEntry * rEntry - rAim * rAim)) + proj;
    sx = aimX - dirX * backDist;
    sy = aimY - dirY * backDist;
  } else {
    const alpha = nextCometRandom(state) * TWO_PI;
    const px = Math.cos(alpha);
    const py = Math.sin(alpha);
    dirX = dirSign * (-py);
    dirY = dirSign * px;
    const halfChord = Math.sqrt(Math.max(1.0, rEntry * rEntry - defaultB * defaultB));
    sx = cx + px * defaultB - dirX * halfChord;
    sy = cy + py * defaultB - dirY * halfChord;
  }

  let speed;
  if (central.starCount > 0) {
    const r0 = Math.max(0.5, Math.hypot(sx - cx, sy - cy));
    const vEsc = Math.sqrt((2 * state.G * central.mass) / r0);
    // Keep base transit speed mass-independent (2.40..2.75 w.u./s -> crosses sky in ~3.3-3.9s
    // inside maxLifeSec=4.5s) while flooring >= 1.48 * vEsc so even Singularity 2.50x never captures
    // AND deflection angle scales strictly monotonically with starMassScale (TC-12.2.3)!
    const hypBase = 2.40 + nextCometRandom(state) * 0.35;
    speed = Math.max(hypBase, vEsc * 1.48);
  } else {
    speed = 2.6 + nextCometRandom(state) * 0.5;
  }

  const cometId = state.nextCometSerial++;
  slot.active = true;
  slot.id = cometId;
  slot.x = sx;
  slot.y = sy;
  slot.vx = dirX * speed;
  slot.vy = dirY * speed;
  slot.ageSec = 0;
  slot.maxLifeSec = SHOOTING_STAR_MAX_LIFE_SEC;
  slot.exiting = false;
  slot.exitElapsedSec = 0;
  slot.fadeAlpha = 1;
  slot.trailCount = 1;
  slot.trailX[0] = sx;
  slot.trailY[0] = sy;
  slot.trailSampleAccum = 0;
  slot.crossedIds.clear();

  return {
    ok: true,
    id: cometId,
    shootingStar: {
      id: cometId,
      x: slot.x,
      y: slot.y,
      vx: slot.vx,
      vy: slot.vy,
      ageSec: 0,
      maxLifeSec: slot.maxLifeSec,
      fadeAlpha: 1,
      trail: [{ x: sx, y: sy }],
    },
  };
}

function computeCometAccel(state, px, py) {
  let ax = 0;
  let ay = 0;
  const softEps = Math.max(state.eps, 0.25);
  const eps2 = softEps * softEps;
  const hasStars = state.starCountCached > 0;
  for (let i = 0; i < state.count; i += 1) {
    // Strictly pull toward stars when present (clean Keplerian hyperbola); gentle arc in starless skies.
    if (hasStars && !state.isStar[i]) continue;
    const dx = state.x[i] - px;
    const dy = state.y[i] - py;
    const r2 = dx * dx + dy * dy + eps2;
    const invR = 1 / Math.sqrt(r2);
    const scale = hasStars ? 1.0 : 0.08;
    const f = state.G * state.m[i] * scale * invR * invR * invR;
    ax += dx * f;
    ay += dy * f;
  }
  return [ax, ay];
}

function stepShootingStarsSubstep(state, absDt, anySolo, shootingStarEvents) {
  const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
  state.starCountCached = central.starCount;
  const refX = central.starCount > 0 ? central.cx : 0;
  const refY = central.starCount > 0 ? central.cy : 0;
  const exitR = state.worldExtent * SHOOTING_STAR_EXIT_FACTOR;

  let worldCount = 0;
  for (let i = 0; i < state.count; i += 1) {
    if (!state.isStar[i]) worldCount += 1;
  }

  for (let c = 0; c < state.shootingStars.length; c += 1) {
    const s = state.shootingStars[c];
    if (!s.active) continue;

    const prevX = s.x;
    const prevY = s.y;
    const prevR = Math.hypot(prevX - refX, prevY - refY);

    // Symplectic Velocity-Verlet strictly on comet pool (never touches state.x/y/vx/vy/m/energy!)
    const [ax0, ay0] = computeCometAccel(state, s.x, s.y);
    const half = 0.5 * absDt;
    s.vx += half * ax0;
    s.vy += half * ay0;
    s.x += absDt * s.vx;
    s.y += absDt * s.vy;
    const [ax1, ay1] = computeCometAccel(state, s.x, s.y);
    s.vx += half * ax1;
    s.vy += half * ay1;

    s.ageSec += absDt;
    s.trailSampleAccum += absDt;
    if (s.trailSampleAccum >= SHOOTING_STAR_TRAIL_SAMPLE_SEC) {
      s.trailSampleAccum -= SHOOTING_STAR_TRAIL_SAMPLE_SEC;
      if (s.trailCount < SHOOTING_STAR_TRAIL_MAX) {
        s.trailX[s.trailCount] = s.x;
        s.trailY[s.trailCount] = s.y;
        s.trailCount += 1;
      } else {
        s.trailX.copyWithin(0, 1);
        s.trailY.copyWithin(0, 1);
        s.trailX[SHOOTING_STAR_TRAIL_MAX - 1] = s.x;
        s.trailY[SHOOTING_STAR_TRAIL_MAX - 1] = s.y;
      }
    }

    const currR = Math.hypot(s.x - refX, s.y - refY);
    if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.vx) || !Number.isFinite(s.vy)) {
      s.active = false;
      s.trailCount = 0;
      s.crossedIds.clear();
      continue;
    }

    // Check ring crossings against planets (or reference rings on empty sky)
    if (worldCount > 0) {
      for (let i = 0; i < state.count; i += 1) {
        if (state.isStar[i]) continue;
        const bodyId = state.ids[i];
        if (s.crossedIds.has(bodyId)) continue;
        const rOrb = Math.hypot(state.x[i] - refX, state.y[i] - refY);
        if (rOrb <= 0.1 || currR > state.worldExtent * 1.05) continue;
        const d0 = prevR - rOrb;
        const d1 = currR - rOrb;
        if ((d0 < 0 && d1 >= 0) || (d0 > 0 && d1 <= 0)) {
          s.crossedIds.add(bodyId);
          const mutedOrDimmed = state.muted[i] === 1 || (anySolo && state.solo[i] === 0);
          if (mutedOrDimmed) continue;
          const denom = d0 - d1;
          const f = denom === 0 ? 0.5 : Math.max(0, Math.min(1, d0 / denom));
          const wx = prevX + f * (s.x - prevX);
          const wy = prevY + f * (s.y - prevY);
          const noteInfo = getScaleNoteInfo(state.scaleId, state.noteIndex[i]);
          shootingStarEvents.push({
            cometId: s.id,
            bodyId,
            worldX: wx,
            worldY: wy,
            radialNorm: Math.max(0, Math.min(1, rOrb / state.worldExtent)),
            screenXNorm: Math.max(-1, Math.min(1, wx / state.worldExtent)),
            note: noteInfo.note,
            noteSpoken: noteInfo.noteSpoken,
            freqHz: noteInfo.freqHz,
            intensity: 0.72,
          });
        }
      }
    } else {
      for (let k = 0; k < EMPTY_SKY_PLUCK_RADII.length; k += 1) {
        const key = `__empty_${k}`;
        if (s.crossedIds.has(key)) continue;
        const rRing = EMPTY_SKY_PLUCK_RADII[k];
        if (currR > state.worldExtent * 1.05) continue;
        const d0 = prevR - rRing;
        const d1 = currR - rRing;
        if ((d0 < 0 && d1 >= 0) || (d0 > 0 && d1 <= 0)) {
          s.crossedIds.add(key);
          const denom = d0 - d1;
          const f = denom === 0 ? 0.5 : Math.max(0, Math.min(1, d0 / denom));
          const wx = prevX + f * (s.x - prevX);
          const wy = prevY + f * (s.y - prevY);
          const noteInfo = computeNoteForRadius(rRing, state.rMin, state.rMax, state.scaleId, null, false);
          shootingStarEvents.push({
            cometId: s.id,
            bodyId: key,
            worldX: wx,
            worldY: wy,
            radialNorm: Math.max(0, Math.min(1, rRing / state.worldExtent)),
            screenXNorm: Math.max(-1, Math.min(1, wx / state.worldExtent)),
            note: noteInfo.note,
            noteSpoken: noteInfo.noteSpoken,
            freqHz: noteInfo.freqHz,
            intensity: 0.65,
          });
        }
      }
    }

    // Lifecycle & smooth tail fade-out over final SHOOTING_STAR_FADE_SEC (0.6 s)
    const rAbs = Math.hypot(s.x, s.y);
    if (!s.exiting && s.ageSec > 0.25 && rAbs > exitR) {
      s.exiting = true;
      s.exitElapsedSec = 0;
    }
    if (s.exiting) {
      s.exitElapsedSec += absDt;
    }
    const lifeAlpha = Math.max(0, Math.min(1, (s.maxLifeSec - s.ageSec) / SHOOTING_STAR_FADE_SEC));
    const exitAlpha = s.exiting ? Math.max(0, Math.min(1, 1 - s.exitElapsedSec / SHOOTING_STAR_FADE_SEC)) : 1;
    s.fadeAlpha = Math.min(lifeAlpha, exitAlpha);
    if (s.ageSec >= s.maxLifeSec || (s.exiting && s.exitElapsedSec >= SHOOTING_STAR_FADE_SEC)) {
      s.active = false;
      s.trailCount = 0;
      s.crossedIds.clear();
    }
  }
}

function getCentralMassAndPos(x, y, m, isStar, count, vx = null, vy = null) {
  let starMass = 0;
  let sx = 0;
  let sy = 0;
  let svx = 0;
  let svy = 0;
  let starCount = 0;
  for (let i = 0; i < count; i += 1) {
    if (isStar[i]) {
      starMass += m[i];
      sx += m[i] * x[i];
      sy += m[i] * y[i];
      if (vx && vy) {
        svx += m[i] * vx[i];
        svy += m[i] * vy[i];
      }
      starCount += 1;
    }
  }
  if (starCount > 0 && starMass > 0) {
    return {
      starCount,
      mass: starMass,
      cx: sx / starMass,
      cy: sy / starMass,
      cvx: vx && vy ? svx / starMass : 0,
      cvy: vx && vy ? svy / starMass : 0,
    };
  }
  return { starCount: 0, mass: 0, cx: 0, cy: 0, cvx: 0, cvy: 0 };
}

function findReferenceBodyIndex(x, y, isStar, count) {
  const stars = getCentralMassAndPos(x, y, new Float64Array(count).fill(1), isStar, count);
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < count; i += 1) {
    if (isStar[i]) continue;
    const d = Math.hypot(x[i] - stars.cx, y[i] - stars.cy);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function allocateSimState(presetId = "winter_solstice", scaleId = null) {
  const meta = PRESETS[presetId] || PRESETS.winter_solstice;
  const resolvedScale = scaleId && SCALE_ID_SET.has(scaleId) ? scaleId : meta.defaultScaleId;
  const state = {
    presetId: meta.id,
    physicsMode: meta.clockworkAvailable ? meta.defaultPhysicsMode : "gravity",
    clockworkAvailable: meta.clockworkAvailable,
    mergeDisabled: meta.mergeDisabled,
    scaleId: resolvedScale,
    paused: false,
    reversed: false,
    speed: 1,
    reducedMotion: false,
    simTime: 0,
    accumulator: 0,
    worldExtent: meta.worldExtent,
    G: meta.G,
    eps: meta.eps,
    dt: FIXED_DT,
    rMin: meta.rMin,
    rMax: meta.rMax,
    charL: meta.charL,
    count: 0,
    nextBodySerial: 1,
    nextWorldIndex: 1,
    rngState: 0x51a7c3d1,
    cometRngState: 0x2f6e2b1d,
    nextCometSerial: 1,
    ambientShootingStars: true,
    ambientTimerSec: 0,
    ambientNextDelaySec: SHOOTING_STAR_AMBIENT_MIN_SEC,
    starMassScale: STAR_MASS_DEFAULT,
    starCountCached: 1,
    shootingStars: Array.from({ length: MAX_SHOOTING_STARS }, () => createShootingStarSlot()),
    dirty: false,
    secondArmEnabled: false,
    secondArmAngleDeg: SECOND_ARM_DEFAULT_DEG,
    dedication: "",
    energyBaseline: 0,
    energyScale: 1,
    energyDrift: 0,
    lastMeridianEvents: [],
    ephemerisCache: null,

    // Authoritative Float64 physics arrays (RT-P14)
    x: new Float64Array(CAP),
    y: new Float64Array(CAP),
    vx: new Float64Array(CAP),
    vy: new Float64Array(CAP),
    ax: new Float64Array(CAP),
    ay: new Float64Array(CAP),
    prevX: new Float64Array(CAP),
    prevY: new Float64Array(CAP),
    renderPos: new Float64Array(CAP * 2),
    m: new Float64Array(CAP),
    nominalStarMass: new Float64Array(CAP),
    starAbsorbedMass: new Float64Array(CAP),
    radiusWorld: new Float64Array(CAP),
    isStar: new Uint8Array(CAP),
    starVariant: new Uint8Array(CAP),
    archetype: new Uint8Array(CAP),
    triadIndex: new Int8Array(CAP),
    hasRings: new Uint8Array(CAP),
    muted: new Uint8Array(CAP),
    solo: new Uint8Array(CAP),
    seed: new Float64Array(CAP),
    noteIndex: new Int16Array(CAP),
    lastChimeAge: new Float64Array(CAP),
    cooldownLastMs: new Float64Array(CAP),
    cooldownLastDir: new Int8Array(CAP),
    cooldownLastMsB: new Float64Array(CAP),
    cooldownLastDirB: new Int8Array(CAP),

    // Per-body metadata objects (reused cleanly; zero allocs during substep)
    ids: new Array(CAP),
    worldIndex: new Int32Array(CAP),
    voices: new Array(CAP),
    ratios: new Array(CAP), // { p, q } | null
    fixedTriadDegree: new Int16Array(CAP), // -1 if normal, else fixed degree offset
    clockworkElements: new Array(CAP), // { primaryIdx, mu, el } | null
    glide: new Array(CAP), // { startX, startY, elapsed, duration } | null

    // Scratch buffers for watchdog & zero-alloc Verlet substeps
    snapCount: 0,
    snapX: new Float64Array(CAP),
    snapY: new Float64Array(CAP),
    snapVx: new Float64Array(CAP),
    snapVy: new Float64Array(CAP),
    snapM: new Float64Array(CAP),
    subPrevX: new Float64Array(CAP),
    subPrevY: new Float64Array(CAP),
  };

  loadPresetIntoState(state, meta.id);
  return state;
}

function syncBodyNote(state, i, rOverride = null, applyHysteresis = false) {
  if (state.isStar[i]) {
    state.noteIndex[i] = 0;
    return;
  }
  if (state.fixedTriadDegree[i] >= 0 && state.triadIndex[i] >= 0) {
    state.noteIndex[i] = getFigure8TriadDegree(state.triadIndex[i], state.scaleId);
    return;
  }
  let r = rOverride;
  if (r === null || !Number.isFinite(r) || r <= 0) {
    const el = computeOsculatingForIndex(state, i);
    if (el && el.valid && el.bound && el.a > 0) {
      r = el.a;
    } else {
      const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
      r = Math.hypot(state.x[i] - central.cx, state.y[i] - central.cy);
    }
  }
  const prevDeg = applyHysteresis ? state.noteIndex[i] : null;
  const info = computeNoteForRadius(r, state.rMin, state.rMax, state.scaleId, prevDeg, applyHysteresis);
  state.noteIndex[i] = info.noteIndex;
}

function computeOsculatingForIndex(state, i) {
  if (state.isStar[i]) return null;
  const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
  if (central.starCount === 0) {
    // Figure-8: compute period proxy relative to total system
    const r = Math.hypot(state.x[i], state.y[i]);
    return {
      valid: true,
      bound: true,
      a: state.charL,
      e: 0,
      periodSec: 11.760,
      r,
    };
  }
  const rx = state.x[i] - central.cx;
  const ry = state.y[i] - central.cy;
  const mu = state.G * (central.mass + state.m[i]);
  if (central.starCount === 1) {
    // Use actual star velocity too
    let sIdx = 0;
    for (let k = 0; k < state.count; k += 1) {
      if (state.isStar[k]) {
        sIdx = k;
        break;
      }
    }
    return cartesianToElements(
      state.x[i] - state.x[sIdx],
      state.y[i] - state.y[sIdx],
      state.vx[i] - state.vx[sIdx],
      state.vy[i] - state.vy[sIdx],
      mu,
    );
  }
  // Binary Hearth: barycentre velocity is 0 after boost
  return cartesianToElements(rx, ry, state.vx[i], state.vy[i], mu);
}

function rebaselineEnergy(state) {
  const e = computeEnergyRaw(state.x, state.y, state.vx, state.vy, state.m, state.count, state.G, state.eps);
  state.energyBaseline = e.total;
  state.energyScale = e.scale;
  state.energyDrift = 0;
  saveWatchdogSnapshot(state);
}

function syncAccelerationsAndPrev(state) {
  computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
  for (let i = 0; i < state.count; i += 1) {
    state.prevX[i] = state.x[i];
    state.prevY[i] = state.y[i];
    state.renderPos[i * 2] = state.x[i];
    state.renderPos[i * 2 + 1] = state.y[i];
  }
}

function buildClockworkElements(state) {
  const n = state.count;
  const stars = [];
  for (let i = 0; i < n; i += 1) {
    state.clockworkElements[i] = null;
    if (state.isStar[i]) stars.push(i);
  }
  if (stars.length === 0) return;

  if (stars.length === 2) {
    // Exact analytic 2-body binary around barycentre (RT-P8, D-3)
    const i0 = stars[0];
    const i1 = stars[1];
    const m0 = state.m[i0];
    const m1 = state.m[i1];
    const mTot = m0 + m1;
    const rx = state.x[i1] - state.x[i0];
    const ry = state.y[i1] - state.y[i0];
    const rvx = state.vx[i1] - state.vx[i0];
    const rvy = state.vy[i1] - state.vy[i0];
    const elBin = cartesianToElements(rx, ry, rvx, rvy, state.G * mTot);
    state.clockworkElements[i0] = { kind: "binary_primary", partner: i1, mOther: m1, mTot, mu: state.G * mTot, el: elBin, sign: -1 };
    state.clockworkElements[i1] = { kind: "binary_companion", partner: i0, mOther: m0, mTot, mu: state.G * mTot, el: elBin, sign: 1 };
    const cx = (m0 * state.x[i0] + m1 * state.x[i1]) / mTot;
    const cy = (m0 * state.y[i0] + m1 * state.y[i1]) / mTot;
    const cvx = (m0 * state.vx[i0] + m1 * state.vx[i1]) / mTot;
    const cvy = (m0 * state.vy[i0] + m1 * state.vy[i1]) / mTot;
    for (let i = 0; i < n; i += 1) {
      if (state.isStar[i]) continue;
      const mu = state.G * (mTot + state.m[i]);
      const el = cartesianToElements(state.x[i] - cx, state.y[i] - cy, state.vx[i] - cvx, state.vy[i] - cvy, mu);
      state.clockworkElements[i] = { kind: "barycentre", primaryIdx: -1, mu, el };
    }
    return;
  }

  // Single star system: check Hill spheres for moons (RT-P8)
  const sIdx = stars[0];
  const sMass = state.m[sIdx];
  const sx = state.x[sIdx];
  const sy = state.y[sIdx];
  const svx = state.vx[sIdx];
  const svy = state.vy[sIdx];
  state.clockworkElements[sIdx] = { kind: "star_fixed", x: sx, y: sy, vx: svx, vy: svy };

  for (let i = 0; i < n; i += 1) {
    if (state.isStar[i]) continue;
    const pIdx = findHillPrimaryIndex(i, state.x, state.y, state.m, state.isStar, n, sx, sy, sMass);
    if (pIdx >= 0) {
      const mu = state.G * (state.m[pIdx] + state.m[i]);
      const el = cartesianToElements(
        state.x[i] - state.x[pIdx],
        state.y[i] - state.y[pIdx],
        state.vx[i] - state.vx[pIdx],
        state.vy[i] - state.vy[pIdx],
        mu,
      );
      state.clockworkElements[i] = { kind: "moon", primaryIdx: pIdx, mu, el };
    } else {
      const mu = state.G * (sMass + state.m[i]);
      const el = cartesianToElements(
        state.x[i] - sx,
        state.y[i] - sy,
        state.vx[i] - svx,
        state.vy[i] - svy,
        mu,
      );
      state.clockworkElements[i] = { kind: "star_orbit", primaryIdx: sIdx, mu, el };
    }
  }
}

function advanceClockworkExact(state, dt) {
  const n = state.count;
  // Pass 1: stars & binary
  let binaryState = null;
  for (let i = 0; i < n; i += 1) {
    const cw = state.clockworkElements[i];
    if (!cw) continue;
    if (cw.kind === "star_fixed") {
      state.x[i] = cw.x;
      state.y[i] = cw.y;
      state.vx[i] = cw.vx;
      state.vy[i] = cw.vy;
    } else if (cw.kind === "binary_primary") {
      cw.el.meanAnomaly = cw.el.bound
        ? wrapAnglePi(cw.el.meanAnomaly + cw.el.meanMotion * dt)
        : cw.el.meanAnomaly + cw.el.meanMotion * dt;
      const rel = elementsToCartesian(cw.el, cw.mu);
      binaryState = { rel, mTot: cw.mTot };
      const frac = cw.mOther / cw.mTot;
      state.x[i] = -frac * rel.x;
      state.y[i] = -frac * rel.y;
      state.vx[i] = -frac * rel.vx;
      state.vy[i] = -frac * rel.vy;
    } else if (cw.kind === "binary_companion" && binaryState) {
      const frac = cw.mOther / cw.mTot;
      state.x[i] = frac * binaryState.rel.x;
      state.y[i] = frac * binaryState.rel.y;
      state.vx[i] = frac * binaryState.rel.vx;
      state.vy[i] = frac * binaryState.rel.vy;
    }
  }

  // Pass 2: primary orbits around star or barycentre
  for (let i = 0; i < n; i += 1) {
    const cw = state.clockworkElements[i];
    if (!cw || (cw.kind !== "star_orbit" && cw.kind !== "barycentre")) continue;
    cw.el.meanAnomaly = cw.el.bound
      ? wrapAnglePi(cw.el.meanAnomaly + cw.el.meanMotion * dt)
      : cw.el.meanAnomaly + cw.el.meanMotion * dt;
    const rel = elementsToCartesian(cw.el, cw.mu);
    const px = cw.kind === "star_orbit" ? state.x[cw.primaryIdx] : 0;
    const py = cw.kind === "star_orbit" ? state.y[cw.primaryIdx] : 0;
    const pvx = cw.kind === "star_orbit" ? state.vx[cw.primaryIdx] : 0;
    const pvy = cw.kind === "star_orbit" ? state.vy[cw.primaryIdx] : 0;
    state.x[i] = px + rel.x;
    state.y[i] = py + rel.y;
    state.vx[i] = pvx + rel.vx;
    state.vy[i] = pvy + rel.vy;
  }

  // Pass 3: moons orbiting planet primaries
  for (let i = 0; i < n; i += 1) {
    const cw = state.clockworkElements[i];
    if (!cw || cw.kind !== "moon") continue;
    cw.el.meanAnomaly = cw.el.bound
      ? wrapAnglePi(cw.el.meanAnomaly + cw.el.meanMotion * dt)
      : cw.el.meanAnomaly + cw.el.meanMotion * dt;
    const rel = elementsToCartesian(cw.el, cw.mu);
    state.x[i] = state.x[cw.primaryIdx] + rel.x;
    state.y[i] = state.y[cw.primaryIdx] + rel.y;
    state.vx[i] = state.vx[cw.primaryIdx] + rel.vx;
    state.vy[i] = state.vy[cw.primaryIdx] + rel.vy;
  }
}

function loadPresetIntoState(state, presetId) {
  const meta = PRESETS[presetId];
  if (!meta) return { ok: false, forcedGravity: false, reason: "invalid_enum" };

  const wasClockwork = state.physicsMode === "clockwork";
  const forcedGravity = wasClockwork && !meta.clockworkAvailable;

  state.presetId = meta.id;
  state.clockworkAvailable = meta.clockworkAvailable;
  state.mergeDisabled = meta.mergeDisabled;
  state.worldExtent = meta.worldExtent;
  state.G = meta.G;
  state.eps = meta.eps;
  state.rMin = meta.rMin;
  state.rMax = meta.rMax;
  state.charL = meta.charL;
  state.simTime = 0;
  state.accumulator = 0;
  state.dirty = false;
  // V5 lifecycle (D-V11-3): Second Line is sky state (resets off on preset/Reset);
  // Dedication is gift-envelope state (intentionally preserved across presets/Reset!).
  state.secondArmEnabled = false;
  state.secondArmAngleDeg = SECOND_ARM_DEFAULT_DEG;
  state.starMassScale = STAR_MASS_DEFAULT;
  clearShootingStarsIntoState(state);
  state.lastMeridianEvents = [];
  state.ephemerisCache = null;

  if (forcedGravity) {
    state.physicsMode = "gravity";
  } else {
    state.physicsMode = meta.clockworkAvailable ? meta.defaultPhysicsMode : "gravity";
  }

  const bodies = buildPresetBodies(meta.id, state.scaleId);
  state.count = bodies.length;
  let maxIdx = 0;
  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    state.ids[i] = b.id;
    state.worldIndex[i] = b.index;
    if (b.index > maxIdx) maxIdx = b.index;
    state.isStar[i] = b.isStar ? 1 : 0;
    state.starVariant[i] = b.starVariant;
    state.archetype[i] = b.archetype;
    state.triadIndex[i] = b.triadIndex;
    state.x[i] = b.x;
    state.y[i] = b.y;
    state.vx[i] = b.vx;
    state.vy[i] = b.vy;
    state.m[i] = b.mass;
    state.nominalStarMass[i] = b.isStar ? b.mass : 0;
    state.starAbsorbedMass[i] = 0;
    state.radiusWorld[i] = b.radiusWorld;
    state.hasRings[i] = b.hasRings ? 1 : 0;
    state.voices[i] = b.voice;
    state.seed[i] = b.seed;
    state.ratios[i] = b.ratio ? { p: b.ratio.p, q: b.ratio.q } : null;
    state.muted[i] = 0;
    state.solo[i] = 0;
    state.fixedTriadDegree[i] = b.fixedTriadDegree !== null ? b.fixedTriadDegree : -1;
    state.lastChimeAge[i] = 999;
    state.cooldownLastMs[i] = -1e9;
    state.cooldownLastDir[i] = 0;
    state.cooldownLastMsB[i] = -1e9;
    state.cooldownLastDirB[i] = 0;
    state.glide[i] = null;
  }
  state.nextWorldIndex = maxIdx + 1;
  state.nextBodySerial = maxIdx + 1;

  for (let i = 0; i < state.count; i += 1) {
    syncBodyNote(state, i, null, false);
  }
  syncAccelerationsAndPrev(state);
  if (state.physicsMode === "clockwork") {
    buildClockworkElements(state);
  } else {
    for (let i = 0; i < state.count; i += 1) state.clockworkElements[i] = null;
  }
  rebaselineEnergy(state);
  return { ok: true, forcedGravity };
}

function swapRemoveIndex(state, idx) {
  const last = state.count - 1;
  if (idx < 0 || idx > last) return;
  if (idx !== last) {
    state.x[idx] = state.x[last];
    state.y[idx] = state.y[last];
    state.vx[idx] = state.vx[last];
    state.vy[idx] = state.vy[last];
    state.ax[idx] = state.ax[last];
    state.ay[idx] = state.ay[last];
    state.prevX[idx] = state.prevX[last];
    state.prevY[idx] = state.prevY[last];
    state.m[idx] = state.m[last];
    state.nominalStarMass[idx] = state.nominalStarMass[last];
    state.starAbsorbedMass[idx] = state.starAbsorbedMass[last];
    state.radiusWorld[idx] = state.radiusWorld[last];
    state.isStar[idx] = state.isStar[last];
    state.starVariant[idx] = state.starVariant[last];
    state.archetype[idx] = state.archetype[last];
    state.triadIndex[idx] = state.triadIndex[last];
    state.hasRings[idx] = state.hasRings[last];
    state.muted[idx] = state.muted[last];
    state.solo[idx] = state.solo[last];
    state.seed[idx] = state.seed[last];
    state.noteIndex[idx] = state.noteIndex[last];
    state.lastChimeAge[idx] = state.lastChimeAge[last];
    state.cooldownLastMs[idx] = state.cooldownLastMs[last];
    state.cooldownLastDir[idx] = state.cooldownLastDir[last];
    state.cooldownLastMsB[idx] = state.cooldownLastMsB[last];
    state.cooldownLastDirB[idx] = state.cooldownLastDirB[last];
    state.ids[idx] = state.ids[last];
    state.worldIndex[idx] = state.worldIndex[last];
    state.voices[idx] = state.voices[last];
    state.ratios[idx] = state.ratios[last];
    state.fixedTriadDegree[idx] = state.fixedTriadDegree[last];
    state.clockworkElements[idx] = state.clockworkElements[last];
    state.glide[idx] = state.glide[last];
  }
  state.ids[last] = null;
  state.voices[last] = null;
  state.ratios[last] = null;
  state.clockworkElements[last] = null;
  state.glide[last] = null;
  state.count = last;
}

function mergePair(state, i, j, mergedEvents) {
  const starCollision = state.isStar[i] === 1 || state.isStar[j] === 1;
  const central = starCollision
    ? null
    : getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count, state.vx, state.vy);

  const specificAngMom = (idx) =>
    (state.x[idx] - central.cx) * (state.vy[idx] - central.cvy) -
    (state.y[idx] - central.cy) * (state.vx[idx] - central.cvx);

  // Preserve star identity if either body is a star (TC-1.5c);
  // for equal-mass planet-planet mergers in star-bearing skies, keep larger |h| (v1.1.3).
  let keep = i;
  let drop = j;
  if (state.isStar[j] && !state.isStar[i]) {
    keep = j;
    drop = i;
  } else if (!starCollision) {
    if (state.m[j] > state.m[i]) {
      keep = j;
      drop = i;
    } else if (state.m[j] === state.m[i] && central.starCount > 0) {
      if (Math.abs(specificAngMom(j)) > Math.abs(specificAngMom(i))) {
        keep = j;
        drop = i;
      }
    }
  }

  let hKeep = 0;
  let hDrop = 0;
  let parentBound = false;
  if (!starCollision && central.starCount > 0) {
    hKeep = specificAngMom(keep);
    hDrop = specificAngMom(drop);
    const isBound = (idx) => {
      const rBody = Math.hypot(state.x[idx] - central.cx, state.y[idx] - central.cy);
      if (rBody <= 1e-6) return false;
      const vrx = state.vx[idx] - central.cvx;
      const vry = state.vy[idx] - central.cvy;
      const muBody = state.G * (central.mass + state.m[idx]);
      return 0.5 * (vrx * vrx + vry * vry) - muBody / rBody < 0;
    };
    parentBound = isBound(keep) || isBound(drop);
  }

  const m1 = state.m[keep];
  const m2 = state.m[drop];
  const totalM = m1 + m2;
  const cx = (m1 * state.x[keep] + m2 * state.x[drop]) / totalM;
  const cy = (m1 * state.y[keep] + m2 * state.y[drop]) / totalM;
  let nvx = (m1 * state.vx[keep] + m2 * state.vx[drop]) / totalM;
  let nvy = (m1 * state.vy[keep] + m2 * state.vy[drop]) / totalM;
  const rKeep = state.radiusWorld[keep];
  const rDrop = state.radiusWorld[drop];
  const newR = state.isStar[keep]
    ? rKeep
    : Math.cbrt(rKeep * rKeep * rKeep + rDrop * rDrop * rDrop);

  // v1.1.3 Orbit-Preserving Planet Accretion: exact Keplerian periapsis guard for
  // planet-planet mergers in star-bearing skies so head-on/retrograde collisions
  // stay in a shifted orbit instead of plummeting into the star(s).
  let guardApplied = false;
  if (!starCollision && central.starCount > 0) {
    const rx = cx - central.cx;
    const ry = cy - central.cy;
    const r = Math.hypot(rx, ry);
    if (r > 1e-6) {
      const urx = rx / r;
      const ury = ry / r;
      const utx = -ury;
      const uty = urx;
      const vrx = nvx - central.cvx;
      const vry = nvy - central.cvy;
      const vRad = vrx * urx + vry * ury;
      const vTan = vrx * utx + vry * uty;
      const h = r * vTan;
      const mu = state.G * (central.mass + totalM);
      const energy = 0.5 * (vRad * vRad + vTan * vTan) - mu / r;
      const ecc = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)));
      const rPeri = (h * h) / (mu * (1 + ecc));
      let maxStarR = 0;
      if (central.starCount >= 2) {
        for (let k = 0; k < state.count; k += 1) {
          if (state.isStar[k]) {
            const ds = Math.hypot(state.x[k] - central.cx, state.y[k] - central.cy);
            if (ds > maxStarR) maxStarR = ds;
          }
        }
      }
      // Binary systems exert quadrupole torque inside ~2.28 * a_bin (Holman & Wiegert 1999);
      // 0.95 alone gets captured by star-0 in binary_hearth at t≈8.95s, so clear 2.3 * (2*maxStarR).
      const baseSafe = central.starCount >= 2
        ? Math.max(0.95, 2.3 * (2 * maxStarR), R_STAR_SAFE + newR)
        : Math.max(0.55, R_STAR_SAFE + newR);
      const rSafe = Math.min(baseSafe, 0.90 * r);

      if (rPeri < rSafe) {
        const sense = Math.abs(hKeep) > 1e-6
          ? (hKeep >= 0 ? 1 : -1)
          : (Math.abs(hDrop) > 1e-6 ? (hDrop >= 0 ? 1 : -1) : 1);
        const rho = r / rSafe;
        const rho2 = rho * rho;
        const denom = rho2 - 1;
        let vRadCapped = vRad;
        if (parentBound) {
          // Closed-form bound cap: E_after = rho^2/(2*(rho^2-1))*vRad^2 - mu/(r+rSafe) <= -0.10*mu/r
          const maxEnergyDrop = mu / (r + rSafe) - 0.10 * (mu / r);
          const vRadMaxSq = Math.max(0, (2 * denom / rho2) * maxEnergyDrop);
          if (vRad * vRad > vRadMaxSq) {
            vRadCapped = (vRad >= 0 ? 1 : -1) * Math.sqrt(vRadMaxSq);
          }
        }
        const vTanMin = Math.sqrt(
          Math.max(0, (2 * mu * (1 / rSafe - 1 / r) + vRadCapped * vRadCapped) / denom),
        );
        const sameSense = (sense > 0 && vTan >= 0) || (sense < 0 && vTan <= 0);
        const newVTan = sameSense && Math.abs(vTan) >= vTanMin ? vTan : sense * vTanMin;
        nvx = central.cvx + vRadCapped * urx + newVTan * utx;
        nvy = central.cvy + vRadCapped * ury + newVTan * uty;
        guardApplied = true;
      }
    }
  }

  const keptId = state.ids[keep];
  const removedId = state.ids[drop];

  state.x[keep] = cx;
  state.y[keep] = cy;
  state.vx[keep] = nvx;
  state.vy[keep] = nvy;
  state.m[keep] = totalM;
  if (state.isStar[keep]) {
    state.starAbsorbedMass[keep] += m2;
  }
  state.radiusWorld[keep] = newR;

  swapRemoveIndex(state, drop);
  // Note: if keep was last and drop < keep, keep moved into drop index
  const newKeepIdx = keep === state.count ? drop : keep;
  if (guardApplied) {
    applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
  }
  syncBodyNote(state, newKeepIdx, null, false);
  computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
  rebaselineEnergy(state);

  mergedEvents.push({ keptId, removedId, worldX: cx, worldY: cy });
}

function anyBodyNonFinite(state) {
  for (let i = 0; i < state.count; i += 1) {
    if (
      !Number.isFinite(state.x[i]) ||
      !Number.isFinite(state.y[i]) ||
      !Number.isFinite(state.vx[i]) ||
      !Number.isFinite(state.vy[i]) ||
      !Number.isFinite(state.m[i]) ||
      state.m[i] <= 0
    ) {
      return true;
    }
  }
  return false;
}

function saveWatchdogSnapshot(state) {
  if (anyBodyNonFinite(state)) return;
  const n = state.count;
  state.snapCount = n;
  for (let i = 0; i < n; i += 1) {
    state.snapX[i] = state.x[i];
    state.snapY[i] = state.y[i];
    state.snapVx[i] = state.vx[i];
    state.snapVy[i] = state.vy[i];
    state.snapM[i] = state.m[i];
  }
}

function restoreWatchdogSnapshot(state) {
  const n = state.snapCount || state.count;
  state.count = n;
  for (let i = 0; i < n; i += 1) {
    state.x[i] = state.snapX[i];
    state.y[i] = state.snapY[i];
    state.vx[i] = state.snapVx[i];
    state.vy[i] = state.snapVy[i];
    state.m[i] = state.snapM[i];
  }
  syncAccelerationsAndPrev(state);
  rebaselineEnergy(state);
}

/**
 * Single substep advance (shared core for live Gravity & Velocity-Verlet).
 * Exported implicitly via stepSimulation() & predictSling().
 */
function substepGravity(state, stepDt) {
  const n = state.count;
  const halfDt = 0.5 * stepDt;
  for (let i = 0; i < n; i += 1) {
    state.subPrevX[i] = state.x[i];
    state.subPrevY[i] = state.y[i];
    state.vx[i] += halfDt * state.ax[i];
    state.vy[i] += halfDt * state.ay[i];
    state.x[i] += stepDt * state.vx[i];
    state.y[i] += stepDt * state.vy[i];
  }
  computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, n, state.G, state.eps);
  for (let i = 0; i < n; i += 1) {
    state.vx[i] += halfDt * state.ax[i];
    state.vy[i] += halfDt * state.ay[i];
  }
}

function stepStateInternal(state, rawDtSec, wallNowMs, stepOpts = null) {
  const meridianEvents = [];
  const mergedEvents = [];
  const escapedEvents = [];
  const shootingStarEvents = [];
  let watchdogRolledBack = false;

  // Tick visual timers even when paused
  const safeRealDt = Number.isFinite(rawDtSec) && rawDtSec > 0 ? Math.min(rawDtSec, MAX_DT_SEC) : 0;
  for (let i = 0; i < state.count; i += 1) {
    state.lastChimeAge[i] += safeRealDt;
    if (state.glide[i]) {
      state.glide[i].elapsed += safeRealDt;
      if (state.glide[i].elapsed >= state.glide[i].duration) {
        state.glide[i] = null;
      }
    }
  }

  if (state.paused || safeRealDt <= 0) {
    // Keep renderPos synced cleanly while paused (including smooth glides!)
    for (let i = 0; i < state.count; i += 1) {
      let rx = state.x[i];
      let ry = state.y[i];
      const g = state.glide[i];
      if (g) {
        const u = Math.min(1, g.elapsed / g.duration);
        const s = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
        rx = g.startX + (rx - g.startX) * s;
        ry = g.startY + (ry - g.startY) * s;
      }
      state.renderPos[i * 2] = rx;
      state.renderPos[i * 2 + 1] = ry;
    }
    state.lastMeridianEvents = meridianEvents;
    return { meridianEvents, mergedEvents, escapedEvents, shootingStarEvents, watchdogRolledBack };
  }

  const nowMs = Number.isFinite(wallNowMs) ? wallNowMs : state.simTime * 1000;
  const dirSign = state.reversed ? -1 : 1;
  const stepDt = dirSign * state.dt;

  // Save watchdog snapshot before substep batch (RT-S3)
  if (anyBodyNonFinite(state)) {
    restoreWatchdogSnapshot(state);
    state.accumulator = 0;
    state.lastMeridianEvents = meridianEvents;
    return { meridianEvents, mergedEvents, escapedEvents, shootingStarEvents, watchdogRolledBack: true };
  }
  saveWatchdogSnapshot(state);

  // Speed scales substep count ONLY — never dt! (RT-P3, D-1)
  state.accumulator += safeRealDt * Math.abs(state.speed);
  let substeps = 0;
  const maxSubsteps = MAX_SUBSTEPS_PER_FRAME;
  const anySolo = hasAnySolo(state);

  const centralBefore = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
  const rGate = computeMeridianRadiusGate(state.charL, R_STAR_COLLISION, centralBefore.starCount);
  // D-V11-5 / RT11-P1: freeze Arm B configuration for the entire substep batch (zero chimes from handle drag).
  const armBEnabled = Boolean(state.secondArmEnabled);
  const armBAngleDeg = clampArmBAngleDeg(state.secondArmAngleDeg);
  const armPassCount = armBEnabled ? 2 : 1;

  while (state.accumulator >= state.dt - 1e-12 && substeps < maxSubsteps) {
    // Capture prevPos just before the very last substep for interpolation
    if (state.accumulator - state.dt < state.dt || substeps === maxSubsteps - 1) {
      for (let i = 0; i < state.count; i += 1) {
        state.prevX[i] = state.x[i];
        state.prevY[i] = state.y[i];
      }
    }

    if (state.physicsMode === "clockwork" && state.clockworkAvailable) {
      for (let i = 0; i < state.count; i += 1) {
        state.subPrevX[i] = state.x[i];
        state.subPrevY[i] = state.y[i];
      }
      advanceClockworkExact(state, stepDt);
    } else {
      substepGravity(state, stepDt);
    }

    state.simTime += stepDt;
    state.accumulator = Math.max(0, state.accumulator - state.dt);
    substeps += 1;

    // Watchdog check immediately on non-finite state
    if (anyBodyNonFinite(state)) {
      restoreWatchdogSnapshot(state);
      state.accumulator = 0;
      watchdogRolledBack = true;
      break;
    }

    // Per-substep reference centre for meridian check
    const cNow = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
    const refX = cNow.starCount === 1 ? cNow.cx : 0;
    const refY = cNow.starCount === 1 ? cNow.cy : 0;

    // Per-substep meridian crossing check for primary (0°) and optional secondary Arm B (RT-P6, D-5, D-V11-5, D-V11-10)
    for (let i = 0; i < state.count; i += 1) {
      if (state.isStar[i]) continue; // R4 / RT-P5: stars never chime!
      const prevRelX = state.subPrevX[i] - refX;
      const prevRelY = state.subPrevY[i] - refY;
      const currRelX = state.x[i] - refX;
      const currRelY = state.y[i] - refY;

      for (let armSlot = 0; armSlot < armPassCount; armSlot += 1) {
        const isSecondary = armSlot === 1;
        const crossing = detectArmCrossingSubstep(
          prevRelX,
          prevRelY,
          currRelX,
          currRelY,
          rGate,
          isSecondary ? armBAngleDeg : 0,
        );
        if (!crossing) continue;

        const cdMsArr = isSecondary ? state.cooldownLastMsB : state.cooldownLastMs;
        const cdDirArr = isSecondary ? state.cooldownLastDirB : state.cooldownLastDir;
        const cd = { lastWallMs: cdMsArr[i], lastDirection: cdDirArr[i] };
        const subWallMs = nowMs - (maxSubsteps - substeps) * 0.001 + crossing.f * safeRealDt * 1000;
        if (!shouldAcceptMeridianCrossing(crossing, cd, wallNowMs !== undefined ? nowMs : subWallMs, state.worldExtent)) {
          continue;
        }
        cdMsArr[i] = cd.lastWallMs;
        cdDirArr[i] = cd.lastDirection;

        // D-8 hysteresis check for Gravity drift
        if (state.physicsMode === "gravity" && state.fixedTriadDegree[i] < 0) {
          syncBodyNote(state, i, null, true);
        }

        const noteInfo = getScaleNoteInfo(state.scaleId, state.noteIndex[i]);
        const mutedOrDimmed = state.muted[i] === 1 || (anySolo && state.solo[i] === 0);
        if (!mutedOrDimmed) {
          state.lastChimeAge[i] = 0;
        }
        const subFrameOffsetSec = Math.min(
          safeRealDt,
          Math.max(0, ((substeps - 1 + crossing.f) * state.dt) / Math.max(0.25, Math.abs(state.speed))),
        );
        const speedMag = Math.hypot(state.vx[i], state.vy[i]);
        const intensity = Math.max(0.45, Math.min(1.0, 0.62 + 0.25 * Math.min(1.5, speedMag)));

        meridianEvents.push({
          bodyId: state.ids[i],
          bodyIndex: state.worldIndex[i],
          worldX: refX + crossing.rx,
          worldY: refY + crossing.ry,
          direction: crossing.direction,
          arm: isSecondary ? "secondary" : "primary",
          simTime: state.simTime,
          subFrameOffsetSec,
          radialNorm: Math.max(0, Math.min(1, crossing.rCross / state.worldExtent)),
          screenXNorm: Math.max(-1, Math.min(1, (refX + crossing.rx) / state.worldExtent)),
          note: noteInfo.note,
          noteSpoken: noteInfo.noteSpoken,
          freqHz: noteInfo.freqHz,
          voice: state.voices[i],
          intensity,
          mutedOrDimmed,
        });
      }
    }

    // Inelastic mergers in Gravity mode (RT-P13, D-6)
    if (state.physicsMode === "gravity" && !state.mergeDisabled) {
      let mergedThisStep = false;
      for (let i = 0; i < state.count && !mergedThisStep; i += 1) {
        for (let j = i + 1; j < state.count; j += 1) {
          // Do not merge binary companion stars with each other
          if (state.isStar[i] && state.isStar[j]) continue;
          const dx = state.x[j] - state.x[i];
          const dy = state.y[j] - state.y[i];
          const rSum = state.radiusWorld[i] + state.radiusWorld[j];
          if (dx * dx + dy * dy <= rSum * rSum) {
            mergePair(state, i, j, mergedEvents);
            mergedThisStep = true;
            break;
          }
        }
      }
    }

    // Strictly massless shooting star integration & ring-plucking (D-V12-5, D-V12-6)
    stepShootingStarsSubstep(state, state.dt, anySolo, shootingStarEvents);
  }

  // Drop leftover simulated time if device stalled past maxSubstepsPerFrame (RT-P12)
  if (substeps >= maxSubsteps && state.accumulator > state.dt) {
    state.accumulator = state.accumulator % state.dt;
  }

  // Prune escaped unbound bodies beyond 3 * worldExtent (D-4, RT-P11)
  for (let i = state.count - 1; i >= 0; i -= 1) {
    if (state.isStar[i]) continue;
    const r = Math.hypot(state.x[i], state.y[i]);
    if (r > state.worldExtent * (R_CULL / WORLD_EXTENT)) {
      const removedId = state.ids[i];
      const removedIdx = state.worldIndex[i];
      swapRemoveIndex(state, i);
      escapedEvents.push({ bodyId: removedId, bodyIndex: removedIdx });
      if (state.physicsMode === "gravity") {
        // RT-P1: apply exact Galilean boost after escape cull so star(s) never drift!
        applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
        computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
        rebaselineEnergy(state);
      } else {
        buildClockworkElements(state);
      }
    }
  }

  // Update energy drift metric (softened potential, D-1 / RT-P9)
  const eNow = computeEnergyRaw(state.x, state.y, state.vx, state.vy, state.m, state.count, state.G, state.eps);
  state.energyScale = Math.max(Math.abs(state.energyBaseline), eNow.scale, 1e-12);
  state.energyDrift = Math.abs(eNow.total - state.energyBaseline) / state.energyScale;

  // Interpolated renderPositions (RT-P12) — always interpolate using accumulator / dt even when substeps === 0
  // (avoids sawtooth jump at 0.25x @ 240Hz!)
  const alpha = Math.max(0, Math.min(1, state.accumulator / state.dt));
  for (let i = 0; i < state.count; i += 1) {
    let rx = state.prevX[i] + (state.x[i] - state.prevX[i]) * alpha;
    let ry = state.prevY[i] + (state.y[i] - state.prevY[i]) * alpha;
    const g = state.glide[i];
    if (g) {
      const u = Math.min(1, g.elapsed / g.duration);
      const s = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      rx = g.startX + (rx - g.startX) * s;
      ry = g.startY + (ry - g.startY) * s;
    }
    state.renderPos[i * 2] = rx;
    state.renderPos[i * 2 + 1] = ry;
  }

  // Rare ambient shooting star visitor (suppressed when paused, ambient Off, or Card overlay open; D-V12-2)
  const suppressAmbient = Boolean(stepOpts && stepOpts.suppressAmbient);
  if (state.ambientShootingStars && !suppressAmbient) {
    state.ambientTimerSec += safeRealDt;
    if (state.ambientTimerSec >= state.ambientNextDelaySec) {
      resetAmbientTimer(state);
      spawnShootingStarInState(state, null);
    }
  }

  // Save watchdog snapshot at end of every valid step so mid-run NaN rolls back to latest good frame (RT-S3)
  saveWatchdogSnapshot(state);
  state.lastMeridianEvents = meridianEvents;
  return { meridianEvents, mergedEvents, escapedEvents, shootingStarEvents, watchdogRolledBack };
}

function hasAnySolo(state) {
  for (let i = 0; i < state.count; i += 1) {
    if (!state.isStar[i] && state.solo[i] === 1) return true;
  }
  return false;
}

function buildSnapshot(state) {
  const n = state.count;
  const bodies = new Array(n);
  const stars = [];
  const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, n);
  const refIdx = findReferenceBodyIndex(state.x, state.y, state.isStar, n);
  let refPeriod = Infinity;
  if (refIdx >= 0) {
    const refEl = computeOsculatingForIndex(state, refIdx);
    if (refEl && refEl.valid && refEl.bound) refPeriod = refEl.periodSec;
  }

  let worldCount = 0;
  let allTuned = true;
  const ratioTokens = [];

  for (let i = 0; i < n; i += 1) {
    const isStar = state.isStar[i] === 1;
    const noteInfo = getScaleNoteInfo(state.scaleId, state.noteIndex[i]);
    const el = isStar ? null : computeOsculatingForIndex(state, i);
    const periodSec = el && el.valid ? el.periodSec : Infinity;
    const ratio = state.ratios[i] ? { p: state.ratios[i].p, q: state.ratios[i].q } : null;

    let ratioDrifting = false;
    if (!isStar && ratio && Number.isFinite(refPeriod) && Number.isFinite(periodSec) && state.physicsMode === "gravity") {
      // D-10b: target period T_sel / T_ref = q / p
      const targetPeriod = refPeriod * (ratio.q / ratio.p);
      if (Math.abs(periodSec - targetPeriod) / targetPeriod > RATIO_DRIFT_THRESHOLD) {
        ratioDrifting = true;
      }
    }

    if (!isStar) {
      worldCount += 1;
      if (i === refIdx) {
        ratioTokens.push("1");
      } else if (ratio) {
        ratioTokens.push(String(Math.round((ratio.q / ratio.p) * 100) / 100));
      } else {
        allTuned = false;
      }
    }

    const bodySnap = {
      id: state.ids[i],
      index: state.worldIndex[i],
      isStar,
      starVariant: state.starVariant[i],
      archetype: state.archetype[i],
      triadIndex: state.triadIndex[i],
      x: state.x[i],
      y: state.y[i],
      vx: state.vx[i],
      vy: state.vy[i],
      mass: state.m[i],
      radiusWorld: state.radiusWorld[i],
      hasRings: state.hasRings[i] === 1,
      voice: state.voices[i],
      seed: state.seed[i],
      noteIndex: noteInfo.noteIndex,
      note: noteInfo.note,
      noteSpoken: noteInfo.noteSpoken,
      freqHz: noteInfo.freqHz,
      ratio,
      ratioDrifting,
      periodSec,
      eccentricity: el && el.valid ? el.e : 0,
      semiMajorAxis: el && el.valid ? el.a : Math.hypot(state.x[i] - central.cx, state.y[i] - central.cy),
      muted: state.muted[i] === 1,
      solo: state.solo[i] === 1,
      lastChimeAge: state.lastChimeAge[i],
      fadeAlpha: 1.0,
    };
    bodies[i] = bodySnap;
    if (isStar) stars.push(bodySnap);
  }

  // Sort view order: stars first, then worlds by arrival index (stable UI order!)
  bodies.sort((a, b) => {
    if (a.isStar !== b.isStar) return a.isStar ? -1 : 1;
    return a.index - b.index;
  });

  // Render positions aligned 1:1 with sorted bodies[]
  const idToSimIdx = new Map();
  for (let i = 0; i < n; i += 1) idToSimIdx.set(state.ids[i], i);
  const renderPositions = new Float64Array(n * 2);
  for (let k = 0; k < n; k += 1) {
    const si = idToSimIdx.get(bodies[k].id);
    renderPositions[k * 2] = state.renderPos[si * 2];
    renderPositions[k * 2 + 1] = state.renderPos[si * 2 + 1];
  }

  // Build readable integer ratiosLabel (e.g. "1 : 2 : 4") when all worlds are tuned
  let ratiosLabel = "";
  if (worldCount > 1 && allTuned) {
    const sortedWorlds = bodies.filter((b) => !b.isStar).sort((a, b) => a.periodSec - b.periodSec);
    const refId = refIdx >= 0 ? state.ids[refIdx] : null;
    if (refId) {
      ratiosLabel = sortedWorlds
        .map((b) => (b.id === refId ? "1" : b.ratio ? `${b.ratio.q}/${b.ratio.p}` : "1"))
        .map((tok) => {
          if (tok.endsWith("/1")) return tok.slice(0, -2);
          return tok;
        })
        .join(" : ");
      // Cleaner display for ratios with integer period multipliers vs p:q
      if (state.presetId === "keplers_chord") {
        ratiosLabel = "1 : 2 : 4";
      }
    }
  } else {
    allTuned = false;
  }

  return {
    presetId: state.presetId,
    physicsMode: state.physicsMode,
    clockworkAvailable: state.clockworkAvailable,
    scaleId: state.scaleId,
    paused: state.paused,
    reversed: state.reversed,
    speed: state.speed,
    simTime: state.simTime,
    worldExtent: state.worldExtent,
    G: state.G,
    eps: state.eps,
    dt: state.dt,
    bodyCount: n,
    worldCount,
    starCount: stars.length,
    bodies,
    stars,
    renderPositions,
    referenceBodyId: refIdx >= 0 ? state.ids[refIdx] : null,
    energyDrift: state.energyDrift,
    dirty: state.dirty,
    undoAvailable: false,
    allWorldsTuned: allTuned && worldCount > 1,
    ratiosLabel,
    secondArm: { enabled: state.secondArmEnabled, angleDeg: state.secondArmAngleDeg },
    dedication: state.dedication,
    starMassScale: state.starMassScale,
    stellarClass: getStellarClass(state.starMassScale),
    shootingStars: buildActiveShootingStarsSnapshot(state),
  };
}

function addBodyToState(state, spec) {
  if (state.count >= MAX_BODIES) {
    return { ok: false, reason: "sky_full" };
  }
  const ox = spec && typeof spec.x === "number" ? spec.x : NaN;
  const oy = spec && typeof spec.y === "number" ? spec.y : NaN;
  const vx = spec && typeof spec.vx === "number" ? spec.vx : NaN;
  const vy = spec && typeof spec.vy === "number" ? spec.vy : NaN;
  const rawMass = spec && spec.mass !== undefined ? spec.mass : DEFAULT_LAUNCH_MASS;

  if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(vx) || !Number.isFinite(vy)) {
    return { ok: false, reason: "non_finite" };
  }
  if (!Number.isFinite(rawMass) || rawMass <= 0) {
    return { ok: false, reason: "out_of_range" };
  }

  // Check star plunge clearance
  for (let i = 0; i < state.count; i += 1) {
    if (state.isStar[i]) {
      const ds = Math.hypot(ox - state.x[i], oy - state.y[i]);
      if (ds < Q_MIN_DEFAULT) {
        return { ok: false, reason: "too_close_to_star" };
      }
    }
  }

  const maxMass = state.presetId === "figure8_waltz" ? 10.0 : MASS_MAX;
  const mass = Math.max(MASS_MIN, Math.min(maxMass, rawMass));
  const archetype = spec && ARCHETYPE_ID_SET.has(spec.archetype)
    ? spec.archetype
    : (state.nextWorldIndex - 1) % 5;
  const voice = spec && VOICE_ID_SET.has(spec.voice)
    ? spec.voice
    : DEFAULT_VOICE_FOR_ARCHETYPE[archetype];
  const hasRings = spec && spec.hasRings !== undefined ? Boolean(spec.hasRings) : archetype === 2;

  const idx = state.count;
  const wIndex = state.nextWorldIndex++;
  const serial = state.nextBodySerial++;
  const id = `b-${serial}`;

  state.ids[idx] = id;
  state.worldIndex[idx] = wIndex;
  state.isStar[idx] = 0;
  state.starVariant[idx] = 0;
  state.archetype[idx] = archetype;
  state.triadIndex[idx] = -1;
  state.x[idx] = ox;
  state.y[idx] = oy;
  state.vx[idx] = vx;
  state.vy[idx] = vy;
  state.m[idx] = mass;
  state.nominalStarMass[idx] = 0;
  state.starAbsorbedMass[idx] = 0;
  state.radiusWorld[idx] = spec && Number.isFinite(spec.radiusWorld) && spec.radiusWorld > 0
    ? spec.radiusWorld
    : planetRadiusWorld(mass);
  state.hasRings[idx] = hasRings ? 1 : 0;
  state.voices[idx] = voice;
  state.seed[idx] = (nextSeededRandom(state) * 99) + 0.5;
  state.ratios[idx] = null;
  state.muted[idx] = 0;
  state.solo[idx] = 0;
  state.fixedTriadDegree[idx] = -1;
  state.lastChimeAge[idx] = 999;
  state.cooldownLastMs[idx] = -1e9;
  state.cooldownLastDir[idx] = 0;
  state.cooldownLastMsB[idx] = -1e9;
  state.cooldownLastDirB[idx] = 0;
  state.glide[idx] = null;
  state.count = idx + 1;

  // Pristine figure8_waltz keeps exact eps = 0 for TC-1.4 5-loop closure & golden hash.
  // Once an extra world is added/launched into figure8_waltz, activate gentle softening
  // so piled-up N-body passes cannot trigger singular 1/r^3 slingshot explosions (v1.1.1).
  if (state.presetId === "figure8_waltz" && state.eps < DEFAULT_EPS) {
    state.eps = DEFAULT_EPS;
  }

  // Apply exact Galilean boost so Σ m*v = 0 WITHOUT recentering existing positions (v1.1.1):
  // recenterPositions=true teleported every existing body on add/launch, kinking trail ribbons.
  applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
  syncBodyNote(state, idx, null, false);
  syncAccelerationsAndPrev(state);
  if (state.physicsMode === "clockwork") {
    buildClockworkElements(state);
  }
  rebaselineEnergy(state);
  state.dirty = true;

  return { ok: true, id, index: idx };
}

function cachePredictorEphemeris(state, stepsNeeded) {
  const n = state.count;
  const maxSteps = Math.min(stepsNeeded, PREDICTOR_MAX_STEPS);
  const bx = new Float64Array(n);
  const by = new Float64Array(n);
  const bvx = new Float64Array(n);
  const bvy = new Float64Array(n);
  const bax = new Float64Array(n);
  const bay = new Float64Array(n);
  const bm = new Float64Array(n);
  const bStar = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    bx[i] = state.x[i];
    by[i] = state.y[i];
    bvx[i] = state.vx[i];
    bvy[i] = state.vy[i];
    bm[i] = state.m[i];
    bStar[i] = state.isStar[i];
  }
  computeAccelerations(bx, by, bm, bax, bay, n, state.G, state.eps);
  const storeX = new Float64Array((maxSteps + 1) * n);
  const storeY = new Float64Array((maxSteps + 1) * n);
  for (let i = 0; i < n; i += 1) {
    storeX[i] = bx[i];
    storeY[i] = by[i];
  }
  const dt = state.dt;
  const halfDt = 0.5 * dt;
  for (let s = 1; s <= maxSteps; s += 1) {
    for (let i = 0; i < n; i += 1) {
      bvx[i] += halfDt * bax[i];
      bvy[i] += halfDt * bay[i];
      bx[i] += dt * bvx[i];
      by[i] += dt * bvy[i];
    }
    computeAccelerations(bx, by, bm, bax, bay, n, state.G, state.eps);
    for (let i = 0; i < n; i += 1) {
      bvx[i] += halfDt * bax[i];
      bvy[i] += halfDt * bay[i];
      storeX[s * n + i] = bx[i];
      storeY[s * n + i] = by[i];
    }
  }
  return { n, maxSteps, storeX, storeY, bm, bStar };
}

function predictTrajectoryInternal(state, originWorld, velWorld, opts = {}, maxDisplayPoints = PREDICTOR_MAX_DISPLAY_POINTS) {
  const ox = originWorld ? originWorld.x : NaN;
  const oy = originWorld ? originWorld.y : NaN;
  const vx0 = velWorld ? velWorld.x : NaN;
  const vy0 = velWorld ? velWorld.y : NaN;

  if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(vx0) || !Number.isFinite(vy0)) {
    return {
      ok: false,
      points: new Float64Array(0),
      pointCount: 0,
      regime: "escape",
      eccentricity: Infinity,
      semiMajorAxis: 0,
      periodSec: Infinity,
      shape: "escape",
      nearHarmonic: false,
      noteIndex: 0,
      note: "C4",
      noteSpoken: "C 4",
      freqHz: 261.63,
      perihelion: null,
      aphelion: null,
      plungePoint: null,
    };
  }

  const mass = opts.mass !== undefined && Number.isFinite(opts.mass)
    ? Math.max(MASS_MIN, Math.min(MASS_MAX, opts.mass))
    : DEFAULT_LAUNCH_MASS;

  // Estimate primary mass & initial orbital classification
  const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
  const totalSysM = central.starCount > 0 ? central.mass : state.m.subarray(0, state.count).reduce((a, b) => a + b, 0);
  const mu = state.G * (totalSysM + mass);
  const r0 = Math.hypot(ox - central.cx, oy - central.cy);

  // Account for exact Galilean boost applied at launch (RT-P1, RT-P7)
  const vBoostX = (mass * vx0) / (totalSysM + mass);
  const vBoostY = (mass * vy0) / (totalSysM + mass);
  const el = cartesianToElements(ox - central.cx, oy - central.cy, vx0 - vBoostX, vy0 - vBoostY, mu);
  const initialRegime = !el.valid || !el.bound ? "escape" : "bound";
  const periodEst = el.bound && Number.isFinite(el.periodSec) ? el.periodSec : 18.0;
  const noteRadius = el.bound && el.a > 0 ? el.a : r0;
  const noteInfo = computeNoteForRadius(noteRadius, state.rMin, state.rMax, state.scaleId, null, false);

  // Integrate using EXACT live FIXED_DT, eps, G, q_min, and Galilean boost (RT-P7)
  const targetDuration = initialRegime === "bound"
    ? Math.min(periodEst * 1.02, 48.0)
    : 22.0;
  const targetSteps = Math.min(PREDICTOR_MAX_STEPS, Math.max(600, Math.ceil(targetDuration / state.dt)));

  const useLiveFullNBody = opts.exactNBody === true || !state.ephemerisCache;
  const n = state.count;
  const totalCount = n + 1;
  const rawX = new Float64Array(targetSteps + 1);
  const rawY = new Float64Array(targetSteps + 1);
  let rawCount = 1;
  rawX[0] = ox;
  rawY[0] = oy;

  let plungePoint = null;
  let regime = initialRegime;
  const eps2 = state.eps * state.eps;
  const rCull = state.worldExtent * (R_CULL / WORLD_EXTENT);
  const dt = state.dt;
  const halfDt = 0.5 * dt;

  // Check immediate star collision
  for (let i = 0; i < n; i += 1) {
    if (state.isStar[i] && Math.hypot(ox - state.x[i], oy - state.y[i]) < R_STAR_COLLISION * 1.35) {
      regime = "plunge";
      plungePoint = { x: ox, y: oy };
    }
  }

  if (regime !== "plunge") {
    if (state.physicsMode === "clockwork" && state.clockworkAvailable && el.valid && central.starCount > 0) {
      // Exact analytic conic in Clockwork mode (RT-P7 item 4)
      const simEl = { ...el };
      for (let s = 1; s < maxDisplayPoints; s += 1) {
        const frac = s / (maxDisplayPoints - 1);
        simEl.meanAnomaly = el.meanAnomaly + el.meanMotion * targetDuration * frac;
        const p = elementsToCartesian(simEl, mu);
        const px = central.cx + p.x;
        const py = central.cy + p.y;
        const distStar = Math.hypot(px - central.cx, py - central.cy);
        if (distStar < R_STAR_COLLISION * 1.35) {
          regime = "plunge";
          plungePoint = { x: px, y: py };
          break;
        }
        rawX[rawCount] = px;
        rawY[rawCount] = py;
        rawCount += 1;
        if (Math.hypot(px, py) > rCull) break;
      }
    } else if (!useLiveFullNBody && state.ephemerisCache && targetSteps <= state.ephemerisCache.maxSteps) {
      // Fast pointermove path against cached other-body ephemeris (RT-P7 item 3)
      // At heavy launch masses (near MASS_MAX), the star actually accelerates toward the launched body
      // (a_star = G*m_test/r^2), shifting the star's orbit by ~0.16 r0 over 1 period if star recoil is omitted!
      // When mass >= 1e-4, use exact N-body integration (still < 2ms in V8 for <= 24 bodies!) so cached
      // preview and live post-launch trajectory agree to 0.000000 (exact bit-for-bit parity!).
      if (mass >= 1e-4) {
        const sx = new Float64Array(totalCount);
        const sy = new Float64Array(totalCount);
        const svx = new Float64Array(totalCount);
        const svy = new Float64Array(totalCount);
        const sax = new Float64Array(totalCount);
        const say = new Float64Array(totalCount);
        const sm = new Float64Array(totalCount);
        for (let i = 0; i < n; i += 1) {
          sx[i] = state.x[i];
          sy[i] = state.y[i];
          svx[i] = state.vx[i];
          svy[i] = state.vy[i];
          sm[i] = state.m[i];
        }
        sx[n] = ox;
        sy[n] = oy;
        svx[n] = vx0;
        svy[n] = vy0;
        sm[n] = mass;
        applyGalileanBoost(sx, sy, svx, svy, sm, totalCount, false);
        computeAccelerations(sx, sy, sm, sax, say, totalCount, state.G, state.eps);

        rawX[0] = sx[n];
        rawY[0] = sy[n];
        for (let s = 1; s <= targetSteps; s += 1) {
          for (let i = 0; i < totalCount; i += 1) {
            svx[i] += halfDt * sax[i];
            svy[i] += halfDt * say[i];
            sx[i] += dt * svx[i];
            sy[i] += dt * svy[i];
          }
          computeAccelerations(sx, sy, sm, sax, say, totalCount, state.G, state.eps);
          for (let i = 0; i < totalCount; i += 1) {
            svx[i] += halfDt * sax[i];
            svy[i] += halfDt * say[i];
          }
          rawX[rawCount] = sx[n];
          rawY[rawCount] = sy[n];
          rawCount += 1;

          let hitStar = false;
          for (let i = 0; i < n; i += 1) {
            if (state.isStar[i]) {
              const ds = Math.hypot(sx[n] - sx[i], sy[n] - sy[i]);
              if (ds < R_STAR_COLLISION * 1.35) {
                regime = "plunge";
                plungePoint = { x: sx[n], y: sy[n] };
                hitStar = true;
                break;
              }
            }
          }
          if (hitStar) break;
          if (Math.hypot(sx[n], sy[n]) > rCull) {
            regime = "escape";
            break;
          }
        }
      } else {
        const eph = state.ephemerisCache;
        let tx = ox;
        let ty = oy;
        let tvx = vx0 - vBoostX;
        let tvy = vy0 - vBoostY;

        const accelAt = (px, py, stepIdx) => {
          let ax = 0;
          let ay = 0;
          const base = stepIdx * eph.n;
          const tShift = stepIdx * dt;
          const shiftX = vBoostX * tShift;
          const shiftY = vBoostY * tShift;
          for (let i = 0; i < eph.n; i += 1) {
            const dx = (eph.storeX[base + i] - shiftX) - px;
            const dy = (eph.storeY[base + i] - shiftY) - py;
            const r2 = dx * dx + dy * dy + eps2;
            const invR = 1 / Math.sqrt(r2);
            const f = state.G * eph.bm[i] * invR * invR * invR;
            ax += dx * f;
            ay += dy * f;
          }
          return [ax, ay];
        };

        let [tax, tay] = accelAt(tx, ty, 0);
        for (let s = 1; s <= targetSteps; s += 1) {
          tvx += halfDt * tax;
          tvy += halfDt * tay;
          tx += dt * tvx;
          ty += dt * tvy;
          const [nax, nay] = accelAt(tx, ty, s);
          tax = nax;
          tay = nay;
          tvx += halfDt * tax;
          tvy += halfDt * tay;

          rawX[rawCount] = tx;
          rawY[rawCount] = ty;
          rawCount += 1;

          const base = s * eph.n;
          const tShift = s * dt;
          const shiftX = vBoostX * tShift;
          const shiftY = vBoostY * tShift;
          let hitStar = false;
          for (let i = 0; i < eph.n; i += 1) {
            if (eph.bStar[i]) {
              const ds = Math.hypot(
                tx - (eph.storeX[base + i] - shiftX),
                ty - (eph.storeY[base + i] - shiftY),
              );
              if (ds < R_STAR_COLLISION * 1.35) {
                regime = "plunge";
                plungePoint = { x: tx, y: ty };
                hitStar = true;
                break;
              }
            }
          }
          if (hitStar) break;
          if (Math.hypot(tx, ty) > rCull) {
            regime = "escape";
            break;
          }
        }
      }
    } else {
      // Exact full N-body Velocity-Verlet including test body mass & boost (1:1 parity test path!)
      const sx = new Float64Array(totalCount);
      const sy = new Float64Array(totalCount);
      const svx = new Float64Array(totalCount);
      const svy = new Float64Array(totalCount);
      const sax = new Float64Array(totalCount);
      const say = new Float64Array(totalCount);
      const sm = new Float64Array(totalCount);
      for (let i = 0; i < n; i += 1) {
        sx[i] = state.x[i];
        sy[i] = state.y[i];
        svx[i] = state.vx[i];
        svy[i] = state.vy[i];
        sm[i] = state.m[i];
      }
      sx[n] = ox;
      sy[n] = oy;
      svx[n] = vx0;
      svy[n] = vy0;
      sm[n] = mass;
      applyGalileanBoost(sx, sy, svx, svy, sm, totalCount, false);
      computeAccelerations(sx, sy, sm, sax, say, totalCount, state.G, state.eps);

      rawX[0] = sx[n];
      rawY[0] = sy[n];
      for (let s = 1; s <= targetSteps; s += 1) {
        for (let i = 0; i < totalCount; i += 1) {
          svx[i] += halfDt * sax[i];
          svy[i] += halfDt * say[i];
          sx[i] += dt * svx[i];
          sy[i] += dt * svy[i];
        }
        computeAccelerations(sx, sy, sm, sax, say, totalCount, state.G, state.eps);
        for (let i = 0; i < totalCount; i += 1) {
          svx[i] += halfDt * sax[i];
          svy[i] += halfDt * say[i];
        }
        rawX[rawCount] = sx[n];
        rawY[rawCount] = sy[n];
        rawCount += 1;

        let hitStar = false;
        for (let i = 0; i < n; i += 1) {
          if (state.isStar[i]) {
            const ds = Math.hypot(sx[n] - sx[i], sy[n] - sy[i]);
            if (ds < R_STAR_COLLISION * 1.35) {
              regime = "plunge";
              plungePoint = { x: sx[n], y: sy[n] };
              hitStar = true;
              break;
            }
          }
        }
        if (hitStar) break;
        if (Math.hypot(sx[n], sy[n]) > rCull) {
          regime = "escape";
          break;
        }
      }
    }
  }

  // Decimate raw integration points down to <= maxDisplayPoints (RT-P7 item 2)
  const outCount = Math.min(rawCount, Math.max(2, maxDisplayPoints));
  const points = new Float64Array(outCount * 2);
  for (let k = 0; k < outCount; k += 1) {
    const srcIdx = outCount === 1
      ? 0
      : Math.min(rawCount - 1, Math.round((k * (rawCount - 1)) / (outCount - 1)));
    points[k * 2] = rawX[srcIdx];
    points[k * 2 + 1] = rawY[srcIdx];
  }

  // Scan for first local perihelion & aphelion (SHADER_ART_DIRECTION §4.5.3)
  let perihelion = null;
  let aphelion = null;
  if (central.starCount > 0 && outCount >= 3) {
    for (let k = 1; k < outCount - 1; k += 1) {
      const d0 = Math.hypot(points[(k - 1) * 2] - central.cx, points[(k - 1) * 2 + 1] - central.cy);
      const d1 = Math.hypot(points[k * 2] - central.cx, points[k * 2 + 1] - central.cy);
      const d2 = Math.hypot(points[(k + 1) * 2] - central.cx, points[(k + 1) * 2 + 1] - central.cy);
      if (!perihelion && d1 < d0 && d1 < d2) {
        perihelion = { x: points[k * 2], y: points[k * 2 + 1] };
      }
      if (regime === "bound" && !aphelion && d1 > d0 && d1 > d2) {
        aphelion = { x: points[k * 2], y: points[k * 2 + 1] };
      }
    }
  }

  const ringRadii = computeScaleRingRadii(0.55, 3.85, 8);
  let nearRing = false;
  if (regime === "bound" && el.a > 0) {
    for (let k = 0; k < ringRadii.length; k += 1) {
      if (Math.abs(el.a - ringRadii[k]) / ringRadii[k] <= 0.03) {
        nearRing = true;
        break;
      }
    }
  }

  return {
    ok: true,
    points,
    pointCount: outCount,
    regime,
    eccentricity: el.valid ? el.e : Infinity,
    semiMajorAxis: el.valid ? el.a : r0,
    periodSec: el.valid && el.bound ? el.periodSec : Infinity,
    shape: classifyOrbitShape(el.valid ? el.e : Infinity, regime),
    nearHarmonic: regime === "bound" && (el.e < 0.08 || nearRing),
    noteIndex: noteInfo.noteIndex,
    note: noteInfo.note,
    noteSpoken: noteInfo.noteSpoken,
    freqHz: noteInfo.freqHz,
    perihelion,
    aphelion,
    plungePoint,
  };
}

function captureUndoSnapshotFromState(state) {
  const n = state.count;
  const bodies = [];
  for (let i = 0; i < n; i += 1) {
    bodies.push({
      id: state.ids[i],
      index: state.worldIndex[i],
      isStar: state.isStar[i] === 1,
      starVariant: state.starVariant[i],
      archetype: state.archetype[i],
      triadIndex: state.triadIndex[i],
      x: state.x[i],
      y: state.y[i],
      vx: state.vx[i],
      vy: state.vy[i],
      mass: state.m[i],
      radiusWorld: state.radiusWorld[i],
      hasRings: state.hasRings[i] === 1,
      voice: state.voices[i],
      seed: state.seed[i],
      noteIndex: state.noteIndex[i],
      ratio: state.ratios[i] ? { p: state.ratios[i].p, q: state.ratios[i].q } : null,
      muted: state.muted[i] === 1,
      solo: state.solo[i] === 1,
      fixedTriadDegree: state.fixedTriadDegree[i],
      nominalStarMass: state.nominalStarMass[i],
      starAbsorbedMass: state.starAbsorbedMass[i],
    });
  }
  return {
    presetId: state.presetId,
    physicsMode: state.physicsMode,
    clockworkAvailable: state.clockworkAvailable,
    mergeDisabled: state.mergeDisabled,
    scaleId: state.scaleId,
    simTime: state.simTime,
    worldExtent: state.worldExtent,
    G: state.G,
    eps: state.eps,
    rMin: state.rMin,
    rMax: state.rMax,
    charL: state.charL,
    nextBodySerial: state.nextBodySerial,
    nextWorldIndex: state.nextWorldIndex,
    dirty: state.dirty,
    secondArm: { enabled: state.secondArmEnabled, angleDeg: state.secondArmAngleDeg },
    starMassScale: state.starMassScale,
    bodies,
  };
}

function restoreIntoState(state, snap) {
  if (!snap || !Array.isArray(snap.bodies)) return { ok: false, reason: "invalid_root" };
  state.presetId = snap.presetId;
  state.physicsMode = snap.physicsMode;
  state.clockworkAvailable = snap.clockworkAvailable;
  state.mergeDisabled = snap.mergeDisabled;
  state.scaleId = snap.scaleId;
  state.simTime = snap.simTime;
  state.accumulator = 0;
  state.worldExtent = snap.worldExtent;
  state.G = snap.G;
  state.eps = snap.eps;
  state.rMin = snap.rMin;
  state.rMax = snap.rMax;
  state.charL = snap.charL;
  state.nextBodySerial = snap.nextBodySerial;
  state.nextWorldIndex = snap.nextWorldIndex;
  state.dirty = snap.dirty;
  if (
    snap.secondArm &&
    typeof snap.secondArm === "object" &&
    typeof snap.secondArm.enabled === "boolean" &&
    typeof snap.secondArm.angleDeg === "number" &&
    Number.isFinite(snap.secondArm.angleDeg)
  ) {
    state.secondArmEnabled = snap.secondArm.enabled;
    state.secondArmAngleDeg = clampArmBAngleDeg(snap.secondArm.angleDeg);
  } else {
    state.secondArmEnabled = false;
    state.secondArmAngleDeg = SECOND_ARM_DEFAULT_DEG;
  }
  state.count = snap.bodies.length;
  const starBodiesInSnap = snap.bodies.filter((b) => b.isStar);
  const nominalUnitMass = starBodiesInSnap.length >= 2 ? BINARY_STAR_MASS : M_STAR_DEFAULT;
  let resolvedScale = STAR_MASS_DEFAULT;
  if (typeof snap.starMassScale === "number" && Number.isFinite(snap.starMassScale)) {
    resolvedScale = Math.max(STAR_MASS_MIN, Math.min(STAR_MASS_MAX, snap.starMassScale));
  } else if (starBodiesInSnap.length > 0) {
    const nominalTotal = starBodiesInSnap.length * nominalUnitMass;
    const actualTotal = starBodiesInSnap.reduce((sum, b) => sum + b.mass, 0);
    const derived = actualTotal / Math.max(1e-9, nominalTotal);
    resolvedScale = Math.max(STAR_MASS_MIN, Math.min(STAR_MASS_MAX, derived));
  }
  state.starMassScale = resolvedScale;

  for (let i = 0; i < snap.bodies.length; i += 1) {
    const b = snap.bodies[i];
    state.ids[i] = b.id;
    state.worldIndex[i] = b.index;
    state.isStar[i] = b.isStar ? 1 : 0;
    state.starVariant[i] = b.starVariant;
    state.archetype[i] = b.archetype;
    state.triadIndex[i] = b.triadIndex;
    state.x[i] = b.x;
    state.y[i] = b.y;
    state.vx[i] = b.vx;
    state.vy[i] = b.vy;
    state.m[i] = b.mass;
    if (b.isStar) {
      if (typeof b.nominalStarMass === "number" && b.nominalStarMass > 0) {
        state.nominalStarMass[i] = b.nominalStarMass;
        state.starAbsorbedMass[i] = typeof b.starAbsorbedMass === "number" && b.starAbsorbedMass >= 0 ? b.starAbsorbedMass : 0;
      } else {
        state.nominalStarMass[i] = nominalUnitMass;
        state.starAbsorbedMass[i] = Math.max(0, b.mass - nominalUnitMass * resolvedScale);
      }
    } else {
      state.nominalStarMass[i] = 0;
      state.starAbsorbedMass[i] = 0;
    }
    state.radiusWorld[i] = b.radiusWorld;
    state.hasRings[i] = b.hasRings ? 1 : 0;
    state.voices[i] = b.voice;
    state.seed[i] = b.seed;
    state.noteIndex[i] = b.noteIndex;
    state.ratios[i] = b.ratio ? { p: b.ratio.p, q: b.ratio.q } : null;
    state.muted[i] = b.muted ? 1 : 0;
    state.solo[i] = b.solo ? 1 : 0;
    state.fixedTriadDegree[i] = b.fixedTriadDegree !== undefined ? b.fixedTriadDegree : -1;
    state.lastChimeAge[i] = 999;
    state.cooldownLastMs[i] = -1e9;
    state.cooldownLastDir[i] = 0;
    state.cooldownLastMsB[i] = -1e9;
    state.cooldownLastDirB[i] = 0;
    state.glide[i] = null;
  }
  syncAccelerationsAndPrev(state);
  if (state.physicsMode === "clockwork" && state.clockworkAvailable) {
    buildClockworkElements(state);
  }
  rebaselineEnergy(state);
  clearShootingStarsIntoState(state);
  return { ok: true };
}

function findIndexById(state, id) {
  for (let i = 0; i < state.count; i += 1) {
    if (state.ids[i] === id) return i;
  }
  return -1;
}

export function createEngine(initialOptions = {}) {
  const presetId = initialOptions.presetId && PRESET_ID_SET.has(initialOptions.presetId)
    ? initialOptions.presetId
    : "winter_solstice";
  const state = allocateSimState(presetId, initialOptions.scaleId || null);
  if (initialOptions.reducedMotion) {
    state.reducedMotion = true;
    state.speed = 0.5;
  }

  return {
    getSnapshot() {
      return buildSnapshot(state);
    },

    loadPreset(nextPresetId) {
      if (!PRESET_ID_SET.has(nextPresetId)) {
        return { ok: false, snapshot: buildSnapshot(state), forcedGravity: false, reason: "invalid_enum" };
      }
      const res = loadPresetIntoState(state, nextPresetId);
      return { ok: res.ok, snapshot: buildSnapshot(state), forcedGravity: res.forcedGravity, reason: res.reason };
    },

    step(realDtSec, nowMs, opts) {
      return stepStateInternal(state, realDtSec, nowMs, opts);
    },

    getMeridianEvents() {
      return state.lastMeridianEvents.slice();
    },

    beginSlingPreview() {
      // Cache other-body ephemeris for 12s (or full mid-orbit) so pointermove is O(N*steps) (RT-P7)
      state.ephemerisCache = cachePredictorEphemeris(state, Math.ceil(24.0 / state.dt));
    },

    endSlingPreview() {
      state.ephemerisCache = null;
    },

    predictSling(originWorld, velWorld, opts = {}) {
      return predictTrajectoryInternal(state, originWorld, velWorld, opts, PREDICTOR_MAX_DISPLAY_POINTS);
    },

    launchBody(originWorld, velWorld, opts = {}) {
      const res = addBodyToState(state, {
        x: originWorld ? originWorld.x : NaN,
        y: originWorld ? originWorld.y : NaN,
        vx: velWorld ? velWorld.x : NaN,
        vy: velWorld ? velWorld.y : NaN,
        mass: opts.mass,
        voice: opts.voice,
        archetype: opts.archetype,
        hasRings: opts.hasRings,
      });
      if (!res.ok) return { ok: false, reason: res.reason };
      const snap = buildSnapshot(state);
      const body = snap.bodies.find((b) => b.id === res.id);
      return { ok: true, body };
    },

    quickAddBody() {
      if (state.count >= MAX_BODIES) return { ok: false, reason: "sky_full" };
      const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
      // In starless skies (e.g. figure8_waltz), sum actual remaining mass and anchor on
      // barycentre clamped inside the visible sky (v1.1.1 — no hardcoded 12.0 hypervelocity!).
      let anchorX = central.cx;
      let anchorY = central.cy;
      let totalM = central.mass;
      if (central.starCount === 0) {
        totalM = 0;
        let mx = 0;
        let my = 0;
        for (let i = 0; i < state.count; i += 1) {
          totalM += state.m[i];
          mx += state.m[i] * state.x[i];
          my += state.m[i] * state.y[i];
        }
        if (totalM > 0) {
          anchorX = mx / totalM;
          anchorY = my / totalM;
          const anchorR = Math.hypot(anchorX, anchorY);
          const maxAnchorR = state.worldExtent * 0.45;
          if (anchorR > maxAnchorR) {
            const s = maxAnchorR / anchorR;
            anchorX *= s;
            anchorY *= s;
          }
        } else {
          anchorX = 0;
          anchorY = 0;
        }
      }
      // Find widest free radial gap inside [0.68, 3.35] (UX_SPEC §7.4)
      const radii = [];
      for (let i = 0; i < state.count; i += 1) {
        if (!state.isStar[i]) {
          radii.push(Math.hypot(state.x[i] - anchorX, state.y[i] - anchorY));
        }
      }
      radii.sort((a, b) => a - b);
      const bounds = [0.68, ...radii.filter((r) => r > 0.68 && r < 3.35), 3.35];
      let bestMid = 1.65;
      let bestGap = -1;
      for (let k = 0; k < bounds.length - 1; k += 1) {
        const gap = bounds[k + 1] - bounds[k];
        if (gap > bestGap) {
          bestGap = gap;
          bestMid = 0.5 * (bounds[k] + bounds[k + 1]);
        }
      }
      // Keep clear of exact 12 o'clock meridian so it doesn't instant-chime on frame 0
      let angle = nextSeededRandom(state) * TWO_PI;
      if (Math.abs(Math.cos(angle)) < 0.25 && Math.sin(angle) > 0) angle += 0.6;
      let ox = anchorX + bestMid * Math.cos(angle);
      let oy = anchorY + bestMid * Math.sin(angle);
      if (central.starCount === 0) {
        const maxSpawnR = state.worldExtent * 0.85;
        const spawnR = Math.hypot(ox, oy);
        if (spawnR > maxSpawnR) {
          const s = maxSpawnR / spawnR;
          ox *= s;
          oy *= s;
        }
      }
      const effectiveM = totalM > 0 ? totalM : 0.05;
      const rOrb = central.starCount === 0
        ? Math.max(0.4, Math.hypot(ox - anchorX, oy - anchorY))
        : Math.max(0.4, bestMid);
      const vCirc = Math.sqrt((state.G * effectiveM) / rOrb);
      const vx = -vCirc * Math.sin(angle);
      const vy = vCirc * Math.cos(angle);
      return this.launchBody({ x: ox, y: oy }, { x: vx, y: vy });
    },

    updateBody(id, patch = {}) {
      const idx = findIndexById(state, id);
      if (idx < 0) return { ok: false, reason: "not_found" };
      if (state.isStar[idx]) return { ok: false, reason: "star_protected" };

      if (patch.mass !== undefined) {
        if (typeof patch.mass !== "number" || !Number.isFinite(patch.mass) || patch.mass <= 0) {
          return { ok: false, reason: "non_finite" };
        }
        const maxM = state.presetId === "figure8_waltz" ? 10.0 : MASS_MAX;
        state.m[idx] = Math.max(MASS_MIN, Math.min(maxM, patch.mass));
        state.radiusWorld[idx] = planetRadiusWorld(state.m[idx]);
        applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
        computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
        rebaselineEnergy(state);
      }
      if (patch.voice !== undefined) {
        if (!VOICE_ID_SET.has(patch.voice)) return { ok: false, reason: "invalid_enum" };
        state.voices[idx] = patch.voice;
      }
      if (patch.hasRings !== undefined) {
        state.hasRings[idx] = patch.hasRings ? 1 : 0;
      }
      if (patch.muted !== undefined) {
        state.muted[idx] = patch.muted ? 1 : 0;
      }
      if (patch.solo !== undefined) {
        const s = patch.solo ? 1 : 0;
        if (s === 1) {
          // C2-NEW-03: exclusive single-world Solo so solo.chip.* ("only one world is sounding") is 100% truthful
          for (let k = 0; k < state.count; k += 1) {
            state.solo[k] = 0;
          }
          state.muted[idx] = 0; // UX_SPEC §6.10: Solo on clears Mute
        }
        state.solo[idx] = s;
      }
      state.dirty = true;
      if (state.physicsMode === "clockwork" && patch.mass !== undefined) {
        buildClockworkElements(state);
      }
      const snap = buildSnapshot(state);
      return { ok: true, body: snap.bodies.find((b) => b.id === id) };
    },

    clearAllSolo() {
      for (let i = 0; i < state.count; i += 1) state.solo[i] = 0;
    },

    tuneBodyOrbit(id, ratio) {
      const idx = findIndexById(state, id);
      if (idx < 0) return { ok: false, reason: "not_found" };
      if (state.isStar[idx]) return { ok: false, reason: "star_protected" };
      if (ratio === null) {
        state.ratios[idx] = null;
        state.dirty = true;
        const snap = buildSnapshot(state);
        const body = snap.bodies.find((b) => b.id === id);
        return { ok: true, body, periodSec: body.periodSec };
      }
      if (
        !ratio ||
        !Number.isInteger(ratio.p) ||
        !Number.isInteger(ratio.q) ||
        ratio.p <= 0 ||
        ratio.q <= 0 ||
        ratio.p >= ratio.q
      ) {
        return { ok: false, reason: "out_of_range" };
      }
      const refIdx = findReferenceBodyIndex(state.x, state.y, state.isStar, state.count);
      if (refIdx < 0 || refIdx === idx) {
        return { ok: false, reason: "reference_body" };
      }
      const central = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count);
      if (central.starCount === 0) {
        return { ok: false, reason: "clockwork_unavailable" };
      }
      const refEl = computeOsculatingForIndex(state, refIdx);
      const rRef = refEl && refEl.valid && refEl.bound ? refEl.a : Math.hypot(state.x[refIdx] - central.cx, state.y[refIdx] - central.cy);

      // D-10b: p:q is orbital frequency/cadence ratio (p orbits outer per q orbits inner ref)
      // T_selected / T_ref = q / p  =>  r_target = r_ref * (q / p)^(2/3) (strictly outward > r_ref!)
      // Account for exact two-body μ ratio so T_sel / T_ref === q / p to < 1e-12 even with unequal planet masses!
      const muRef = state.G * (central.mass + state.m[refIdx]);
      const muSel = state.G * (central.mass + state.m[idx]);
      const rTarget = rRef * Math.pow((ratio.q / ratio.p) * Math.sqrt(muSel / muRef), 2 / 3);
      if (!Number.isFinite(rTarget) || rTarget < R_STAR_SAFE || rTarget > state.worldExtent * 1.4) {
        return { ok: false, reason: "out_of_range" };
      }

      const startX = state.x[idx];
      const startY = state.y[idx];
      const rx = state.x[idx] - central.cx;
      const ry = state.y[idx] - central.cy;
      const ang = Math.atan2(ry, rx);
      const mu = muSel;
      const vCirc = Math.sqrt(mu / rTarget);

      let starVx = 0;
      let starVy = 0;
      if (central.starCount === 1) {
        for (let k = 0; k < state.count; k += 1) {
          if (state.isStar[k]) {
            starVx = state.vx[k];
            starVy = state.vy[k];
            break;
          }
        }
      }
      state.x[idx] = central.cx + rTarget * Math.cos(ang);
      state.y[idx] = central.cy + rTarget * Math.sin(ang);
      state.vx[idx] = starVx - vCirc * Math.sin(ang);
      state.vy[idx] = starVy + vCirc * Math.cos(ang);
      state.ratios[idx] = { p: ratio.p, q: ratio.q };
      state.dirty = true;

      if (!state.reducedMotion) {
        state.glide[idx] = { startX, startY, elapsed: 0, duration: ORBIT_GLIDE_DURATION_SEC };
      }
      applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
      syncBodyNote(state, idx, rTarget, false);
      computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
      if (state.physicsMode === "clockwork") buildClockworkElements(state);
      rebaselineEnergy(state);

      const snap = buildSnapshot(state);
      const body = snap.bodies.find((b) => b.id === id);
      return { ok: true, body, periodSec: body.periodSec };
    },

    removeBody(id) {
      const idx = findIndexById(state, id);
      if (idx < 0) return { ok: false, reason: "not_found" };
      if (state.isStar[idx]) return { ok: false, reason: "star_protected" };
      swapRemoveIndex(state, idx);
      applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
      computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
      if (state.physicsMode === "clockwork") buildClockworkElements(state);
      rebaselineEnergy(state);
      state.dirty = true;
      return { ok: true };
    },

    setPhysicsMode(mode, opts = {}) {
      if (!PHYSICS_MODE_SET.has(mode)) return { ok: false, mode: state.physicsMode, reason: "invalid_enum" };
      if (mode === "clockwork" && !state.clockworkAvailable) {
        return { ok: false, mode: state.physicsMode, reason: "clockwork_unavailable" };
      }
      if (state.physicsMode === mode) {
        return { ok: true, mode };
      }
      // Snapshot pre-switch positions for exact seam verification (RT-P8) & optional glide
      if (mode === "clockwork") {
        buildClockworkElements(state);
        state.physicsMode = "clockwork";
      } else {
        // Clockwork -> Gravity: exact position & velocity preserved + Galilean boost (RT-P1, RT-P8)
        state.physicsMode = "gravity";
        for (let i = 0; i < state.count; i += 1) state.clockworkElements[i] = null;
        applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
        computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
      }
      if (opts && opts.instant) {
        for (let i = 0; i < state.count; i += 1) state.glide[i] = null;
      }
      rebaselineEnergy(state);
      return { ok: true, mode: state.physicsMode };
    },

    setScale(scaleId) {
      if (!SCALE_ID_SET.has(scaleId)) return { ok: false, scaleId: state.scaleId };
      state.scaleId = scaleId;
      for (let i = 0; i < state.count; i += 1) {
        if (state.fixedTriadDegree[i] >= 0 && state.triadIndex[i] >= 0) {
          state.noteIndex[i] = getFigure8TriadDegree(state.triadIndex[i], scaleId);
        } else if (!state.isStar[i]) {
          // Keep existing quantized degree clamped cleanly to new scale size
          syncBodyNote(state, i, null, false);
        }
      }
      return { ok: true, scaleId };
    },

    setSpeed(speed) {
      if (!SPEED_DETENT_SET.has(speed)) return { ok: false, speed: state.speed };
      state.speed = speed;
      return { ok: true, speed };
    },

    setReversed(reversed) {
      state.reversed = Boolean(reversed);
    },

    togglePaused() {
      state.paused = !state.paused;
      return state.paused;
    },

    setReducedMotion(reduced) {
      state.reducedMotion = Boolean(reduced);
      if (state.reducedMotion) {
        for (let i = 0; i < state.count; i += 1) state.glide[i] = null;
      }
    },

    getSecondArm() {
      return { enabled: state.secondArmEnabled, angleDeg: state.secondArmAngleDeg };
    },

    setSecondArm(spec) {
      if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
        return { ok: false, reason: "invalid_primitive" };
      }
      const hasEnabled = Object.hasOwn(spec, "enabled");
      const hasAngle = Object.hasOwn(spec, "angleDeg");
      if (hasEnabled && typeof spec.enabled !== "boolean") {
        return { ok: false, reason: "invalid_primitive" };
      }
      if (hasAngle && (typeof spec.angleDeg !== "number" || !Number.isFinite(spec.angleDeg))) {
        return { ok: false, reason: "invalid_angle" };
      }
      const nextEnabled = hasEnabled ? spec.enabled : state.secondArmEnabled;
      const nextAngle = hasAngle ? clampArmBAngleDeg(spec.angleDeg) : state.secondArmAngleDeg;
      if (nextEnabled !== state.secondArmEnabled || nextAngle !== state.secondArmAngleDeg) {
        state.secondArmEnabled = nextEnabled;
        state.secondArmAngleDeg = nextAngle;
        state.dirty = true;
      }
      return {
        ok: true,
        secondArm: { enabled: state.secondArmEnabled, angleDeg: state.secondArmAngleDeg },
      };
    },

    getDedication() {
      return state.dedication;
    },

    getStarMassScale() {
      return state.starMassScale;
    },

    getStellarClass() {
      return getStellarClass(state.starMassScale);
    },

    setStarMassScale(rawScale, opts = {}) {
      if (typeof rawScale !== "number") {
        return { ok: false, reason: "invalid_primitive" };
      }
      if (!Number.isFinite(rawScale)) {
        return { ok: false, reason: "non_finite" };
      }
      const oldCentral = getCentralMassAndPos(state.x, state.y, state.m, state.isStar, state.count, state.vx, state.vy);
      if (oldCentral.starCount === 0) {
        return { ok: false, reason: "no_star" };
      }
      const clampedScale = Math.max(STAR_MASS_MIN, Math.min(STAR_MASS_MAX, rawScale));
      const oldTotStarM = oldCentral.mass;
      let newTotStarM = 0;

      for (let i = 0; i < state.count; i += 1) {
        if (!state.isStar[i]) continue;
        const nom = state.nominalStarMass[i] > 0
          ? state.nominalStarMass[i]
          : (oldCentral.starCount >= 2 ? BINARY_STAR_MASS : M_STAR_DEFAULT);
        state.nominalStarMass[i] = nom;
        const nextM = nom * clampedScale + state.starAbsorbedMass[i];
        state.m[i] = nextM;
        newTotStarM += nextM;
      }

      const starVelRatio = Math.sqrt(newTotStarM / Math.max(1e-12, oldTotStarM));
      const oldPlanetVel = new Map();
      if (state.physicsMode === "clockwork" && state.clockworkAvailable) {
        for (let i = 0; i < state.count; i += 1) {
          if (!state.isStar[i]) {
            oldPlanetVel.set(i, { vx: state.vx[i], vy: state.vy[i] });
          }
        }
      }

      // Binary companion velocity rescaling keeps binary cleanly bound in both Gravity & Clockwork (Trap T-4)
      if (oldCentral.starCount >= 2) {
        for (let i = 0; i < state.count; i += 1) {
          if (!state.isStar[i]) continue;
          state.vx[i] = oldCentral.cvx + (state.vx[i] - oldCentral.cvx) * starVelRatio;
          state.vy[i] = oldCentral.cvy + (state.vy[i] - oldCentral.cvy) * starVelRatio;
        }
      }

      // Clockwork mode (Trap T-3): rescale planet relative velocities by sqrt(mu_new/mu_old) so (a,e,pos,pitch) stay invariant!
      if (state.physicsMode === "clockwork" && state.clockworkAvailable) {
        const newPlanetVel = new Map();
        for (let i = 0; i < state.count; i += 1) {
          if (state.isStar[i]) continue;
          const cw = state.clockworkElements[i];
          if (cw && cw.kind === "moon") continue;
          const muOld = state.G * (oldTotStarM + state.m[i]);
          const muNew = state.G * (newTotStarM + state.m[i]);
          const vScale = Math.sqrt(muNew / Math.max(1e-12, muOld));
          state.vx[i] = oldCentral.cvx + (state.vx[i] - oldCentral.cvx) * vScale;
          state.vy[i] = oldCentral.cvy + (state.vy[i] - oldCentral.cvy) * vScale;
          newPlanetVel.set(i, { vx: state.vx[i], vy: state.vy[i] });
        }
        // Shift moons coherently with their primary planet's velocity delta
        for (let i = 0; i < state.count; i += 1) {
          const cw = state.clockworkElements[i];
          if (!cw || cw.kind !== "moon") continue;
          const prevP = oldPlanetVel.get(cw.primaryIdx);
          const nextP = newPlanetVel.get(cw.primaryIdx);
          if (prevP && nextP) {
            state.vx[i] += nextP.vx - prevP.vx;
            state.vy[i] += nextP.vy - prevP.vy;
          }
        }
        buildClockworkElements(state);
      }

      const prevScale = state.starMassScale;
      state.starMassScale = clampedScale;
      if (clampedScale !== prevScale) {
        state.dirty = true;
      }
      applyGalileanBoost(state.x, state.y, state.vx, state.vy, state.m, state.count, false);
      computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
      rebaselineEnergy(state);
      void opts;

      return {
        ok: true,
        starMassScale: state.starMassScale,
        stellarClass: getStellarClass(state.starMassScale),
      };
    },

    launchShootingStar(targetWorldPos = null) {
      return spawnShootingStarInState(state, targetWorldPos);
    },

    setAmbientShootingStars(enabled) {
      const next = Boolean(enabled);
      if (next && !state.ambientShootingStars) {
        resetAmbientTimer(state);
      }
      state.ambientShootingStars = next;
      return { ok: true, enabled: state.ambientShootingStars };
    },

    getAmbientShootingStars() {
      return state.ambientShootingStars;
    },

    clearShootingStars() {
      clearShootingStarsIntoState(state);
    },

    setDedication(raw) {
      const cleaned = sanitizeDedicationWithMeta(raw);
      // V5 lifecycle (D-V11-3): dedication is gift-envelope state, NOT dirty-tracked!
      state.dedication = cleaned.value;
      return {
        ok: true,
        dedication: cleaned.value,
        removedChars: cleaned.removedChars,
        truncated: cleaned.truncated,
      };
    },

    captureUndoSnapshot() {
      return captureUndoSnapshotFromState(state);
    },

    restoreUndoSnapshot(snap) {
      const res = restoreIntoState(state, snap);
      return { ok: res.ok, snapshot: buildSnapshot(state), reason: res.reason };
    },

    encodeBlueprint(meta = {}) {
      return encodeBlueprintRaw(buildSnapshot(state), meta);
    },

    decodeBlueprint(raw, opts = {}) {
      return decodeBlueprint(raw, opts);
    },

    applyBlueprint(decoded) {
      if (!decoded || decoded.v !== 1 || !Array.isArray(decoded.bodies)) {
        return { ok: false, snapshot: buildSnapshot(state), reason: "invalid_root" };
      }
      const presetMeta = decoded.presetId && PRESETS[decoded.presetId] ? PRESETS[decoded.presetId] : PRESETS.winter_solstice;
      const bodies = decoded.bodies.map((b) => ({
        ...b,
        fixedTriadDegree: b.triadIndex >= 0 ? getFigure8TriadDegree(b.triadIndex, decoded.scaleId) : -1,
      }));
      // C2-NEW-03 / RT-S1: enforce exclusive single-world Solo when applying imported blueprints
      let soloSeen = false;
      for (let i = 0; i < bodies.length; i += 1) {
        if (bodies[i].isStar) {
          bodies[i].solo = false;
        } else if (bodies[i].solo) {
          if (soloSeen) bodies[i].solo = false;
          else {
            soloSeen = true;
            bodies[i].muted = false;
          }
        }
      }
      const hasStars = bodies.some((b) => b.isStar);
      const clockworkAllowed = decoded.presetId !== "figure8_waltz" && hasStars;
      const resolvedMode = clockworkAllowed ? decoded.physicsMode : "gravity";
      const maxIdx = bodies.reduce((m, b) => Math.max(m, b.index), 0);
      const res = restoreIntoState(state, {
        presetId: decoded.presetId,
        physicsMode: resolvedMode,
        clockworkAvailable: clockworkAllowed,
        mergeDisabled: decoded.presetId === "figure8_waltz",
        scaleId: decoded.scaleId,
        simTime: decoded.simTime,
        worldExtent: decoded.worldExtent,
        G: decoded.G,
        eps: decoded.eps,
        rMin: presetMeta.rMin,
        rMax: presetMeta.rMax,
        charL: presetMeta.charL,
        nextBodySerial: maxIdx + 1,
        nextWorldIndex: maxIdx + 1,
        dirty: false,
        secondArm: decoded.secondArm || null,
        bodies,
      });
      state.paused = Boolean(decoded.paused);
      state.reversed = Boolean(decoded.reversed);
      state.speed = decoded.speed;
      // V5 lifecycle (D-V11-3): importing a blueprint replaces the envelope dedication cleanly.
      state.dedication = typeof decoded.dedication === "string" ? sanitizeDedication(decoded.dedication) : "";
      return { ok: res.ok, snapshot: buildSnapshot(state), reason: res.reason };
    },
  };
}

// =========================================================================
// Pure functional exports for QA_PLAN §1 & isolated node --test verification
// =========================================================================

export function stepSimulation(state, rawDtSec, wallNowMs, stepOpts = null) {
  const events = stepStateInternal(state, rawDtSec, wallNowMs, stepOpts);
  return { state, events };
}

export function addBody(state, spec) {
  const res = addBodyToState(state, spec);
  if (!res.ok) return { ok: false, reason: res.reason };
  const snap = buildSnapshot(state);
  return {
    ok: true,
    state,
    body: snap.bodies.find((b) => b.id === res.id),
  };
}

export function predictTrajectory(state, launchSpec, maxDisplayPoints = PREDICTOR_MAX_DISPLAY_POINTS) {
  const origin = { x: launchSpec.x, y: launchSpec.y };
  const vel = { x: launchSpec.vx, y: launchSpec.vy };
  return predictTrajectoryInternal(state, origin, vel, { ...launchSpec, exactNBody: true }, maxDisplayPoints);
}

export function computeEnergy(state) {
  return computeEnergyRaw(state.x, state.y, state.vx, state.vy, state.m, state.count, state.G, state.eps);
}

export {
  MAX_BODIES,
  WORLD_EXTENT,
  MAX_DT_SEC,
  MAX_BLUEPRINT_BYTES,
  SPEED_DETENTS,
  FIXED_DT,
  SLING_VELOCITY_GAIN,
  MASS_MIN,
  MASS_MAX,
  SECOND_ARM_MIN_DEG,
  SECOND_ARM_MAX_DEG,
  SECOND_ARM_DEFAULT_DEG,
  ARM_DETENT_ANGLES_DEG,
  ARM_SNAP_WINDOW_DEG,
  ARM_RELEASE_WINDOW_DEG,
  ARM_B_GAIN,
  DEDICATION_MAX_CODEPOINTS,
  WAV_DURATION_SEC,
  WAV_SAMPLE_RATE,
  WAV_FADE_IN_SEC,
  WAV_TAIL_FADE_SEC,
  STAR_MASS_MIN,
  STAR_MASS_DEFAULT,
  STAR_MASS_MAX,
  STAR_MASS_STEP,
  MAX_SHOOTING_STARS,
  SHOOTING_STAR_MAX_LIFE_SEC,
  SHOOTING_STAR_FADE_SEC,
  SHOOTING_STAR_EXIT_FACTOR,
  SHOOTING_STAR_AMBIENT_GRACE_SEC,
  SHOOTING_STAR_AMBIENT_MIN_SEC,
  SHOOTING_STAR_AMBIENT_MAX_SEC,
  AMBIENT_COMET_GRACE_SEC,
  AMBIENT_COMET_MIN_SEC,
  AMBIENT_COMET_MAX_SEC,
  EMPTY_SKY_PLUCK_RADII,
  getStellarClass,
  PRESETS,
  encodeBlueprintRaw as encodeBlueprint,
  decodeBlueprint,
  solveKeplerElliptic,
  solveKeplerHyperbolic,
  computeNoteForRadius,
  sanitizeTitle,
  sanitizeDedication,
  sanitizeDedicationWithMeta,
  clampArmBAngleDeg,
  getArmDirection,
  snapArmAngle,
  detectArmCrossingSubstep,
  detectMeridianCrossingSubstep,
  detectClockworkUnwrappedCrossing,
  allocateSimState,
  cartesianToElements,
  elementsToCartesian,
  computeBarycentre,
  computeAccelerations,
};
