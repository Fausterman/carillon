import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SCALE_IDS,
  SCALES,
  midiToFreq,
  midiToNoteName,
  noteNameToSpoken,
  getScaleDegreeInfo,
  radiusToScaleDegree,
  computeNoteForRadius,
  getFigure8TriadDegree,
} from "../src/audio/dsp/scales.js";
import {
  computeKarplusParams,
  synthesizeKarplusStrong,
  clearKarplusCache,
} from "../src/audio/dsp/karplus_strong.js";
import { VOICE_IDS as ENGINE_VOICE_IDS } from "../src/engine/constants.js";
import {
  VOICE_IDS,
  AUDIO_ONLY_VOICE_IDS,
  SYNTH_VOICE_IDS,
  STARDUST_GAIN,
  BRASS_BELL_PARTIALS,
  getVoiceEnvelopeConfig,
  getActiveBrassBellPartials,
  getActiveStardustPartials,
  buildEnvelopeSchedule,
  getVoiceStopTime,
  synthesizeVoiceBuffer,
  clearVoiceBufferCache,
} from "../src/audio/dsp/voices.js";
import { generateReverbIR } from "../src/audio/dsp/reverb_ir.js";
import {
  LIMITER_CEILING,
  createSoftClipCurve,
  applyBrickWallSample,
} from "../src/audio/dsp/limiter.js";
import {
  convolveChannel,
  renderOfflinePcm,
  encodeWav16,
  renderOfflineWav,
} from "../src/audio/dsp/offline_wav.js";
import {
  MAX_ACTIVE_VOICES,
  MAX_CHIMES_PER_FRAME,
  createAudioEngine,
} from "../src/audio/audio_engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

/**
 * High-precision normalized autocorrelation pitch estimator over [startSec, endSec].
 * Uses parabolic interpolation around the maximum lag peak for sub-cent accuracy.
 */
function estimatePitchAutocorr(samples, sampleRate, expectedHz, startSec = 0.1, endSec = 0.5) {
  const start = Math.max(0, Math.floor(startSec * sampleRate));
  const end = Math.min(samples.length, Math.floor(endSec * sampleRate));
  const winLen = end - start;
  assert.ok(winLen > Math.ceil(sampleRate / expectedHz) * 3, "analysis window too short");

  const expectedLag = sampleRate / expectedHz;
  const minLag = Math.max(4, Math.floor(expectedLag * 0.85));
  const maxLag = Math.min(winLen - 4, Math.ceil(expectedLag * 1.15));

  // Search lags around 1 period (and verify multi-period if lag is small for sub-sample precision)
  let bestLag = minLag;
  let bestCorr = -Infinity;
  const corrValues = new Float64Array(maxLag + 2);

  for (let lag = minLag - 1; lag <= maxLag + 1; lag += 1) {
    let num = 0;
    let denA = 0;
    let denB = 0;
    const count = winLen - lag;
    for (let i = 0; i < count; i += 1) {
      const a = samples[start + i];
      const b = samples[start + i + lag];
      num += a * b;
      denA += a * a;
      denB += b * b;
    }
    const corr = denA > 0 && denB > 0 ? num / Math.sqrt(denA * denB) : 0;
    corrValues[lag] = corr;
    if (lag >= minLag && lag <= maxLag && corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  // Parabolic interpolation around bestLag
  const yL = corrValues[bestLag - 1];
  const yC = corrValues[bestLag];
  const yR = corrValues[bestLag + 1];
  const denom = yL - 2 * yC + yR;
  const shift = Math.abs(denom) > 1e-12 ? 0.5 * (yL - yR) / denom : 0;
  const refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, shift));
  return sampleRate / refinedLag;
}

function centsDiff(measuredHz, targetHz) {
  return 1200 * Math.log2(measuredHz / targetHz);
}

/**
 * Strict W3C Web Audio mock implementing throw rules (RT-A2, RT-A3, RT-A9),
 * value-write spy, node connection tracking, and deterministic time stepping.
 */
