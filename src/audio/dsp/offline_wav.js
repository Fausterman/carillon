/**
 * CARILLON v1.0 — Pure-JS Offline Stereo PCM Mixer & 16-bit RIFF WAV Encoder
 * Shares the exact DSP voice kernels, reverb IR, envelope schedules, and <= 0.98
 * brick-wall limiter as the live Web Audio engine (RT-A5, RT-A10, RT-A11).
 * Powers Node audio safety tests and Orpheus's 1080x1920 showcase soundtrack.
 * Zero browser globals. Named exports only.
 */

import {
  VOICE_ID_SET,
  ENVELOPE_FLOOR,
  buildEnvelopeSchedule,
  synthesizeVoiceBuffer,
} from "./voices.js";
import { generateReverbIR, DEFAULT_RT60_SEC } from "./reverb_ir.js";
import { LIMITER_CEILING, applyBrickWallSample } from "./limiter.js";

const CONV_BLOCK_SIZE = 8192;
const CONV_FFT_SIZE = CONV_BLOCK_SIZE * 2; // 16384

const FFT_TABLES = new Map();

function getFftTables(n) {
  if (FFT_TABLES.has(n)) return FFT_TABLES.get(n);
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i += 1) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b += 1) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    rev[i] = r;
  }
  const cosNeg = new Float64Array(n / 2);
  const sinNeg = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k += 1) {
    const angle = (-2 * Math.PI * k) / n;
    cosNeg[k] = Math.cos(angle);
    sinNeg[k] = Math.sin(angle);
  }
  const table = { rev, cosNeg, sinNeg };
  FFT_TABLES.set(n, table);
  return table;
}

