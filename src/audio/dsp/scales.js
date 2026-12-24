/**
 * CARILLON v1.0 — Pure-JS Musical Scales & Log-Radius Pitch Mapping
 * Mirrors src/engine/notes.js 1:1 (RT-A8, D-8) with zero DOM or Web Audio globals.
 * Named exports only.
 */

export const SCALE_IDS = Object.freeze([
  "lydian",
  "dorian",
  "pentatonic",
  "hirajoshi",
  "just",
]);

export const SCALE_ID_SET = new Set(SCALE_IDS);

export const MIN_PLAYABLE_MIDI = 48; // C3
export const MAX_PLAYABLE_MIDI = 84; // C6
export const NOTE_HYSTERESIS_DEGREES = 0.3;

const NOTE_NAMES = Object.freeze([
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
]);

const JUST_BASE_HZ = 440 * Math.pow(2, (MIN_PLAYABLE_MIDI - 69) / 12);

/**
 * Convert a MIDI note number to equal-tempered frequency in Hz (A4 = 440 Hz).
 * @param {number} midi
 * @returns {number}
 */
export function midiToFreq(midi) {
  if (!Number.isFinite(midi)) return 440;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Convert a MIDI note number to scientific pitch notation using ASCII '#'.
 * @param {number} midi
 * @returns {string}
 */
export function midiToNoteName(midi) {
  const m = Math.round(Number.isFinite(midi) ? midi : 60);
  const pc = ((m % 12) + 12) % 12;
  const octave = Math.floor(m / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

/**
 * Convert an ASCII scientific pitch name (e.g. "F#4", "C4") to spoken ARIA form ("F sharp 4", "C 4").
 * @param {string} note
 * @returns {string}
 */
export function noteNameToSpoken(note) {
  if (typeof note !== "string" || note.length < 2) return "C 4";
  const match = /^([A-G])(#?)(-?\d+)$/.exec(note);
  if (!match) return note;
  const [, letter, sharp, octave] = match;
  return sharp === "#" ? `${letter} sharp ${octave}` : `${letter} ${octave}`;
}

function makeNoteEntry(midi, freqHz) {
  const note = midiToNoteName(midi);
  const noteSpoken = noteNameToSpoken(note);
  return Object.freeze({ midi, note, noteSpoken, freqHz });
}

function buildEqualTempNotes(rootMidi, intervals, octaves) {
  const out = [];
  for (let oct = 0; oct < octaves; oct += 1) {
    for (let i = 0; i < intervals.length; i += 1) {
      const midi = rootMidi + oct * 12 + intervals[i];
      if (midi >= MIN_PLAYABLE_MIDI && midi <= MAX_PLAYABLE_MIDI) {
        out.push(makeNoteEntry(midi, midiToFreq(midi)));
      }
    }
  }
  return Object.freeze(out);
}

function buildJustIntonationNotes() {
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
      const midi = MIN_PLAYABLE_MIDI + oct * 12 + semitones[i];
      if (midi <= MAX_PLAYABLE_MIDI) {
        const freqHz = JUST_BASE_HZ * Math.pow(2, oct) * (ratios[i][0] / ratios[i][1]);
        out.push(makeNoteEntry(midi, freqHz));
      }
    }
  }
  return Object.freeze(out);
}

export const SCALES = Object.freeze({
  lydian: buildEqualTempNotes(48, [0, 2, 4, 6, 7, 9, 11], 4),
  dorian: buildEqualTempNotes(50, [0, 2, 3, 5, 7, 9, 10], 4),
  pentatonic: buildEqualTempNotes(55, [0, 2, 4, 7, 9], 4),
  hirajoshi: buildEqualTempNotes(50, [0, 2, 3, 7, 8], 4),
  just: buildJustIntonationNotes(),
});

/**
 * Return the immutable note array for a scale id (defaults safely to "lydian").
 * @param {string} scaleId
 */
export function getScaleNotes(scaleId) {
  return SCALE_ID_SET.has(scaleId) ? SCALES[scaleId] : SCALES.lydian;
}

/**
 * Look up full pitch metadata for a clamped scale degree index.
 * @param {string} scaleId
 * @param {number} degreeIndex
 */
export function getScaleDegreeInfo(scaleId, degreeIndex) {
  const safeScaleId = SCALE_ID_SET.has(scaleId) ? scaleId : "lydian";
  const notes = SCALES[safeScaleId];
  const maxIdx = notes.length - 1;
  const rawIdx = Number.isFinite(degreeIndex) ? Math.round(degreeIndex) : 0;
  const idx = Math.max(0, Math.min(maxIdx, rawIdx));
  const entry = notes[idx];
  return {
    scaleId: safeScaleId,
    degreeIndex: idx,
    noteIndex: idx,
    midi: entry.midi,
    note: entry.note,
    noteSpoken: entry.noteSpoken,
    freqHz: entry.freqHz,
  };
}

/**
 * Alias matching src/engine/notes.js naming.
 */
export function getScaleNoteInfo(scaleId, degreeIndex) {
  return getScaleDegreeInfo(scaleId, degreeIndex);
}

/**
 * Compute continuous scale degree over fixed radial bounds [rMin, rMax].
 * Inner radii map to higher degrees (monotonic: inner >= outer pitch).
 * @param {number} radius
 * @param {number} rMin
 * @param {number} rMax
 * @param {number} noteCount
 * @returns {number}
 */
export function radiusToContinuousDegree(radius, rMin, rMax, noteCount) {
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(noteCount) || noteCount <= 1) {
    return 0;
  }
  const lo = Math.max(1e-6, Number.isFinite(rMin) ? rMin : 0.55);
  const hi = Math.max(lo * 1.0001, Number.isFinite(rMax) ? rMax : 3.85);
  const clampedR = Math.max(lo, Math.min(hi, radius));
  const t = (Math.log(hi) - Math.log(clampedR)) / (Math.log(hi) - Math.log(lo));
  return Math.max(0, Math.min(noteCount - 1, t * (noteCount - 1)));
}

/**
 * Map orbital radius logarithmically onto a quantized scale degree index [0 .. noteCount - 1].
 * Formula per RT-A8: round((ln r_max - ln r) / (ln r_max - ln r_min) * (n - 1)).
 * @param {number} radius
 * @param {number} rMin
 * @param {number} rMax
 * @param {number} noteCount
 * @param {number | null} [previousDegree]
 * @param {boolean} [applyHysteresis]
 * @returns {number}
 */
export function radiusToScaleDegree(
  radius,
  rMin,
  rMax,
  noteCount,
  previousDegree = null,
  applyHysteresis = false
) {
  if (!Number.isFinite(noteCount) || noteCount <= 1) return 0;
  const continuous = radiusToContinuousDegree(radius, rMin, rMax, noteCount);
  if (
    applyHysteresis &&
    previousDegree !== null &&
    Number.isFinite(previousDegree) &&
    previousDegree >= 0 &&
    previousDegree < noteCount
  ) {
    if (Math.abs(continuous - previousDegree) <= 1.0 + NOTE_HYSTERESIS_DEGREES) {
      return Math.max(0, Math.min(noteCount - 1, Math.round(previousDegree)));
    }
  }
  return Math.max(0, Math.min(noteCount - 1, Math.round(continuous)));
}

/**
 * Compute full note info for an orbital radius and scale (mirrors src/engine/notes.js).
 */
export function computeNoteForRadius(
  radius,
  rMin,
  rMax,
  scaleId,
  previousDegree = null,
  applyHysteresis = false
) {
  const safeScaleId = SCALE_ID_SET.has(scaleId) ? scaleId : "lydian";
  const notes = SCALES[safeScaleId];
  const idx = radiusToScaleDegree(
    radius,
    rMin,
    rMax,
    notes.length,
    previousDegree,
    applyHysteresis
  );
  return getScaleDegreeInfo(safeScaleId, idx);
}

/**
 * Figure-8 Waltz D-8 triad degree lookup (degrees 1, 3, 5 in mid-register).
 */
export function getFigure8TriadDegree(triadIndex, scaleId) {
  const notes = getScaleNotes(scaleId);
  const n = notes.length;
  const root =
    scaleId === "pentatonic" || scaleId === "hirajoshi"
      ? Math.min(Math.max(0, Math.floor(n * 0.35)), Math.max(0, n - 5))
      : Math.min(7, Math.max(0, n - 5));
  const offsets = [0, 2, 4];
  const offset = offsets[Math.max(0, Math.min(2, triadIndex | 0))];
  return Math.max(0, Math.min(n - 1, root + offset));
}
