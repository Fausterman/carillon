/**
 * CARILLON v1.0 — Headless orbital math, softened energy, Galilean boost,
 * robust Kepler solvers (elliptic & hyperbolic), osculating elements & Hill spheres.
 * Float64 precision throughout. Named exports only.
 */

const TWO_PI = Math.PI * 2;

export function wrapAnglePi(theta) {
  let a = (theta + Math.PI) % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a - Math.PI;
}

export function wrapAngle2Pi(theta) {
  let a = theta % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

/**
 * Compute softened gravitational energy E = K + U_eps matching force softening eps (RT-P9, D-1).
 * Normalization denominator avoids blowing up near E0 = 0 (hyperbolic systems).
 */
export function computeEnergyRaw(x, y, vx, vy, m, count, G, eps) {
  const eps2 = eps * eps;
  let kinetic = 0;
  let potential = 0;
  let absPotential = 0;

  for (let i = 0; i < count; i += 1) {
    const mi = m[i];
    const v2 = vx[i] * vx[i] + vy[i] * vy[i];
    kinetic += 0.5 * mi * v2;
    const xi = x[i];
    const yi = y[i];
    for (let j = i + 1; j < count; j += 1) {
      const dx = x[j] - xi;
      const dy = y[j] - yi;
      const rSoft = Math.sqrt(dx * dx + dy * dy + eps2);
      const u = (G * mi * m[j]) / rSoft;
      potential -= u;
      absPotential += u;
    }
  }

  return {
    kinetic,
    potential,
    total: kinetic + potential,
    scale: Math.max(Math.abs(kinetic + potential), kinetic + absPotential, 1e-12),
  };
}

/**
 * Compute pairwise softened gravitational accelerations in-place (zero allocations).
 */
export function computeAccelerations(x, y, m, ax, ay, count, G, eps) {
  const eps2 = eps * eps;
  for (let i = 0; i < count; i += 1) {
    ax[i] = 0;
    ay[i] = 0;
  }
  for (let i = 0; i < count; i += 1) {
    const xi = x[i];
    const yi = y[i];
    const mi = m[i];
    let axi = ax[i];
    let ayi = ay[i];
    for (let j = i + 1; j < count; j += 1) {
      const dx = x[j] - xi;
      const dy = y[j] - yi;
      const r2 = dx * dx + dy * dy + eps2;
      const invR = 1 / Math.sqrt(r2);
      const invR3 = invR * invR * invR;
      const factor = G * invR3;
      const mj = m[j];
      const fx = dx * factor;
      const fy = dy * factor;
      axi += fx * mj;
      ayi += fy * mj;
      ax[j] -= fx * mi;
      ay[j] -= fy * mi;
    }
    ax[i] = axi;
    ay[i] = ayi;
  }
}

/**
 * Exact Galilean boost + barycentre recentering so Σ m*v = 0 and r_cm = (0, 0) (RT-P1, R4).
 */
export function computeBarycentre(x, y, vx, vy, m, count) {
  let totalM = 0;
  let rx = 0;
  let ry = 0;
  let px = 0;
  let py = 0;
  for (let i = 0; i < count; i += 1) {
    const mi = m[i];
    totalM += mi;
    rx += mi * x[i];
    ry += mi * y[i];
    px += mi * vx[i];
    py += mi * vy[i];
  }
  if (totalM <= 0) {
    return { totalM: 0, cx: 0, cy: 0, vcx: 0, vcy: 0 };
  }
  return {
    totalM,
    cx: rx / totalM,
    cy: ry / totalM,
    vcx: px / totalM,
    vcy: py / totalM,
  };
}

export function applyGalileanBoost(x, y, vx, vy, m, count, recenterPositions = false) {
  const b = computeBarycentre(x, y, vx, vy, m, count);
  if (b.totalM <= 0) return b;
  for (let i = 0; i < count; i += 1) {
    vx[i] -= b.vcx;
    vy[i] -= b.vcy;
    if (recenterPositions) {
      x[i] -= b.cx;
      y[i] -= b.cy;
    }
  }
  return b;
}

/**
 * Robust elliptic Kepler solver: M = E - e * sin(E), 0 <= e < 1 (RT-P10).
 * Band-seeded initial guess + Newton-Raphson + safe bisection fallback.
 */
export function solveKeplerElliptic(meanAnomaly, e) {
  if (!Number.isFinite(meanAnomaly) || !Number.isFinite(e) || e < 0 || e >= 1) {
    return NaN;
  }
  const M = wrapAnglePi(meanAnomaly);
  if (e === 0 || M === 0) return M;

  const sign = M >= 0 ? 1 : -1;
  const Ma = Math.abs(M);
  // Good initial guess by eccentricity band (avoids divergence at e -> 0.999)
  let E;
  if (e > 0.8) {
    E = Math.PI;
  } else {
    E = Ma + e * Math.sin(Ma) + 0.5 * e * e * Math.sin(2 * Ma);
  }
  if (E < 0) E = 0;
  if (E > Math.PI) E = Math.PI;

  // Bracket [lo, hi] always satisfies f(lo) <= 0 <= f(hi) on [0, pi]
  let lo = 0;
  let hi = Math.PI;
  for (let iter = 0; iter < 16; iter += 1) {
    const sinE = Math.sin(E);
    const cosE = Math.cos(E);
    const f = E - e * sinE - Ma;
    if (Math.abs(f) < 1e-13) {
      return sign * E;
    }
    if (f < 0) lo = E;
    else hi = E;
    const fp = 1 - e * cosE;
    let next;
    if (Math.abs(fp) > 1e-12) {
      next = E - f / fp;
    } else {
      next = 0.5 * (lo + hi);
    }
    if (next <= lo || next >= hi || !Number.isFinite(next)) {
      next = 0.5 * (lo + hi);
    }
    E = next;
  }
  // Final bisection guarantee to < 1e-13
  for (let iter = 0; iter < 52; iter += 1) {
    const mid = 0.5 * (lo + hi);
    const f = mid - e * Math.sin(mid) - Ma;
    if (Math.abs(f) < 1e-13 || hi - lo < 1e-14) {
      E = mid;
      break;
    }
    if (f < 0) lo = mid;
    else hi = mid;
    E = mid;
  }
  return sign * E;
}

/**
 * Robust hyperbolic Kepler solver: M = e * sinh(H) - H, e > 1 (RT-P10).
 */
export function solveKeplerHyperbolic(meanAnomaly, e) {
  if (!Number.isFinite(meanAnomaly) || !Number.isFinite(e) || e <= 1) {
    return NaN;
  }
  if (meanAnomaly === 0) return 0;
  const sign = meanAnomaly >= 0 ? 1 : -1;
  const Ma = Math.abs(meanAnomaly);

  // Initial bracket & guess
  let H = Math.asinh(Ma / e);
  if (Ma > 1.0) {
    const hLog = Math.log((2 * Ma) / e + 1.8);
    if (Number.isFinite(hLog) && hLog > 0) H = hLog;
  }
  let lo = 0;
  let hi = Math.max(H * 2, Math.asinh(Ma / (e - 1)) + 1, 2);
  while (e * Math.sinh(hi) - hi < Ma && hi < 50) {
    hi *= 1.5;
  }

  for (let iter = 0; iter < 24; iter += 1) {
    const sh = Math.sinh(H);
    const ch = Math.cosh(H);
    const f = e * sh - H - Ma;
    if (Math.abs(f) < 1e-12 * Math.max(1, Ma)) {
      return sign * H;
    }
    if (f < 0) lo = H;
    else hi = H;
    const fp = e * ch - 1;
    let next = fp > 1e-12 ? H - f / fp : 0.5 * (lo + hi);
    if (next <= lo || next >= hi || !Number.isFinite(next)) {
      next = 0.5 * (lo + hi);
    }
    H = next;
  }
  for (let iter = 0; iter < 56; iter += 1) {
    const mid = 0.5 * (lo + hi);
    const f = e * Math.sinh(mid) - mid - Ma;
    if (Math.abs(f) < 1e-12 * Math.max(1, Ma) || hi - lo < 1e-14) {
      H = mid;
      break;
    }
    if (f < 0) lo = mid;
    else hi = mid;
    H = mid;
  }
  return sign * H;
}

/**
 * Convert Cartesian relative state (rx, ry, vx, vy) with exact μ = G*(m_primary + m_body)
 * into 2D osculating orbital elements (RT-P8).
 */
export function cartesianToElements(rx, ry, vx, vy, mu) {
  const r = Math.hypot(rx, ry);
  if (r < 1e-12 || !Number.isFinite(mu) || mu <= 0) {
    return {
      valid: false,
      bound: false,
      a: 0,
      e: 0,
      omega: 0,
      meanAnomaly: 0,
      meanMotion: 0,
      periodSec: Infinity,
      h: 0,
      energy: 0,
      direction: 1,
    };
  }
  const v2 = vx * vx + vy * vy;
  const h = rx * vy - ry * vx; // signed specific angular momentum (+ CCW, - CW)
  const direction = h >= 0 ? 1 : -1;
  const energy = 0.5 * v2 - mu / r;
  const rdotv = rx * vx + ry * vy;

  // Eccentricity vector: eVec = ((v^2 - mu/r) * r - (r·v) * v) / mu
  const ex = ((v2 - mu / r) * rx - rdotv * vx) / mu;
  const ey = ((v2 - mu / r) * ry - rdotv * vy) / mu;
  let e = Math.hypot(ex, ey);
  // Clamp near-parabolic razor edge slightly so solver stays well-conditioned
  const isHyperbolic = energy >= -1e-11 * (mu / r) || e >= 0.999999;

  if (!isHyperbolic) {
    const a = -mu / (2 * energy);
    if (e < 1e-11) {
      e = 0;
      const theta = Math.atan2(ry, rx);
      const n = Math.sqrt(mu / (a * a * a));
      return {
        valid: true,
        bound: true,
        a,
        e: 0,
        omega: 0,
        meanAnomaly: direction >= 0 ? wrapAnglePi(theta) : wrapAnglePi(-theta),
        meanMotion: n,
        periodSec: TWO_PI / n,
        h,
        energy,
        direction,
      };
    }
    const omega = Math.atan2(ey, ex);
    const cosNu = (ex * rx + ey * ry) / (e * r);
    const sinNu = (ex * ry - ey * rx) / (e * r);
    const nuSigned = direction >= 0 ? Math.atan2(sinNu, cosNu) : -Math.atan2(sinNu, cosNu);
    const cosE = (e + Math.cos(nuSigned)) / (1 + e * Math.cos(nuSigned));
    const sinE = (Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(nuSigned)) / (1 + e * Math.cos(nuSigned));
    const E = Math.atan2(sinE, cosE);
    const M = wrapAnglePi(E - e * Math.sin(E));
    const n = Math.sqrt(mu / (a * a * a));
    return {
      valid: true,
      bound: true,
      a,
      e,
      omega,
      meanAnomaly: M,
      meanMotion: n,
      periodSec: TWO_PI / n,
      h,
      energy,
      direction,
    };
  }

  // Hyperbolic (or parabolic clamped cleanly to slight hyperbola e > 1.0001)
  if (e <= 1.0001) e = 1.0001;
  const aAbs = energy > 1e-11 ? mu / (2 * energy) : (r * (e + 1)) / Math.max(1e-4, e * e - 1);
  const a = -aAbs;
  const omega = Math.atan2(ey, ex);
  const cosNu = Math.max(-1, Math.min(1, (ex * rx + ey * ry) / (e * r)));
  const sinNu = (ex * ry - ey * rx) / (e * r);
  const nuSigned = direction >= 0 ? Math.atan2(sinNu, cosNu) : -Math.atan2(sinNu, cosNu);
  const denom = Math.max(1e-12, 1 + e * Math.cos(nuSigned));
  const sinhH = (Math.sqrt(Math.max(0, e * e - 1)) * Math.sin(nuSigned)) / denom;
  const H = Math.asinh(sinhH);
  const M = e * Math.sinh(H) - H;
  const n = Math.sqrt(mu / (aAbs * aAbs * aAbs));
  return {
    valid: true,
    bound: false,
    a,
    e,
    omega,
    meanAnomaly: M,
    meanMotion: n,
    periodSec: Infinity,
    h,
    energy,
    direction,
  };
}

/**
 * Convert 2D osculating orbital elements back to Cartesian (rx, ry, vx, vy) using exact same μ (RT-P8).
 */
export function elementsToCartesian(el, mu) {
  if (!el || !el.valid || !Number.isFinite(mu) || mu <= 0) {
    return { x: 0, y: 0, vx: 0, vy: 0 };
  }
  const cosW = Math.cos(el.omega);
  const sinW = Math.sin(el.omega);
  const dir = el.direction >= 0 ? 1 : -1;

  if (el.bound) {
    const a = el.a;
    const e = el.e;
    const E = solveKeplerElliptic(el.meanAnomaly, e);
    const cosE = Math.cos(E);
    const sinE = Math.sin(E);
    const sqrtOneMinusE2 = Math.sqrt(Math.max(0, 1 - e * e));
    // Perifocal coords (y flipped if retrograde dir < 0)
    const xp = a * (cosE - e);
    const yp = dir * a * sqrtOneMinusE2 * sinE;
    const r = a * (1 - e * cosE);
    const vFactor = Math.sqrt(mu * a) / Math.max(1e-12, r);
    const vxp = -vFactor * sinE;
    const vyp = dir * vFactor * sqrtOneMinusE2 * cosE;
    return {
      x: xp * cosW - yp * sinW,
      y: xp * sinW + yp * cosW,
      vx: vxp * cosW - vyp * sinW,
      vy: vxp * sinW + vyp * cosW,
    };
  }

  // Hyperbolic
  const aAbs = Math.abs(el.a);
  const e = el.e;
  const H = solveKeplerHyperbolic(el.meanAnomaly, e);
  const ch = Math.cosh(H);
  const sh = Math.sinh(H);
  const sqrtE2Minus1 = Math.sqrt(Math.max(0, e * e - 1));
  const xp = aAbs * (e - ch);
  const yp = dir * aAbs * sqrtE2Minus1 * sh;
  const r = aAbs * (e * ch - 1);
  const vFactor = Math.sqrt(mu * aAbs) / Math.max(1e-12, r);
  const vxp = -vFactor * sh;
  const vyp = dir * vFactor * sqrtE2Minus1 * ch;
  return {
    x: xp * cosW - yp * sinW,
    y: xp * sinW + yp * cosW,
    vx: vxp * cosW - vyp * sinW,
    vy: vxp * sinW + vyp * cosW,
  };
}

/**
 * Hill sphere primary selection for Gravity -> Clockwork moon support (RT-P8).
 * Returns index of enclosing planet primary, or -1 if orbiting central star(s)/barycentre.
 */
export function findHillPrimaryIndex(bodyIdx, x, y, m, isStar, count, refX, refY, refMass) {
  const bx = x[bodyIdx];
  const by = y[bodyIdx];
  const bm = m[bodyIdx];
  let bestIdx = -1;
  let bestHill = Infinity;

  for (let j = 0; j < count; j += 1) {
    if (j === bodyIdx || isStar[j]) continue;
    const mj = m[j];
    if (mj <= bm * 2.0) continue; // primary must meaningfully outweigh moon
    const aj = Math.hypot(x[j] - refX, y[j] - refY);
    if (aj < 1e-6 || refMass <= 0) continue;
    const rHill = aj * Math.cbrt(mj / (3 * refMass));
    const dist = Math.hypot(bx - x[j], by - y[j]);
    if (dist > 1e-6 && dist < rHill && rHill < bestHill) {
      bestHill = rHill;
      bestIdx = j;
    }
  }
  return bestIdx;
}

/**
 * Return exact orbital angle around origin for Clockwork analytic crossing detection.
 */
export function computeUnwrappedPhaseDelta(prevX, prevY, currX, currY) {
  const cross = prevX * currY - prevY * currX;
  const dot = prevX * currX + prevY * currY;
  return Math.atan2(cross, dot);
}
