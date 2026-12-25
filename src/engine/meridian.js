/**
 * CARILLON v1.1 — Generalized meridian arm crossing detector (RT-P6, D-5, D-V11-5, D-V11-10).
 * Single source of truth for Arm A (0°, primary 12 o'clock) and Arm B ([15°, 345°] CW).
 * NEVER uses atan2 for crossing detection; uses cross(dir, r_rel) sign change,
 * dot(dir, r_cross) > 0, mandatory radius gate |r_cross| >= r_gate,
 * fractional crossing interpolation f = c0 / (c0 - c1), and 200ms per-(body, arm) cooldown.
 * Named exports only.
 */

import {
  MERIDIAN_COOLDOWN_MS,
  WORLD_EXTENT,
  SECOND_ARM_MIN_DEG,
  SECOND_ARM_MAX_DEG,
  SECOND_ARM_DEFAULT_DEG,
  ARM_DETENT_ANGLES_DEG,
  ARM_SNAP_WINDOW_DEG,
  ARM_RELEASE_WINDOW_DEG,
} from "./constants.js";

/**
 * Clamp any finite angle (degrees clockwise from 12 o'clock) into [15, 345].
 * Non-finite inputs return SECOND_ARM_DEFAULT_DEG (180).
 */
export function clampArmBAngleDeg(deg) {
  if (typeof deg !== "number" || !Number.isFinite(deg)) {
    return SECOND_ARM_DEFAULT_DEG;
  }
  return Math.max(SECOND_ARM_MIN_DEG, Math.min(SECOND_ARM_MAX_DEG, deg));
}

/**
 * Single source of truth for arm unit vector in right-handed world space (+x right, +y UP).
 * Clockwise from 12 o'clock: 0° -> (0, 1), 90° -> (1, 0), 180° -> (0, -1), 270° -> (-1, 0).
 * Canvas 2D (+y DOWN) uses { x: dx, y: -dy } or ctx.rotate(rad).
 */
export function getArmDirection(angleDeg = 0) {
  const deg = typeof angleDeg === "number" && Number.isFinite(angleDeg) ? angleDeg : 0;
  const rad = (deg * Math.PI) / 180;
  const norm = ((deg % 360) + 360) % 360;
  let s;
  let c;
  if (norm === 0) {
    s = 0;
    c = 1;
  } else if (norm === 90) {
    s = 1;
    c = 0;
  } else if (norm === 180) {
    s = 0;
    c = -1;
  } else if (norm === 270) {
    s = -1;
    c = 0;
  } else {
    s = Math.sin(rad);
    c = Math.cos(rad);
  }
  return {
    dx: s,
    dy: c,
    px: c,
    py: -s,
    rad,
    deg,
  };
}

/**
 * Magnetic detent snapping with hysteresis (D-V11-5: ±4° snap entry, ±6° release).
 * Accepts either (angleDeg, prevSnappedDetentNumberOrNull) OR (angleDeg, optsObject).
 */
export function snapArmAngle(angleDeg, optsOrPrevDetent = null) {
  const clamped = clampArmBAngleDeg(angleDeg);
  let detents = ARM_DETENT_ANGLES_DEG;
  let windowDeg = ARM_SNAP_WINDOW_DEG;
  let releaseDeg = ARM_RELEASE_WINDOW_DEG;
  let activeDetent = null;

  if (typeof optsOrPrevDetent === "number" && Number.isFinite(optsOrPrevDetent)) {
    activeDetent = optsOrPrevDetent;
  } else if (optsOrPrevDetent && typeof optsOrPrevDetent === "object") {
    if (Array.isArray(optsOrPrevDetent.detents)) detents = optsOrPrevDetent.detents;
    if (Number.isFinite(optsOrPrevDetent.windowDeg)) windowDeg = optsOrPrevDetent.windowDeg;
    if (Number.isFinite(optsOrPrevDetent.releaseDeg)) releaseDeg = optsOrPrevDetent.releaseDeg;
    if (Number.isFinite(optsOrPrevDetent.activeDetent)) activeDetent = optsOrPrevDetent.activeDetent;
  }

  if (activeDetent !== null && Math.abs(clamped - activeDetent) <= releaseDeg) {
    return { deg: clampArmBAngleDeg(activeDetent), snappedDetent: activeDetent };
  }
  for (let i = 0; i < detents.length; i += 1) {
    const d = detents[i];
    if (Math.abs(clamped - d) <= windowDeg) {
      return { deg: clampArmBAngleDeg(d), snappedDetent: d };
    }
  }
  return { deg: clamped, snappedDetent: null };
}

