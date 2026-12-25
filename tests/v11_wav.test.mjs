import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ARM_B_GAIN,
  WAV_DURATION_SEC,
  WAV_SAMPLE_RATE,
} from "../src/engine/constants.js";
import { createEngine } from "../src/engine/engine.js";
import { createAudioEngine } from "../src/audio/audio_engine.js";
import {
  convolveChannel,
  convolveChannelAsync,
  renderOfflinePcm,
  renderOfflineWav,
  renderOfflineWavAsync,
} from "../src/audio/dsp/offline_wav.js";
import { generateReverbIR } from "../src/audio/dsp/reverb_ir.js";
import { LIMITER_CEILING } from "../src/audio/dsp/limiter.js";
import { exportSkyWav } from "../src/audio/dsp/sky_export.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function createSpyParam(initialValue = 0) {
  let _val = initialValue;
  const calls = [];
  return {
    calls,
    get value() {
      return _val;
    },
    set value(v) {
      calls.push({ type: "valueAssign", value: v });
      _val = v;
    },
    setValueAtTime(v, time) {
      calls.push({ type: "setValueAtTime", value: v, time });
      _val = v;
    },
    linearRampToValueAtTime(v, time) {
      calls.push({ type: "linearRampToValueAtTime", value: v, time });
      _val = v;
    },
    exponentialRampToValueAtTime(v, time) {
      calls.push({ type: "exponentialRampToValueAtTime", value: v, time });
      _val = v;
    },
    setTargetAtTime(v, time, tc) {
      calls.push({ type: "setTargetAtTime", value: v, time, tc });
      _val = v;
    },
    cancelScheduledValues(time) {
      calls.push({ type: "cancelScheduledValues", time });
    },
    cancelAndHoldAtTime(time) {
      calls.push({ type: "cancelAndHoldAtTime", time });
    },
  };
}

function createSpyAudioContextClass() {
  return class SpyAudioContext {
    constructor() {
      this.sampleRate = 48000;
      this.currentTime = 1.0;
      this.state = "suspended";
      this.destination = {};
      this.sources = [];
    }
    resume() {
      this.state = "running";
      return Promise.resolve();
    }
    suspend() {
      this.state = "suspended";
      return Promise.resolve();
    }
    close() {
      this.state = "closed";
      return Promise.resolve();
    }
    createGain() {
      return { gain: createSpyParam(1), connect() {}, disconnect() {} };
    }
    createOscillator() {
      return { type: "sine", frequency: createSpyParam(440), connect() {}, disconnect() {}, start() {}, stop() {} };
    }
    createBiquadFilter() {
      return { type: "lowpass", frequency: createSpyParam(420), connect() {}, disconnect() {} };
    }
    createDynamicsCompressor() {
      return {
        threshold: createSpyParam(-14),
        knee: createSpyParam(12),
        ratio: createSpyParam(4),
        attack: createSpyParam(0.005),
        release: createSpyParam(0.15),
        connect() {},
        disconnect() {},
      };
    }
    createWaveShaper() {
      return { curve: null, oversample: "none", connect() {}, disconnect() {} };
    }
    createConvolver() {
      return { normalize: false, buffer: null, connect() {}, disconnect() {} };
    }
    createStereoPanner() {
      return { pan: createSpyParam(0), connect() {}, disconnect() {} };
    }
    createBuffer(channels, length, sampleRate) {
      const chs = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData(c) {
          return chs[c];
        },
        copyToChannel(src, c) {
          chs[c].set(src);
        },
      };
    }
    createBufferSource() {
      const src = {
        buffer: null,
        onended: null,
        connect() {},
        disconnect() {},
        start() {},
        stop() {},
      };
      this.sources.push(src);
      return src;
    }
  };
}