function fftInPlace(re, im, invert) {
  const n = re.length;
  const { rev, cosNeg, sinNeg } = getFftTables(n);

  for (let i = 0; i < n; i += 1) {
    const j = rev[i];
    if (i < j) {
      const tr = re[i];
      const ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
  }

  const sign = invert ? -1 : 1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >>> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k += 1) {
        const idx = k * step;
        const wRe = cosNeg[idx];
        const wIm = sign * sinNeg[idx];
        const evenIdx = i + k;
        const oddIdx = evenIdx + half;
        const oRe = re[oddIdx];
        const oIm = im[oddIdx];
        const tRe = oRe * wRe - oIm * wIm;
        const tIm = oRe * wIm + oIm * wRe;
        re[oddIdx] = re[evenIdx] - tRe;
        im[oddIdx] = im[evenIdx] - tIm;
        re[evenIdx] += tRe;
        im[evenIdx] += tIm;
      }
    }
  }

  if (invert) {
    const invN = 1 / n;
    for (let i = 0; i < n; i += 1) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/**
 * Exact uniform-partitioned overlap-add FFT linear convolution for a single channel.
 * Matches time-domain convolution to machine precision while running ~1000x faster.
 * @param {Float64Array} input
 * @param {Float32Array} ir
 * @returns {Float64Array}
 */
function initConvolutionState(input, ir) {
  const totalSamples = input.length;
  const out = new Float64Array(totalSamples);
  const irLen = ir.length;
  if (totalSamples === 0 || irLen === 0) {
    return { empty: true, out, totalSamples, numInputBlocks: 0 };
  }

  const B = CONV_BLOCK_SIZE;
  const N = CONV_FFT_SIZE;
  const numInputBlocks = Math.ceil(totalSamples / B);
  const numIrParts = Math.ceil(irLen / B);

  const irReParts = new Array(numIrParts);
  const irImParts = new Array(numIrParts);
  for (let p = 0; p < numIrParts; p += 1) {
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    const base = p * B;
    const count = Math.min(B, irLen - base);
    for (let i = 0; i < count; i += 1) {
      re[i] = ir[base + i];
    }
    fftInPlace(re, im, false);
    irReParts[p] = re;
    irImParts[p] = im;
  }

  const xReRing = new Array(numIrParts);
  const xImRing = new Array(numIrParts);
  for (let p = 0; p < numIrParts; p += 1) {
    xReRing[p] = new Float64Array(N);
    xImRing[p] = new Float64Array(N);
  }

  return {
    empty: false,
    input,
    totalSamples,
    B,
    N,
    numInputBlocks,
    numIrParts,
    irReParts,
    irImParts,
    xReRing,
    xImRing,
    accRe: new Float64Array(N),
    accIm: new Float64Array(N),
    out,
  };
}

function stepConvolutionBlock(state, blk) {
  const {
    input,
    totalSamples,
    B,
    N,
    numIrParts,
    irReParts,
    irImParts,
    xReRing,
    xImRing,
    accRe,
    accIm,
    out,
  } = state;

  const slot = blk % numIrParts;
  const xRe = xReRing[slot];
  const xIm = xImRing[slot];
  xRe.fill(0);
  xIm.fill(0);

  const base = blk * B;
  const count = Math.min(B, totalSamples - base);
  for (let i = 0; i < count; i += 1) {
    xRe[i] = input[base + i];
  }
  fftInPlace(xRe, xIm, false);

  accRe.fill(0);
  accIm.fill(0);
  const activeParts = Math.min(blk + 1, numIrParts);
  for (let p = 0; p < activeParts; p += 1) {
    const histSlot = (blk - p) % numIrParts;
    const aRe = xReRing[histSlot];
    const aIm = xImRing[histSlot];
    const bRe = irReParts[p];
    const bIm = irImParts[p];
    for (let k = 0; k < N; k += 1) {
      accRe[k] += aRe[k] * bRe[k] - aIm[k] * bIm[k];
      accIm[k] += aRe[k] * bIm[k] + aIm[k] * bRe[k];
    }
  }

  fftInPlace(accRe, accIm, true);
  const outEnd = Math.min(totalSamples, base + N);
  for (let idx = base; idx < outEnd; idx += 1) {
    out[idx] += accRe[idx - base];
  }
}

export function convolveChannel(input, ir) {
  const convState = initConvolutionState(input, ir);
  if (convState.empty) return convState.out;
  for (let blk = 0; blk < convState.numInputBlocks; blk += 1) {
    stepConvolutionBlock(convState, blk);
  }
  return convState.out;
}

const defaultYield = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Chunked async partitioned FFT convolution yielding between <= 8-block batches
 * so long-export main-thread macrotasks remain well below 500 ms (RT11-A2).
 * @param {Float64Array} input
 * @param {Float32Array} ir
 * @param {Object} [opts]
 * @returns {Promise<Float64Array>}
 */
export async function convolveChannelAsync(input, ir, opts = {}) {
  const yieldFn = typeof opts.yieldFn === "function" ? opts.yieldFn : defaultYield;
  const blockChunk = Number.isFinite(opts.blockChunk) && opts.blockChunk >= 1
    ? Math.min(8, Math.floor(opts.blockChunk))
    : 8;
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;

  const convState = initConvolutionState(input, ir);
  if (convState.empty) return convState.out;

  for (let blk = 0; blk < convState.numInputBlocks; blk += 1) {
    stepConvolutionBlock(convState, blk);
    const doneBlocks = blk + 1;
    if (doneBlocks < convState.numInputBlocks && doneBlocks % blockChunk === 0) {
      if (onProgress) onProgress(doneBlocks / convState.numInputBlocks);
      await yieldFn();
    }
  }
  if (onProgress) onProgress(1);
  return convState.out;
}

function evaluateEnvelopeGain(schedule, tLocal) {
  const anchor = schedule[0];
  const attack = schedule[1];
  const decay = schedule[2];
  if (tLocal <= anchor.time) return anchor.value;
  if (tLocal <= attack.time) {
    const span = Math.max(1e-6, attack.time - anchor.time);
    const u = (tLocal - anchor.time) / span;
    return anchor.value + (attack.value - anchor.value) * u;
  }
  if (tLocal <= decay.time) {
    const span = Math.max(1e-6, decay.time - attack.time);
    const u = (tLocal - attack.time) / span;
    const startVal = Math.max(ENVELOPE_FLOOR, attack.value);
    const endVal = Math.max(ENVELOPE_FLOOR, decay.value);
    return startVal * Math.pow(endVal / startVal, u);
  }
  return 0;
}

function normalizeMixSpec(eventsOrSpec, maybeOpts) {
  const isSpecObj =
    eventsOrSpec &&
    !Array.isArray(eventsOrSpec) &&
    typeof eventsOrSpec === "object";
  const opts = maybeOpts && typeof maybeOpts === "object" ? maybeOpts : {};
  const src = isSpecObj ? eventsOrSpec : opts;
  return {
    events: isSpecObj
      ? (Array.isArray(eventsOrSpec.events) ? eventsOrSpec.events : [])
      : (Array.isArray(eventsOrSpec) ? eventsOrSpec : []),
    durationSec: src.durationSec ?? opts.durationSec,
    sampleRate: src.sampleRate ?? opts.sampleRate,
    droneLevel: src.droneLevel ?? opts.droneLevel,
    droneBaseFreqHz: src.droneBaseFreqHz ?? opts.droneBaseFreqHz,
    masterVolume: src.masterVolume ?? opts.masterVolume,
    wetMix: src.wetMix ?? opts.wetMix,
    rt60Sec: src.rt60Sec ?? opts.rt60Sec,
    fadeInSec: src.fadeInSec ?? opts.fadeInSec,
    fadeOutSec: src.fadeOutSec ?? opts.fadeOutSec,
    yieldFn: opts.yieldFn ?? src.yieldFn,
    onProgress: opts.onProgress ?? src.onProgress,
    blockChunk: opts.blockChunk ?? src.blockChunk,
  };
}

function prepareMixBuffers(spec) {
  const sampleRate =
    Number.isFinite(spec.sampleRate) && spec.sampleRate >= 8000
      ? Math.round(spec.sampleRate)
      : 48000;

  let maxEndSec = 2.0;
  for (let i = 0; i < spec.events.length; i += 1) {
    const ev = spec.events[i];
    if (ev && Number.isFinite(ev.timeSec) && ev.timeSec >= 0) {
      maxEndSec = Math.max(maxEndSec, ev.timeSec + 3.0);
    }
  }
  const durationSec =
    Number.isFinite(spec.durationSec) && spec.durationSec > 0
      ? Math.min(180, spec.durationSec)
      : maxEndSec;

  const totalSamples = Math.max(1, Math.round(durationSec * sampleRate));
  return {
    sampleRate,
    durationSec,
    totalSamples,
    dryL: new Float64Array(totalSamples),
    dryR: new Float64Array(totalSamples),
  };
}

function mixSingleEvent(ev, dryL, dryR, sampleRate, totalSamples) {
  if (!ev || !Number.isFinite(ev.timeSec) || !Number.isFinite(ev.freqHz) || ev.freqHz <= 0) {
    return false;
  }
  const startIdx = Math.round(ev.timeSec * sampleRate);
  if (startIdx < 0 || startIdx >= totalSamples) return false;

  const voice = VOICE_ID_SET.has(ev.voice) ? ev.voice : "celesta";
  const intensity = Number.isFinite(ev.intensity)
    ? Math.max(0.05, Math.min(1.0, ev.intensity))
    : 0.8;
  const pan = Number.isFinite(ev.pan) ? Math.max(-1, Math.min(1, ev.pan)) : 0;

  const buf = synthesizeVoiceBuffer(voice, ev.freqHz, sampleRate);
  const bufDur = buf.length / sampleRate;
  const schedule = buildEnvelopeSchedule(voice, 0, intensity, bufDur);

  const angle = (pan + 1) * 0.25 * Math.PI;
  const gainL = Math.cos(angle);
  const gainR = Math.sin(angle);

  const mixLen = Math.min(buf.length, totalSamples - startIdx);
  for (let s = 0; s < mixLen; s += 1) {
    const env = evaluateEnvelopeGain(schedule, s / sampleRate);
    if (s > 0 && env <= 0) break;
    const v = buf[s] * env;
    dryL[startIdx + s] += v * gainL;
    dryR[startIdx + s] += v * gainR;
  }
  return true;
}

function finalizeMixOutput(dryL, dryR, wetL, wetR, sampleRate, durationSec, totalSamples, spec) {
  const wetMix = Number.isFinite(spec.wetMix)
    ? Math.max(0, Math.min(0.6, spec.wetMix))
    : 0.28;
  const dryMix = 1 - wetMix;

  const droneLevel = Number.isFinite(spec.droneLevel)
    ? Math.max(0, Math.min(1.0, spec.droneLevel))
    : 0.08;
  const droneBaseHz = Number.isFinite(spec.droneBaseFreqHz) && spec.droneBaseFreqHz >= 30
    ? spec.droneBaseFreqHz
    : 130.81278265; // C3
  const masterVolume = Number.isFinite(spec.masterVolume)
    ? Math.max(0, Math.min(1.0, spec.masterVolume))
    : 0.85;
  const fadeInSec = Number.isFinite(spec.fadeInSec) && spec.fadeInSec > 0 ? spec.fadeInSec : 0;
  const fadeOutSec = Number.isFinite(spec.fadeOutSec) && spec.fadeOutSec > 0 ? spec.fadeOutSec : 0;

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const droneFadeInSamples = Math.min(Math.floor(totalSamples * 0.25), Math.round(0.08 * sampleRate));
  const droneFadeOutSamples = Math.min(Math.floor(totalSamples * 0.25), Math.round(0.12 * sampleRate));
  const masterFadeSamples = fadeInSec > 0 ? Math.min(totalSamples, Math.round(fadeInSec * sampleRate)) : 0;
  const fadeOutSamples = fadeOutSec > 0 ? Math.min(totalSamples, Math.round(fadeOutSec * sampleRate)) : 0;
  const fadeOutStart = totalSamples - fadeOutSamples;

  let envSq = 0;
  const rmsCoeff = Math.exp(-1 / (0.015 * sampleRate));

  const wD1 = 2 * Math.PI * droneBaseHz;
  const wD2 = 2 * Math.PI * (droneBaseHz * 1.5);
  const wD3 = 2 * Math.PI * (droneBaseHz * 2.0);
  const wLfo = 2 * Math.PI * 0.16;

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate;

    let droneSample = 0;
    if (droneLevel > 0) {
      let dEnv = 1.0;
      if (i < droneFadeInSamples && droneFadeInSamples > 0) {
        const u = i / droneFadeInSamples;
        dEnv *= 0.5 * (1 - Math.cos(Math.PI * u));
      }
      if (i >= totalSamples - droneFadeOutSamples && droneFadeOutSamples > 0) {
        const u = (totalSamples - 1 - i) / droneFadeOutSamples;
        dEnv *= 0.5 * (1 - Math.cos(Math.PI * Math.max(0, u)));
      }
      const breath = 0.85 + 0.15 * Math.sin(wLfo * t);
      droneSample =
        droneLevel *
        dEnv *
        breath *
        (0.62 * Math.sin(wD1 * t) + 0.24 * Math.sin(wD2 * t) + 0.12 * Math.sin(wD3 * t));
    }

    let l = (dryMix * dryL[i] + wetMix * wetL[i] + droneSample) * masterVolume;
    let r = (dryMix * dryR[i] + wetMix * wetR[i] + droneSample) * masterVolume;

    if (masterFadeSamples > 0 && i < masterFadeSamples) {
      const mGain = i === 0 ? 0 : 0.5 * (1 - Math.cos(Math.PI * (i / masterFadeSamples)));
      l *= mGain;
      r *= mGain;
    }

    if (fadeOutSamples > 0 && i >= fadeOutStart) {
      if (i === totalSamples - 1) {
        l = 0;
        r = 0;
      } else {
        const u = (i - fadeOutStart) / Math.max(1, fadeOutSamples - 1);
        const tailGain = 0.5 * (1 + Math.cos(Math.PI * u));
        l *= tailGain;
        r *= tailGain;
      }
    }

    const peakInst = Math.max(Math.abs(l), Math.abs(r));
    envSq = rmsCoeff * envSq + (1 - rmsCoeff) * (peakInst * peakInst);
    const rms = Math.sqrt(envSq);
    const compGain = rms > 0.6 ? Math.pow(0.6 / rms, 0.72) : 1.0;

    left[i] = applyBrickWallSample(l * compGain, LIMITER_CEILING);
    right[i] = applyBrickWallSample(r * compGain, LIMITER_CEILING);
  }

  return { left, right, sampleRate, durationSec };
}

