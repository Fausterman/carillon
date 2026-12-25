/**
 * CARILLON v1.1 — Deterministic Offline 16 s Stereo WAV Sky Exporter
 * Clones an EngineSnapshot into a private createEngine() instance (never mutating
 * the live sky or reading wall-clock timers/RNG), steps 1/60 s forward using
 * simulated wall-clock timestamps for deterministic 200 ms cooldowns, applies
 * Arm B -2 dB weighting once, gates silence cleanly when 0 audible events occur,
 * and yields across async chunks to avoid long main-thread stalls (RT11-A2).
 * Zero browser globals. Named exports only.
 */

import {
  ARM_B_GAIN,
  DEFAULT_EPS,
  DEFAULT_G,
  MAX_BODIES,
  PHYSICS_MODE_SET,
  PRESET_ID_SET,
  SCALE_ID_SET,
  SECOND_ARM_DEFAULT_DEG,
  SPEED_DETENT_SET,
  VOICE_ID_SET,
  WAV_DURATION_SEC,
  WAV_FADE_IN_SEC,
  WAV_SAMPLE_RATE,
  WAV_TAIL_FADE_SEC,
  WORLD_EXTENT,
} from "../../engine/constants.js";
import { clampArmBAngleDeg } from "../../engine/meridian.js";
import { createEngine } from "../../engine/engine.js";
import { renderOfflinePcmAsync, encodeWav16 } from "./offline_wav.js";

const SIM_STEP_DT = 1 / 60;
const SIM_YIELD_INTERVAL_STEPS = 240;

const defaultYield = () => new Promise((resolve) => setTimeout(resolve, 0));

function validateExportOptions(opts) {
  const durationSec = opts.durationSec !== undefined ? opts.durationSec : WAV_DURATION_SEC;
  const sampleRate = opts.sampleRate !== undefined ? opts.sampleRate : WAV_SAMPLE_RATE;
  const tailSec = opts.tailSec !== undefined ? opts.tailSec : WAV_TAIL_FADE_SEC;
  const fadeInSec = opts.fadeInSec !== undefined ? opts.fadeInSec : WAV_FADE_IN_SEC;

  if (
    typeof durationSec !== "number" ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    durationSec > 180
  ) {
    return { ok: false, reason: "invalid_options" };
  }
  if (
    typeof sampleRate !== "number" ||
    !Number.isFinite(sampleRate) ||
    sampleRate < 8000 ||
    sampleRate > 96000
  ) {
    return { ok: false, reason: "invalid_options" };
  }
  if (
    typeof tailSec !== "number" ||
    !Number.isFinite(tailSec) ||
    tailSec < 0 ||
    tailSec > durationSec / 2
  ) {
    return { ok: false, reason: "invalid_options" };
  }
  if (
    typeof fadeInSec !== "number" ||
    !Number.isFinite(fadeInSec) ||
    fadeInSec < 0 ||
    fadeInSec > durationSec / 2
  ) {
    return { ok: false, reason: "invalid_options" };
  }

  return {
    ok: true,
    durationSec,
    sampleRate: Math.round(sampleRate),
    tailSec,
    fadeInSec,
  };
}

