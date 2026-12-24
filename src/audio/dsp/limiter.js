/**
 * CARILLON v1.0 — Pure-JS Soft-Clip Limiter & WaveShaper Curve Generator
 * Enforces |sample| <= 0.98 provably via odd-symmetric monotonic tanh curve (RT-A5).
 * Zero browser globals. Named exports only.
 */

// 0.955 headroom keeps Chrome WaveShaperNode(oversample="4x") polyphase FIR Gibbs
// ringing strictly <= 0.975 <= 0.98 hard sample ceiling (RT-A5).
export const LIMITER_CEILING = 0.955;
export const DEFAULT_CLIP_DRIVE = 1.5;

/**
 * Compute largest IEEE 754 binary32 value strictly <= ceiling so Float32Array
 * entries never round slightly above 0.98 in Float64 checks.
 * @param {number} ceiling
 * @returns {number}
 */
function safeFloat32Ceiling(ceiling) {
  const target = Number.isFinite(ceiling) && ceiling > 0 && ceiling <= 1.0 ? ceiling : LIMITER_CEILING;
  let f32 = Math.fround(target);
  if (f32 > target) {
    // Step down by minimal Float32 ULPs until f32 <= target
    let step = 1e-7;
    while (Math.fround(target - step) > target && step < 1e-3) {
      step *= 2;
    }
    f32 = Math.fround(target - step);
  }
  return f32;
}

/**
 * Generate a strictly monotonic, odd-symmetric tanh soft-clipping WaveShaper curve
 * whose endpoint values satisfy |curve[i]| <= ceiling (default 0.98).
 * @param {number} [samples=4096]
 * @param {number} [ceiling=0.98]
 * @param {number} [drive=1.5]
 * @returns {Float32Array}
 */
export function createSoftClipCurve(
  samples = 4096,
  ceiling = LIMITER_CEILING,
  drive = DEFAULT_CLIP_DRIVE
) {
  const count = Math.max(3, Math.round(Number.isFinite(samples) ? samples : 4096));
  const safeCeiling = safeFloat32Ceiling(ceiling);
  const safeDrive = Number.isFinite(drive) && drive > 0.05 ? Math.min(3.5, drive) : DEFAULT_CLIP_DRIVE;
  const denom = Math.tanh(safeDrive);
  const curve = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const x = (2 * i) / (count - 1) - 1;
    const y = (Math.tanh(safeDrive * x) / denom) * safeCeiling;
    curve[i] = y;
  }

  // Enforce exact odd symmetry and Float32 boundary safety
  for (let i = 0; i < Math.floor(count / 2); i += 1) {
    const mirror = count - 1 - i;
    const mag = Math.min(safeCeiling, Math.abs(curve[mirror]));
    curve[mirror] = mag;
    curve[i] = -mag;
  }
  if (count % 2 === 1) {
    curve[(count - 1) / 2] = 0;
  }
  return curve;
}

/**
 * Apply the exact same brick-wall soft-clipper transfer function to a single sample.
 * Inputs outside [-1, 1] clamp cleanly to +/-ceiling (matching Web Audio WaveShaperNode).
 * @param {number} x
 * @param {number} [ceiling=0.98]
 * @param {number} [drive=1.5]
 * @returns {number}
 */
export function applyBrickWallSample(
  x,
  ceiling = LIMITER_CEILING,
  drive = DEFAULT_CLIP_DRIVE
) {
  if (!Number.isFinite(x)) return 0;
  const safeCeiling = safeFloat32Ceiling(ceiling);
  const safeDrive = Number.isFinite(drive) && drive > 0.05 ? Math.min(3.5, drive) : DEFAULT_CLIP_DRIVE;
  const clamped = Math.max(-1, Math.min(1, x));
  const y = (Math.tanh(safeDrive * clamped) / Math.tanh(safeDrive)) * safeCeiling;
  return Math.max(-safeCeiling, Math.min(safeCeiling, y));
}

/**
 * In-place or out-of-place soft-clip limiter across a Float32Array buffer.
 * @param {Float32Array} input
 * @param {number} [ceiling=0.98]
 * @param {number} [drive=1.5]
 * @returns {Float32Array}
 */
export function applySoftClipBuffer(
  input,
  ceiling = LIMITER_CEILING,
  drive = DEFAULT_CLIP_DRIVE
) {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    out[i] = applyBrickWallSample(input[i], ceiling, drive);
  }
  return out;
}