function decodeWav16Pcm(bytes) {
  assert.ok(bytes instanceof Uint8Array, "expected Uint8Array");
  assert.ok(bytes.length >= 44, "WAV shorter than 44-byte header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  const fmt = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  const dataId = String.fromCharCode(bytes[36], bytes[37], bytes[38], bytes[39]);
  assert.equal(riff, "RIFF");
  assert.equal(wave, "WAVE");
  assert.equal(fmt, "fmt ");
  assert.equal(dataId, "data");

  const chunkSize = view.getUint32(4, true);
  const audioFormat = view.getUint16(20, true);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);

  assert.equal(audioFormat, 1);
  assert.equal(channels, 2);
  assert.equal(bitsPerSample, 16);
  assert.equal(chunkSize, 36 + dataBytes);
  assert.equal(bytes.length, 44 + dataBytes);

  const frames = dataBytes / 4;
  const left = new Int16Array(frames);
  const right = new Int16Array(frames);
  for (let i = 0; i < frames; i += 1) {
    left[i] = view.getInt16(44 + i * 4, true);
    right[i] = view.getInt16(44 + i * 4 + 2, true);
  }
  return { channels, sampleRate, bitsPerSample, frames, dataBytes, left, right };
}

function makeCircularArmOnlySnapshot(secondArmDeg = 180) {
  // Body starts at (+1.0, 0) moving upward (+y) around central unit star -> CCW orbit:
  // Reaches 12 o'clock (+y, 0°) at ~T/4, 9 o'clock (-x, 270°) at ~T/2, 6 o'clock (-y, 180°) at ~3T/4.
  return {
    presetId: "winter_solstice",
    physicsMode: "clockwork",
    scaleId: "lydian",
    paused: false,
    reversed: false,
    speed: 1,
    simTime: 0,
    worldExtent: 4.2,
    G: 1.0,
    eps: 0.02,
    secondArm: { enabled: true, angleDeg: secondArmDeg },
    bodies: [
      {
        id: "star_0",
        index: 0,
        isStar: true,
        starVariant: 0,
        archetype: 0,
        triadIndex: -1,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        mass: 1.0,
        radiusWorld: 0.22,
        hasRings: false,
        voice: "celesta",
        seed: 1,
        noteIndex: 0,
        ratio: null,
        muted: false,
        solo: false,
      },
      {
        id: "world_1",
        index: 1,
        isStar: false,
        starVariant: 0,
        archetype: 1,
        triadIndex: -1,
        x: 1.0,
        y: 0,
        vx: 0,
        vy: 1.0,
        mass: 0.0004,
        radiusWorld: 0.08,
        hasRings: false,
        voice: "celesta",
        seed: 2.5,
        noteIndex: 5,
        ratio: { p: 1, q: 1 },
        muted: false,
        solo: false,
      },
    ],
  };
}

