/**
 * CARILLON v1.0 — 12 o'clock (+y half-line) meridian crossing detector (RT-P6, D-5).
 * NEVER uses atan2 for crossing detection; uses cross(dir_m, r_rel) sign change,
 * dot(dir_m, r_cross) > 0, mandatory radius gate |r_cross| >= r_gate,
 * fractional crossing interpolation f = c0 / (c0 - c1), and 200ms opposite-sign
 * wall-clock cooldown per body.
 * Named exports only.
 */

import { MERIDIAN_COOLDOWN_MS, WORLD_EXTENT } from "./constants.js";

/**
 * Fixed 12 o'clock upper half-line direction dir_m = (0, 1).
 * cross(dir_m, r_rel) = dir_m.x * r_rel.y - dir_m.y * r_rel.x = -r_rel.x
 * dot(dir_m, r_cross) = r_cross.y
 *
 * Returns null or crossing descriptor { f, rx, ry, direction, rCross }.
 */
export function detectMeridianCrossingSubstep(
  prevRelX,
  prevRelY,
  currRelX,
  currRelY,
  rGate,
) {
  const c0 = -prevRelX;
  const c1 = -currRelX;

  // Strict sign-change across x = 0: avoid double-firing when landing exactly on 0 then leaving.
  const crossedNegToPos = c0 < 0 && c1 >= 0; // moving +x -> -x (CCW across 12 o'clock)
  const crossedPosToNeg = c0 > 0 && c1 <= 0; // moving -x -> +x (CW across 12 o'clock)
  if (!crossedNegToPos && !crossedPosToNeg) {
    return null;
  }

  const denom = c0 - c1;
  if (denom === 0) return null;
  const f = c0 / denom;
  if (!Number.isFinite(f) || f < 0 || f > 1) return null;

  const rx = prevRelX + f * (currRelX - prevRelX);
  const ry = prevRelY + f * (currRelY - prevRelY);

  // Upper half-line gate: dot(dir_m, r_cross) > 0  <=>  ry > 0
  if (ry <= 0) return null;

  // Mandatory radius gate (blocks Figure-8 origin crossing chatter, D-5 / RT-P6)
  const rCross = Math.hypot(rx, ry);
  if (rCross < rGate) return null;

  return {
    f,
    rx,
    ry,
    direction: crossedNegToPos ? 1 : -1,
    rCross,
  };
}

/**
 * Evaluate whether a detected crossing passes cooldown & viewport suppression rules.
 * Mutates `cooldownRecord` ({ lastWallMs, lastDirection }) only when accepted.
 *
 * Cooldown rule (RT-P6, D-5):
 * Suppress an OPPOSITE-sign crossing within MERIDIAN_COOLDOWN_MS (200 ms wall-clock).
 * Never suppress legitimate same-sign crossings a full period apart.
 */
export function shouldAcceptMeridianCrossing(
  crossing,
  cooldownRecord,
  wallNowMs,
  worldExtent = WORLD_EXTENT,
) {
  if (!crossing) return false;
  // Suppress off-screen chimes (D-4, RT-P11)
  if (crossing.rCross > worldExtent) return false;

  // Rapid alternating/same-sign boundary chatter guard:
  // Suppress ANY crossing (opposite-sign OR same-sign alternating bounce!) within MERIDIAN_COOLDOWN_MS (200 ms wall-clock).
  // Never suppress legitimate same-sign crossings a full period apart (>= 200 ms).
  if (
    cooldownRecord.lastDirection !== 0 &&
    wallNowMs - cooldownRecord.lastWallMs < MERIDIAN_COOLDOWN_MS
  ) {
    return false;
  }

  cooldownRecord.lastDirection = crossing.direction;
  cooldownRecord.lastWallMs = wallNowMs;
  return true;
}

/**
 * Compute preset r_gate per D-5: r_gate = max(0.15 * L, 1.35 * R_star).
 */
export function computeMeridianRadiusGate(charLengthL, starCollisionRadius, starCount) {
  if (starCount === 0) {
    return 0.15 * charLengthL;
  }
  return Math.max(0.15 * charLengthL, 1.35 * starCollisionRadius);
}

/**
 * Clockwork exact crossing counter using unwrapped angle relative to 12 o'clock (+pi/2) (RT-P6 item 4).
 * Returns crossing count delta (usually 0 or 1, signed: +1 CCW, -1 CW) and crossing fraction [0, 1].
 */
export function detectClockworkUnwrappedCrossing(prevUnwrappedAngle, currUnwrappedAngle) {
  const meridianAngle = Math.PI * 0.5;
  const twoPi = Math.PI * 2;
  const k0 = Math.floor((prevUnwrappedAngle - meridianAngle) / twoPi);
  const k1 = Math.floor((currUnwrappedAngle - meridianAngle) / twoPi);
  if (k0 === k1) return null;

  const direction = k1 > k0 ? 1 : -1;
  const boundaryAngle = (direction > 0 ? k0 + 1 : k0) * twoPi + meridianAngle;
  const denom = currUnwrappedAngle - prevUnwrappedAngle;
  const f = denom === 0 ? 0.5 : Math.max(0, Math.min(1, (boundaryAngle - prevUnwrappedAngle) / denom));
  return { direction, f, count: Math.abs(k1 - k0) };
}
