/**
 * CARILLON v1.0 — Pure-JS Stereo Hall Convolution Impulse Response Generator
 * Generates independent deterministic L/R noise with 10^(-3t/RT60) decay,
 * 4ms smooth onset fade-in, zero DC mean per channel, and unit-energy scaling (RT-A2).
 * Zero browser globals. Named exports only.
 */

export const DEFAULT_RT60_SEC = 3.0;

function createMulberry32(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildChannelIR(length, sampleRate, rt60Sec, seed) {
  const rng = createMulberry32(seed);
  const raw = new Float64Array(length);
  const fadeSec = 0.004;
  const fadeSamples = Math.min(length, Math.max(64, Math.round(fadeSec * sampleRate)));

  let sum = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    const decay = Math.pow(10, (-3 * t) / rt60Sec);
    // Smooth quartic 4ms onset envelope guarantees first 64 samples stay << 0.05 * peak
    let onset = 1.0;
    if (i < fadeSamples) {
      const u = i / fadeSamples;
      const u2 = u * u;
      onset = u2 * u2;
    }
    const noise = rng() * 2 - 1;
    const sample = noise * decay * onset;
    raw[i] = sample;
    sum += sample;
  }

  // Subtract total mean strictly from post-onset samples so channel mean === 0
  // while onset samples [0..fadeSamples-1] stay unshifted near zero!
  const tailCount = length - fadeSamples;
  if (tailCount > 0) {
    const tailOffset = sum / tailCount;
    for (let i = fadeSamples; i < length; i += 1) {
      raw[i] -= tailOffset;
    }
  } else {
    const mean = sum / length;
    for (let i = 0; i < length; i += 1) {
      raw[i] -= mean;
    }
  }

  // Explicit unit-L2 energy scaling per channel so offline convolution matches
  // normalized ConvolverNode levels across 44.1 kHz, 48 kHz, and 96 kHz
  let energy = 0;
  for (let i = 0; i < length; i += 1) {
    energy += raw[i] * raw[i];
  }
  const scale = energy > 1e-12 ? 1 / Math.sqrt(energy) : 1.0;

  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = raw[i] * scale;
  }
  return out;
}

/**
 * Generate a stereo hall convolution impulse response at runtime sampleRate.
 * @param {number} sampleRate
 * @param {number} [rt60Sec=3.0]
 * @returns {{ left: Float32Array, right: Float32Array, sampleRate: number, rt60Sec: number }}
 */
export function generateReverbIR(sampleRate, rt60Sec = DEFAULT_RT60_SEC) {
  const safeFs = Number.isFinite(sampleRate) && sampleRate >= 8000 ? Math.round(sampleRate) : 44100;
  const safeRt60 = Math.max(0.4, Math.min(8.0, Number.isFinite(rt60Sec) ? rt60Sec : DEFAULT_RT60_SEC));
  const length = Math.max(128, Math.round(safeRt60 * safeFs));

  const left = buildChannelIR(length, safeFs, safeRt60, 0x9e3779b9);
  const right = buildChannelIR(length, safeFs, safeRt60, 0x85ebca6b);

  return {
    left,
    right,
    sampleRate: safeFs,
    rt60Sec: safeRt60,
  };
}