/**
 * Generalized substep crossing detector for any arm angle thetaDeg clockwise from 12 o'clock.
 * cross(dir, r) = dir.dx * r.y - dir.dy * r.x  (for thetaDeg = 0: exactly -r.x).
 * dot(dir, r_cross) > 0, |r_cross| >= rGate, f = c0 / (c0 - c1).
 * direction = +1 iff CCW passage for BOTH primary and secondary arms.
 */
export function detectArmCrossingSubstep(
  prevRelX,
  prevRelY,
  currRelX,
  currRelY,
  rGate,
  angleDeg = 0,
) {
  if (
    !Number.isFinite(prevRelX) ||
    !Number.isFinite(prevRelY) ||
    !Number.isFinite(currRelX) ||
    !Number.isFinite(currRelY) ||
    !Number.isFinite(rGate) ||
    !Number.isFinite(angleDeg)
  ) {
    return null;
  }
  if (prevRelX === currRelX && prevRelY === currRelY) {
    return null;
  }

  const dir = getArmDirection(angleDeg);
  const c0 = dir.dx * prevRelY - dir.dy * prevRelX;
  const c1 = dir.dx * currRelY - dir.dy * currRelX;

  // Strict sign-change across the arm ray: avoids double-firing when landing exactly on ray then leaving.
  const crossedNegToPos = c0 < 0 && c1 >= 0; // CCW passage
  const crossedPosToNeg = c0 > 0 && c1 <= 0; // CW passage
  if (!crossedNegToPos && !crossedPosToNeg) {
    return null;
  }

  const denom = c0 - c1;
  if (denom === 0) return null;
  const f = c0 / denom;
  if (!Number.isFinite(f) || f < 0 || f > 1) return null;

  const rx = prevRelX + f * (currRelX - prevRelX);
  const ry = prevRelY + f * (currRelY - prevRelY);

  // Positive half-line gate: dot(dir, r_cross) > 0
  if (dir.dx * rx + dir.dy * ry <= 0) return null;

  // Mandatory radius gate (blocks origin chatter, D-5 / RT-P6)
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
 * v1.0 primary 12 o'clock (+y half-line) crossing detector (backward-compatible signature).
 */
export function detectMeridianCrossingSubstep(
  prevRelX,
  prevRelY,
  currRelX,
  currRelY,
  rGate,
) {
  return detectArmCrossingSubstep(prevRelX, prevRelY, currRelX, currRelY, rGate, 0);
}

/**
 * Evaluate whether a detected crossing passes cooldown & viewport suppression rules.
 * Mutates `cooldownRecord` ({ lastWallMs, lastDirection }) only when accepted.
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

  // Suppress ANY crossing (opposite-sign OR same-sign bounce) within MERIDIAN_COOLDOWN_MS (200 ms).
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
 * Clockwork exact crossing counter using unwrapped angle relative to arm angle (RT-P6 item 4, D-V11-5).
 * thetaDeg = 0 => meridianAngle = +pi/2 (12 o'clock); CW rotation => pi/2 - thetaRad.
 */
export function detectClockworkUnwrappedCrossing(
  prevUnwrappedAngle,
  currUnwrappedAngle,
  angleDeg = 0,
) {
  const safeDeg = typeof angleDeg === "number" && Number.isFinite(angleDeg) ? angleDeg : 0;
  const meridianAngle = Math.PI * 0.5 - (safeDeg * Math.PI) / 180;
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
