/**
 * CARILLON v1.0 — Pure-JS Karplus-Strong Plucked String Synthesizer
 * Uses Jaffe-Smith 1st-order allpass fractional delay + 0.5-sample two-point
 * average loss-filter group-delay compensation at runtime sampleRate (RT-A1, RT-A6, D-9).
 * Zero Web Audio nodes or browser globals. Named exports only.
 */

const KS_CACHE = new Map();
const MAX_KS_CACHE_ENTRIES = 64;

/**
 * Compute exact integer delay, fractional allpass delay, and Jaffe-Smith allpass coefficient.
 * Compensates for the exact 0.5-sample group delay of the two-point averaging loss filter.
 * @param {number} freqHz
 * @param {number} sampleRate
 * @returns {{ totalPeriod: number, delaySamples: number, intDelay: number, fracDelay: number, allpassCoeff: number }}
 */
export function computeKarplusParams(freqHz, sampleRate) {
  const safeFs = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 44100;
  const maxFreq = safeFs * 0.42;
  const safeFreq = Math.max(20, Math.min(maxFreq, Number.isFinite(freqHz) ? freqHz : 440));

  const totalPeriod = safeFs / safeFreq;
  // Subtract the exact 0.5-sample phase/group delay of H_LP(z) = 0.5 * (1 + z^-1)
  const delaySamples = Math.max(2.1, totalPeriod - 0.5);
  // Keep fractional delay inside [0.1, 1.1) so allpass coefficient stays well away from +/-1
  const intDelay = Math.max(2, Math.floor(delaySamples - 0.1));
  const fracDelay = delaySamples - intDelay;

  const omega0 = (2 * Math.PI * safeFreq) / safeFs;
  const num = Math.sin(0.5 * (1 - fracDelay) * omega0);
  const den = Math.sin(0.5 * (1 + fracDelay) * omega0);
  const rawCoeff = Math.abs(den) > 1e-12 ? num / den : (1 - fracDelay) / (1 + fracDelay);
  const allpassCoeff = Math.max(-0.95, Math.min(0.95, rawCoeff));

  return { totalPeriod, delaySamples, intDelay, fracDelay, allpassCoeff };
}

