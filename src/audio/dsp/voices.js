/**
 * CARILLON v1.0 — Pure-JS Physical Voice Synthesis Kernels & Envelopes
 * Implements all 4 timbres: celesta, harp (Karplus-Strong), brass_bell (Nyquist-culled
 * inharmonic partials per RT-A11), and glass_bowl, plus RT-A3 compliant envelope schedules.
 * Zero browser globals or Web Audio nodes. Named exports only.
 */

import { synthesizeKarplusStrong } from "./karplus_strong.js";

// Planet voices stay strictly 4 items (2-bit v2 blueprint packing invariant, T-1).
export const VOICE_IDS = Object.freeze([
  "celesta",
  "harp",
  "brass_bell",
  "glass_bowl",
]);

export const VOICE_ID_SET = new Set(VOICE_IDS);
export const AUDIO_ONLY_VOICE_IDS = Object.freeze(["stardust"]);
export const SYNTH_VOICE_IDS = Object.freeze([...VOICE_IDS, ...AUDIO_ONLY_VOICE_IDS]);
export const SYNTH_VOICE_ID_SET = new Set(SYNTH_VOICE_IDS);
export const MIN_ATTACK_SEC = 0.004;
export const NYQUIST_SAFE_RATIO = 0.45;
export const ENVELOPE_FLOOR = 1e-4;
export const STARDUST_GAIN = Math.pow(10, -4 / 20); // -4 dB relative to meridian chimes (D-V12-7)

// Antique horological bell inharmonic partial ratios (RT-A11)
export const BRASS_BELL_PARTIALS = Object.freeze([1.0, 2.0, 2.756, 4.07, 5.404, 6.7]);

const BRASS_BELL_MODES = Object.freeze([
  Object.freeze({ ratio: 1.0, amp: 0.48, decaySec: 2.1 }),
  Object.freeze({ ratio: 2.0, amp: 0.34, decaySec: 1.5 }),
  Object.freeze({ ratio: 2.756, amp: 0.22, decaySec: 1.1 }),
  Object.freeze({ ratio: 4.07, amp: 0.14, decaySec: 0.7 }),
  Object.freeze({ ratio: 5.404, amp: 0.08, decaySec: 0.4 }),
  Object.freeze({ ratio: 6.7, amp: 0.05, decaySec: 0.22 }),
]);

const STARDUST_MODES = Object.freeze([
  Object.freeze({ ratio: 1.0, amp: 0.62, decaySec: 1.05 }),
  Object.freeze({ ratio: 2.0, amp: 0.28, decaySec: 0.68 }),
  Object.freeze({ ratio: 3.0, amp: 0.14, decaySec: 0.42 }),
]);

const VOICE_ENVELOPE_CONFIGS = Object.freeze({
  celesta: Object.freeze({ attackSec: 0.005, defaultDecaySec: 1.45, bufferDurSec: 1.75 }),
  harp: Object.freeze({ attackSec: 0.0045, defaultDecaySec: 1.85, bufferDurSec: 2.1 }),
  brass_bell: Object.freeze({ attackSec: 0.006, defaultDecaySec: 2.35, bufferDurSec: 2.6 }),
  glass_bowl: Object.freeze({ attackSec: 0.018, defaultDecaySec: 2.30, bufferDurSec: 2.6 }),
  stardust: Object.freeze({ attackSec: 0.007, defaultDecaySec: 1.15, bufferDurSec: 1.45 }),
});

const VOICE_BUFFER_CACHE = new Map();
const MAX_VOICE_CACHE_ENTRIES = 96;

/**
 * Clear voice buffer cache (for tests).
 */
export function clearVoiceBufferCache() {
  VOICE_BUFFER_CACHE.clear();
}

/**
 * Return envelope defaults for a voice id.
 * @param {string} voiceId
 */
export function getVoiceEnvelopeConfig(voiceId) {
  const safeId = SYNTH_VOICE_ID_SET.has(voiceId) ? voiceId : "celesta";
  return VOICE_ENVELOPE_CONFIGS[safeId];
}

function filterPartialsBelowNyquist(modes, freqHz, sampleRate) {
  const safeFreq = Math.max(20, Number.isFinite(freqHz) ? freqHz : 440);
  const safeFs = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 44100;
  const nyquistLimit = NYQUIST_SAFE_RATIO * safeFs;
  const active = [];
  for (let i = 0; i < modes.length; i += 1) {
    const mode = modes[i];
    const partialHz = safeFreq * mode.ratio;
    if (partialHz < nyquistLimit) {
      active.push({
        ratio: mode.ratio,
        freqHz: partialHz,
        amp: mode.amp,
        decaySec: mode.decaySec,
      });
    }
  }
  return active;
}