function normalizeSnapshotForClone(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.bodies)) {
    return { ok: false, reason: "invalid_snapshot" };
  }
  if (snapshot.bodies.length > MAX_BODIES) {
    return { ok: false, reason: "invalid_snapshot" };
  }

  const cleanBodies = [];
  for (let i = 0; i < snapshot.bodies.length; i += 1) {
    const b = snapshot.bodies[i];
    if (!b || typeof b !== "object") {
      return { ok: false, reason: "invalid_snapshot" };
    }
    if (
      !Number.isFinite(b.x) ||
      !Number.isFinite(b.y) ||
      !Number.isFinite(b.vx) ||
      !Number.isFinite(b.vy) ||
      !Number.isFinite(b.mass) ||
      b.mass <= 0
    ) {
      return { ok: false, reason: "invalid_snapshot" };
    }
    const isStar = Boolean(b.isStar);
    cleanBodies.push({
      id: typeof b.id === "string" && b.id.length > 0 ? b.id : `body_${i}`,
      index: Number.isInteger(b.index) ? b.index : i,
      isStar,
      starVariant: b.starVariant === 1 ? 1 : 0,
      archetype: Number.isInteger(b.archetype) ? b.archetype : 0,
      triadIndex: b.triadIndex === 0 || b.triadIndex === 1 || b.triadIndex === 2 ? b.triadIndex : -1,
      x: b.x,
      y: b.y,
      vx: b.vx,
      vy: b.vy,
      mass: b.mass,
      radiusWorld:
        Number.isFinite(b.radiusWorld) && b.radiusWorld > 0
          ? b.radiusWorld
          : isStar
            ? 0.22
            : 0.08,
      hasRings: Boolean(b.hasRings),
      voice: VOICE_ID_SET.has(b.voice) ? b.voice : "celesta",
      seed: Number.isFinite(b.seed) ? b.seed : (i + 1) * 1.37,
      noteIndex: Number.isInteger(b.noteIndex) ? b.noteIndex : 0,
      ratio:
        b.ratio && Number.isInteger(b.ratio.p) && Number.isInteger(b.ratio.q)
          ? { p: b.ratio.p, q: b.ratio.q }
          : null,
      muted: Boolean(b.muted),
      solo: Boolean(b.solo),
    });
  }

  let secondArm = null;
  if (snapshot.secondArm && typeof snapshot.secondArm === "object") {
    const rawAngle =
      snapshot.secondArm.angleDeg !== undefined
        ? snapshot.secondArm.angleDeg
        : snapshot.secondArm.thetaDeg;
    secondArm = {
      enabled: Boolean(snapshot.secondArm.enabled),
      angleDeg:
        typeof rawAngle === "number" && Number.isFinite(rawAngle)
          ? clampArmBAngleDeg(rawAngle)
          : SECOND_ARM_DEFAULT_DEG,
    };
  }

  const presetId =
    snapshot.presetId && PRESET_ID_SET.has(snapshot.presetId) ? snapshot.presetId : null;
  const scaleId =
    snapshot.scaleId && SCALE_ID_SET.has(snapshot.scaleId) ? snapshot.scaleId : "lydian";
  const physicsMode =
    snapshot.physicsMode && PHYSICS_MODE_SET.has(snapshot.physicsMode)
      ? snapshot.physicsMode
      : "gravity";
  const speed = SPEED_DETENT_SET.has(snapshot.speed) ? snapshot.speed : 1;

  return {
    ok: true,
    decoded: {
      v: 1,
      presetId,
      physicsMode,
      scaleId,
      theme: "midnight",
      title: null,
      paused: false, // D-V11-7: Always export unpaused regardless of live playback pause state
      reversed: Boolean(snapshot.reversed),
      speed,
      simTime: Number.isFinite(snapshot.simTime) ? snapshot.simTime : 0,
      worldExtent:
        Number.isFinite(snapshot.worldExtent) && snapshot.worldExtent > 0
          ? snapshot.worldExtent
          : WORLD_EXTENT,
      eps: Number.isFinite(snapshot.eps) ? snapshot.eps : DEFAULT_EPS,
      G: Number.isFinite(snapshot.G) ? snapshot.G : DEFAULT_G,
      bodies: cleanBodies,
      secondArm,
      dedication: "",
    },
  };
}

/**
 * Deterministically simulate & render 16.0 s of a cloned sky snapshot to 44.1 kHz
 * 16-bit stereo RIFF PCM WAV. Never mutates the live engine or reads wall-clock/RNG.
 *
 * @param {object} snapshot
 * @param {object} [opts]
 * @returns {Promise<{
 *   ok: boolean,
 *   bytes?: Uint8Array,
 *   stats?: {
 *     frames: number,
 *     sampleRate: number,
 *     durationSec: number,
 *     peak: number,
 *     nonFiniteCount: number,
 *     eventCount: number,
 *     eventsByArm: { A: number, B: number },
 *     silent: boolean,
 *   },
 *   events?: Array<object>,
 *   reason?: string,
 * }>}
 */
