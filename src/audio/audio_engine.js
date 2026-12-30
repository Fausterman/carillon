/**
 * CARILLON v1.0 — Web Audio Synthesizer Engine
 * Matches TECH_PLAN_CARILLON.md §2.5 verbatim:
 * - Lazy AudioContext construction strictly inside unlockFromGesture() (RT-A7)
 * - Synchronous ctx.resume(), statechange + visibilitychange lifecycle, audioSession guarded
 * - ConvolverNode sets normalize = true BEFORE buffer = irBuffer at ctx.sampleRate (RT-A2)
 * - Master chain: voiceBus -> (dry 0.72 + wet 0.28 -> Convolver) -> mixBus (+ droneBus)
 *   -> masterGain -> DynamicsCompressorNode -> WaveShaperNode (oversample='4x', |c|<=0.98) -> destination (RT-A5)
 * - 16-voice cap with click-free 10ms fade stealing (oldest-released then quietest,
 *   feature-detected cancelAndHoldAtTime + fallback) and onended disconnect cleanup (RT-A4)
 * - Separate sympathetic orbital drone bus outside the 16-voice cap (D-7)
 * - Zero post-init .value = zipper writes on AudioParams (RT-A9)
 * - Zero Web Audio delay feedback loops anywhere in src/audio (RT-A1)
 *
 * Named exports only.
 */

import { ARM_B_GAIN } from "../engine/constants.js";
import { SCALE_ID_SET } from "./dsp/scales.js";
import {
  SYNTH_VOICE_ID_SET,
  STARDUST_GAIN,
  ENVELOPE_FLOOR,
  buildEnvelopeSchedule,
  getVoiceStopTime,
  synthesizeVoiceBuffer,
} from "./dsp/voices.js";
import { generateReverbIR, DEFAULT_RT60_SEC } from "./dsp/reverb_ir.js";
import { LIMITER_CEILING, createSoftClipCurve } from "./dsp/limiter.js";
import { renderOfflineWav as renderOfflineWavDsp } from "./dsp/offline_wav.js";

export { ARM_B_GAIN, STARDUST_GAIN };
export const MAX_ACTIVE_VOICES = 16;
export const MAX_CHIMES_PER_FRAME = 4;
export const STEAL_FADE_SEC = 0.010;
export const STEAL_STOP_PAD_SEC = 0.020;

function setParamImmediate(param, value, time) {
  if (!param) return;
  if (typeof param.setValueAtTime === "function") {
    param.setValueAtTime(value, time);
  }
}

function estimateVoiceGainAt(voice, now) {
  const { startTime, attackEndTime, decayEndTime, peakGain } = voice;
  if (now <= startTime) return ENVELOPE_FLOOR;
  if (now <= attackEndTime) {
    const span = Math.max(1e-6, attackEndTime - startTime);
    const u = (now - startTime) / span;
    return Math.max(ENVELOPE_FLOOR, peakGain * u);
  }
  if (now <= decayEndTime) {
    const span = Math.max(1e-6, decayEndTime - attackEndTime);
    const u = (now - attackEndTime) / span;
    const startVal = Math.max(ENVELOPE_FLOOR, peakGain);
    return Math.max(ENVELOPE_FLOOR, startVal * Math.pow(ENVELOPE_FLOOR / startVal, u));
  }
  return ENVELOPE_FLOOR;
}

function pickVictimVoice(activeVoices, now) {
  let bestReleased = null;
  let bestQuietest = null;
  let minGain = Infinity;

  for (const voice of activeVoices) {
    if (now >= voice.attackEndTime) {
      if (!bestReleased || voice.startTime < bestReleased.startTime) {
        bestReleased = voice;
      }
    }
    const est = estimateVoiceGainAt(voice, now);
    if (
      est < minGain ||
      (est === minGain && bestQuietest && voice.startTime < bestQuietest.startTime)
    ) {
      minGain = est;
      bestQuietest = voice;
    }
  }
  return bestReleased || bestQuietest;
}