/**
 * Return Brass Bell partials strictly below 0.45 * sampleRate (RT-A11 aliasing guard).
 * @param {number} freqHz
 * @param {number} sampleRate
 * @returns {Array<{ ratio: number, freqHz: number, amp: number, decaySec: number }>}
 */
export function getActiveBrassBellPartials(freqHz, sampleRate) {
  return filterPartialsBelowNyquist(BRASS_BELL_MODES, freqHz, sampleRate);
}

/**
 * Return Stardust crystalline shimmer partials strictly below 0.45 * sampleRate (TC-12.3.3).
 * @param {number} freqHz
 * @param {number} sampleRate
 * @returns {Array<{ ratio: number, freqHz: number, amp: number, decaySec: number }>}
 */
export function getActiveStardustPartials(freqHz, sampleRate) {
  return filterPartialsBelowNyquist(STARDUST_MODES, freqHz, sampleRate);
}

/**
 * Build an RT-A3 compliant AudioParam envelope schedule:
 * setValueAtTime(0, t) -> linearRampToValueAtTime(peak, t + >=0.004) -> exponentialRampToValueAtTime(1e-4, t + decay)
 * Never emits an exponential target <= 0.
 * @param {string} voiceId
 * @param {number} [startTime=0]
 * @param {number} [peakGain=0.8]
 * @param {number} [durationSec]
 * @returns {Array<{ type: "setValueAtTime" | "linearRampToValueAtTime" | "exponentialRampToValueAtTime", value: number, time: number }>}
 */
export function buildEnvelopeSchedule(voiceId, startTime = 0, peakGain = 0.8, durationSec) {
  const cfg = getVoiceEnvelopeConfig(voiceId);
  const t0 = Number.isFinite(startTime) && startTime >= 0 ? startTime : 0;
  const safePeak = Math.max(0.001, Math.min(1.0, Number.isFinite(peakGain) ? peakGain : 0.8));
  const attackSec = Math.max(MIN_ATTACK_SEC, cfg.attackSec);
  const rawDecay = Number.isFinite(durationSec) && durationSec > 0.08 ? durationSec : cfg.defaultDecaySec;
  const decayEnd = t0 + Math.max(attackSec + 0.08, rawDecay);

  return [
    { type: "setValueAtTime", value: 0, time: t0 },
    { type: "linearRampToValueAtTime", value: safePeak, time: t0 + attackSec },
    { type: "exponentialRampToValueAtTime", value: ENVELOPE_FLOOR, time: decayEnd },
  ];
}

/**
 * Return exact source stop time matching RT-A3 (decayEnd + 0.05s tail clearance).
 * @param {string} voiceId
 * @param {number} [startTime=0]
 * @param {number} [durationSec]
 * @returns {number}
 */
export function getVoiceStopTime(voiceId, startTime = 0, durationSec) {
  const schedule = buildEnvelopeSchedule(voiceId, startTime, 0.8, durationSec);
  return schedule[schedule.length - 1].time + 0.05;
}

function finalizeBuffer(raw, sampleRate, targetPeak = 0.76) {
  const len = raw.length;
  let peak = 0;
  let mean = 0;
  for (let i = 0; i < len; i += 1) {
    mean += raw[i];
    const absVal = Math.abs(raw[i]);
    if (absVal > peak) peak = absVal;
  }
  mean /= len;

  const norm = peak > 1e-9 ? targetPeak / peak : 1.0;
  const fadeOutSamples = Math.min(Math.floor(len * 0.2), Math.round(0.025 * sampleRate));
  const fadeStart = len - fadeOutSamples;

  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    let val = (raw[i] - mean) * norm;
    if (i >= fadeStart && fadeOutSamples > 0) {
      const u = (len - 1 - i) / fadeOutSamples;
      val *= 0.5 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, u))));
    }
    out[i] = val;
  }
  return out;
}

