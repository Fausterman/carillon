/**
 * CARILLON v1.0 — Frozen engine constants & schema sets.
 * Pure headless ES module. Named exports only.
 */

export const MAX_BODIES = 24;
export const WORLD_EXTENT = 4.2;
export const ESCAPE_CULL_FACTOR = 3.0;
export const R_CULL = WORLD_EXTENT * ESCAPE_CULL_FACTOR; // 12.6 world units
export const MAX_DT_SEC = 0.05;
export const FIXED_DT = 0.002;
export const MAX_SUBSTEPS_PER_FRAME = 120;
export const DEFAULT_G = 1.0;
export const DEFAULT_EPS = 0.02;
export const FIGURE8_EPS = 0.0;
export const M_STAR_DEFAULT = 1.0;
export const R_STAR_COLLISION = 0.22;
export const R_STAR_SAFE = 0.42;
export const Q_MIN_DEFAULT = 0.24;
export const DEFAULT_LAUNCH_MASS = 0.0004;
export const MASS_MIN = 0.00005;
export const MASS_MAX = 0.0025;
export const SLING_VELOCITY_GAIN = 0.72;
export const MAX_BLUEPRINT_BYTES = 16384;
export const MAX_TITLE_CODEPOINTS = 60;
export const MERIDIAN_COOLDOWN_MS = 200;
export const ORBIT_GLIDE_DURATION_SEC = 1.2;
export const RATIO_DRIFT_THRESHOLD = 0.02;
export const NOTE_HYSTERESIS_DEGREES = 0.3;

export const SPEED_DETENTS = Object.freeze([0.25, 0.5, 1, 2, 4]);
export const SPEED_DETENT_SET = new Set(SPEED_DETENTS);

export const PRESET_IDS = Object.freeze([
  "winter_solstice",
  "keplers_chord",
  "figure8_waltz",
  "binary_hearth",
  "open_sky",
]);
export const PRESET_ID_SET = new Set(PRESET_IDS);

export const PHYSICS_MODES = Object.freeze(["clockwork", "gravity"]);
export const PHYSICS_MODE_SET = new Set(PHYSICS_MODES);

export const THEME_IDS = Object.freeze(["midnight", "daylight"]);
export const THEME_ID_SET = new Set(THEME_IDS);

export const SCALE_IDS = Object.freeze([
  "lydian",
  "dorian",
  "pentatonic",
  "hirajoshi",
  "just",
]);
export const SCALE_ID_SET = new Set(SCALE_IDS);

export const VOICE_IDS = Object.freeze([
  "celesta",
  "harp",
  "brass_bell",
  "glass_bowl",
]);
export const VOICE_ID_SET = new Set(VOICE_IDS);

export const ARCHETYPE_IDS = Object.freeze([0, 1, 2, 3, 4]);
export const ARCHETYPE_ID_SET = new Set(ARCHETYPE_IDS);

export const DEFAULT_VOICE_FOR_ARCHETYPE = Object.freeze([
  "celesta",    // 0: terran
  "brass_bell", // 1: gas_giant
  "harp",       // 2: saturnian
  "glass_bowl", // 3: ice_moon
  "glass_bowl", // 4: comet
]);

export const HARMONIC_RATIOS = Object.freeze([
  Object.freeze({ p: 1, q: 2, key: "1:2" }),
  Object.freeze({ p: 2, q: 3, key: "2:3" }),
  Object.freeze({ p: 3, q: 4, key: "3:4" }),
  Object.freeze({ p: 4, q: 5, key: "4:5" }),
]);

export const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const FIGURE8_SCALE_L = 2.4;
export const FIGURE8_BODY_MASS = 4.0;
export const FIGURE8_PERIOD_DIMLESS = 6.32591398;
// Chenciner-Montgomery / Cris Moore dimensionless constants (G = 1, m = 1)
export const FIGURE8_X1 = -0.97000436;
export const FIGURE8_Y1 = 0.24308753;
export const FIGURE8_V3X = -0.93240737;
export const FIGURE8_V3Y = -0.86473146;
export const FIGURE8_LOBE_TIP_DIMLESS = 1.081118;
export const FIGURE8_MIN_SEP_DIMLESS = 0.690181;