/**
 * Render an offline stereo PCM mix using the exact same voice DSP kernels,
 * reverb IR convolution, sympathetic orbital drone, and <= 0.98 limiter.
 * Supports both renderOfflinePcm({ durationSec, sampleRate, events, droneLevel })
 * and renderOfflinePcm(events, opts).
 * @param {Array | Object} eventsOrSpec
 * @param {Object} [maybeOpts]
 * @returns {{ left: Float32Array, right: Float32Array, sampleRate: number, durationSec: number }}
 */
export function renderOfflinePcm(eventsOrSpec, maybeOpts = {}) {
  const spec = normalizeMixSpec(eventsOrSpec, maybeOpts);
  const { sampleRate, durationSec, totalSamples, dryL, dryR } = prepareMixBuffers(spec);

  let anyMixed = false;
  for (let i = 0; i < spec.events.length; i += 1) {
    if (mixSingleEvent(spec.events[i], dryL, dryR, sampleRate, totalSamples)) {
      anyMixed = true;
    }
  }

  const rt60Sec = Number.isFinite(spec.rt60Sec) ? spec.rt60Sec : DEFAULT_RT60_SEC;
  let wetL;
  let wetR;
  if (anyMixed) {
    const ir = generateReverbIR(sampleRate, rt60Sec);
    wetL = convolveChannel(dryL, ir.left);
    wetR = convolveChannel(dryR, ir.right);
  } else {
    wetL = new Float64Array(totalSamples);
    wetR = new Float64Array(totalSamples);
  }

  return finalizeMixOutput(dryL, dryR, wetL, wetR, sampleRate, durationSec, totalSamples, spec);
}