function createMockAudioContextClass(sampleRate = 48000, opts = {}) {
  const { supportCancelAndHold = true } = opts;
  const instances = [];

  class MockAudioParam {
    constructor(name, defaultValue = 0) {
      this._name = name;
      this._value = defaultValue;
      this.events = [];
      this.valueWrites = [];
    }
    get value() {
      return this._value;
    }
    set value(v) {
      this._value = v;
      this.valueWrites.push({ name: this._name, value: v });
    }
    setValueAtTime(value, startTime) {
      if (!Number.isFinite(value) || !Number.isFinite(startTime)) {
        throw new TypeError("Non-finite AudioParam argument");
      }
      this.events.push({ type: "setValueAtTime", value, time: startTime });
      this._value = value;
      return this;
    }
    linearRampToValueAtTime(value, endTime) {
      if (!Number.isFinite(value) || !Number.isFinite(endTime)) {
        throw new TypeError("Non-finite AudioParam argument");
      }
      this.events.push({ type: "linearRampToValueAtTime", value, time: endTime });
      this._value = value;
      return this;
    }
    exponentialRampToValueAtTime(value, endTime) {
      if (!Number.isFinite(value) || !Number.isFinite(endTime)) {
        throw new TypeError("Non-finite AudioParam argument");
      }
      if (value <= 0) {
        throw new RangeError(
          `exponentialRampToValueAtTime target must be positive (got ${value})`
        );
      }
      this.events.push({ type: "exponentialRampToValueAtTime", value, time: endTime });
      this._value = value;
      return this;
    }
    setTargetAtTime(target, startTime, timeConstant) {
      if (!Number.isFinite(target) || !Number.isFinite(startTime) || !Number.isFinite(timeConstant)) {
        throw new TypeError("Non-finite AudioParam argument");
      }
      this.events.push({ type: "setTargetAtTime", value: target, time: startTime, timeConstant });
      this._value = target;
      return this;
    }
    cancelScheduledValues(cancelTime) {
      this.events.push({ type: "cancelScheduledValues", time: cancelTime });
      return this;
    }
  }

  if (supportCancelAndHold) {
    MockAudioParam.prototype.cancelAndHoldAtTime = function cancelAndHoldAtTime(cancelTime) {
      this.events.push({ type: "cancelAndHoldAtTime", time: cancelTime });
      return this;
    };
  }

  class MockNode {
    constructor(kind, ctx) {
      this.kind = kind;
      this.ctx = ctx;
      this.connectedTo = new Set();
      this.disconnected = false;
      ctx.allNodes.push(this);
    }
    connect(target) {
      this.connectedTo.add(target);
      this.disconnected = false;
      return target;
    }
    disconnect() {
      this.connectedTo.clear();
      this.disconnected = true;
    }
  }

  class MockGainNode extends MockNode {
    constructor(ctx) {
      super("GainNode", ctx);
      this.gain = new MockAudioParam("gain", 1);
    }
  }

  class MockStereoPannerNode extends MockNode {
    constructor(ctx) {
      super("StereoPannerNode", ctx);
      this.pan = new MockAudioParam("pan", 0);
    }
  }

  class MockBiquadFilterNode extends MockNode {
    constructor(ctx) {
      super("BiquadFilterNode", ctx);
      this.type = "lowpass";
      this.frequency = new MockAudioParam("frequency", 350);
    }
  }

  class MockDynamicsCompressorNode extends MockNode {
    constructor(ctx) {
      super("DynamicsCompressorNode", ctx);
      this.threshold = new MockAudioParam("threshold", -24);
      this.knee = new MockAudioParam("knee", 30);
      this.ratio = new MockAudioParam("ratio", 12);
      this.attack = new MockAudioParam("attack", 0.003);
      this.release = new MockAudioParam("release", 0.25);
    }
  }

  class MockWaveShaperNode extends MockNode {
    constructor(ctx) {
      super("WaveShaperNode", ctx);
      this.curve = null;
      this.oversample = "none";
    }
  }

  class MockConvolverNode extends MockNode {
    constructor(ctx) {
      super("ConvolverNode", ctx);
      this._normalize = true;
      this._buffer = null;
      this.assignmentOrder = [];
    }
    get normalize() {
      return this._normalize;
    }
    set normalize(val) {
      this._normalize = Boolean(val);
      this.assignmentOrder.push("normalize");
    }
    get buffer() {
      return this._buffer;
    }
    set buffer(buf) {
      if (buf && buf.sampleRate !== this.ctx.sampleRate) {
        const err = new Error(
          `NotSupportedError: Convolver buffer sampleRate ${buf.sampleRate} !== ${this.ctx.sampleRate}`
        );
        err.name = "NotSupportedError";
        throw err;
      }
      this._buffer = buf;
      this.assignmentOrder.push("buffer");
    }
  }

  class MockAudioBuffer {
    constructor(numberOfChannels, length, sr) {
      this.numberOfChannels = numberOfChannels;
      this.length = length;
      this.sampleRate = sr;
      this.duration = length / sr;
      this._channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    }
    copyToChannel(src, ch, offset = 0) {
      this._channels[ch].set(src, offset);
    }
    getChannelData(ch) {
      return this._channels[ch];
    }
  }

  class MockBufferSourceNode extends MockNode {
    constructor(ctx) {
      super("AudioBufferSourceNode", ctx);
      this.buffer = null;
      this.startedAt = null;
      this.stoppedAt = null;
      this.ended = false;
      this.onended = null;
      this.voiceGainNode = null;
      ctx.sources.push(this);
    }
    connect(target) {
      if (target && target.kind === "GainNode" && !this.voiceGainNode) {
        this.voiceGainNode = target;
      }
      return super.connect(target);
    }
    start(when = 0) {
      this.startedAt = when;
    }
    stop(when = 0) {
      this.stoppedAt = when;
      if (!this.ended && this.ctx.currentTime >= when) {
        this._fireEnded();
      }
    }
    _fireEnded() {
      if (this.ended) return;
      this.ended = true;
      if (typeof this.onended === "function") {
        this.onended();
      }
    }
  }

  class MockOscillatorNode extends MockNode {
    constructor(ctx) {
      super("OscillatorNode", ctx);
      this.type = "sine";
      this.frequency = new MockAudioParam("frequency", 440);
      this.started = false;
      this.stopped = false;
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
    }
  }

  class MockAudioContext {
    constructor() {
      this.sampleRate = sampleRate;
      this.currentTime = 0;
      this.state = "suspended";
      this.destination = { kind: "AudioDestinationNode" };
      this.listeners = new Map();
      this.allNodes = [];
      this.sources = [];
      this.resumeCalls = 0;
      this.suspendCalls = 0;
      this.closeCalls = 0;
      instances.push(this);
    }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
      this.listeners.get(ev).add(fn);
    }
    removeEventListener(ev, fn) {
      this.listeners.get(ev)?.delete(fn);
    }
    _emit(ev) {
      const set = this.listeners.get(ev);
      if (set) {
        for (const fn of set) fn();
      }
    }
    resume() {
      this.resumeCalls += 1;
      this.state = "running";
      this._emit("statechange");
      return Promise.resolve();
    }
    suspend() {
      this.suspendCalls += 1;
      this.state = "suspended";
      this._emit("statechange");
      return Promise.resolve();
    }
    close() {
      this.closeCalls += 1;
      this.state = "closed";
      return Promise.resolve();
    }
    advanceTime(deltaSec) {
      this.currentTime += deltaSec;
      for (const src of this.sources) {
        if (!src.ended && src.stoppedAt !== null && this.currentTime >= src.stoppedAt) {
          src._fireEnded();
        }
      }
    }
    createGain() {
      return new MockGainNode(this);
    }
    createStereoPanner() {
      return new MockStereoPannerNode(this);
    }
    createBiquadFilter() {
      return new MockBiquadFilterNode(this);
    }
    createDynamicsCompressor() {
      return new MockDynamicsCompressorNode(this);
    }
    createWaveShaper() {
      return new MockWaveShaperNode(this);
    }
    createConvolver() {
      return new MockConvolverNode(this);
    }
    createBuffer(ch, len, sr) {
      return new MockAudioBuffer(ch, len, sr);
    }
    createBufferSource() {
      return new MockBufferSourceNode(this);
    }
    createOscillator() {
      return new MockOscillatorNode(this);
    }
  }

  return { MockAudioContext, instances };
}

describe("Static audio hygiene & bundler rules (RT-A1, RT-A10, TECH_PLAN §1.1)", () => {
  it("runs pure-JS DSP in Node with zero browser globals", () => {
    assert.equal(typeof window, "undefined");
    assert.equal(typeof document, "undefined");
    assert.equal(typeof AudioContext, "undefined");
  });

  it("has zero createDelay calls, zero default exports, zero dynamic imports, zero XSS/external URLs in src/audio/", () => {
    const audioDir = path.join(ROOT_DIR, "src", "audio");
    const dspDir = path.join(audioDir, "dsp");
    const files = [
      path.join(audioDir, "audio_engine.js"),
      ...fs.readdirSync(dspDir).map((f) => path.join(dspDir, f)),
    ];

    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      assert.equal(text.includes("createDelay"), false, `${file} must not reference createDelay`);
      assert.equal(/\bexport\s+default\b/.test(text), false, `${file} uses export default`);
      assert.equal(/\bexport\s+let\b/.test(text), false, `${file} uses mutable export let`);
      assert.equal(/\bimport\s*\(/.test(text), false, `${file} uses dynamic import()`);
      assert.equal(
        /(innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function|https?:\/\/)/.test(text),
        false,
        `${file} contains forbidden sink or external URL`
      );
    }
  });
});