function synthesizeCelesta(freqHz, sampleRate, durationSec) {
  const len = Math.max(64, Math.round(durationSec * sampleRate));
  const raw = new Float64Array(len);
  const nyquistLimit = NYQUIST_SAFE_RATIO * sampleRate;

  const hasH2 = freqHz * 2.0 < nyquistLimit;
  const hasH3 = freqHz * 3.0 < nyquistLimit;
  const hasH4 = freqHz * 4.0 < nyquistLimit;
  const hasMod = freqHz * 4.0 < nyquistLimit;

  const w1 = 2 * Math.PI * freqHz;
  const w2 = 2 * Math.PI * freqHz * 2.0;
  const w3 = 2 * Math.PI * freqHz * 3.0;
  const w4 = 2 * Math.PI * freqHz * 4.0;
  const wStrike = 2 * Math.PI * Math.min(nyquistLimit * 0.85, freqHz * 2.5);

  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    const modIndex = hasMod ? 0.34 * Math.exp(-t / 0.12) : 0;
    const modWave = hasMod ? Math.sin(w3 * t) : 0;

    let sample = 0.64 * Math.exp(-t / 0.72) * Math.sin(w1 * t + modIndex * modWave);
    if (hasH2) sample += 0.24 * Math.exp(-t / 0.36) * Math.sin(w2 * t);
    if (hasH3) sample += 0.08 * Math.exp(-t / 0.18) * Math.sin(w3 * t);
    if (hasH4) sample += 0.06 * Math.exp(-t / 0.11) * Math.sin(w4 * t);

    // Gentle felt-mallet attack transient over first ~10ms
    const malletEnv = Math.exp(-t / 0.0045) * (1 - Math.exp(-t / 0.0008));
    sample += 0.16 * malletEnv * Math.sin(wStrike * t);

    raw[i] = sample;
  }
  return finalizeBuffer(raw, sampleRate, 0.76);
}

function synthesizeBrassBell(freqHz, sampleRate, durationSec) {
  const len = Math.max(64, Math.round(durationSec * sampleRate));
  const raw = new Float64Array(len);
  const partials = getActiveBrassBellPartials(freqHz, sampleRate);
  const nyquistLimit = NYQUIST_SAFE_RATIO * sampleRate;

  // Precompute angular frequencies and decay inverse taus
  const modeCount = partials.length;
  const omegas = new Float64Array(modeCount);
  const invTaus = new Float64Array(modeCount);
  const amps = new Float64Array(modeCount);
  for (let m = 0; m < modeCount; m += 1) {
    omegas[m] = 2 * Math.PI * partials[m].freqHz;
    invTaus[m] = 1 / partials[m].decaySec;
    amps[m] = partials[m].amp;
  }

  const hasWarmBeating = freqHz * 1.0018 < nyquistLimit;
  const wBeat = 2 * Math.PI * freqHz * 1.0018;
  const strikeHz = Math.min(nyquistLimit * 0.85, freqHz * 2.756);
  const wStrike = 2 * Math.PI * strikeHz;

  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    let sample = 0;
    for (let m = 0; m < modeCount; m += 1) {
      sample += amps[m] * Math.exp(-t * invTaus[m]) * Math.sin(omegas[m] * t);
    }
    if (hasWarmBeating) {
      sample += 0.14 * Math.exp(-t / 1.9) * Math.sin(wBeat * t);
    }
    if (strikeHz < nyquistLimit) {
      sample += 0.12 * Math.exp(-t / 0.008) * Math.sin(wStrike * t);
    }
    raw[i] = sample;
  }
  return finalizeBuffer(raw, sampleRate, 0.78);
}

function synthesizeGlassBowl(freqHz, sampleRate, durationSec) {
  const len = Math.max(64, Math.round(durationSec * sampleRate));
  const raw = new Float64Array(len);
  const nyquistLimit = NYQUIST_SAFE_RATIO * sampleRate;

  const hasBeat = freqHz * 1.0024 < nyquistLimit;
  const hasH2 = freqHz * 2.0 < nyquistLimit;
  const hasH3 = freqHz * 3.0 < nyquistLimit;
  const hasH5 = freqHz * 5.04 < nyquistLimit;

  const w1 = 2 * Math.PI * freqHz;
  const wBeat = 2 * Math.PI * freqHz * 1.0024;
  const w2 = 2 * Math.PI * freqHz * 2.0;
  const w3 = 2 * Math.PI * freqHz * 3.0;
  const w5 = 2 * Math.PI * freqHz * 5.04;
  const wVib = 2 * Math.PI * 2.6;

  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    // Gentle rubbed crystal bloom over first 20ms
    const bloom = 1 - Math.exp(-t / 0.018);
    const shimmerFm = hasH2 ? 0.09 * Math.exp(-t / 1.2) * Math.sin(wVib * t) : 0;

    let sample = 0.56 * Math.exp(-t / 1.85) * Math.sin(w1 * t + shimmerFm);
    if (hasBeat) sample += 0.24 * Math.exp(-t / 1.95) * Math.sin(wBeat * t);
    if (hasH2) sample += 0.14 * Math.exp(-t / 1.1) * Math.sin(w2 * t);
    if (hasH3) sample += 0.07 * Math.exp(-t / 0.75) * Math.sin(w3 * t);
    if (hasH5) sample += 0.03 * Math.exp(-t / 0.42) * Math.sin(w5 * t);

    raw[i] = sample * bloom;
  }
  return finalizeBuffer(raw, sampleRate, 0.74);
}

