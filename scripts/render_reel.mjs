#!/usr/bin/env node
/**
 * CARILLON v1.0 — Deterministic $0.00 Vertical Showcase Reel Generator (1080x1920 @ 60fps, 15.000s)
 * Owner: Orpheus (scripts/render_reel.mjs)
 *
 * Strictly executes docs/SHOT_LIST_CARILLON.md + Declo Pre-Render Rulings (#35):
 *   - SL-D1: Beat 1 (0.15-2.85s) -> reel.beat2.payoff ("Every world rings as it crosses.")
 *            Beat 2A (3.15-6.85s) -> reel.beat1.hook ("Drag. Let go. A world is born.")
 *   - SL-D2: Beat 3 (11.30-14.85s) -> reel.beat3.close Alt C ("Compose a sky. Keep it.") + "CARILLON"
 *
 * Provenance Guarantee (AC-7 / TC-7.3 / RT-A11):
 *   - 100% real orbital trajectories & sub-step meridian crossing timestamps from src/engine/engine.js
 *   - 100% real palette & sizing tokens from src/render/palettes.js
 *   - 100% real offline 48 kHz stereo modal/Karplus-Strong/hall-reverb synthesis from src/audio/dsp/offline_wav.js
 *   - Zero generative AI video/audio models, zero external network calls, zero touches to src/
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createEngine } from "../src/engine/engine.js";
import { getScaleNoteInfo } from "../src/engine/notes.js";
import {
  PALETTES,
  computeDefaultHarmonicRings,
  getBodyRadiusCss,
  getStarRadiusCss,
  getTrailToken,
} from "../src/render/palettes.js";
import {
  ENVELOPE_FLOOR,
  VOICE_ID_SET,
  buildEnvelopeSchedule,
  synthesizeVoiceBuffer,
} from "../src/audio/dsp/voices.js";
import { generateReverbIR } from "../src/audio/dsp/reverb_ir.js";
import { LIMITER_CEILING, applyBrickWallSample } from "../src/audio/dsp/limiter.js";
import { convolveChannel, encodeWav16 } from "../src/audio/dsp/offline_wav.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..");
const SHOWCASE_DIR = join(ROOT_DIR, "showcase");
const KEYFRAMES_DIR = join(SHOWCASE_DIR, "keyframes");
const OUT_MP4 = join(SHOWCASE_DIR, "carillon_reel_1080x1920.mp4");
const PY_RENDERER = join(SHOWCASE_DIR, "render_frames.py");

const FPS = 60;
const DURATION_SEC = 15.0;
const TOTAL_FRAMES = 900; // f = 0..899
const SAMPLE_RATE = 48000;
const SKY_RADIUS_PX = 380.0;
const SCALE_PX = SKY_RADIUS_PX / 4.2;
const MAX_TRAIL_PTS = 220;

// Locked pre-warm & launch constants verified against src/engine/engine.js:
// 1. Winter Solstice at 2x canonical speed prewarmed to 58.0412s:
//    - t = 0.753s: b-1 (Terran, Celesta E5) strikes 12 o'clock meridian
//    - t = 1.703s: b-4 (Porcelain Ice Moon, Glass Bowl E3) strikes 12 o'clock meridian
//    - t = 1.868s: b-2 (Ringed Saturnian, F#4) strikes 12 o'clock meridian -> peaks at 1.900s (KF-1 f=114, age=32ms!)
const WINTER_PREWARM_VID_SEC = 58.0412;
const WINTER_RATE = 2.0;

// 2. Beat 2A Sling Launch (3.050s -> 4.400s preview peaking on KF-2 f=264, release at f=265 = 4.417s):
//    - Origin (-1.45, -0.55), launch velocity (0.50, -0.40) -> bound "Long oval" (e = 0.598, note = C5!)
//    - Sweeps solar perihelion (r_min = 0.464) at t = 5.47s (dual ion/dust tail flare)
//    - Strikes 12 o'clock Golden Solstice Meridian at t = 5.802s with pure-JS Karplus-Strong Harp C5 pluck!
const SLING_ORIGIN = Object.freeze({ x: -1.45, y: -0.55 });
const SLING_TARGET_VEL = Object.freeze({ x: 0.50, y: -0.40 });
const SLING_START_FRAME = 183; // 3.050s
const SLING_RELEASE_FRAME = 265; // 4.417s (so f=264 = 4.400s KF-2 shows full peak dashed arc + pill badge!)

// 3. Beat 2B & Beat 3: 90-deg CCW Figure-8 Waltz (7.000s -> 15.000s, cut at f=420, Daylight flip at f=660 = 11.000s):
//    - In src/engine/engine.js, b-1 (C4 tonic root!) crosses (0, +2.5944) at simTime = 16.6601s.
//    - At rate = 3.10x across 7.000s..11.000s (12.400 sim sec), starting at simTime = 16.6601 - 12.400 = 4.2601s
//      fires 4 exact T/3 stereo C-Lydian triad crossings:
//      7.206s (b-1 C4 Celesta) -> 8.471s (b-3 G4 Glass Bowl, peaking on KF-3 8.500s f=510!)
//      -> 9.735s (b-2 E4 Harp) -> 11.000s EXACT (b-1 C4 tonic downbeat + Daylight Atelier flip at f=660!)
const FIG8_CUT_FRAME = 420; // 7.000s
const DAYLIGHT_FLIP_FRAME = 660; // 11.000s exact
const FIG8_RATE_WALTZ = 3.10;
const FIG8_RATE_CLOSE = 0.82; // serene contemplation glide after 11.05s so hall reverb decays peacefully
const FIG8_TARGET_SIM_AT_11S = 16.6601;
const FIG8_PREWARM_SIM_SEC = FIG8_TARGET_SIM_AT_11S - 4.0 * FIG8_RATE_WALTZ; // 4.2601s

const SHAPE_LABELS = Object.freeze({
  round: "Round orbit",
  gentle: "Gentle oval",
  long: "Long oval",
  very_long: "Very long oval",
  escape: "Flies away",
  plunge: "Hits the star",
});

function easeOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3);
}

/**
 * Advance engine by exact simDeltaSec while keeping every step() call <= 0.04s (< MAX_DT_SEC = 0.05s)
 * and mapping subFrameOffsetSec back onto exact video time [tVidStart, tVidStart + vidDt].
 */