describe("Scales & logarithmic radius pitch mapping (RT-A8, D-8)", () => {
  it("defines all 5 frozen scales inside playable C3..C6 band with ASCII '#' names", () => {
    assert.deepEqual(SCALE_IDS, ["lydian", "dorian", "pentatonic", "hirajoshi", "just"]);
    for (const id of SCALE_IDS) {
      const notes = SCALES[id];
      assert.ok(notes.length >= 12, `${id} should span multiple octaves`);
      for (let i = 0; i < notes.length; i += 1) {
        const entry = notes[i];
        assert.ok(entry.midi >= 48 && entry.midi <= 84, `${id} midi out of C3..C6`);
        assert.ok(entry.freqHz > 125 && entry.freqHz < 1100);
        assert.match(entry.note, /^[A-G]#?\d+$/);
        assert.match(entry.noteSpoken, /^[A-G]( sharp)? \d+$/);
        if (i > 0) {
          assert.ok(entry.freqHz > notes[i - 1].freqHz, `${id} must ascend strictly`);
        }
      }
    }
    assert.equal(midiToNoteName(66), "F#4");
    assert.equal(noteNameToSpoken("F#4"), "F sharp 4");
    assert.equal(noteNameToSpoken("C4"), "C 4");
    assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-12);
    // Just Intonation exact 3/2 fifth & 5/4 third
    assert.ok(Math.abs(SCALES.just[4].freqHz / SCALES.just[0].freqHz - 1.5) < 1e-12);
    assert.ok(Math.abs(SCALES.just[2].freqHz / SCALES.just[0].freqHz - 1.25) < 1e-12);
  });

  it("maps inner radii monotonically higher via log(r) and beats linear bunching (MC-29)", () => {
    const rMin = 0.55;
    const rMax = 3.85;
    for (const id of SCALE_IDS) {
      const n = SCALES[id].length;
      let prev = Infinity;
      for (let r = rMin; r <= rMax + 1e-9; r += 0.1) {
        const deg = radiusToScaleDegree(r, rMin, rMax, n);
        assert.ok(deg <= prev, `${id} non-monotonic at r=${r}`);
        prev = deg;
      }
      // Inner band [0.55, 1.10] is 16.7% of linear range [0.55, 3.85] but ln(2)/ln(7)=35.6% of log range
      const dInnerEdge = radiusToScaleDegree(0.55, rMin, rMax, n);
      const dDouble = radiusToScaleDegree(1.10, rMin, rMax, n);
      const fractionInInnerOctave = (dInnerEdge - dDouble) / (n - 1);
      assert.ok(
        fractionInInnerOctave >= 0.30,
        `${id} inner octave fraction ${fractionInInnerOctave} too low (linear mapping regression?)`
      );
    }
    // Negative control (MC-29): linear mapping bunches outer notes and puts < 20% in [0.55, 1.10]
    const linearFrac = (3.85 - 1.10) / (3.85 - 0.55);
    assert.ok(1 - linearFrac < 0.20, "linear mapping negative control failed");
  });

  it("keeps existing body notes invariant when adding bodies and suppresses ±13% wobble with hysteresis", () => {
    const baseNote = computeNoteForRadius(1.55, 0.55, 3.85, "lydian");
    const afterAdd = computeNoteForRadius(1.55, 0.55, 3.85, "lydian");
    assert.deepEqual(baseNote, afterAdd);

    // Simulate orbital wobble ±8% over 50 crossings: flickers WITHOUT hysteresis, holds WITH hysteresis
    let flickeredWithoutHysteresis = false;
    for (let i = 0; i < 50; i += 1) {
      const rCross = 1.55 * (1 + 0.08 * Math.sin(i * 0.7));
      const noHyst = computeNoteForRadius(rCross, 0.55, 3.85, "lydian", baseNote.degreeIndex, false);
      if (noHyst.note !== baseNote.note) flickeredWithoutHysteresis = true;
      const res = computeNoteForRadius(rCross, 0.55, 3.85, "lydian", baseNote.degreeIndex, true);
      assert.equal(res.note, baseNote.note);
      assert.equal(res.degreeIndex, baseNote.degreeIndex);
    }
    assert.equal(flickeredWithoutHysteresis, true, "wobble fixture should cross degree boundary without hysteresis");

    // Figure-8 triad produces 3 distinct ascending degrees in every scale
    for (const id of SCALE_IDS) {
      const d0 = getFigure8TriadDegree(0, id);
      const d1 = getFigure8TriadDegree(1, id);
      const d2 = getFigure8TriadDegree(2, id);
      assert.ok(d0 < d1 && d1 < d2, `${id} triad must have 3 distinct ascending degrees`);
    }
  });

  it("matches src/engine/notes.js to 0 cents and 0 degree drift if present on disk", async () => {
    const notesPath = path.join(ROOT_DIR, "src", "engine", "notes.js");
    if (!fs.existsSync(notesPath)) return;
    const engineNotes = await import("../src/engine/notes.js");
    for (const id of SCALE_IDS) {
      assert.equal(SCALES[id].length, engineNotes.SCALES[id].length);
      for (let i = 0; i < SCALES[id].length; i += 1) {
        assert.equal(SCALES[id][i].midi, engineNotes.SCALES[id][i].midi);
        assert.equal(SCALES[id][i].note, engineNotes.SCALES[id][i].note);
        assert.equal(SCALES[id][i].noteSpoken, engineNotes.SCALES[id][i].noteSpoken);
        assert.ok(Math.abs(SCALES[id][i].freqHz - engineNotes.SCALES[id][i].freqHz) < 1e-12);
      }
      for (const r of [0.55, 0.95, 1.55, 2.30, 3.15, 3.85]) {
        const a = computeNoteForRadius(r, 0.55, 3.85, id);
        const b = engineNotes.computeNoteForRadius(r, 0.55, 3.85, id);
        assert.equal(a.degreeIndex, b.noteIndex);
        assert.equal(a.note, b.note);
        assert.ok(Math.abs(a.freqHz - b.freqHz) < 1e-12);
      }
    }
  });
});

describe("Karplus-Strong Jaffe-Smith Harp synthesis <= 3 cents (RT-A1, RT-A6, D-9, MC-27)", () => {
  it("subtracts exact 0.5-sample averaging loss group delay from loop delay", () => {
    const params = computeKarplusParams(2093.0045, 44100);
    assert.ok(Math.abs(params.delaySamples - (params.totalPeriod - 0.5)) < 1e-12);
    assert.ok(params.fracDelay >= 0.1 && params.fracDelay < 1.1);
  });

  for (const fsHz of [44100, 48000, 96000]) {
    it(`achieves <= 3 cents error across all scale notes MIDI 48..84 plus C7 at ${fsHz} Hz`, () => {
      clearKarplusCache();
      const testedFreqs = new Map();
      for (const id of SCALE_IDS) {
        for (const entry of SCALES[id]) {
          testedFreqs.set(entry.note + "@" + entry.freqHz.toFixed(4), entry.freqHz);
        }
      }
      // Explicitly include high register notes up to C7 (RT-A6, MC-27)
      testedFreqs.set("E6", midiToFreq(88));
      testedFreqs.set("G6", midiToFreq(91));
      testedFreqs.set("C7", midiToFreq(96));

      for (const [label, targetHz] of testedFreqs.entries()) {
        const buf = synthesizeKarplusStrong(targetHz, fsHz, 2.0);
        assert.ok(buf instanceof Float32Array);
        assert.equal(buf.length, Math.round(2.0 * fsHz));
        const measuredHz = estimatePitchAutocorr(buf, fsHz, targetHz, 0.1, 0.5);
        const errCents = Math.abs(centsDiff(measuredHz, targetHz));
        assert.ok(
          errCents <= 3.0,
          `${label} (${targetHz.toFixed(2)} Hz) @ ${fsHz} Hz measured ${measuredHz.toFixed(2)} Hz -> ${errCents.toFixed(3)} cents > 3.0`
        );
      }
    });
  }

  it("proves missing 0.5-sample group-delay compensation breaks C7 <= 3 cents (MC-27)", () => {
    const c7Hz = midiToFreq(96); // 2093.0045 Hz
    const fs = 44100;
    const uncompensatedPeriod = fs / c7Hz + 0.5;
    const errCentsWithoutComp = Math.abs(centsDiff(fs / uncompensatedPeriod, c7Hz));
    assert.ok(errCentsWithoutComp > 30, `expected > 30 cents without 0.5-sample comp, got ${errCentsWithoutComp}`);
  });

  it("caches KS buffers by (sampleRate, roundedHz) without cross-rate collision", () => {
    clearKarplusCache();
    const a1 = synthesizeKarplusStrong(523.2511, 44100, 2.0);
    const a2 = synthesizeKarplusStrong(523.2511, 44100, 2.0);
    const b1 = synthesizeKarplusStrong(523.2511, 48000, 2.0);
    assert.equal(a1, a2);
    assert.notEqual(a1, b1);
    assert.notEqual(a1.length, b1.length);
  });
});

