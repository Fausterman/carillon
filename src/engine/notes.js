/**
 * CARILLON v1.0 — Scale note mapping, scientific names, & orbit shape classification.
 * Pure headless ES module mirroring src/audio/dsp/scales.js 1:1 (RT-A8, D-8).
 * Named exports only.
 */

import { SCALE_ID_SET, NOTE_HYSTERESIS_DEGREES } from "./constants.js";

const NOTE_NAMES = Object.freeze([
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
]);

// MIDI 48 (C3) to MIDI 84 (C6) playable band (RT-A8).
// Ratios for Just Intonation are exact harmonic ratios above C3 = 440 * 2^((48-69)/12).
export const MIN_PLAYABLE_MIDI = 48;
export const MAX_PLAYABLE_MIDI = 84;
const JUST_BASE_HZ = 440 * Math.pow(2, (48 - 69) / 12); // C3 ≈ 130.8128 Hz

function buildEqualTempNotes(rootMidi, intervals, octaves) {
  const out = [];
  for (let oct = 0; oct < octaves; oct += 1) {
    for (let i = 0; i < intervals.length; i += 1) {
      const midi = rootMidi + oct * 12 + intervals[i];
      if (midi >= MIN_PLAYABLE_MIDI && midi <= MAX_PLAYABLE_MIDI) {
        const freqHz = 440 * Math.pow(2, (midi - 69) / 12);
        out.push(makeNoteEntry(midi, freqHz));
      }
    }
  }
  return Object.freeze(out);
}

function buildJustIntonationNotes() {
  // Pure 5-limit Ptolemaic diatonic scale across 3 octaves (22 degrees)
  const ratios = [
    [1, 1],   // C
    [9, 8],   // D
    [5, 4],   // E
    [4, 3],   // F
    [3, 2],   // G
    [5, 3],   // A
    [15, 8],  // B
  ];
  const semitones = [0, 2, 4, 5, 7, 9, 11];
  const out = [];
  for (let oct = 0; oct <= 3; oct += 1) {
    const count = oct === 3 ? 1 : ratios.length;
    for (let i = 0; i < count; i += 1) {
      const midi = 48 + oct * 12 + semitones[i];
      if (midi <= MAX_PLAYABLE_MIDI) {
        const freqHz = JUST_BASE_HZ * Math.pow(2, oct) * (ratios[i][0] / ratios[i][1]);
        out.push(makeNoteEntry(midi, freqHz));
      }
    }
  }
  return Object.freeze(out);
}

function makeNoteEntry(midi, freqHz) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const letter = NOTE_NAMES[pc];
  const note = `${letter}${octave}`;
  const noteSpoken = letter.endsWith("#")
    ? `${letter[0]} sharp ${octave}`
    : `${letter} ${octave}`;
  return Object.freeze({ midi, note, noteSpoken, freqHz });
}

export const SCALES = Object.freeze({
  // C Lydian: C D E F# G A B (bright and open) — 22 notes C3..C6
  lydian: buildEqualTempNotes(48, [0, 2, 4, 6, 7, 9, 11], 4),
  // D Dorian: D E F G A B C (warm and wistful) — starting inside C3..C6
  dorian: buildEqualTempNotes(50, [0, 2, 3, 5, 7, 9, 10], 4),
  // G Major Pentatonic: G A B D E (simple and friendly)
  pentatonic: buildEqualTempNotes(55, [0, 2, 4, 7, 9], 4),
  // Hirajoshi: D E F A Bb (still and dreamy — intervals 0, 2, 3, 7, 8)
  hirajoshi: buildEqualTempNotes(50, [0, 2, 3, 7, 8], 4),
  // Pure Just Intonation in C
  just: buildJustIntonationNotes(),
});

// Ordered from lowest index (outermost / lowest pitch) to highest index (innermost / brightest pitch).
// Wait — check RT-A8 formula verbatim:
// degree = round((ln r_max - ln r) / (ln r_max - ln r_min) * (n - 1)), clamped to [0, n - 1]
// At r = r_min -> degree = n - 1 (highest pitch!). At r = r_max -> degree = 0 (lowest pitch!).
// Monotonic: inner radius ALWAYS >= outer radius pitch!
export function getScaleNotes(scaleId) {
  return SCALE_ID_SET.has(scaleId) ? SCALES[scaleId] : SCALES.lydian;
}