export async function exportSkyWav(snapshot, opts = {}) {
  const safeOpts = opts && typeof opts === "object" ? opts : {};
  const validOpts = validateExportOptions(safeOpts);
  if (!validOpts.ok) return validOpts;

  const normalized = normalizeSnapshotForClone(snapshot);
  if (!normalized.ok) return normalized;

  const { durationSec, sampleRate, tailSec, fadeInSec } = validOpts;
  const yieldFn = typeof safeOpts.yieldFn === "function" ? safeOpts.yieldFn : defaultYield;
  const onProgress = typeof safeOpts.onProgress === "function" ? safeOpts.onProgress : null;
  const blockChunk =
    Number.isFinite(safeOpts.blockChunk) && safeOpts.blockChunk >= 1
      ? Math.min(8, Math.floor(safeOpts.blockChunk))
      : 8;

  if (onProgress) onProgress(0.05);
  // RT11-A2: First yield BEFORE simulation/synthesis begins.
  await yieldFn();

  const clone = createEngine({
    presetId: normalized.decoded.presetId || "winter_solstice",
    scaleId: normalized.decoded.scaleId,
  });
  const applied = clone.applyBlueprint(normalized.decoded);
  if (!applied.ok) {
    return { ok: false, reason: applied.reason || "invalid_snapshot" };
  }

  const cloneSnap = clone.getSnapshot();
  const nonStars = cloneSnap.bodies.filter((b) => !b.isStar);
  const anySolo = nonStars.some((b) => b.solo === true);
  const audibleWorlds = nonStars.filter((b) => !b.muted && (!anySolo || b.solo === true));
  const audibleWorldCount = audibleWorlds.length;

  let speedSum = 0;
  for (let i = 0; i < audibleWorlds.length; i += 1) {
    speedSum += Math.hypot(audibleWorlds[i].vx, audibleWorlds[i].vy);
  }
  const meanSpeedNorm =
    audibleWorldCount > 0 ? Math.min(1, speedSum / (audibleWorldCount * 1.6)) : 0;
  const computedDroneLevel =
    audibleWorldCount > 0
      ? Math.min(0.12, 0.04 + 0.004 * Math.min(audibleWorldCount, 10) + 0.04 * meanSpeedNorm)
      : 0;

  const totalSteps = Math.max(1, Math.round(durationSec / SIM_STEP_DT));
  const worldExtent = Math.max(0.1, cloneSnap.worldExtent || WORLD_EXTENT);
  const recordedEvents = [];
  const eventsByArm = { A: 0, B: 0 };

  for (let stepIdx = 0; stepIdx < totalSteps; stepIdx += 1) {
    const tStepBase = stepIdx * SIM_STEP_DT;
    const stepDt = Math.min(SIM_STEP_DT, Math.max(1e-6, durationSec - tStepBase));
    // R-4: Deterministic simulated wall-clock timestamps preserve 200 ms anti-chatter cooldown parity.
    const simWallMs = 1000 + stepIdx * (1000 / 60);

    const stepRes = clone.step(stepDt, simWallMs);
    const list = stepRes && Array.isArray(stepRes.meridianEvents) ? stepRes.meridianEvents : [];

    for (let i = 0; i < list.length; i += 1) {
      const ev = list[i];
      if (!ev || ev.mutedOrDimmed) continue;
      if (Math.hypot(ev.worldX, ev.worldY) > worldExtent) continue;

      const offsetSec = Number.isFinite(ev.subFrameOffsetSec)
        ? Math.max(0, Math.min(stepDt, ev.subFrameOffsetSec))
        : 0;
      const timeSec = tStepBase + offsetSec;
      if (timeSec < 0 || timeSec >= durationSec) continue;

      const isArmB = ev.arm === "secondary" || ev.armId === "B";
      const armId = isArmB ? "B" : "A";
      const arm = isArmB ? "secondary" : "primary";
      const rawIntensity = Number.isFinite(ev.intensity) ? ev.intensity : 0.8;
      // D-V11-8 / RT-M5: Apply -2 dB Arm B attenuation strictly once.
      const intensity = isArmB ? rawIntensity * ARM_B_GAIN : rawIntensity;
      const pan = Math.max(-1, Math.min(1, ev.worldX / worldExtent));

      eventsByArm[armId] += 1;
      recordedEvents.push({
        timeSec,
        bodyId: ev.bodyId,
        armId,
        arm,
        direction: ev.direction === -1 ? -1 : 1,
        freqHz: ev.freqHz,
        voice: ev.voice,
        pan,
        intensity,
      });
    }

    if ((stepIdx + 1) % SIM_YIELD_INTERVAL_STEPS === 0 && stepIdx + 1 < totalSteps) {
      if (onProgress) onProgress(0.05 + 0.18 * ((stepIdx + 1) / totalSteps));
      await yieldFn();
    }
  }

  // D-V11-7 / TC-11.4.5: True silence gate when empty, all muted, or 0 audible crossings occur.
  const isSilent = recordedEvents.length === 0 || audibleWorldCount === 0;
  const droneLevel = isSilent ? 0 : computedDroneLevel;

  if (onProgress) onProgress(0.25);
  await yieldFn();

  const pcm = await renderOfflinePcmAsync(
    {
      durationSec,
      sampleRate,
      events: recordedEvents,
      droneLevel,
      fadeInSec,
      fadeOutSec: tailSec,
    },
    {
      yieldFn,
      blockChunk,
      onProgress: onProgress ? (p) => onProgress(0.25 + 0.65 * p) : null,
    },
  );

  const frames = pcm.left.length;
  let peak = 0;
  let nonFiniteCount = 0;
  for (let i = 0; i < frames; i += 1) {
    const l = pcm.left[i];
    const r = pcm.right[i];
    if (!Number.isFinite(l)) nonFiniteCount += 1;
    else if (Math.abs(l) > peak) peak = Math.abs(l);
    if (!Number.isFinite(r)) nonFiniteCount += 1;
    else if (Math.abs(r) > peak) peak = Math.abs(r);
  }

  if (onProgress) onProgress(0.94);
  await yieldFn();

  const bytes = encodeWav16(pcm.left, pcm.right, sampleRate);
  if (onProgress) onProgress(1.0);

  return {
    ok: true,
    bytes,
    stats: {
      frames,
      sampleRate,
      durationSec,
      peak,
      nonFiniteCount,
      eventCount: recordedEvents.length,
      eventsByArm,
      silent: isSilent,
    },
    events: recordedEvents,
  };
}