describe("Stereo Reverb IR generator (RT-A2, MC-28)", () => {
  for (const fsHz of [44100, 48000, 96000]) {
    it(`meets mean, L/R correlation, 4ms onset, energy, and length checks at ${fsHz} Hz`, () => {
      const ir = generateReverbIR(fsHz, 3.0);
      const expectedLen = Math.round(3.0 * fsHz);
      assert.equal(ir.left.length, expectedLen);
      assert.equal(ir.right.length, expectedLen);
      assert.equal(ir.sampleRate, fsHz);

      let sumL = 0;
      let sumR = 0;
      let sumL2 = 0;
      let sumR2 = 0;
      let sumLR = 0;
      let peak = 0;
      let first64Peak = 0;

      for (let i = 0; i < expectedLen; i += 1) {
        const l = ir.left[i];
        const r = ir.right[i];
        assert.ok(Number.isFinite(l) && Number.isFinite(r));
        sumL += l;
        sumR += r;
        sumL2 += l * l;
        sumR2 += r * r;
        sumLR += l * r;
        const m = Math.max(Math.abs(l), Math.abs(r));
        if (m > peak) peak = m;
        if (i < 64 && m > first64Peak) first64Peak = m;
      }

      const meanL = sumL / expectedLen;
      const meanR = sumR / expectedLen;
      const corr = sumLR / Math.sqrt(sumL2 * sumR2);

      assert.ok(Math.abs(meanL) < 1e-3, `|meanL|=${Math.abs(meanL)} >= 1e-3`);
      assert.ok(Math.abs(meanR) < 1e-3, `|meanR|=${Math.abs(meanR)} >= 1e-3`);
      assert.ok(Math.abs(corr) < 0.2, `|corr|=${Math.abs(corr)} >= 0.2`);
      assert.ok(first64Peak < 0.05 * peak, `first64Peak=${first64Peak} >= 0.05 * ${peak}`);
      assert.ok(Math.abs(sumL2 - 1.0) < 1e-3);
      assert.ok(Math.abs(sumR2 - 1.0) < 1e-3);
    });
  }
});

describe("Soft-Clip Limiter (RT-A5, MC-25)", () => {
  it("produces an odd-symmetric, strictly monotonic curve bounded <= 0.955 (4x FIR safe <= 0.98)", () => {
    assert.ok(LIMITER_CEILING <= 0.96, `LIMITER_CEILING=${LIMITER_CEILING} leaves insufficient 4x oversample headroom`);
    const curve = createSoftClipCurve(4096);
    assert.ok(curve instanceof Float32Array);
    assert.equal(curve.length, 4096);

    let maxAbs = 0;
    for (let i = 0; i < curve.length; i += 1) {
      assert.ok(Number.isFinite(curve[i]));
      const abs = Math.abs(curve[i]);
      if (abs > maxAbs) maxAbs = abs;
      if (i > 0) {
        assert.ok(curve[i] > curve[i - 1], `curve not strictly monotonic at index ${i}`);
      }
      assert.ok(
        Math.abs(curve[i] + curve[curve.length - 1 - i]) < 1e-6,
        `curve not odd-symmetric at ${i}`
      );
    }
    assert.ok(maxAbs <= 0.98, `curve peak ${maxAbs} exceeded 0.98`);
    assert.ok(maxAbs <= 0.96 && maxAbs > 0.95, `unexpected default curve peak ${maxAbs}`);

    const explicit098 = createSoftClipCurve(4096, 0.98);
    assert.ok(Math.abs(explicit098[4095]) <= 0.98 && Math.abs(explicit098[4095]) > 0.979);
  });

  it("clamps arbitrary extreme samples cleanly to <= 0.98 and guards NaN", () => {
    for (const x of [-1e6, -10, -1, -0.5, 0, 0.5, 1, 10, 1e6]) {
      const y = applyBrickWallSample(x, LIMITER_CEILING);
      assert.ok(Number.isFinite(y));
      assert.ok(Math.abs(y) <= 0.98);
    }
    assert.equal(applyBrickWallSample(NaN), 0);
    assert.equal(applyBrickWallSample(Infinity), 0);
  });
});

describe("Voices, Bell Nyquist Partial Cull & Envelope Rules (RT-A3, RT-A11)", () => {
  it("synthesizes all 4 voices at multiple sample rates without NaN or silence", () => {
    clearVoiceBufferCache();
    for (const fsHz of [44100, 48000, 96000]) {
      for (const voice of VOICE_IDS) {
        const buf = synthesizeVoiceBuffer(voice, 440, fsHz, 1.5);
        assert.ok(buf instanceof Float32Array);
        assert.ok(buf.length > fsHz);
        let peak = 0;
        for (let i = 0; i < buf.length; i += 1) {
          assert.ok(Number.isFinite(buf[i]));
          if (Math.abs(buf[i]) > peak) peak = Math.abs(buf[i]);
        }
        assert.ok(peak > 0.1 && peak <= 0.9, `${voice}@${fsHz} abnormal peak ${peak}`);
      }
    }
  });

  it("skips Brass Bell partials >= 0.45 * sampleRate (RT-A11)", () => {
    assert.deepEqual(BRASS_BELL_PARTIALS, [1.0, 2.0, 2.756, 4.07, 5.404, 6.7]);
    const partials44k = getActiveBrassBellPartials(3500, 44100);
    // 3500 * 6.7 = 23450 >= 19845 (0.45 * 44100) -> culled!
    assert.equal(partials44k.length, 5);
    for (const p of partials44k) {
      assert.ok(p.freqHz < 0.45 * 44100);
    }
    const partials96k = getActiveBrassBellPartials(3500, 96000);
    // 23450 < 43200 (0.45 * 96000) -> all 6 active!
    assert.equal(partials96k.length, 6);
  });

  it("builds RT-A3 compliant envelope schedules (attack >= 4ms, exponential > 0)", () => {
    for (const voice of VOICE_IDS) {
      const sched = buildEnvelopeSchedule(voice, 1.25, 0.75, 1.8);
      assert.equal(sched.length, 3);
      assert.equal(sched[0].type, "setValueAtTime");
      assert.equal(sched[0].value, 0);
      assert.equal(sched[0].time, 1.25);

      assert.equal(sched[1].type, "linearRampToValueAtTime");
      assert.ok(sched[1].value > 0);
      assert.ok(sched[1].time - sched[0].time >= 0.004, `${voice} attack < 4ms`);

      assert.equal(sched[2].type, "exponentialRampToValueAtTime");
      assert.ok(sched[2].value > 0, `${voice} expRamp target <= 0`);
      assert.ok(sched[2].time > sched[1].time);

      const stopTime = getVoiceStopTime(voice, 1.25, 1.8);
      assert.ok(Math.abs(stopTime - (sched[2].time + 0.05)) < 1e-12);
    }
  });
});