/**
 * Create the Web Audio synthesizer engine instance.
 * @param {Object} [options]
 * @param {Function} [options.AudioContextClass]
 * @param {number} [options.initialVolume=0.8]
 * @param {string} [options.initialScale="lydian"]
 * @param {Function} [options.onStateChange]
 */
export function createAudioEngine(options = {}) {
  const hasExplicitFactory = Object.prototype.hasOwnProperty.call(options, "AudioContextClass");
  const CtxClass = hasExplicitFactory
    ? options.AudioContextClass || null
    : typeof globalThis !== "undefined"
      ? globalThis.AudioContext || globalThis.webkitAudioContext || null
      : null;

  let state = CtxClass ? "locked" : "unavailable";
  let volume = Number.isFinite(options.initialVolume)
    ? Math.max(0, Math.min(1, options.initialVolume))
    : 0.8;
  let scaleId = SCALE_ID_SET.has(options.initialScale) ? options.initialScale : "lydian";
  const onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : null;

  let ctx = null;
  let voiceBus = null;
  let dryGain = null;
  let wetGain = null;
  let convolver = null;
  let droneBus = null;
  let mixBus = null;
  let masterGain = null;
  let compressor = null;
  let limiterNode = null;

  let droneOsc1 = null;
  let droneOsc2 = null;
  let droneOsc2Gain = null;
  let droneFilter = null;

  let userMuted = false;
  let isHidden = false;
  let unlockRequested = false;
  let disposed = false;

  let frameChimeCount = 0;
  let lastBudgetAudioTime = -1;
  let lastDroneUpdateTime = -1;
  let lastDronePaused = true;

  const activeVoices = new Set();
  const releasingVoices = new Set();
  const audioBufferCache = new Map();
  const lastBodyChimeTime = new Map();

  function emitState(nextState) {
    if (state !== nextState) {
      state = nextState;
      if (onStateChange) {
        try {
          onStateChange(nextState);
        } catch {
          // Listener isolation
        }
      }
    }
  }

  function getOrCreateAudioBuffer(voice, freqHz) {
    const fs = ctx.sampleRate;
    const roundedCents = Math.round(Math.max(20, freqHz) * 100);
    const key = `${fs}|${voice}|${roundedCents}`;
    if (audioBufferCache.has(key)) {
      const existing = audioBufferCache.get(key);
      audioBufferCache.delete(key);
      audioBufferCache.set(key, existing);
      return existing;
    }

    const pcm = synthesizeVoiceBuffer(voice, freqHz, fs);
    const audioBuf = ctx.createBuffer(1, pcm.length, fs);
    if (typeof audioBuf.copyToChannel === "function") {
      audioBuf.copyToChannel(pcm, 0, 0);
    } else if (typeof audioBuf.getChannelData === "function") {
      audioBuf.getChannelData(0).set(pcm);
    }

    if (audioBufferCache.size >= 64) {
      const oldest = audioBufferCache.keys().next().value;
      if (oldest !== undefined) audioBufferCache.delete(oldest);
    }
    audioBufferCache.set(key, audioBuf);
    return audioBuf;
  }

  function handleContextStateChange() {
    if (!ctx || disposed) return;
    const cState = ctx.state;
    if (cState === "interrupted") {
      if (!userMuted) {
        const now = ctx.currentTime || 0;
        if (masterGain) {
          masterGain.gain.cancelScheduledValues(now);
          masterGain.gain.setTargetAtTime(0, now, 0.015);
        }
        emitState("locked");
      }
      return;
    }
    if (cState === "suspended" && !isHidden && !userMuted && unlockRequested) {
      // Unexpected suspension (e.g. Safari audio interruption recovery needed)
      if (state === "running") {
        const now = ctx.currentTime || 0;
        if (masterGain) {
          masterGain.gain.cancelScheduledValues(now);
          masterGain.gain.setTargetAtTime(0, now, 0.015);
        }
        emitState("locked");
      }
      return;
    }
    if (cState === "running" && !userMuted && state === "locked" && unlockRequested) {
      emitState("running");
    }
  }

  function handleVisibilityChange() {
    if (typeof document === "undefined" || disposed) return;
    if (document.visibilityState === "hidden") {
      suspendOnHide();
    } else if (document.visibilityState === "visible") {
      resumeOnShow();
    }
  }

  function initGraph(audioCtx) {
    const t0 = audioCtx.currentTime || 0;

    voiceBus = audioCtx.createGain();
    setParamImmediate(voiceBus.gain, 1.0, t0);

    dryGain = audioCtx.createGain();
    setParamImmediate(dryGain.gain, 0.72, t0);

    wetGain = audioCtx.createGain();
    setParamImmediate(wetGain.gain, 0.28, t0);

    convolver = audioCtx.createConvolver();
    const ir = generateReverbIR(audioCtx.sampleRate, DEFAULT_RT60_SEC);
    const irBuf = audioCtx.createBuffer(2, ir.left.length, audioCtx.sampleRate);
    if (typeof irBuf.copyToChannel === "function") {
      irBuf.copyToChannel(ir.left, 0, 0);
      irBuf.copyToChannel(ir.right, 1, 0);
    } else if (typeof irBuf.getChannelData === "function") {
      irBuf.getChannelData(0).set(ir.left);
      irBuf.getChannelData(1).set(ir.right);
    }
    // RT-A2: normalize MUST be assigned BEFORE buffer
    convolver.normalize = true;
    convolver.buffer = irBuf;

    droneBus = audioCtx.createGain();
    setParamImmediate(droneBus.gain, 0, t0);

    mixBus = audioCtx.createGain();
    setParamImmediate(mixBus.gain, 1.0, t0);

    masterGain = audioCtx.createGain();
    setParamImmediate(masterGain.gain, 0, t0);

    compressor = audioCtx.createDynamicsCompressor();
    setParamImmediate(compressor.threshold, -14, t0);
    setParamImmediate(compressor.knee, 12, t0);
    setParamImmediate(compressor.ratio, 4, t0);
    setParamImmediate(compressor.attack, 0.005, t0);
    setParamImmediate(compressor.release, 0.15, t0);

    limiterNode = audioCtx.createWaveShaper();
    limiterNode.curve = createSoftClipCurve(4096, LIMITER_CEILING);
    limiterNode.oversample = "4x";

    // Exact master signal flow per TECH_PLAN §2.5 & RT-A5
    voiceBus.connect(dryGain);
    dryGain.connect(mixBus);

    voiceBus.connect(wetGain);
    wetGain.connect(convolver);
    convolver.connect(mixBus);

    droneBus.connect(mixBus);
    mixBus.connect(masterGain);
    masterGain.connect(compressor);
    compressor.connect(limiterNode);
    limiterNode.connect(audioCtx.destination);

    // Separate continuous sympathetic drone oscillators (outside 16-voice cap, D-7)
    if (typeof audioCtx.createOscillator === "function") {
      droneOsc1 = audioCtx.createOscillator();
      droneOsc1.type = "sine";
      setParamImmediate(droneOsc1.frequency, 130.81278265, t0); // C3

      droneOsc2 = audioCtx.createOscillator();
      droneOsc2.type = "triangle";
      setParamImmediate(droneOsc2.frequency, 196.0, t0); // G3

      droneOsc2Gain = audioCtx.createGain();
      setParamImmediate(droneOsc2Gain.gain, 0.35, t0);

      if (typeof audioCtx.createBiquadFilter === "function") {
        droneFilter = audioCtx.createBiquadFilter();
        droneFilter.type = "lowpass";
        setParamImmediate(droneFilter.frequency, 420, t0);
        droneOsc1.connect(droneFilter);
        droneOsc2.connect(droneOsc2Gain);
        droneOsc2Gain.connect(droneFilter);
        droneFilter.connect(droneBus);
      } else {
        droneOsc1.connect(droneBus);
        droneOsc2.connect(droneOsc2Gain);
        droneOsc2Gain.connect(droneBus);
      }

      droneOsc1.start(t0);
      droneOsc2.start(t0);
    }

    if (typeof audioCtx.addEventListener === "function") {
      audioCtx.addEventListener("statechange", handleContextStateChange);
    } else if ("onstatechange" in audioCtx) {
      audioCtx.onstatechange = handleContextStateChange;
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
  }

  function stealVoice(victim, now) {
    activeVoices.delete(victim);
    releasingVoices.add(victim);

    const fadeStart = Math.max(now, victim.startTime);
    const currentEst = estimateVoiceGainAt(victim, fadeStart);
    const param = victim.gainNode.gain;

    if (typeof param.cancelAndHoldAtTime === "function") {
      param.cancelAndHoldAtTime(fadeStart);
    } else {
      param.cancelScheduledValues(fadeStart);
      setParamImmediate(param, currentEst, fadeStart);
    }

    param.exponentialRampToValueAtTime(ENVELOPE_FLOOR, fadeStart + STEAL_FADE_SEC);
    try {
      victim.source.stop(fadeStart + STEAL_STOP_PAD_SEC);
    } catch {
      // Source may already be stopped in edge cases
    }
  }

  function playOneVoice(voiceId, freqHz, pan, intensity, subFrameOffsetSec) {
    if (!ctx || disposed || state !== "running") return false;
    if (!Number.isFinite(freqHz) || freqHz <= 0) return false;

    const safeVoice = SYNTH_VOICE_ID_SET.has(voiceId) ? voiceId : "celesta";
    const safePan = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    const baseIntensity = Number.isFinite(intensity) ? Math.max(0.1, Math.min(1.0, intensity)) : 0.8;
    // D-V12-7 / M-V12-11: Apply -4 dB attenuation strictly once for stardust plucks.
    const safeIntensity = safeVoice === "stardust" ? baseIntensity * STARDUST_GAIN : baseIntensity;
    const safeOffset = Number.isFinite(subFrameOffsetSec)
      ? Math.max(0, Math.min(0.04, subFrameOffsetSec))
      : 0;

    const now = ctx.currentTime || 0;
    const t0 = now + safeOffset;

    if (activeVoices.size >= MAX_ACTIVE_VOICES) {
      const victim = pickVictimVoice(activeVoices, now);
      if (victim) {
        stealVoice(victim, now);
      }
    }

    const audioBuf = getOrCreateAudioBuffer(safeVoice, freqHz);
    const source = ctx.createBufferSource();
    source.buffer = audioBuf;

    const voiceGain = ctx.createGain();
    const bufferDur = audioBuf.duration || audioBuf.length / ctx.sampleRate || 2.0;
    const schedule = buildEnvelopeSchedule(safeVoice, t0, safeIntensity, bufferDur);
    for (let i = 0; i < schedule.length; i += 1) {
      const step = schedule[i];
      voiceGain.gain[step.type](step.value, step.time);
    }

    let panner = null;
    if (typeof ctx.createStereoPanner === "function") {
      panner = ctx.createStereoPanner();
      setParamImmediate(panner.pan, safePan, t0);
      source.connect(voiceGain);
      voiceGain.connect(panner);
      panner.connect(voiceBus);
    } else {
      source.connect(voiceGain);
      voiceGain.connect(voiceBus);
    }

    const entry = {
      source,
      gainNode: voiceGain,
      panner,
      startTime: t0,
      attackEndTime: schedule[1].time,
      decayEndTime: schedule[2].time,
      peakGain: schedule[1].value,
    };

    activeVoices.add(entry);

    source.onended = () => {
      activeVoices.delete(entry);
      releasingVoices.delete(entry);
      try {
        source.disconnect();
      } catch {
        // Ignore already disconnected
      }
      try {
        voiceGain.disconnect();
      } catch {
        // Ignore
      }
      if (panner) {
        try {
          panner.disconnect();
        } catch {
          // Ignore
        }
      }
    };

    const stopTime = getVoiceStopTime(safeVoice, t0, bufferDur);
    source.start(t0);
    source.stop(stopTime);
    return true;
  }

  function unlockFromGesture() {
    if (disposed || !CtxClass || state === "unavailable") {
      return "unavailable";
    }

    if (typeof navigator !== "undefined" && navigator.audioSession) {
      try {
        navigator.audioSession.type = "playback";
      } catch {
        // Ignore unsupported audioSession assignment
      }
    }

    if (!ctx) {
      try {
        ctx = new CtxClass();
        initGraph(ctx);
      } catch {
        ctx = null;
        emitState("unavailable");
        return "unavailable";
      }
    }

    unlockRequested = true;
    // RT-A7: resume() MUST be invoked synchronously inside the gesture handler
    try {
      const p = ctx.resume();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (!disposed && ctx && ctx.state === "running" && !userMuted) {
            emitState("running");
          }
        }).catch(() => {
          if (!disposed && !userMuted && ctx && ctx.state !== "running") {
            const failNow = ctx.currentTime || 0;
            if (masterGain) {
              masterGain.gain.cancelScheduledValues(failNow);
              masterGain.gain.setTargetAtTime(0, failNow, 0.015);
            }
            emitState("locked");
          }
        });
      }
    } catch {
      // Ignore sync resume errors in constrained contexts
    }

    // RT-A7 / C1-SF-01: user_muted must never be unmuted by canvas taps
    if (userMuted || state === "user_muted") {
      return "user_muted";
    }

    const now = ctx.currentTime || 0;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(0, now);
    masterGain.gain.linearRampToValueAtTime(volume, now + 0.12);

    emitState("running");
    return state;
  }

  function setMuted(muted) {
    if (disposed || state === "unavailable") return "unavailable";

    if (muted) {
      userMuted = true;
      if (ctx && masterGain) {
        const now = ctx.currentTime || 0;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(0, now, 0.015);
        if (droneBus) {
          droneBus.gain.setTargetAtTime(0, now, 0.015);
        }
      }
      emitState("user_muted");
      return state;
    }

    userMuted = false;
    if (!ctx || state === "locked") {
      return unlockFromGesture();
    }

    try {
      const p = ctx.resume();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      // Ignore
    }
    const now = ctx.currentTime || 0;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(volume, now, 0.015);
    emitState("running");
    return state;
  }

  function setVolume(vol01) {
    const safeVol = Number.isFinite(vol01) ? Math.max(0, Math.min(1, vol01)) : volume;
    volume = safeVol;
    if (ctx && masterGain && state === "running" && !userMuted) {
      const now = ctx.currentTime || 0;
      masterGain.gain.setTargetAtTime(volume, now, 0.03);
    }
  }

  function setScale(nextScaleId) {
    if (SCALE_ID_SET.has(nextScaleId)) {
      scaleId = nextScaleId;
    }
  }

  function resetFrameBudget() {
    frameChimeCount = 0;
    if (ctx) {
      lastBudgetAudioTime = ctx.currentTime || 0;
    }
  }

  function triggerChime(event) {
    if (!event || state !== "running" || !ctx || disposed) return false;

    const now = ctx.currentTime || 0;
    // Allow automatic budget roll-over when audio clock advances >= 12ms across frames
    if (lastBudgetAudioTime < 0 || now - lastBudgetAudioTime >= 0.012) {
      frameChimeCount = 0;
      lastBudgetAudioTime = now;
    }

    if (frameChimeCount >= MAX_CHIMES_PER_FRAME) {
      return false;
    }

    const bodyKey = typeof event.bodyId === "string" ? event.bodyId : "";
    const isArmB = event.arm === "secondary" || event.armId === "B";
    if (bodyKey) {
      // RT11-A1: Key 5 ms chime dedup on (bodyId, arm) so fast Arm A -> Arm B crossings both sound.
      const dedupKey = `${bodyKey}|${isArmB ? "B" : "A"}`;
      const prevTime = lastBodyChimeTime.get(dedupKey);
      if (prevTime !== undefined && Math.abs(now - prevTime) < 0.005) {
        return false;
      }
      if (lastBodyChimeTime.size > 128) {
        for (const [k, ts] of lastBodyChimeTime) {
          if (now - ts > 10) lastBodyChimeTime.delete(k);
        }
      }
      lastBodyChimeTime.set(dedupKey, now);
    }

    // D-V11-8 / RT-M5: Apply -2 dB Arm B attenuation strictly once on live MeridianEvents.
    const rawIntensity = Number.isFinite(event.intensity) ? event.intensity : 0.8;
    const effectiveIntensity = isArmB ? rawIntensity * ARM_B_GAIN : rawIntensity;

    const played = playOneVoice(
      event.voice,
      event.freqHz,
      event.pan,
      effectiveIntensity,
      event.subFrameOffsetSec
    );
    if (played) {
      frameChimeCount += 1;
    }
    return played;
  }

  function previewVoice(voice, freqHz, pan = 0) {
    if (state !== "running" || !ctx || disposed) return false;
    return playOneVoice(voice, freqHz, pan, 0.72, 0);
  }

  function triggerShootingStarPluck(event) {
    if (!event || state !== "running" || !ctx || disposed || event.mutedOrDimmed) {
      return false;
    }
    const pan = Number.isFinite(event.pan)
      ? event.pan
      : Number.isFinite(event.screenXNorm)
        ? event.screenXNorm
        : 0;
    return playOneVoice("stardust", event.freqHz, pan, event.intensity, event.subFrameOffsetSec);
  }

  function updateDrone(params = {}) {
    if (!ctx || !droneBus || disposed) return;
    const now = ctx.currentTime || 0;
    const paused = Boolean(params.paused);
    const activeCount = Number.isFinite(params.activeCount) ? Math.max(0, params.activeCount) : 0;
    const meanSpeedNorm = Number.isFinite(params.meanSpeedNorm)
      ? Math.max(0, Math.min(1, params.meanSpeedNorm))
      : 0;
    const baseFreqHz =
      Number.isFinite(params.baseFreqHz) && params.baseFreqHz >= 40 && params.baseFreqHz <= 500
        ? params.baseFreqHz
        : 130.81278265;

    const pauseChanged = paused !== lastDronePaused;
    if (!pauseChanged && lastDroneUpdateTime >= 0 && now - lastDroneUpdateTime < 0.05) {
      // Throttled <= 20 Hz (RT-A9)
      return;
    }
    lastDroneUpdateTime = now;
    lastDronePaused = paused;

    const targetGain =
      state === "running" && !userMuted && !paused && activeCount > 0
        ? Math.min(0.12, 0.04 + 0.004 * Math.min(activeCount, 10) + 0.04 * meanSpeedNorm)
        : 0;

    droneBus.gain.setTargetAtTime(targetGain, now, 0.08);
    if (droneOsc1 && droneOsc2) {
      droneOsc1.frequency.setTargetAtTime(baseFreqHz, now, 0.08);
      droneOsc2.frequency.setTargetAtTime(baseFreqHz * 1.5, now, 0.08);
    }
  }

  function suspendOnHide() {
    isHidden = true;
    if (!ctx || disposed) return;
    const now = ctx.currentTime || 0;
    if (masterGain) masterGain.gain.setTargetAtTime(0, now, 0.015);
    if (droneBus) droneBus.gain.setTargetAtTime(0, now, 0.015);
    if (typeof ctx.suspend === "function") {
      try {
        const p = ctx.suspend();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch {
        // Ignore
      }
    }
  }

  function resumeOnShow() {
    isHidden = false;
    if (!ctx || disposed || state === "unavailable") return;
    if (userMuted || state === "user_muted") return;
    if (state === "locked") return;

    if (typeof ctx.resume === "function") {
      try {
        const p = ctx.resume();
        if (p && typeof p.then === "function") {
          p.then(() => {
            if (!disposed && ctx && ctx.state === "running" && !userMuted) {
              const now = ctx.currentTime || 0;
              masterGain.gain.setTargetAtTime(volume, now, 0.03);
              emitState("running");
            } else if (!disposed && ctx && ctx.state !== "running" && !userMuted) {
              emitState("locked");
            }
          }).catch(() => {
            if (!disposed && !userMuted) emitState("locked");
          });
        }
      } catch {
        emitState("locked");
      }
    }

    if (ctx.state === "running") {
      const now = ctx.currentTime || 0;
      masterGain.gain.setTargetAtTime(volume, now, 0.03);
    }
  }

  function renderOfflineWav(events, opts) {
    return renderOfflineWavDsp(events, opts);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const v of activeVoices) {
      try { v.source.stop(0); } catch {}
      try { v.source.disconnect(); } catch {}
      try { v.gainNode.disconnect(); } catch {}
      if (v.panner) {
        try { v.panner.disconnect(); } catch {}
      }
    }
    for (const v of releasingVoices) {
      try { v.source.stop(0); } catch {}
      try { v.source.disconnect(); } catch {}
      try { v.gainNode.disconnect(); } catch {}
      if (v.panner) {
        try { v.panner.disconnect(); } catch {}
      }
    }
    activeVoices.clear();
    releasingVoices.clear();
    audioBufferCache.clear();
    lastBodyChimeTime.clear();

    if (droneOsc1) {
      try { droneOsc1.stop(0); } catch {}
      try { droneOsc1.disconnect(); } catch {}
    }
    if (droneOsc2) {
      try { droneOsc2.stop(0); } catch {}
      try { droneOsc2.disconnect(); } catch {}
    }
    if (droneOsc2Gain) {
      try { droneOsc2Gain.disconnect(); } catch {}
    }
    if (droneFilter) {
      try { droneFilter.disconnect(); } catch {}
    }
    if (voiceBus) try { voiceBus.disconnect(); } catch {}
    if (dryGain) try { dryGain.disconnect(); } catch {}
    if (wetGain) try { wetGain.disconnect(); } catch {}
    if (convolver) try { convolver.disconnect(); } catch {}
    if (droneBus) try { droneBus.disconnect(); } catch {}
    if (mixBus) try { mixBus.disconnect(); } catch {}
    if (masterGain) try { masterGain.disconnect(); } catch {}
    if (compressor) try { compressor.disconnect(); } catch {}
    if (limiterNode) try { limiterNode.disconnect(); } catch {}

    if (ctx) {
      if (typeof ctx.removeEventListener === "function") {
        ctx.removeEventListener("statechange", handleContextStateChange);
      } else if ("onstatechange" in ctx) {
        ctx.onstatechange = null;
      }
      if (typeof ctx.close === "function") {
        try {
          const p = ctx.close();
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch {
          // Ignore
        }
      }
    }
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
  }

  return {
    getState: () => state,
    getSampleRate: () => (ctx ? ctx.sampleRate : null),
    getActiveVoiceCount: () => activeVoices.size,
    getTotalConnectedVoiceCount: () => activeVoices.size + releasingVoices.size,
    getScale: () => scaleId,
    unlockFromGesture,
    setMuted,
    setVolume,
    setScale,
    triggerChime,
    triggerShootingStarPluck,
    playShootingStarPluck: triggerShootingStarPluck,
    previewVoice,
    updateDrone,
    suspendOnHide,
    resumeOnShow,
    resetFrameBudget,
    renderOfflineWav,
    dispose,
  };
}