/**
 * Async chunked variant of renderOfflinePcm yielding periodically during event synthesis
 * and partitioned FFT convolution to keep UI responsive during 16 s exports (RT11-A2).
 * @param {Array | Object} eventsOrSpec
 * @param {Object} [maybeOpts]
 * @returns {Promise<{ left: Float32Array, right: Float32Array, sampleRate: number, durationSec: number }>}
 */
export async function renderOfflinePcmAsync(eventsOrSpec, maybeOpts = {}) {
  const spec = normalizeMixSpec(eventsOrSpec, maybeOpts);
  const yieldFn = typeof spec.yieldFn === "function" ? spec.yieldFn : defaultYield;
  const onProgress = typeof spec.onProgress === "function" ? spec.onProgress : null;
  const blockChunk = Number.isFinite(spec.blockChunk) && spec.blockChunk >= 1
    ? Math.min(8, Math.floor(spec.blockChunk))
    : 8;

  const { sampleRate, durationSec, totalSamples, dryL, dryR } = prepareMixBuffers(spec);

  let anyMixed = false;
  const evCount = spec.events.length;
  for (let i = 0; i < evCount; i += 1) {
    if (mixSingleEvent(spec.events[i], dryL, dryR, sampleRate, totalSamples)) {
      anyMixed = true;
    }
    if ((i + 1) % 6 === 0 && i + 1 < evCount) {
      if (onProgress) onProgress(0.25 * ((i + 1) / evCount));
      await yieldFn();
    }
  }
  if (onProgress) onProgress(0.25);
  await yieldFn();

  const rt60Sec = Number.isFinite(spec.rt60Sec) ? spec.rt60Sec : DEFAULT_RT60_SEC;
  let wetL;
  let wetR;
  if (anyMixed) {
    const ir = generateReverbIR(sampleRate, rt60Sec);
    wetL = await convolveChannelAsync(dryL, ir.left, {
      yieldFn,
      blockChunk,
      onProgress: onProgress ? (p) => onProgress(0.25 + 0.30 * p) : null,
    });
    await yieldFn();
    wetR = await convolveChannelAsync(dryR, ir.right, {
      yieldFn,
      blockChunk,
      onProgress: onProgress ? (p) => onProgress(0.55 + 0.30 * p) : null,
    });
  } else {
    wetL = new Float64Array(totalSamples);
    wetR = new Float64Array(totalSamples);
    await yieldFn();
  }

  if (onProgress) onProgress(0.88);
  await yieldFn();
  const res = finalizeMixOutput(dryL, dryR, wetL, wetR, sampleRate, durationSec, totalSamples, spec);
  if (onProgress) onProgress(1.0);
  return res;
}