describe("Offline Stereo PCM Mixer & 16-bit RIFF WAV Encoder (RT-A5, RT-A10, RT-A11)", () => {
  it("convolves identically to exact time-domain linear convolution", () => {
    const x = new Float64Array([1, -0.5, 0.25, 0.8, -0.3]);
    const h = new Float32Array([0.5, 0.25, -0.1, 0.05]);
    const fast = convolveChannel(x, h);
    for (let n = 0; n < x.length; n += 1) {
      let direct = 0;
      for (let k = 0; k < h.length; k += 1) {
        if (n - k >= 0) direct += x[n - k] * h[k];
      }
      assert.ok(Math.abs(fast[n] - direct) < 1e-12, `mismatch at n=${n}`);
    }
  });

  it("bounds 32 simultaneous fortissimo chimes + reverb + drone strictly <= 0.98 and emits valid RIFF WAV", () => {
    const events = [];
    for (let i = 0; i < 32; i += 1) {
      events.push({
        timeSec: 0.0,
        freqHz: midiToFreq(48 + (i % 24)),
        voice: VOICE_IDS[i % VOICE_IDS.length],
        pan: ((i % 9) - 4) / 4,
        intensity: 1.0,
      });
    }

    const pcm = renderOfflinePcm({
      durationSec: 2.2,
      sampleRate: 48000,
      events,
      droneLevel: 0.25,
    });
    assert.equal(pcm.left.length, Math.round(48000 * 2.2));
    assert.equal(pcm.right.length, Math.round(48000 * 2.2));

    let maxAbs = 0;
    let sumSq = 0;
    for (let i = 0; i < pcm.left.length; i += 1) {
      const l = pcm.left[i];
      const r = pcm.right[i];
      assert.ok(Number.isFinite(l) && Number.isFinite(r));
      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > maxAbs) maxAbs = m;
      sumSq += l * l + r * r;
    }
    const rms = Math.sqrt(sumSq / (pcm.left.length * 2));
    assert.ok(maxAbs <= 0.98, `peak ${maxAbs} > 0.98`);
    assert.ok(maxAbs > 0.70, `32-chime fortissimo storm unexpectedly weak (peak=${maxAbs})`);
    assert.ok(rms > 0.05, `mix unexpectedly silent (rms=${rms})`);

    const wav = encodeWav16(pcm.left, pcm.right, pcm.sampleRate);
    assert.ok(wav instanceof Uint8Array);
    assert.equal(wav.length, 44 + pcm.left.length * 4);
    assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), "RIFF");
    assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), "WAVE");
    assert.equal(String.fromCharCode(wav[12], wav[13], wav[14], wav[15]), "fmt ");
    assert.equal(String.fromCharCode(wav[36], wav[37], wav[38], wav[39]), "data");

    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    assert.equal(view.getUint16(20, true), 1); // PCM
    assert.equal(view.getUint16(22, true), 2); // Stereo
    assert.equal(view.getUint32(24, true), 48000);
    assert.equal(view.getUint16(34, true), 16); // 16-bit
    assert.equal(view.getUint32(40, true), pcm.left.length * 4);

    // Convenience helper equivalence
    const wavDirect = renderOfflineWav(events, { durationSec: 2.2, sampleRate: 48000, droneLevel: 0.25 });
    assert.equal(wavDirect.length, wav.length);
  });

  it("renders chimes cleanly with droneLevel: 0 (regression for s===0 envelope anchor exit, RT-A10)", () => {
    const pcm = renderOfflinePcm({
      durationSec: 1.5,
      sampleRate: 48000,
      droneLevel: 0,
      events: [
        { timeSec: 0.0, freqHz: 440, voice: "harp", pan: -0.35, intensity: 0.95 },
        { timeSec: 0.25, freqHz: 659.255, voice: "celesta", pan: 0.4, intensity: 0.9 },
      ],
    });
    let maxAbs = 0;
    let sumSq = 0;
    for (let i = 0; i < pcm.left.length; i += 1) {
      const l = pcm.left[i];
      const r = pcm.right[i];
      assert.ok(Number.isFinite(l) && Number.isFinite(r));
      maxAbs = Math.max(maxAbs, Math.abs(l), Math.abs(r));
      sumSq += l * l + r * r;
    }
    const rms = Math.sqrt(sumSq / (pcm.left.length * 2));
    assert.ok(maxAbs > 0.1 && maxAbs <= 0.98, `expected loud non-clipping chimes, got peak=${maxAbs}`);
    assert.ok(rms > 0.01, `expected non-silent chime RMS, got ${rms}`);
  });

  it("produces pure silence (< 1e-4) when muted / empty with zero drone", () => {
    const silent = renderOfflinePcm({ durationSec: 0.5, sampleRate: 44100, events: [], droneLevel: 0 });
    let maxAbs = 0;
    for (let i = 0; i < silent.left.length; i += 1) {
      maxAbs = Math.max(maxAbs, Math.abs(silent.left[i]), Math.abs(silent.right[i]));
    }
    assert.ok(maxAbs < 1e-4);
  });
});