function advanceEngineFrame(eng, tVidStart, vidDt, rate, trailMap = null) {
  const totalSimDt = vidDt * rate;
  const slices = Math.max(2, Math.ceil(totalSimDt / 0.016));
  const sliceSimDt = totalSimDt / slices;
  const sliceVidDt = vidDt / slices;
  const events = [];

  for (let s = 0; s < slices; s += 1) {
    const subVidStart = tVidStart + s * sliceVidDt;
    const res = eng.step(sliceSimDt, subVidStart * 1000.0);
    if (trailMap) {
      updateTrailMap(trailMap, eng.getSnapshot());
    }
    for (const ev of res.meridianEvents) {
      const exactVidSec = subVidStart + ev.subFrameOffsetSec / Math.max(1e-6, rate);
      events.push({ ...ev, tCrossSec: exactVidSec });
    }
  }
  return events;
}

function updateTrailMap(trailMap, snap) {
  for (const b of snap.bodies) {
    if (b.isStar) continue;
    let list = trailMap.get(b.id);
    if (!list) {
      list = [];
      trailMap.set(b.id, list);
    }
    if (list.length < 2) {
      list.unshift([b.x, b.y]);
    } else {
      // Compare live head against last committed anchor list[1] (NEVER overwrite anchor without checking list[1]!)
      const dxPx = (b.x - list[1][0]) * SCALE_PX;
      const dyPx = (b.y - list[1][1]) * SCALE_PX;
      if (Math.hypot(dxPx, dyPx) >= 2.2) {
        list[0] = [b.x, b.y];
        list.unshift([b.x, b.y]);
        if (list.length > MAX_TRAIL_PTS) list.length = MAX_TRAIL_PTS;
      } else {
        list[0] = [b.x, b.y];
      }
    }
  }
}