function synthesizeStardust(freqHz, sampleRate, durationSec) {
  const len = Math.max(64, Math.round(durationSec * sampleRate));
  const raw = new Float64Array(len);
  const partials = getActiveStardustPartials(freqHz, sampleRate);
  const nyquistLimit = NYQUIST_SAFE_RATIO * sampleRate;

  const modeCount = partials.length;
  const omegas = new Float64Array(modeCount);
  const invTaus = new Float64Array(modeCount);
  const amps = new Float64Array(modeCount);
  for (let m = 0; m < modeCount; m += 1) {
    omegas[m] = 2 * Math.PI * partials[m].freqHz;
    invTaus[m] = 1 / partials[m].decaySec;
    amps[m] = partials[m].amp;
  }

  const shimmerHz = freqHz * 1.0014;
  const hasAirBeat = shimmerHz < nyquistLimit;
  const wAir = 2 * Math.PI * shimmerHz;

  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    const onset = 1 - Math.exp(-t / 0.0016);
    let sample = 0;
    for (let m = 0; m < modeCount; m += 1) {
      sample += amps[m] * Math.exp(-t * invTaus[m]) * Math.sin(omegas[m] * t);
    }
    if (hasAirBeat) {
      sample += 0.14 * Math.exp(-t / 1.1) * Math.sin(wAir * t);
    }
    raw[i] = sample * onset;
  }
  return finalizeBuffer(raw, sampleRate, 0.72);
}

/**
 * Synthesize a normalized mono Float32Array voice waveform at runtime sampleRate.
 * Cached by (sampleRate, voiceId, roundedHz).
 * @param {string} voiceId
 * @param {number} freqHz
 * @param {number} sampleRate
 * @param {number} [durationSec]
 * @returns {Float32Array}
 */
export function synthesizeVoiceBuffer(voiceId, freqHz, sampleRate, durationSec) {
  const safeVoice = SYNTH_VOICE_ID_SET.has(voiceId) ? voiceId : "celesta";
  const safeFs = Number.isFinite(sampleRate) && sampleRate >= 8000 ? Math.round(sampleRate) : 44100;
  const cfg = getVoiceEnvelopeConfig(safeVoice);
  const safeDur = Math.max(
    0.25,
    Math.min(6.0, Number.isFinite(durationSec) && durationSec > 0 ? durationSec : cfg.bufferDurSec)
  );
  const safeFreq = Math.max(20, Math.min(safeFs * 0.42, Number.isFinite(freqHz) ? freqHz : 440));

  if (safeVoice === "harp") {
    return synthesizeKarplusStrong(safeFreq, safeFs, safeDur);
  }

  const roundedHzCents = Math.round(safeFreq * 100);
  const durKey = Math.round(safeDur * 100);
  const cacheKey = `${safeFs}|${safeVoice}|${roundedHzCents}|${durKey}`;

  if (VOICE_BUFFER_CACHE.has(cacheKey)) {
    const cached = VOICE_BUFFER_CACHE.get(cacheKey);
    VOICE_BUFFER_CACHE.delete(cacheKey);
    VOICE_BUFFER_CACHE.set(cacheKey, cached);
    return cached;
  }

  let buf;
  if (safeVoice === "brass_bell") {
    buf = synthesizeBrassBell(safeFreq, safeFs, safeDur);
  } else if (safeVoice === "glass_bowl") {
    buf = synthesizeGlassBowl(safeFreq, safeFs, safeDur);
  } else if (safeVoice === "stardust") {
    buf = synthesizeStardust(safeFreq, safeFs, safeDur);
  } else {
    buf = synthesizeCelesta(safeFreq, safeFs, safeDur);
  }

  if (VOICE_BUFFER_CACHE.size >= MAX_VOICE_CACHE_ENTRIES) {
    const oldest = VOICE_BUFFER_CACHE.keys().next().value;
    if (oldest !== undefined) VOICE_BUFFER_CACHE.delete(oldest);
  }
  VOICE_BUFFER_CACHE.set(cacheKey, buf);
  return buf;
}