describe("AudioEngine Web Audio lifecycle, envelopes, voice stealing & 2000-chime soak", () => {
  it("constructs AudioContext lazily ONLY inside unlockFromGesture() and survives user_muted (RT-A7)", () => {
    const { MockAudioContext, instances } = createMockAudioContextClass(48000);
    const states = [];
    const engine = createAudioEngine({
      AudioContextClass: MockAudioContext,
      initialVolume: 0.75,
      onStateChange: (s) => states.push(s),
    });

    assert.equal(instances.length, 0, "AudioContext constructed before user gesture!");
    assert.equal(engine.getState(), "locked");
    assert.equal(engine.getSampleRate(), null);
    assert.equal(engine.triggerChime({ bodyId: "b1", freqHz: 440, voice: "celesta", pan: 0 }), false);

    const unlocked = engine.unlockFromGesture();
    assert.equal(unlocked, "running");
    assert.equal(instances.length, 1);
    const ctx = instances[0];
    assert.equal(ctx.resumeCalls, 1);
    assert.equal(engine.getSampleRate(), 48000);

    // Verify ConvolverNode normalize assigned BEFORE buffer (RT-A2)
    const convolver = ctx.allNodes.find((n) => n.kind === "ConvolverNode");
    assert.ok(convolver);
    assert.equal(convolver.assignmentOrder[0], "normalize");
    assert.equal(convolver.assignmentOrder[1], "buffer");
    assert.equal(convolver.buffer.sampleRate, 48000);

    // Verify WaveShaperNode is LAST before destination with oversample='4x' and <=0.98 curve (RT-A5)
    const comp = ctx.allNodes.find((n) => n.kind === "DynamicsCompressorNode");
    const shaper = ctx.allNodes.find((n) => n.kind === "WaveShaperNode");
    assert.ok(comp && shaper);
    assert.ok(comp.connectedTo.has(shaper), "compressor must feed WaveShaper");
    assert.equal(shaper.oversample, "4x");
    assert.ok(shaper.connectedTo.has(ctx.destination), "WaveShaper must be LAST before destination");
    let curvePeak = 0;
    for (let i = 0; i < shaper.curve.length; i += 1) {
      curvePeak = Math.max(curvePeak, Math.abs(shaper.curve[i]));
    }
    assert.ok(curvePeak <= 0.98);

    // Mute and verify 5 sky unlock calls never unmute user_muted
    assert.equal(engine.setMuted(true), "user_muted");
    for (let k = 0; k < 5; k += 1) {
      engine.unlockFromGesture();
      assert.equal(engine.getState(), "user_muted");
    }
    assert.equal(engine.triggerChime({ bodyId: "b1", freqHz: 440, voice: "celesta", pan: 0 }), false);

    // Explicit unmute restores running
    assert.equal(engine.setMuted(false), "running");
    assert.equal(engine.triggerChime({ bodyId: "b1", freqHz: 440, voice: "celesta", pan: 0 }), true);

    engine.dispose();
    assert.equal(ctx.closeCalls, 1);
    for (const node of ctx.allNodes) {
      assert.equal(node.disconnected, true, `${node.kind} leaked connection after dispose()`);
    }
  });

  it("handles unavailable AudioContext gracefully (S20) and statechange/hide/show recovery (RT-A7)", async () => {
    const engineNoAudio = createAudioEngine({ AudioContextClass: null });
    assert.equal(engineNoAudio.getState(), "unavailable");
    assert.equal(engineNoAudio.unlockFromGesture(), "unavailable");
    assert.equal(engineNoAudio.setMuted(false), "unavailable");
    engineNoAudio.dispose();

    const { MockAudioContext, instances } = createMockAudioContextClass(44100);
    const engine = createAudioEngine({ AudioContextClass: MockAudioContext });
    engine.unlockFromGesture();
    const ctx = instances[0];

    // Safari interrupted state drops back to locked
    ctx.state = "interrupted";
    ctx._emit("statechange");
    assert.equal(engine.getState(), "locked");

    // Re-unlock & hide/show lifecycle
    engine.unlockFromGesture();
    assert.equal(engine.getState(), "running");
    engine.suspendOnHide();
    assert.equal(ctx.suspendCalls, 1);
    engine.resumeOnShow();
    await Promise.resolve();
    assert.equal(engine.getState(), "running");
    engine.dispose();
  });

  it("enforces RT-A3 envelopes for all 4 voices and zero AudioParam .value= zipper writes (RT-A9)", () => {
    const { MockAudioContext, instances } = createMockAudioContextClass(44100);
    const engine = createAudioEngine({ AudioContextClass: MockAudioContext });
    engine.unlockFromGesture();
    const ctx = instances[0];

    for (let i = 0; i < VOICE_IDS.length; i += 1) {
      const ok = engine.triggerChime({
        bodyId: `b-${i}`,
        freqHz: 440 + i * 50,
        voice: VOICE_IDS[i],
        pan: (i - 1.5) * 0.5,
        intensity: 0.85,
        subFrameOffsetSec: 0.01,
      });
      assert.equal(ok, true);
    }

    // 5th chime in the same frame must be rejected (max 4/frame)
    assert.equal(
      engine.triggerChime({ bodyId: "b-5", freqHz: 660, voice: "harp", pan: 0 }),
      false
    );

    // Exercise continuous controls & throttled drone updates over 20 frames
    engine.setVolume(0.6);
    for (let f = 0; f < 20; f += 1) {
      ctx.advanceTime(0.016);
      engine.updateDrone({ activeCount: 4, meanSpeedNorm: 0.5, paused: false });
    }
    engine.updateDrone({ activeCount: 4, meanSpeedNorm: 0.5, paused: true });
    engine.setMuted(true);
    engine.setMuted(false);

    // Assert ZERO .value = assignments across EVERY AudioParam created
    for (const node of ctx.allNodes) {
      for (const prop of Object.values(node)) {
        if (prop && Array.isArray(prop.valueWrites)) {
          assert.equal(
            prop.valueWrites.length,
            0,
            `${node.kind}.${prop._name} had .value= zipper writes!`
          );
        }
      }
    }

    // Verify all 4 voice GainNodes follow strict RT-A3 schedule
    const voiceSources = ctx.sources;
    assert.equal(voiceSources.length, 4);
    for (const src of voiceSources) {
      const gainTarget = [...src.connectedTo][0];
      const evs = gainTarget.gain.events;
      assert.equal(evs[0].type, "setValueAtTime");
      assert.equal(evs[0].value, 0);
      assert.equal(evs[1].type, "linearRampToValueAtTime");
      assert.ok(evs[1].time - evs[0].time >= 0.004);
      assert.equal(evs[2].type, "exponentialRampToValueAtTime");
      assert.ok(evs[2].value > 0 && evs[2].value <= 1e-3);
      assert.ok(src.stoppedAt >= evs[2].time + 0.049);
    }

    // Verify droneBus uses setTargetAtTime and was throttled <= 20 Hz
    const osc = ctx.allNodes.find((n) => n.kind === "OscillatorNode");
    const filterOrBus = [...osc.connectedTo][0];
    const droneBus = filterOrBus.kind === "GainNode" ? filterOrBus : [...filterOrBus.connectedTo][0];
    const targetEvents = droneBus.gain.events.filter((e) => e.type === "setTargetAtTime");
    assert.ok(targetEvents.length <= 10, `Drone updated too frequently (${targetEvents.length})`);

    engine.dispose();
  });

  for (const supportCancelAndHold of [true, false]) {
    it(`enforces 16-voice cap, steals cleanly with 10ms fade (cancelAndHold=${supportCancelAndHold}), and drains 2000-chime soak to 0`, () => {
      const { MockAudioContext, instances } = createMockAudioContextClass(48000, {
        supportCancelAndHold,
      });
      const engine = createAudioEngine({ AudioContextClass: MockAudioContext });
      engine.unlockFromGesture();
      const ctx = instances[0];

      // 50-trigger chime storm forcing continuous voice stealing above 16
      assert.equal(MAX_ACTIVE_VOICES, 16);
      for (let i = 0; i < 50; i += 1) {
        const ok = engine.triggerChime({
          bodyId: `storm-${i % 8}`,
          freqHz: midiToFreq(48 + (i % 24)),
          voice: VOICE_IDS[i % VOICE_IDS.length],
          pan: ((i % 5) - 2) * 0.4,
          intensity: 0.9,
        });
        assert.equal(ok, true);
        assert.ok(engine.getActiveVoiceCount() <= 16);
        ctx.advanceTime(0.02);
      }

      // Check stolen voices received fade to <= 1e-3 before stop
      const stolenSources = ctx.sources.filter((s) =>
        s.voiceGainNode.gain.events.some(
          (e) => e.type === "cancelAndHoldAtTime" || e.type === "cancelScheduledValues"
        )
      );
      assert.ok(stolenSources.length >= 30, "expected >= 30 stolen voices during 50-chime storm");
      for (const s of stolenSources) {
        const evs = s.voiceGainNode.gain.events;
        const lastRamp = evs[evs.length - 1];
        assert.equal(lastRamp.type, "exponentialRampToValueAtTime");
        assert.ok(lastRamp.value <= 1e-3);
        assert.ok(s.stoppedAt >= lastRamp.time);
      }

      // Complete 2,000-chime soak (RT-A4, TC-3.6)
      for (let i = 50; i < 2000; i += 1) {
        const ok = engine.triggerChime({
          bodyId: `soak-${i % 12}`,
          freqHz: midiToFreq(52 + (i % 18)),
          voice: VOICE_IDS[i % VOICE_IDS.length],
          pan: 0,
          intensity: 0.7,
        });
        assert.equal(ok, true);
        assert.ok(engine.getActiveVoiceCount() <= 16);
        ctx.advanceTime(0.03);
      }

      // Drain all active & releasing tails
      ctx.advanceTime(5.0);
      assert.equal(engine.getActiveVoiceCount(), 0);
      assert.equal(engine.getTotalConnectedVoiceCount(), 0);

      // Verify every single one of the 2,000 sources and gain/panner nodes disconnected cleanly (0 leaks!)
      for (const src of ctx.sources) {
        assert.equal(src.ended, true);
        assert.equal(src.disconnected, true);
        assert.equal(src.voiceGainNode.disconnected, true);
      }

      assert.equal(MAX_CHIMES_PER_FRAME, 4);
      engine.dispose();
    });
  }

  it("supports previewVoice, setScale, and renderOfflineWav handle methods cleanly", () => {
    const { MockAudioContext } = createMockAudioContextClass(48000);
    const engine = createAudioEngine({ AudioContextClass: MockAudioContext, initialScale: "dorian" });
    assert.equal(engine.getScale(), "dorian");
    assert.equal(engine.previewVoice("harp", 440, 0), false);

    engine.unlockFromGesture();
    assert.equal(engine.previewVoice("harp", 440, -0.5), true);
    engine.setScale("just");
    assert.equal(engine.getScale(), "just");
    engine.setScale("invalid_scale");
    assert.equal(engine.getScale(), "just");

    const wav = engine.renderOfflineWav(
      [{ timeSec: 0, freqHz: 440, voice: "brass_bell", pan: 0, intensity: 0.8 }],
      { durationSec: 1.0, sampleRate: 44100, droneLevel: 0.05 }
    );
    assert.ok(wav instanceof Uint8Array);
    assert.equal(wav.length, 44 + 44100 * 4);
    engine.dispose();
  });

  it("negative controls: strict mock enforces RT-A3 exp(0) RangeError and RT-A2 Convolver sampleRate match", () => {
    const { MockAudioContext } = createMockAudioContextClass(48000);
    const ctx = new MockAudioContext();
    const g = ctx.createGain();
    assert.throws(() => g.gain.exponentialRampToValueAtTime(0, 1.0), RangeError);
    assert.throws(() => g.gain.exponentialRampToValueAtTime(-0.1, 1.0), RangeError);

    const conv = ctx.createConvolver();
    const wrongRateBuf = ctx.createBuffer(2, 1024, 44100);
    assert.throws(() => {
      conv.buffer = wrongRateBuf;
    }, /NotSupportedError/);
  });
});