/**
 * Encode stereo Float32Array buffers into a standard 44-byte RIFF/WAVE 16-bit PCM Uint8Array.
 * @param {Float32Array} left
 * @param {Float32Array} right
 * @param {number} sampleRate
 * @returns {Uint8Array}
 */
export function encodeWav16(left, right, sampleRate) {
  const numFrames = Math.min(left?.length || 0, right?.length || 0);
  const safeFs = Number.isFinite(sampleRate) && sampleRate >= 8000 ? Math.round(sampleRate) : 48000;
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8); // 4 bytes
  const byteRate = safeFs * blockAlign;
  const dataBytes = numFrames * blockAlign;
  const totalBytes = 44 + dataBytes;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // "RIFF"
  bytes[0] = 0x52; bytes[1] = 0x49; bytes[2] = 0x46; bytes[3] = 0x46;
  view.setUint32(4, 36 + dataBytes, true);
  // "WAVE"
  bytes[8] = 0x57; bytes[9] = 0x41; bytes[10] = 0x56; bytes[11] = 0x45;
  // "fmt "
  bytes[12] = 0x66; bytes[13] = 0x6d; bytes[14] = 0x74; bytes[15] = 0x20;
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true);  // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeFs, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  // "data"
  bytes[36] = 0x64; bytes[37] = 0x61; bytes[38] = 0x74; bytes[39] = 0x61;
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i += 1) {
    const lSample = Number.isFinite(left[i]) ? Math.max(-1, Math.min(1, left[i])) : 0;
    const rSample = Number.isFinite(right[i]) ? Math.max(-1, Math.min(1, right[i])) : 0;
    const lInt = lSample < 0 ? Math.round(lSample * 32768) : Math.round(lSample * 32767);
    const rInt = rSample < 0 ? Math.round(rSample * 32768) : Math.round(rSample * 32767);
    view.setInt16(offset, Math.max(-32768, Math.min(32767, lInt)), true);
    view.setInt16(offset + 2, Math.max(-32768, Math.min(32767, rInt)), true);
    offset += 4;
  }

  return bytes;
}

/**
 * Convenience helper rendering events + options directly to a 16-bit stereo RIFF WAV Uint8Array.
 * @param {Array | Object} eventsOrSpec
 * @param {Object} [maybeOpts]
 * @returns {Uint8Array}
 */
export function renderOfflineWav(eventsOrSpec, maybeOpts = {}) {
  const { left, right, sampleRate } = renderOfflinePcm(eventsOrSpec, maybeOpts);
  return encodeWav16(left, right, sampleRate);
}

/**
 * Async chunked helper rendering events + options directly to a 16-bit stereo RIFF WAV Uint8Array.
 * @param {Array | Object} eventsOrSpec
 * @param {Object} [maybeOpts]
 * @returns {Promise<Uint8Array>}
 */
export async function renderOfflineWavAsync(eventsOrSpec, maybeOpts = {}) {
  const { left, right, sampleRate } = await renderOfflinePcmAsync(eventsOrSpec, maybeOpts);
  return encodeWav16(left, right, sampleRate);
}