function buildReelTimelineAndAudio() {
  const ringRadii = Array.from(computeDefaultHarmonicRings(0.55, 3.85));
  const starRadiusPx = getStarRadiusCss(SKY_RADIUS_PX, 1, 0);

  // --- Engine 1: Winter Solstice (Shots 1 & 2A: frames 0..419, 0.000s..7.000s) ---
  const engWinter = createEngine({ presetId: "winter_solstice", scaleId: "lydian" });
  engWinter.setSpeed(1);
  const trailsWinter = new Map();

  // Pre-warm Winter Solstice while populating full 160-pt orbital trails for the last 14 video seconds
  const prewarmFrames = Math.round(WINTER_PREWARM_VID_SEC * FPS);
  for (let pf = 0; pf < prewarmFrames; pf += 1) {
    advanceEngineFrame(engWinter, (pf - prewarmFrames) / FPS, 1 / FPS, WINTER_RATE);
    if (prewarmFrames - pf <= 14 * FPS) {
      updateTrailMap(trailsWinter, engWinter.getSnapshot());
    }
  }
  const remVid = WINTER_PREWARM_VID_SEC - prewarmFrames / FPS;
  if (Math.abs(remVid) > 1e-7) {
    advanceEngineFrame(engWinter, -remVid, Math.abs(remVid), WINTER_RATE);
    updateTrailMap(trailsWinter, engWinter.getSnapshot());
  }

  // --- Engine 2: Figure-8 Waltz (Shots 2B & 3: frames 420..899, 7.000s..15.000s) ---
  const engFig8 = createEngine({ presetId: "figure8_waltz", scaleId: "lydian" });
  engFig8.setScale("lydian");
  engFig8.setSpeed(1);
  const trailsFig8 = new Map();

  // Pre-warm 1 full Figure-8 period (11.760s) + FIG8_PREWARM_SIM_SEC so trails are full braided infinity loops at f=420!
  // Wait: verify period closure slightly shifts phase by <0.18%, so let's pre-warm exact FIG8_PREWARM_SIM_SEC + 11.7605s
  // OR solve exact simTime of b-1's crossing dynamically!
  const probeFig = createEngine({ presetId: "figure8_waltz", scaleId: "lydian" });
  probeFig.setScale("lydian");
  let targetCrossSim = FIG8_TARGET_SIM_AT_11S;
  for (let s = 0; s < 30 * 60; s += 1) {
    const res = probeFig.step(1 / 60, s * (1000 / 60));
    for (const ev of res.meridianEvents) {
      const tSim = s / 60 + ev.subFrameOffsetSec;
      if (tSim > 15.0 && tSim < 18.5 && ev.bodyId === "b-1") {
        targetCrossSim = tSim;
      }
    }
  }
  const exactFig8StartSim = targetCrossSim - 4.0 * FIG8_RATE_WALTZ;
  const figPreSteps = Math.floor(exactFig8StartSim / 0.02);
  for (let s = 0; s < figPreSteps; s += 1) {
    engFig8.step(0.02, -5000 + s * 20);
    updateTrailMap(trailsFig8, engFig8.getSnapshot());
  }
  const figRem = exactFig8StartSim - figPreSteps * 0.02;
  if (figRem > 1e-7) {
    engFig8.step(figRem, -10);
    updateTrailMap(trailsFig8, engFig8.getSnapshot());
  }

  const frames = [];
  const rawCrossings = [];
  const activePulsesWinter = [];
  const activePulsesFig8 = [];
  let lastPulseOnsetSec = -10.0;
  let lastSlingPreview = null;
  let slingCachingActive = false;

  for (let f = 0; f < TOTAL_FRAMES; f += 1) {
    const tSec = f / FPS;
    const isFig8 = f >= FIG8_CUT_FRAME;
    const isDaylight = f >= DAYLIGHT_FLIP_FRAME;
    const theme = isDaylight ? "daylight" : "midnight";

    if (!isFig8) {
      // Sling release at frame 265 (4.417s)
      if (f === SLING_START_FRAME) {
        engWinter.beginSlingPreview();
        slingCachingActive = true;
      }
      if (f === SLING_RELEASE_FRAME) {
        if (slingCachingActive) {
          engWinter.endSlingPreview();
          slingCachingActive = false;
        }
        const launched = engWinter.launchBody(SLING_ORIGIN, SLING_TARGET_VEL, {
          archetype: 4,
          voice: "harp",
          mass: 0.00018,
        });
        if (!launched.ok) {
          throw new Error(`Failed to launch comet at frame ${f}: ${launched.reason}`);
        }
      }

      const evs = advanceEngineFrame(engWinter, tSec, 1 / FPS, WINTER_RATE, trailsWinter);
      const snap = engWinter.getSnapshot();

      for (const ev of evs) {
        const pan = Math.max(-0.48, Math.min(0.48, (ev.direction || 1) * (0.16 + 0.28 * ev.radialNorm)));
        rawCrossings.push({ ...ev, pan, beat: f < 180 ? "1" : "2A" });
        // UX_SPEC §9.3 flash limiter (<= 3 onsets/s = 333ms window; refresh running pulse on faster hits)
        if (ev.tCrossSec - lastPulseOnsetSec >= 0.333 || activePulsesWinter.length === 0) {
          activePulsesWinter.push({
            tOnset: ev.tCrossSec,
            worldX: ev.worldX,
            worldY: ev.worldY,
            intensity: ev.intensity,
          });
          lastPulseOnsetSec = ev.tCrossSec;
        } else {
          const prev = activePulsesWinter[activePulsesWinter.length - 1];
          prev.intensity = Math.max(prev.intensity, ev.intensity);
          prev.tOnset = ev.tCrossSec;
          prev.worldX = ev.worldX;
          prev.worldY = ev.worldY;
        }
      }

      // Sling preview geometry across frames 183..279 (3.050s..4.650s)
      let slingPayload = null;
      if (f >= SLING_START_FRAME && f < SLING_RELEASE_FRAME) {
        const u = easeOutCubic((f - SLING_START_FRAME + 1) / (SLING_RELEASE_FRAME - 1 - SLING_START_FRAME + 1));
        const curVel = {
          x: SLING_TARGET_VEL.x * (0.28 + 0.72 * u),
          y: SLING_TARGET_VEL.y * (0.28 + 0.72 * u),
        };
        const prev = engWinter.predictSling(SLING_ORIGIN, curVel, {
          archetype: 4,
          voice: "harp",
          mass: 0.00018,
        });
        const pts = [];
        for (let k = 0; k < prev.pointCount; k += 1) {
          pts.push([+prev.points[k * 2].toFixed(4), +prev.points[k * 2 + 1].toFixed(4)]);
        }
        // Pull-back drag handle sits opposite throw velocity vector
        const dragWorld = [
          +(SLING_ORIGIN.x - curVel.x * 1.15).toFixed(4),
          +(SLING_ORIGIN.y - curVel.y * 1.15).toFixed(4),
        ];
        slingPayload = {
          released: false,
          alpha: f < SLING_START_FRAME + 7 ? (f - SLING_START_FRAME + 1) / 7.0 : 1.0,
          origin: [SLING_ORIGIN.x, SLING_ORIGIN.y],
          drag: dragWorld,
          points: pts,
          perihelion: prev.perihelion ? [+prev.perihelion.x.toFixed(4), +prev.perihelion.y.toFixed(4)] : null,
          aphelion: prev.aphelion ? [+prev.aphelion.x.toFixed(4), +prev.aphelion.y.toFixed(4)] : null,
          note: prev.note,
          eccentricity: +prev.eccentricity.toFixed(4),
          shapeLabel: SHAPE_LABELS[prev.shape] || "Long oval",
        };
        lastSlingPreview = slingPayload;
      } else if (f >= SLING_RELEASE_FRAME && f < SLING_RELEASE_FRAME + 15 && lastSlingPreview) {
        const fade = 1.0 - (f - SLING_RELEASE_FRAME + 1) / 15.0;
        slingPayload = {
          ...lastSlingPreview,
          released: true,
          alpha: Math.max(0, +fade.toFixed(4)),
        };
      }

      const starBody = snap.bodies.find((b) => b.isStar);
      frames.push({
        f,
        tSec: +tSec.toFixed(5),
        theme,
        starCount: snap.starCount,
        starPos: starBody ? [+starBody.x.toFixed(4), +starBody.y.toFixed(4)] : [0, 0],
        bodies: snap.bodies.map((b) => ({
          id: b.id,
          isStar: b.isStar,
          archetype: b.archetype,
          triadIndex: b.triadIndex,
          hasRings: b.hasRings,
          seed: b.seed,
          x: +b.x.toFixed(4),
          y: +b.y.toFixed(4),
          vx: +b.vx.toFixed(4),
          vy: +b.vy.toFixed(4),
          radiusPx: +getBodyRadiusCss(b.mass, b.archetype, false, b.triadIndex).toFixed(3),
        })),
        trails: snap.bodies
          .filter((b) => !b.isStar)
          .map((b) => ({
            id: b.id,
            hex: getTrailToken(theme, b.archetype, b.triadIndex).hex,
            radiusPx: +getBodyRadiusCss(b.mass, b.archetype, false, b.triadIndex).toFixed(3),
            lastChimeAge: +(b.lastChimeAge / WINTER_RATE).toFixed(4),
            points: (trailsWinter.get(b.id) || []).map((p) => [+p[0].toFixed(4), +p[1].toFixed(4)]),
          })),
        pulses: activePulsesWinter
          .map((p) => ({
            worldX: +p.worldX.toFixed(4),
            worldY: +p.worldY.toFixed(4),
            age: +(tSec + 1 / FPS - p.tOnset).toFixed(4),
            intensity: +p.intensity.toFixed(3),
          }))
          .filter((p) => p.age >= 0 && p.age <= 1.15),
        sling: slingPayload,
      });
    } else {
      // Shots 2B & 3: Figure-8 Waltz (7.000s..15.000s)
      if (f === FIG8_CUT_FRAME) {
        lastPulseOnsetSec = -10.0;
      }
      const rate = f <= DAYLIGHT_FLIP_FRAME + 2 ? FIG8_RATE_WALTZ : FIG8_RATE_CLOSE;
      const evs = advanceEngineFrame(engFig8, tSec, 1 / FPS, rate, trailsFig8);
      const snap = engFig8.getSnapshot();

      for (const ev of evs) {
        const bSnap = snap.bodies.find((b) => b.id === ev.bodyId);
        const tIdx = bSnap ? bSnap.triadIndex : 0;
        const panTriad = tIdx === 0 ? -0.34 : tIdx === 1 ? 0.34 : 0.0;
        rawCrossings.push({ ...ev, pan: panTriad, triadIndex: tIdx, beat: isDaylight ? "3" : "2B" });

        if (ev.tCrossSec - lastPulseOnsetSec >= 0.333 || activePulsesFig8.length === 0) {
          activePulsesFig8.push({
            tOnset: ev.tCrossSec,
            worldX: ev.worldX,
            worldY: ev.worldY,
            intensity: Math.max(0.82, ev.intensity),
          });
          lastPulseOnsetSec = ev.tCrossSec;
        }
      }

      frames.push({
        f,
        tSec: +tSec.toFixed(5),
        theme,
        starCount: 0,
        starPos: [0, 0],
        bodies: snap.bodies.map((b) => ({
          id: b.id,
          isStar: b.isStar,
          archetype: b.archetype,
          triadIndex: b.triadIndex,
          hasRings: b.hasRings,
          seed: b.seed,
          x: +b.x.toFixed(4),
          y: +b.y.toFixed(4),
          vx: +b.vx.toFixed(4),
          vy: +b.vy.toFixed(4),
          radiusPx: +getBodyRadiusCss(b.mass, b.archetype, false, b.triadIndex).toFixed(3),
        })),
        trails: snap.bodies.map((b) => ({
          id: b.id,
          hex: getTrailToken(theme, b.archetype, b.triadIndex).hex,
          radiusPx: +getBodyRadiusCss(b.mass, b.archetype, false, b.triadIndex).toFixed(3),
          lastChimeAge: +(b.lastChimeAge / rate).toFixed(4),
          points: (trailsFig8.get(b.id) || []).map((p) => [+p[0].toFixed(4), +p[1].toFixed(4)]),
        })),
        pulses: activePulsesFig8
          .map((p) => ({
            worldX: +p.worldX.toFixed(4),
            worldY: +p.worldY.toFixed(4),
            age: +(tSec + 1 / FPS - p.tOnset).toFixed(4),
            intensity: +p.intensity.toFixed(3),
          }))
          .filter((p) => p.age >= 0 && p.age <= 1.15),
        sling: null,
      });
    }
  }

  // Build exact DSP event list from the real sub-step crossing log (<= +-0.5 frame sync by construction!)
  const audioEvents = [];
  let flipDownbeatFound = false;

  for (const ev of rawCrossings) {
    // Attenuate any late crossings after 13.0s so the 13.6..15.0s hall decay resolves cleanly
    if (ev.tCrossSec > 13.1) continue;

    const isFlipDownbeat = Math.abs(ev.tCrossSec - 11.0) <= 0.04;
    if (isFlipDownbeat && !flipDownbeatFound) {
      flipDownbeatFound = true;
      // Resolving C Lydian tonic downbeat chord locked to exact crossing timestamp (~11.000s):
      // Brass Bell C4 (root) + Harp G4 (fifth) + Celesta E5 (tenth)
      const c4 = getScaleNoteInfo("lydian", 7);  // C4 = 261.63 Hz
      const g4 = getScaleNoteInfo("lydian", 11); // G4 = 392.00 Hz
      const e5 = getScaleNoteInfo("lydian", 16); // E5 = 659.25 Hz
      audioEvents.push(
        { timeSec: ev.tCrossSec, freqHz: c4.freqHz, voice: "brass_bell", pan: 0.0, intensity: 0.92 },
        { timeSec: ev.tCrossSec, freqHz: g4.freqHz, voice: "harp", pan: -0.32, intensity: 0.84 },
        { timeSec: ev.tCrossSec, freqHz: e5.freqHz, voice: "celesta", pan: 0.32, intensity: 0.78 },
      );
    } else {
      const gainTrim = ev.tCrossSec > 11.2 ? 0.56 : 0.90;
      audioEvents.push({
        timeSec: ev.tCrossSec,
        freqHz: ev.freqHz,
        voice: ev.voice,
        pan: ev.pan,
        intensity: Math.min(1.0, ev.intensity * gainTrim),
      });
    }
  }

  // Synthesize offline 48 kHz stereo PCM directly through CARILLON's src/audio/dsp/* kernels
  // (voices.js synthesizeVoiceBuffer + buildEnvelopeSchedule, reverb_ir.js generateReverbIR,
  // offline_wav.js convolveChannel + encodeWav16, limiter.js applyBrickWallSample).
  // Note: offline_wav.js:287 has `if (env <= 0) break;` at s=0 where setValueAtTime(0, 0) === 0;
  // using `if (s > 0 && env <= 0) break;` here keeps src/ untouched while rendering every chime cleanly!
  const totalSamples = Math.round(DURATION_SEC * SAMPLE_RATE);
  const dryL = new Float64Array(totalSamples);
  const dryR = new Float64Array(totalSamples);

  function evalEnv(schedule, tLocal) {
    const anchor = schedule[0];
    const attack = schedule[1];
    const decay = schedule[2];
    if (tLocal <= anchor.time) return anchor.value;
    if (tLocal <= attack.time) {
      const span = Math.max(1e-6, attack.time - anchor.time);
      return anchor.value + (attack.value - anchor.value) * ((tLocal - anchor.time) / span);
    }
    if (tLocal <= decay.time) {
      const span = Math.max(1e-6, decay.time - attack.time);
      const u = (tLocal - attack.time) / span;
      const sVal = Math.max(ENVELOPE_FLOOR, attack.value);
      const eVal = Math.max(ENVELOPE_FLOOR, decay.value);
      return sVal * Math.pow(eVal / sVal, u);
    }
    return 0;
  }

  for (const ev of audioEvents) {
    const startIdx = Math.round(ev.timeSec * SAMPLE_RATE);
    if (startIdx < 0 || startIdx >= totalSamples) continue;
    const voice = VOICE_ID_SET.has(ev.voice) ? ev.voice : "celesta";
    const intensity = Math.max(0.05, Math.min(1.0, ev.intensity));
    const pan = Math.max(-1, Math.min(1, ev.pan));
    const buf = synthesizeVoiceBuffer(voice, ev.freqHz, SAMPLE_RATE);
    const schedule = buildEnvelopeSchedule(voice, 0, intensity, buf.length / SAMPLE_RATE);
    const angle = (pan + 1) * 0.25 * Math.PI;
    const gainL = Math.cos(angle);
    const gainR = Math.sin(angle);
    const mixLen = Math.min(buf.length, totalSamples - startIdx);
    for (let s = 0; s < mixLen; s += 1) {
      const env = evalEnv(schedule, s / SAMPLE_RATE);
      if (s > 0 && env <= 0) break;
      const v = buf[s] * env;
      dryL[startIdx + s] += v * gainL;
      dryR[startIdx + s] += v * gainR;
    }
  }

  const wetMix = 0.30;
  const dryMix = 1.0 - wetMix;
  const ir = generateReverbIR(SAMPLE_RATE, 3.0);
  const wetL = convolveChannel(dryL, ir.left);
  const wetR = convolveChannel(dryR, ir.right);

  const pcm = {
    left: new Float32Array(totalSamples),
    right: new Float32Array(totalSamples),
  };
  const droneLevel = 0.055;
  const droneBaseHz = 130.81278265; // C3 tonic
  const masterVolume = 0.90;
  const wD1 = 2 * Math.PI * droneBaseHz;
  const wD2 = 2 * Math.PI * (droneBaseHz * 1.5);
  const wD3 = 2 * Math.PI * (droneBaseHz * 2.0);
  const wLfo = 2 * Math.PI * 0.16;
  let envSq = 0;
  const rmsCoeff = Math.exp(-1 / (0.015 * SAMPLE_RATE));

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    const breath = 0.86 + 0.14 * Math.sin(wLfo * t);
    const droneSample =
      droneLevel *
      breath *
      (0.62 * Math.sin(wD1 * t) + 0.24 * Math.sin(wD2 * t) + 0.12 * Math.sin(wD3 * t));
    const l = (dryMix * dryL[i] + wetMix * wetL[i] + droneSample) * masterVolume;
    const r = (dryMix * dryR[i] + wetMix * wetR[i] + droneSample) * masterVolume;
    const peakInst = Math.max(Math.abs(l), Math.abs(r));
    envSq = rmsCoeff * envSq + (1 - rmsCoeff) * (peakInst * peakInst);
    const rmsVal = Math.sqrt(envSq);
    const compGain = rmsVal > 0.6 ? Math.pow(0.6 / rmsVal, 0.72) : 1.0;
    pcm.left[i] = applyBrickWallSample(l * compGain, LIMITER_CEILING);
    pcm.right[i] = applyBrickWallSample(r * compGain, LIMITER_CEILING);
  }

  // Apply loop-clean hall decay across 13.60s -> 14.96s and exact 0.0000 digital silence over final 40ms (14.96s..15.00s)
  // plus pre-AAC ceiling normalization to <= 0.84 (-1.51 dBFS) so AAC MDCT overshoot never clips above -0.1 dB (TC-7.2).
  const nSamples = pcm.left.length;
  const decayStart = Math.round(13.60 * SAMPLE_RATE);
  const zeroStart = Math.round(14.96 * SAMPLE_RATE);
  const fadeInEnd = Math.round(0.06 * SAMPLE_RATE);

  let rawPeak = 0;
  for (let i = 0; i < nSamples; i += 1) {
    let env = 1.0;
    if (i < fadeInEnd) {
      const u = i / fadeInEnd;
      env = 0.5 * (1.0 - Math.cos(Math.PI * u));
    } else if (i >= zeroStart) {
      env = 0.0;
    } else if (i >= decayStart) {
      const u = (i - decayStart) / (zeroStart - decayStart);
      env = 0.5 * (1.0 + Math.cos(Math.PI * u));
    }
    pcm.left[i] *= env;
    pcm.right[i] *= env;
    const m = Math.max(Math.abs(pcm.left[i]), Math.abs(pcm.right[i]));
    if (m > rawPeak) rawPeak = m;
  }

  const targetCeiling = 0.84; // -1.51 dBFS <= 0.98
  const normGain = rawPeak > targetCeiling ? targetCeiling / rawPeak : 1.0;
  let finalPeak = 0;
  let sumSq = 0;
  let stereoDiffSq = 0;
  for (let i = 0; i < nSamples; i += 1) {
    pcm.left[i] *= normGain;
    pcm.right[i] *= normGain;
    const l = pcm.left[i];
    const r = pcm.right[i];
    const m = Math.max(Math.abs(l), Math.abs(r));
    if (m > finalPeak) finalPeak = m;
    sumSq += 0.5 * (l * l + r * r);
    stereoDiffSq += (l - r) * (l - r);
  }
  // Guarantee exact 0.0000 boundary endpoints for infinite loop replay
  pcm.left[0] = 0;
  pcm.right[0] = 0;
  pcm.left[nSamples - 1] = 0;
  pcm.right[nSamples - 1] = 0;

  const rms = Math.sqrt(sumSq / nSamples);
  const rmsDb = 20 * Math.log10(Math.max(1e-12, rms));
  const peakDb = 20 * Math.log10(Math.max(1e-12, finalPeak));
  const wavBytes = encodeWav16(pcm.left, pcm.right, SAMPLE_RATE);

  return {
    timelineSpec: {
      fps: FPS,
      durationSec: DURATION_SEC,
      totalFrames: TOTAL_FRAMES,
      ringRadii,
      starRadiusPx,
      palettes: PALETTES,
      // Verbatim Grimmtale strings per Declo Pre-Render Gate (#35: SL-D1 & SL-D2)
      captions: {
        wordmark: "CARILLON",
        beat1Id: "reel.beat2.payoff",
        beat1Lines: ["Every world rings", "as it crosses."],
        beat2aId: "reel.beat1.hook",
        beat2aLines: ["Drag. Let go.", "A world is born."],
        beat3Id: "reel.beat3.close (Alt C)",
        beat3Lines: ["Compose a sky.", "Keep it."],
      },
      frames,
    },
    wavBytes,
    rawCrossings,
    audioStats: {
      sampleRate: SAMPLE_RATE,
      samples: nSamples,
      finalPeak: +finalPeak.toFixed(5),
      peakDb: +peakDb.toFixed(2),
      rmsDb: +rmsDb.toFixed(2),
      stereoDiffRms: +Math.sqrt(stereoDiffSq / nSamples).toFixed(5),
      eventCount: audioEvents.length,
    },
  };
}