export function getScaleNoteInfo(scaleId, degreeIndex) {
  const notes = getScaleNotes(scaleId);
  const maxIdx = notes.length - 1;
  const idx = Math.max(0, Math.min(maxIdx, Math.round(degreeIndex)));
  const entry = notes[idx];
  return {
    noteIndex: idx,
    midi: entry.midi,
    note: entry.note,
    noteSpoken: entry.noteSpoken,
    freqHz: entry.freqHz,
  };
}

export function radiusToContinuousDegree(radius, rMin, rMax, noteCount) {
  if (!Number.isFinite(radius) || radius <= 0 || noteCount <= 1) return 0;
  const lo = Math.max(1e-6, rMin);
  const hi = Math.max(lo * 1.0001, rMax);
  const clampedR = Math.max(lo, Math.min(hi, radius));
  const t = (Math.log(hi) - Math.log(clampedR)) / (Math.log(hi) - Math.log(lo));
  return Math.max(0, Math.min(noteCount - 1, t * (noteCount - 1)));
}

export function computeNoteForRadius(radius, rMin, rMax, scaleId, previousDegree = null, applyHysteresis = false) {
  const notes = getScaleNotes(scaleId);
  const n = notes.length;
  const continuous = radiusToContinuousDegree(radius, rMin, rMax, n);
  let idx;
  if (
    applyHysteresis &&
    previousDegree !== null &&
    Number.isFinite(previousDegree) &&
    previousDegree >= 0 &&
    previousDegree < n
  ) {
    // D-8 / RT-A8: re-quantize only when continuous degree drifts > 1 scale step + 0.3 hysteresis (or > 0.5 + 0.3 = 0.8)
    if (Math.abs(continuous - previousDegree) <= 1.0 + NOTE_HYSTERESIS_DEGREES) {
      idx = Math.round(previousDegree);
    } else {
      idx = Math.round(continuous);
    }
  } else {
    idx = Math.round(continuous);
  }
  return getScaleNoteInfo(scaleId, idx);
}

// Figure-8 Waltz D-8 triad: scale degrees 1, 3, 5 in a comfortable mid-register octave.
export function getFigure8TriadDegree(triadIndex, scaleId) {
  const notes = getScaleNotes(scaleId);
  const n = notes.length;
  // Center the triad cleanly around the middle octave (1, 3, 5 offsets from root)
  const root = scaleId === "pentatonic" || scaleId === "hirajoshi"
    ? Math.min(Math.max(0, Math.floor(n * 0.35)), Math.max(0, n - 5))
    : Math.min(7, Math.max(0, n - 5));
  const offsets = [0, 2, 4]; // degrees 1, 3, 5
  const offset = offsets[Math.max(0, Math.min(2, triadIndex | 0))];
  return Math.max(0, Math.min(n - 1, root + offset));
}

// Eccentricity -> plain shape word id (MICROCOPY §8 & UX_SPEC §12)
export function classifyOrbitShape(eccentricity, regime) {
  if (regime === "plunge") return "plunge";
  if (regime === "escape" || !Number.isFinite(eccentricity) || eccentricity >= 1.0) {
    return "escape";
  }
  if (eccentricity < 0.1) return "round";
  if (eccentricity < 0.4) return "gentle";
  if (eccentricity < 0.7) return "long";
  return "very_long";
}

// Default 8 harmonic scale guide ring radii spanning [rMin, rMax] logarithmically (SHADER_ART_DIRECTION §4.2.1)
export function computeScaleRingRadii(rMin = 0.55, rMax = 3.85, count = 8) {
  const out = new Float64Array(count);
  for (let k = 0; k < count; k += 1) {
    out[k] = rMin * Math.pow(rMax / rMin, k / (count - 1));
  }
  return out;
}