function createMulberry32(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Clear internal KS pluck cache (for deterministic test isolation).
 */
export function clearKarplusCache() {
  KS_CACHE.clear();
}

/**
 * Synthesize a plucked string Float32Array buffer in pure JS.
 * Cached by (sampleRate, roundedHz) for zero-allocation repeated plucks.
 * @param {number} freqHz
 * @param {number} sampleRate
 * @param {number} [durationSec=2.0]
 * @param {{ noCache?: boolean, decayFactor?: number }} [opts]
 * @returns {Float32Array}
 */
export function synthesizeKarplusStrong(freqHz, sampleRate, durationSec = 2.0, opts = {}) {
  const safeFs = Number.isFinite(sampleRate) && sampleRate >= 8000 ? Math.round(sampleRate) : 44100;
  const safeDur = Math.max(0.25, Math.min(6.0, Number.isFinite(durationSec) ? durationSec : 2.0));
  const roundedHzCents = Math.round(Math.max(20, Number.isFinite(freqHz) ? freqHz : 440) * 100);
  const durKey = Math.round(safeDur * 100);
  const cacheKey = `${safeFs}|${roundedHzCents}|${durKey}`;

  if (!opts?.noCache && KS_CACHE.has(cacheKey)) {
    const cached = KS_CACHE.get(cacheKey);
    // Refresh LRU order
    KS_CACHE.delete(cacheKey);
    KS_CACHE.set(cacheKey, cached);
    return cached;
  }

  const { intDelay, allpassCoeff } = computeKarplusParams(freqHz, safeFs);
  const numSamples = Math.max(intDelay + 4, Math.round(safeDur * safeFs));
  const out = new Float32Array(numSamples);

  const ringLen = intDelay;
  const ring = new Float64Array(ringLen);
  const safeFreq = Math.max(20, Math.min(safeFs * 0.42, Number.isFinite(freqHz) ? freqHz : 440));
  const rng = createMulberry32((roundedHzCents * 2654435761) >>> 0);

  // Fill excitation delay line with warm harp-plucked burst (filtered + DC-removed)
  let prevExcite = 0;
  let mean = 0;
  for (let i = 0; i < ringLen; i += 1) {
    const white = rng() * 2 - 1;
    // Soft pluck shaping keeps warm string body plus clear fundamental
    const phase = (2 * Math.PI * i) / ringLen;
    const warmBody = 0.35 * Math.sin(phase) + 0.15 * Math.sin(2 * phase);
    const sample = 0.55 * (0.65 * white + 0.35 * prevExcite) + warmBody;
    prevExcite = sample;
    ring[i] = sample;
    mean += sample;
  }
  mean /= ringLen;
  for (let i = 0; i < ringLen; i += 1) {
    ring[i] -= mean;
  }

  // Per-period damping factor calibrated for warm musical sustain (~2.8s RT60 baseline)
  const targetRt60 = 2.8;
  const autoLoss = Math.min(0.9996, Math.max(0.985, Math.pow(10, -3 / (targetRt60 * safeFreq))));
  const lossGain =
    Number.isFinite(opts?.decayFactor) && opts.decayFactor > 0.5 && opts.decayFactor < 1
      ? opts.decayFactor
      : autoLoss;

  let ringIdx = 0;
  let lpPrev = 0;
  let apPrevIn = 0;
  let apPrevOut = 0;
  // Tiny 1st-order DC blocker state (R = 0.9992) keeps long tails centered cleanly
  let dcPrevIn = 0;
  let dcPrevOut = 0;
  const dcR = 0.9992;

  let peak = 0;
  const raw = new Float64Array(numSamples);

  for (let n = 0; n < numSamples; n += 1) {
    const delayed = ring[ringIdx];
    // Exact two-point averaging loss filter (group delay = 0.5 samples)
    const lpOut = lossGain * 0.5 * (delayed + lpPrev);
    lpPrev = delayed;

    // Jaffe-Smith 1st-order allpass fractional delay: y[n] = a*x[n] + x[n-1] - a*y[n-1]
    const apOut = allpassCoeff * lpOut + apPrevIn - allpassCoeff * apPrevOut;
    apPrevIn = lpOut;
    apPrevOut = apOut;

    ring[ringIdx] = apOut;
    ringIdx += 1;
    if (ringIdx >= ringLen) ringIdx = 0;

    // DC-block output sample (zero phase shift at audio frequencies)
    const dcOut = delayed - dcPrevIn + dcR * dcPrevOut;
    dcPrevIn = delayed;
    dcPrevOut = dcOut;

    raw[n] = dcOut;
    const absVal = Math.abs(dcOut);
    if (absVal > peak) peak = absVal;
  }

  // Normalize peak to 0.78 and apply soft tail fade-out over final 24ms to avoid truncation clicks
  const norm = peak > 1e-9 ? 0.78 / peak : 1.0;
  const fadeOutSamples = Math.min(Math.floor(numSamples * 0.25), Math.round(0.024 * safeFs));
  const fadeStart = numSamples - fadeOutSamples;

  for (let n = 0; n < numSamples; n += 1) {
    let val = raw[n] * norm;
    if (n >= fadeStart && fadeOutSamples > 0) {
      const u = (numSamples - 1 - n) / fadeOutSamples;
      val *= 0.5 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, u))));
    }
    out[n] = val;
  }

  if (!opts?.noCache) {
    if (KS_CACHE.size >= MAX_KS_CACHE_ENTRIES) {
      const oldestKey = KS_CACHE.keys().next().value;
      if (oldestKey !== undefined) KS_CACHE.delete(oldestKey);
    }
    KS_CACHE.set(cacheKey, out);
  }

  return out;
}