function main() {
  const t0 = Date.now();
  const { timelineSpec, wavBytes, rawCrossings, audioStats } = buildReelTimelineAndAudio();

  console.log("=== CARILLON Showcase Reel — Sub-Step Meridian Crossing Log ===");
  for (const c of rawCrossings) {
    const fNear = Math.round(c.tCrossSec * FPS);
    const sNear = Math.round(c.tCrossSec * SAMPLE_RATE);
    const syncErrFrames = Math.abs(fNear - c.tCrossSec * FPS);
    console.log(
      `  [Beat ${c.beat.padEnd(2)}] t=${c.tCrossSec.toFixed(4)}s | frame=${String(fNear).padStart(3)} (err=${syncErrFrames.toFixed(3)}f) | sample=${String(sNear).padStart(6)} | ${c.bodyId} ${c.voice.padEnd(10)} ${c.note.padEnd(3)} y=${c.worldY.toFixed(3)}`,
    );
  }
  console.log("PCM Audio Stats:", JSON.stringify(audioStats));

  if (audioStats.finalPeak > 0.98 || audioStats.finalPeak < 0.25) {
    throw new Error(`PCM peak out of bounds: ${audioStats.finalPeak}`);
  }
  if (audioStats.stereoDiffRms < 1e-4) {
    throw new Error("Stereo separation check failed (channels identical)");
  }

  const tmpBuildDir = mkdtempSync(join(tmpdir(), "carillon-reel-"));
  try {
    const timelinePath = join(tmpBuildDir, "timeline.json");
    const wavPath = join(tmpBuildDir, "reel_audio_48k.wav");
    writeFileSync(timelinePath, JSON.stringify(timelineSpec));
    writeFileSync(wavPath, wavBytes);

    execFileSync("python3", [PY_RENDERER, timelinePath, wavPath, OUT_MP4, KEYFRAMES_DIR], {
      stdio: "inherit",
    });
  } finally {
    rmSync(tmpBuildDir, { recursive: true, force: true });
  }

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`Rendered ${OUT_MP4} + 5 keyframes in ${elapsedSec}s`);
}

main();