describe("v1.1 Audio Engine — Arm B dedup & single -2 dB gain (RT11-A1, D-V11-8, RT-M5)", () => {
  it("allows same bodyId to trigger Arm A and Arm B in the same frame without 5 ms dedup collision", () => {
    const gainNodes = [];
    const SpyCtx = createSpyAudioContextClass();
    class TrackingCtx extends SpyCtx {
      createGain() {
        const g = super.createGain();
        gainNodes.push(g);
        return g;
      }
    }

    const audio = createAudioEngine({ AudioContextClass: TrackingCtx });
    assert.equal(audio.unlockFromGesture(), "running");

    const okA = audio.triggerChime({
      bodyId: "world_1",
      arm: "primary",
      freqHz: 440,
      voice: "celesta",
      pan: 0,
      intensity: 0.8,
      subFrameOffsetSec: 0,
    });
    // Immediate same-body Arm B event inside 5 ms MUST succeed (RT11-A1)
    const okB = audio.triggerChime({
      bodyId: "world_1",
      arm: "secondary",
      freqHz: 440,
      voice: "celesta",
      pan: 0,
      intensity: 0.8,
      subFrameOffsetSec: 0,
    });
    // Immediate duplicate Arm A inside 5 ms MUST still dedup
    const dupA = audio.triggerChime({
      bodyId: "world_1",
      arm: "primary",
      freqHz: 440,
      voice: "celesta",
      pan: 0,
      intensity: 0.8,
      subFrameOffsetSec: 0,
    });

    assert.equal(okA, true);
    assert.equal(okB, true);
    assert.equal(dupA, false);
    assert.equal(audio.getActiveVoiceCount(), 2);

    // Check single -2 dB attenuation: voice gain nodes are the last 2 created gain nodes
    const voiceGainA = gainNodes[gainNodes.length - 2];
    const voiceGainB = gainNodes[gainNodes.length - 1];
    const rampA = voiceGainA.gain.calls.find((c) => c.type === "linearRampToValueAtTime");
    const rampB = voiceGainB.gain.calls.find((c) => c.type === "linearRampToValueAtTime");
    assert.ok(rampA && rampB);
    const ratio = rampB.value / rampA.value;
    assert.ok(
      Math.abs(ratio - ARM_B_GAIN) < 1e-6,
      `expected single ARM_B_GAIN ratio ${ARM_B_GAIN}, got ${ratio}`,
    );
    audio.dispose();
  });

  it("supports armId: 'B' alias identically without double attenuation", () => {
    const gainNodes = [];
    const SpyCtx = createSpyAudioContextClass();
    class TrackingCtx extends SpyCtx {
      createGain() {
        const g = super.createGain();
        gainNodes.push(g);
        return g;
      }
    }

    const audio = createAudioEngine({ AudioContextClass: TrackingCtx });
    audio.unlockFromGesture();
    assert.equal(
      audio.triggerChime({ bodyId: "w2", armId: "A", freqHz: 523.25, voice: "harp", pan: -0.2, intensity: 0.9 }),
      true,
    );
    assert.equal(
      audio.triggerChime({ bodyId: "w2", armId: "B", freqHz: 523.25, voice: "harp", pan: 0.2, intensity: 0.9 }),
      true,
    );

    const gA = gainNodes[gainNodes.length - 2].gain.calls.find((c) => c.type === "linearRampToValueAtTime").value;
    const gB = gainNodes[gainNodes.length - 1].gain.calls.find((c) => c.type === "linearRampToValueAtTime").value;
    assert.ok(Math.abs(gB / gA - ARM_B_GAIN) < 1e-6);
    audio.dispose();
  });
});