export const BINARY_SEP_HALF = 0.35; // a_bin = 0.70, planet a = 2.45 = 3.5 * a_bin
export const BINARY_A_BIN = 0.70;
export const BINARY_STAR_MASS = 0.5;
export const BINARY_PLANET_A = 2.45;
export const BINARY_PLANET_MASS = 0.0005;

export const PREDICTOR_MAX_DISPLAY_POINTS = 180;
export const PREDICTOR_MAX_STEPS = 45000;

// CARILLON v1.1 "Gift & Export" frozen constants (DECLO_RULINGS_V1_1 D-V11-4..D-V11-8)
export const SECOND_ARM_MIN_DEG = 15;
export const SECOND_ARM_MAX_DEG = 345;
export const SECOND_ARM_DEFAULT_DEG = 180;
export const ARM_DETENT_ANGLES_DEG = Object.freeze([90, 120, 180, 240, 270]);
export const ARM_SNAP_WINDOW_DEG = 4;    // ±4° snap entry (D-V11-5)
export const ARM_RELEASE_WINDOW_DEG = 6; // ±6° release hysteresis (D-V11-5)
export const ARM_B_GAIN = 0.794;         // -2 dB warm echo attenuation (D-V11-8)
export const DEDICATION_MAX_CODEPOINTS = 72;
export const WAV_DURATION_SEC = 16.0;
export const WAV_SAMPLE_RATE = 44100;
export const WAV_FADE_IN_SEC = 0.05;
export const WAV_TAIL_FADE_SEC = 1.5;

// CARILLON v1.2 "Living Star & Shooting Star" frozen constants (DECLO_RULINGS_V1_2 D-V12-2..D-V12-6)
// NOTE (Trap T-1): Do NOT add "stardust" to VOICE_IDS above — v:2 packs planet voices in 2 bits!
export const STAR_MASS_MIN = 0.40;
export const STAR_MASS_DEFAULT = 1.00;
export const STAR_MASS_MAX = 2.50;
export const STAR_MASS_STEP = 0.05;
export const STAR_BLUEPRINT_MASS_MIN = 0.20; // scaled binary 0.50 * 0.40
export const STAR_BLUEPRINT_MASS_MAX = 2.60; // 2.50 + absorbed planets slack
export const MAX_SHOOTING_STARS = 2;
export const SHOOTING_STAR_MAX_LIFE_SEC = 4.5;
export const SHOOTING_STAR_FADE_SEC = 0.6;
export const SHOOTING_STAR_EXIT_FACTOR = 1.15;
export const SHOOTING_STAR_AMBIENT_GRACE_SEC = 18;
export const SHOOTING_STAR_AMBIENT_MIN_SEC = 55;
export const SHOOTING_STAR_AMBIENT_MAX_SEC = 85;
export const AMBIENT_COMET_GRACE_SEC = SHOOTING_STAR_AMBIENT_GRACE_SEC;
export const AMBIENT_COMET_MIN_SEC = SHOOTING_STAR_AMBIENT_MIN_SEC;
export const AMBIENT_COMET_MAX_SEC = SHOOTING_STAR_AMBIENT_MAX_SEC;
export const EMPTY_SKY_PLUCK_RADII = Object.freeze([1.1, 1.8, 2.5, 3.2]);

export function getStellarClass(scale) {
  if (typeof scale !== "number" || !Number.isFinite(scale)) return "golden_sun";
  if (scale < 0.75) return "amber_dwarf";
  if (scale < 1.35) return "golden_sun";
  if (scale < 2.00) return "blue_giant";
  return "singularity";
}