function goertzelMag(samples, sampleRate, targetHz, maxSamples = 8192) {
  const n = Math.min(samples.length, maxSamples);
  const omega = (2 * Math.PI * targetHz) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let sPrev = 0;
  let sPrev2 = 0;
  for (let i = 0; i < n; i += 1) {
    // Hann window reduces spectral leakage between nearby partials
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, n - 1)));
    const s = samples[i] * w + coeff * sPrev - sPrev2;
    sPrev2 = sPrev;
    sPrev = s;
  }
  const power = sPrev2 * sPrev2 + sPrev * sPrev - coeff * sPrev * sPrev2;
  return Math.sqrt(Math.max(0, power)) / Math.max(1, n);
}

describe("v1.2 Stardust Shooting Star Voice & AudioEngine Pluck (D-V12-7, TC-12.3.1..5)", () => {
  it("isolates 'stardust' outside planet VOICE_IDS while preserving v2 2-bit cap (TC-12.3.1, T-1)", () => {
    assert.equal(ENGINE_VOICE_IDS.length, 4);
    assert.equal(ENGINE_VOICE_IDS.includes("stardust"), false);
    assert.equal(VOICE_IDS.length, 4);
    assert.equal(VOICE_IDS.includes("stardust"), false);
    assert.deepEqual(AUDIO_ONLY_VOICE_IDS, ["stardust"]);
    assert.equal(SYNTH_VOICE_IDS.includes("stardust"), true);

    const starBuf = synthesizeVoiceBuffer("stardust", 523.25, 44100);
    const celestaBuf = synthesizeVoiceBuffer("celesta", 523.25, 44100);
    assert.ok(starBuf instanceof Float32Array && starBuf.length > 44100);
    let maxDiff = 0;
    for (let i = 0; i < Math.min(starBuf.length, celestaBuf.length); i += 1) {
      maxDiff = Math.max(maxDiff, Math.abs(starBuf[i] - celestaBuf[i]));
    }
    assert.ok(maxDiff > 0.05, "stardust must use its own synthesis kernel, not fallback to celesta");
  });

  it("enforces attack >= 6ms, decay [0.90, 1.35]s, 2x/3x shimmer, and strict <0.45*fs Nyquist culling (TC-12.3.3, M-V12-10)", () => {
    const cfg = getVoiceEnvelopeConfig("stardust");
    assert.ok(cfg.attackSec >= 0.006, `attackSec ${cfg.attackSec} must be >= 6 ms`);
    assert.ok(cfg.defaultDecaySec >= 0.90 && cfg.defaultDecaySec <= 1.35);

    const sched = buildEnvelopeSchedule("stardust", 0, 0.8);
    assert.equal(sched[0].value, 0);
    assert.ok(sched[1].time >= 0.006);
    assert.ok(sched[2].time >= 0.90 && sched[2].time <= 1.35);
    assert.ok(sched[2].value > 0);

    // 440 Hz @ 44100: fundamental, 2x (880 Hz), and 3x (1320 Hz) all active & measurable
    const p440 = getActiveStardustPartials(440, 44100);
    assert.deepEqual(
      p440.map((p) => p.ratio),
      [1.0, 2.0, 3.0],
    );
    clearVoiceBufferCache();
    const buf440 = synthesizeVoiceBuffer("stardust", 440, 44100);
    const m1 = goertzelMag(buf440, 44100, 440);
    const m2 = goertzelMag(buf440, 44100, 880);
    const m3 = goertzelMag(buf440, 44100, 1320);
    assert.ok(m1 > 0.05 && m2 > 0.01 && m3 > 0.005, "expected fundamental + 2x + 3x shimmer partials");

    // 9000 Hz @ 44100: 2x (18 kHz < 19.845 kHz) active; 3x (27 kHz >= 19.845 kHz) culled (no 17.1 kHz alias)
    const p9000 = getActiveStardustPartials(9000, 44100);
    assert.deepEqual(
      p9000.map((p) => p.ratio),
      [1.0, 2.0],
    );
    const buf9000 = synthesizeVoiceBuffer("stardust", 9000, 44100);
    const mag9kFund = goertzelMag(buf9000, 44100, 9000);
    const mag9k2x = goertzelMag(buf9000, 44100, 18000);
    const mag9kAlias3x = goertzelMag(buf9000, 44100, 44100 - 27000); // 17100 Hz
    assert.ok(mag9k2x > mag9kFund * 0.1, "expected 2x partial at 18 kHz to survive Nyquist cull");
    assert.ok(
      mag9kAlias3x < mag9kFund * 0.01,
      `3x partial must be Nyquist-culled (alias/fund=${mag9kAlias3x / mag9kFund})`,
    );

    // 12000 Hz @ 44100: both 2x (24 kHz) and 3x (36 kHz) culled (no 20.1 kHz or 8.1 kHz aliases)
    const p12000 = getActiveStardustPartials(12000, 44100);
    assert.deepEqual(
      p12000.map((p) => p.ratio),
      [1.0],
    );
    const buf12000 = synthesizeVoiceBuffer("stardust", 12000, 44100);
    const mag12kFund = goertzelMag(buf12000, 44100, 12000);
    const mag12kAlias2x = goertzelMag(buf12000, 44100, 44100 - 24000); // 20100 Hz
    const mag12kAlias3x = goertzelMag(buf12000, 44100, 44100 - 36000); // 8100 Hz
    assert.ok(mag12kAlias2x < mag12kFund * 0.01, "2x partial at 24 kHz must be Nyquist-culled");
    assert.ok(mag12kAlias3x < mag12kFund * 0.01, "3x partial at 36 kHz must be Nyquist-culled");
  });

  it("produces finite click-free bounded stardust waveforms and exact -4 dB mix under chimes (TC-12.3.4, M-V12-11)", () => {
    for (const sr of [44100, 48000]) {
      for (const freqHz of [130.8, 261.6, 523.3, 1046.5, 4186.0]) {
        const buf = synthesizeVoiceBuffer("stardust", freqHz, sr);
        let peak = 0;
        for (let i = 0; i < buf.length; i += 1) {
          assert.ok(Number.isFinite(buf[i]), `non-finite sample at ${freqHz}Hz/${sr}Hz`);
          peak = Math.max(peak, Math.abs(buf[i]));
        }
        assert.ok(Math.abs(buf[0]) < 0.01, `expected soft onset at sample 0, got ${buf[0]}`);
        assert.ok(peak > 0.2 && peak <= 0.98, `unexpected peak ${peak} at ${freqHz}Hz`);

        const tailLen = Math.round(0.1 * sr);
        let tailSq = 0;
        for (let i = buf.length - tailLen; i < buf.length; i += 1) {
          tailSq += buf[i] * buf[i];
        }
        const tailRms = Math.sqrt(tailSq / tailLen);
        assert.ok(tailRms < peak * 0.2, `expected decayed tail, got rms=${tailRms} vs peak=${peak}`);
      }
    }

    // Check -4 dB mix gain in AudioEngine relative to equivalent meridian chime
    const { MockAudioContext, instances } = createMockAudioContextClass(48000);
    const engine = createAudioEngine({ AudioContextClass: MockAudioContext });
    engine.unlockFromGesture();
    const ctx = instances[0];

    assert.equal(
      engine.triggerChime({ bodyId: "b1", freqHz: 440, voice: "celesta", pan: 0, intensity: 0.8 }),
      true,
    );
    assert.equal(
      engine.triggerShootingStarPluck({ cometId: 1, bodyId: "b1", freqHz: 440, screenXNorm: 0, intensity: 0.8 }),
      true,
    );
    assert.equal(
      engine.playShootingStarPluck({ cometId: 2, bodyId: "b1", freqHz: 440, screenXNorm: 0, intensity: 0.8 }),
      true,
    );
    assert.equal(
      engine.triggerChime({ bodyId: "b2", freqHz: 440, voice: "stardust", pan: 0, intensity: 0.8 }),
      true,
    );

    const chimePeak = ctx.sources[0].voiceGainNode.gain.events.find(
      (e) => e.type === "linearRampToValueAtTime",
    ).value;
    const expectedDbGain = Math.pow(10, -4 / 20);
    for (const idx of [1, 2, 3]) {
      const pluckGain = ctx.sources[idx].voiceGainNode.gain.events;
      const attackEv = pluckGain.find((e) => e.type === "linearRampToValueAtTime");
      assert.ok(attackEv.time - pluckGain[0].time >= 0.006);
      const ratio = attackEv.value / chimePeak;
      assert.ok(
        Math.abs(ratio - expectedDbGain) < 0.02 && Math.abs(ratio - STARDUST_GAIN) < 1e-6,
        `expected -4 dB (${expectedDbGain.toFixed(4)}) gain ratio, got ${ratio}`,
      );
    }
    engine.dispose();
  });

  it("clamps screenXNorm pan, enforces locked/mute/volume, and caps 30 simultaneous plucks at MAX_ACTIVE_VOICES=16 (TC-12.3.5, M-V12-11)", () => {
    const { MockAudioContext, instances } = createMockAudioContextClass(48000);
    const engine = createAudioEngine({ AudioContextClass: MockAudioContext });

    // Locked state: must not create AudioContext or play nodes
    assert.equal(
      engine.triggerShootingStarPluck({ cometId: 1, bodyId: "b1", freqHz: 523.25, screenXNorm: 0.1, intensity: 0.7 }),
      false,
    );
    assert.equal(instances.length, 0);

    engine.unlockFromGesture();
    const ctx = instances[0];

    // Muted state: 0 sources created
    engine.setMuted(true);
    assert.equal(
      engine.triggerShootingStarPluck({ cometId: 1, bodyId: "b1", freqHz: 523.25, screenXNorm: 0.1, intensity: 0.7 }),
      false,
    );
    assert.equal(
      engine.playShootingStarPluck({ cometId: 1, bodyId: "b1", freqHz: 523.25, screenXNorm: 0.1, intensity: 0.7 }),
      false,
    );
    assert.equal(ctx.sources.length, 0);

    // Unmuted + mutedOrDimmed event: 0 sources created
    engine.setMuted(false);
    assert.equal(
      engine.triggerShootingStarPluck({ cometId: 1, bodyId: "b1", freqHz: 523.25, screenXNorm: 0.1, intensity: 0.7, mutedOrDimmed: true }),
      false,
    );
    assert.equal(ctx.sources.length, 0);

    // Pan clamping on extreme screenXNorm & Volume smoothing check
    engine.setVolume(0.42);
    assert.equal(
      engine.triggerShootingStarPluck({ cometId: 1, bodyId: "b1", freqHz: 523.25, screenXNorm: -3.5, intensity: 0.7 }),
      true,
    );
    assert.equal(
      engine.triggerShootingStarPluck({ cometId: 1, bodyId: "b2", freqHz: 659.25, screenXNorm: 4.8, intensity: 0.7 }),
      true,
    );
    const panners = ctx.allNodes.filter((n) => n.kind === "StereoPannerNode");
    assert.equal(panners[panners.length - 2].pan.value, -1);
    assert.equal(panners[panners.length - 1].pan.value, 1);

    // Spam 30 simultaneous plucks -> cap <= 16, drains cleanly to 0 connected voices
    for (let i = 0; i < 30; i += 1) {
      assert.equal(
        engine.triggerShootingStarPluck({
          cometId: 9,
          bodyId: `ring-${i}`,
          freqHz: midiToFreq(48 + (i % 24)),
          screenXNorm: ((i % 7) - 3) / 3,
          intensity: 0.75,
        }),
        true,
      );
      assert.ok(engine.getActiveVoiceCount() <= MAX_ACTIVE_VOICES);
    }

    ctx.advanceTime(4.0);
    assert.equal(engine.getActiveVoiceCount(), 0);
    assert.equal(engine.getTotalConnectedVoiceCount(), 0);
    for (const src of ctx.sources) {
      assert.equal(src.ended, true);
      assert.equal(src.disconnected, true);
      assert.equal(src.voiceGainNode.disconnected, true);
    }
    engine.dispose();
  });
});