describe("v1.1 Offline WAV DSP extensions (fadeOutSec, chunked async FFT)", () => {
  it("convolveChannelAsync matches sync convolveChannel identically while yielding <= 8 blocks", async () => {
    const fs = 44100;
    const totalSamples = fs * 4;
    const input = new Float64Array(totalSamples);
    input[0] = 1.0;
    input[22050] = -0.6;
    input[90000] = 0.4;
    const ir = generateReverbIR(fs, 1.5).left;

    const syncOut = convolveChannel(input, ir);
    let yieldCalls = 0;
    const asyncOut = await convolveChannelAsync(input, ir, {
      blockChunk: 8,
      yieldFn: async () => {
        yieldCalls += 1;
      },
    });

    assert.ok(yieldCalls >= 2, `expected chunked async yields, got ${yieldCalls}`);
    assert.equal(asyncOut.length, syncOut.length);
    let maxDiff = 0;
    for (let i = 0; i < syncOut.length; i += 1) {
      const d = Math.abs(syncOut[i] - asyncOut[i]);
      if (d > maxDiff) maxDiff = d;
    }
    assert.equal(maxDiff, 0);
  });

  it("applies raised-cosine fadeOutSec down to exact 0.0 on final sample even after a 15.5 s chime", () => {
    const spec = {
      durationSec: 16.0,
      sampleRate: 44100,
      fadeInSec: 0.05,
      fadeOutSec: 1.5,
      droneLevel: 0.08,
      events: [
        { timeSec: 15.5, freqHz: 440, voice: "brass_bell", pan: 0, intensity: 1.0 },
      ],
    };
    const pcm = renderOfflinePcm(spec);
    assert.equal(pcm.left.length, 705600);
    assert.equal(pcm.left[0], 0);
    assert.equal(pcm.right[0], 0);
    assert.equal(pcm.left[pcm.left.length - 1], 0);
    assert.equal(pcm.right[pcm.right.length - 1], 0);

    // Check decoded 16-bit PCM end-of-file thresholds (TC-11.4.4 / HW-09)
    const wav = renderOfflineWav(spec);
    const decoded = decodeWav16Pcm(wav);
    let maxLast882 = 0;
    for (let i = decoded.frames - 882; i < decoded.frames; i += 1) {
      maxLast882 = Math.max(maxLast882, Math.abs(decoded.left[i]), Math.abs(decoded.right[i]));
    }
    assert.ok(maxLast882 <= 33, `expected last 882 frames <= 33 LSB, got ${maxLast882}`);
    const lastAbs = Math.max(
      Math.abs(decoded.left[decoded.frames - 1]),
      Math.abs(decoded.right[decoded.frames - 1]),
    );
    assert.ok(lastAbs <= 3, `expected final frame <= 3 LSB, got ${lastAbs}`);
  });

  it("renderOfflineWavAsync matches sync renderOfflineWav byte-for-byte", async () => {
    const spec = {
      durationSec: 2.5,
      sampleRate: 44100,
      fadeInSec: 0.05,
      fadeOutSec: 0.8,
      droneLevel: 0.06,
      events: [{ timeSec: 0.25, freqHz: 523.25, voice: "glass_bowl", pan: -0.3, intensity: 0.8 }],
    };
    const syncBytes = renderOfflineWav(spec);
    const asyncBytes = await renderOfflineWavAsync(spec, { yieldFn: async () => {} });
    assert.equal(Buffer.compare(Buffer.from(syncBytes), Buffer.from(asyncBytes)), 0);
  });
});

describe("v1.1 Sky WAV Exporter (exportSkyWav) — TC-11.4.1..11.4.9 & HW-05..14", () => {
  it("exports winter_solstice cleanly to exact 16 s 44.1 kHz RIFF PCM bytes (TC-11.4.1, HW-05..09)", async () => {
    const engine = createEngine({ presetId: "winter_solstice" });
    const snap = engine.getSnapshot();
    const res = await exportSkyWav(snap, { yieldFn: async () => {} });

    assert.equal(res.ok, true);
    assert.equal(res.stats.frames, WAV_DURATION_SEC * WAV_SAMPLE_RATE); // 705,600
    assert.equal(res.stats.sampleRate, 44100);
    assert.equal(res.stats.durationSec, 16.0);
    assert.equal(res.stats.nonFiniteCount, 0);
    assert.equal(res.stats.silent, false);
    assert.ok(res.stats.eventCount > 0);
    assert.ok(res.stats.eventsByArm.A > 0);
    assert.equal(res.stats.eventsByArm.B, 0);
    assert.ok(res.stats.peak > 0.01 && res.stats.peak <= LIMITER_CEILING && res.stats.peak <= 0.98);
    assert.equal(res.bytes.length, 44 + 705600 * 4);

    const decoded = decodeWav16Pcm(res.bytes);
    assert.equal(decoded.sampleRate, 44100);
    assert.equal(decoded.frames, 705600);

    let maxFirst441 = 0;
    for (let i = 0; i < 441; i += 1) {
      maxFirst441 = Math.max(maxFirst441, Math.abs(decoded.left[i]), Math.abs(decoded.right[i]));
    }
    let maxLast882 = 0;
    for (let i = decoded.frames - 882; i < decoded.frames; i += 1) {
      maxLast882 = Math.max(maxLast882, Math.abs(decoded.left[i]), Math.abs(decoded.right[i]));
    }
    const lastFrameAbs = Math.max(
      Math.abs(decoded.left[decoded.frames - 1]),
      Math.abs(decoded.right[decoded.frames - 1]),
    );
    assert.ok(maxFirst441 <= 33, `first 441 frames should be <= 33 LSB, got ${maxFirst441}`);
    assert.ok(maxLast882 <= 33, `last 882 frames should be <= 33 LSB, got ${maxLast882}`);
    assert.ok(lastFrameAbs <= 3, `last frame should be <= 3 LSB, got ${lastFrameAbs}`);
  });

  it("ignores global paused state, is byte-deterministic, and never mutates live engine (TC-11.4.2, TC-11.4.7, TC-11.4.8)", async () => {
    const engine = createEngine({ presetId: "winter_solstice" });
    const unpausedSnap = engine.getSnapshot();
    const unpausedBefore = JSON.stringify(unpausedSnap);

    engine.togglePaused();
    const pausedSnap = engine.getSnapshot();
    assert.equal(pausedSnap.paused, true);
    const pausedBefore = JSON.stringify(pausedSnap);

    const resUnpaused = await exportSkyWav(unpausedSnap, { yieldFn: async () => {} });
    const resPaused = await exportSkyWav(pausedSnap, { yieldFn: async () => {} });
    const resPaused2 = await exportSkyWav(pausedSnap, { yieldFn: async () => {} });

    assert.equal(resUnpaused.ok, true);
    assert.equal(resPaused.ok, true);
    assert.equal(resPaused.stats.silent, false);
    assert.equal(Buffer.compare(Buffer.from(resUnpaused.bytes), Buffer.from(resPaused.bytes)), 0);
    assert.equal(Buffer.compare(Buffer.from(resPaused.bytes), Buffer.from(resPaused2.bytes)), 0);
    assert.deepEqual(resPaused.events, resPaused2.events);

    // Live engine snapshot completely untouched
    assert.equal(JSON.stringify(pausedSnap), pausedBefore);
    assert.equal(engine.getSnapshot().simTime, 0);
    assert.equal(engine.getSnapshot().paused, true);
    assert.notEqual(unpausedBefore, "");
  });

  it("gates empty sky, all-muted sky, and 0-crossing slow sky to exact silence with drone=0 (TC-11.4.5, HW-11, HW-12)", async () => {
    const emptyRes = await exportSkyWav(
      { presetId: "open_sky", physicsMode: "gravity", scaleId: "lydian", bodies: [] },
      { yieldFn: async () => {} },
    );
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.stats.silent, true);
    assert.equal(emptyRes.stats.eventCount, 0);
    assert.equal(emptyRes.stats.peak, 0);
    const decEmpty = decodeWav16Pcm(emptyRes.bytes);
    let maxEmpty = 0;
    for (let i = 0; i < decEmpty.frames; i += 1) {
      maxEmpty = Math.max(maxEmpty, Math.abs(decEmpty.left[i]), Math.abs(decEmpty.right[i]));
    }
    assert.ok(maxEmpty <= 3, `expected empty silence <= 3 LSB, got ${maxEmpty}`);

    const engine = createEngine({ presetId: "winter_solstice" });
    const mutedSnap = engine.getSnapshot();
    for (const b of mutedSnap.bodies) {
      if (!b.isStar) b.muted = true;
    }
    const mutedRes = await exportSkyWav(mutedSnap, { yieldFn: async () => {} });
    assert.equal(mutedRes.ok, true);
    assert.equal(mutedRes.stats.silent, true);
    assert.equal(mutedRes.stats.eventCount, 0);
    assert.equal(mutedRes.stats.peak, 0);

    // Slow world starting just past 12 o'clock (-0.2 rad -> (+0.5, 3.0)) moving CCW won't cross 12 o'clock within 4 s
    const slowSnap = {
      presetId: "winter_solstice",
      physicsMode: "clockwork",
      scaleId: "lydian",
      worldExtent: 4.2,
      G: 1.0,
      bodies: [
        { id: "star_0", isStar: true, x: 0, y: 0, vx: 0, vy: 0, mass: 1.0, radiusWorld: 0.22 },
        { id: "slow_w", isStar: false, x: -1.5, y: 2.5, vx: -0.45, vy: -0.27, mass: 0.0004, radiusWorld: 0.08, voice: "harp", noteIndex: 1 },
      ],
    };
    const zeroCrossRes = await exportSkyWav(slowSnap, { durationSec: 2.0, tailSec: 0.5, yieldFn: async () => {} });
    assert.equal(zeroCrossRes.ok, true);
    assert.equal(zeroCrossRes.stats.silent, true);
    assert.equal(zeroCrossRes.stats.eventCount, 0);
    assert.equal(zeroCrossRes.stats.peak, 0);
  });

  it("respects single-world solo isolation in exported events", async () => {
    const engine = createEngine({ presetId: "keplers_chord" });
    const snap = engine.getSnapshot();
    const worlds = snap.bodies.filter((b) => !b.isStar);
    assert.ok(worlds.length >= 2);
    const soloId = worlds[0].id;
    worlds[0].solo = true;

    const res = await exportSkyWav(snap, { yieldFn: async () => {} });
    assert.equal(res.ok, true);
    assert.equal(res.stats.silent, false);
    assert.ok(res.events.length > 0);
    for (const ev of res.events) {
      assert.equal(ev.bodyId, soloId, `expected only solo world ${soloId} in export`);
    }
  });

  it("captures Arm B events with single ARM_B_GAIN (-2 dB) attenuation and supports Arm-B-only trajectories (TC-11.4.6)", async () => {
    const armSnap = makeCircularArmOnlySnapshot(180);
    const res = await exportSkyWav(armSnap, { yieldFn: async () => {} });

    assert.equal(res.ok, true);
    assert.equal(res.stats.silent, false);
    assert.ok(res.stats.eventsByArm.A >= 2, `expected >=2 Arm A crossings, got ${res.stats.eventsByArm.A}`);
    assert.ok(res.stats.eventsByArm.B >= 2, `expected >=2 Arm B crossings, got ${res.stats.eventsByArm.B}`);

    const evA = res.events.find((e) => e.armId === "A");
    const evB = res.events.find((e) => e.armId === "B");
    assert.ok(evA && evB);
    // Circular r=1, v=1 -> constant speed => intensity ratio MUST equal single ARM_B_GAIN (0.794)
    const ratio = evB.intensity / evA.intensity;
    assert.ok(
      Math.abs(ratio - ARM_B_GAIN) < 0.002,
      `expected single ARM_B_GAIN ratio ${ARM_B_GAIN}, got ${ratio}`,
    );

    // Arm-B-only crossing inside short 3.0s window: start at (+0.1, 1.0) moving left CCW passes Arm B (90°)?
    // Wait: at (-0.1, -1.0) moving right (+1, 0) crosses Arm B (180°, -y axis) immediately while NOT crossing 12 o'clock (0°) within 2.5 s!
    const armBOnlySnap = {
      presetId: "winter_solstice",
      physicsMode: "clockwork",
      scaleId: "lydian",
      worldExtent: 4.2,
      G: 1.0,
      secondArm: { enabled: true, angleDeg: 180 },
      bodies: [
        { id: "star_0", isStar: true, x: 0, y: 0, vx: 0, vy: 0, mass: 1.0, radiusWorld: 0.22 },
        { id: "world_b", isStar: false, x: -0.2, y: -1.0, vx: 1.0, vy: -0.2, mass: 0.0004, radiusWorld: 0.08, voice: "brass_bell", noteIndex: 3 },
      ],
    };
    const armBOnlyRes = await exportSkyWav(armBOnlySnap, {
      durationSec: 2.0,
      tailSec: 0.5,
      yieldFn: async () => {},
    });
    assert.equal(armBOnlyRes.ok, true);
    assert.equal(armBOnlyRes.stats.silent, false);
    assert.equal(armBOnlyRes.stats.eventsByArm.A, 0);
    assert.ok(armBOnlyRes.stats.eventsByArm.B >= 1);
    assert.ok(armBOnlyRes.stats.peak > 0.01 && armBOnlyRes.stats.peak <= LIMITER_CEILING);
  });

  it("yields >= 3 times with first yield before synthesis and reports progress (TC-11.4.9, RT11-A2)", async () => {
    const engine = createEngine({ presetId: "winter_solstice" });
    const snap = engine.getSnapshot();
    const trace = [];
    let yields = 0;

    const res = await exportSkyWav(snap, {
      yieldFn: async () => {
        yields += 1;
        trace.push(`yield:${yields}`);
      },
      onProgress: (p) => {
        trace.push(`prog:${p.toFixed(2)}`);
      },
    });

    assert.equal(res.ok, true);
    assert.ok(yields >= 3, `expected >= 3 async yields, got ${yields}`);
    assert.equal(trace[0], "prog:0.05");
    assert.equal(trace[1], "yield:1", "first yield MUST happen before simulation/synthesis");
    assert.equal(trace[trace.length - 1], "prog:1.00");

    // Also verify default setTimeout macrotask yield path completes cleanly & deterministically
    const defaultYieldRes = await exportSkyWav(snap);
    assert.equal(defaultYieldRes.ok, true);
    assert.equal(Buffer.compare(Buffer.from(defaultYieldRes.bytes), Buffer.from(res.bytes)), 0);
  });

  it("rejects invalid options and malformed snapshots cleanly before allocating (HW-14)", async () => {
    const engine = createEngine({ presetId: "winter_solstice" });
    const snap = engine.getSnapshot();

    for (const badOpts of [
      { durationSec: 0 },
      { durationSec: -4 },
      { durationSec: NaN },
      { durationSec: 250 },
      { sampleRate: 1000 },
      { sampleRate: 192000 },
      { sampleRate: NaN },
      { durationSec: 16, tailSec: -0.1 },
      { durationSec: 16, tailSec: 9.0 },
      { durationSec: 16, fadeInSec: -1 },
    ]) {
      const r = await exportSkyWav(snap, badOpts);
      assert.equal(r.ok, false);
      assert.equal(r.reason, "invalid_options");
    }

    assert.equal((await exportSkyWav(null)).ok, false);
    assert.equal((await exportSkyWav({})).reason, "invalid_snapshot");
    assert.equal(
      (await exportSkyWav({ bodies: [{ x: NaN, y: 0, vx: 0, vy: 1, mass: 1 }] })).reason,
      "invalid_snapshot",
    );
  });

  it("enforces zero createDelay, zero default exports, zero dynamic imports, zero DOM globals in src/audio/", () => {
    const audioFiles = [
      "src/audio/audio_engine.js",
      "src/audio/dsp/scales.js",
      "src/audio/dsp/karplus_strong.js",
      "src/audio/dsp/voices.js",
      "src/audio/dsp/reverb_ir.js",
      "src/audio/dsp/limiter.js",
      "src/audio/dsp/offline_wav.js",
      "src/audio/dsp/sky_export.js",
    ];
    for (const rel of audioFiles) {
      const code = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
      assert.equal(/\bcreateDelay\b/.test(code), false, `${rel} must not contain createDelay`);
      assert.equal(/\bexport\s+default\b/.test(code), false, `${rel} must use named exports only`);
      assert.equal(/\bimport\s*\(/.test(code), false, `${rel} must not use dynamic import()`);
      assert.equal(/\beval\s*\(/.test(code), false, `${rel} must not contain eval`);
      if (rel.startsWith("src/audio/dsp/")) {
        assert.equal(
          /\b(window|document|AudioContext|webkitAudioContext|navigator)\b/.test(code),
          false,
          `${rel} must be zero browser globals`,
        );
      }
    }
    const skyCode = fs.readFileSync(path.join(ROOT_DIR, "src/audio/dsp/sky_export.js"), "utf8");
    assert.equal(/Date\.now|Math\.random/.test(skyCode), false, "sky_export.js must be deterministic");
  });
});
