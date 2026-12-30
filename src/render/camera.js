/**
 * CARILLON — Isotropic Camera Projection, Sky Recentering Tweens & 150ms Swept Hit-Test
 *
 * Strictly aligns with:
 * - docs/SHADER_ART_DIRECTION.md §2.1
 * - docs/UX_SPEC_CARILLON.md §4.6, §4.8, §5.2–§5.3, §7.1, §15
 * - docs/TECH_PLAN_CARILLON.md §2.4
 * - docs/RED_TEAM_PHYSICS_AUDIO.md (RT-R2)
 */

import {
  DEFAULT_WORLD_EXTENT,
  MAX_BODIES,
  MAX_DPR,
  getBodyRadiusCss,
  getStarRadiusCss
} from "./palettes.js";

export const HIT_HISTORY_WINDOW_MS = 150;
const HIT_HISTORY_FRAMES = 32;

/**
 * Evaluate a 1D cubic Bezier curve with endpoints (0, 0) and (1, 1).
 * Guaranteed monotonic in [0, 1] when p1x, p2x in [0, 1] and p1y, p2y in [0, 1].
 * @param {number} p1x
 * @param {number} p1y
 * @param {number} p2x
 * @param {number} p2y
 * @param {number} x
 * @returns {number}
 */
export function evalCubicBezier(p1x, p1y, p2x, p2y, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;

  let t = x;
  for (let i = 0; i < 6; i += 1) {
    const xt = ((ax * t + bx) * t + cx) * t - x;
    const dx = (3 * ax * t + 2 * bx) * t + cx;
    if (Math.abs(xt) < 1e-7) break;
    if (Math.abs(dx) < 1e-7) break;
    t = Math.max(0, Math.min(1, t - xt / dx));
  }
  return Math.max(0, Math.min(1, ((ay * t + by) * t + cy) * t));
}

/** Horological escapement ease-out: cubic-bezier(0.22, 1.0, 0.36, 1.0). */
export function easeOutEscapement(t) {
  return evalCubicBezier(0.22, 1.0, 0.36, 1.0, t);
}

/** Horological pendulum ease-in-out: cubic-bezier(0.45, 0.0, 0.55, 1.0). */
export function easeInOutPendulum(t) {
  return evalCubicBezier(0.45, 0.0, 0.55, 1.0, t);
}

/**
 * Compute base resting sky framing in CSS pixels (SHADER_ART_DIRECTION §2.1, UX_SPEC §5.2–5.3).
 * @param {number} cssW
 * @param {number} cssH
 * @param {number} [worldExtent=DEFAULT_WORLD_EXTENT]
 */
export function computeBaseFraming(cssW, cssH, worldExtent = DEFAULT_WORLD_EXTENT) {
  const w = Number.isFinite(cssW) && cssW > 0 ? cssW : 1440;
  const h = Number.isFinite(cssH) && cssH > 0 ? cssH : 900;
  const ext = Number.isFinite(worldExtent) && worldExtent > 0 ? worldExtent : DEFAULT_WORLD_EXTENT;
  const isMobilePortrait = w <= 540 && h > w;

  const cx = w * 0.5;
  const cy = isMobilePortrait ? h * 0.46 : h * 0.5;
  const skyRadius = isMobilePortrait
    ? Math.max(40, Math.min(w * 0.45, (h - 208) * 0.46))
    : Math.max(40, Math.min(w * 0.44, (h - 156) * 0.48));

  return {
    cx,
    cy,
    skyRadius,
    scale: skyRadius / ext,
    isMobilePortrait,
    worldExtent: ext
  };
}

/**
 * Minimum distance from point (px, py) to line segment (ax, ay)-(bx, by).
 */
export function pointToSegmentDistance(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-12) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const qx = ax + t * abx;
  const qy = ay + t * aby;
  return Math.hypot(px - qx, py - qy);
}

/**
 * Create a camera controller owning DPR-independent projection, inspector/sheet
 * recentering tweens, and pre-allocated 150ms swept capsule hit-test history.
 * @param {{ cssW?: number, cssH?: number, dpr?: number, worldExtent?: number, reducedMotion?: boolean }} [init]
 */
export function createCamera(init = {}) {
  let cssW = Number.isFinite(init.cssW) && init.cssW > 0 ? init.cssW : 1440;
  let cssH = Number.isFinite(init.cssH) && init.cssH > 0 ? init.cssH : 900;
  let dpr = Math.min(Math.max(Number.isFinite(init.dpr) && init.dpr > 0 ? init.dpr : 1, 1), MAX_DPR);
  let worldExtent =
    Number.isFinite(init.worldExtent) && init.worldExtent > 0
      ? init.worldExtent
      : DEFAULT_WORLD_EXTENT;
  let reducedMotion = Boolean(init.reducedMotion);

  let base = computeBaseFraming(cssW, cssH, worldExtent);

  // Live tweened projection state (in CSS px)
  let cx = base.cx;
  let cy = base.cy;
  let skyRadius = base.skyRadius;
  let starMassScale = 1.0;

  // Active recentering tween
  let hasCustomOffset = false;
  let tweenActive = false;
  let tweenElapsed = 0;
  let tweenDuration = 0;
  let startCx = cx;
  let startCy = cy;
  let startSkyRadius = skyRadius;
  let targetCx = cx;
  let targetCy = cy;
  let targetSkyRadius = skyRadius;

  // Pre-allocated 150ms rendered-position ring buffer (zero per-frame alloc!)
  const historyFrames = new Array(HIT_HISTORY_FRAMES);
  for (let f = 0; f < HIT_HISTORY_FRAMES; f += 1) {
    const entries = new Array(MAX_BODIES);
    for (let b = 0; b < MAX_BODIES; b += 1) {
      entries[b] = { id: "", isStar: false, x: 0, y: 0, radiusCss: 0 };
    }
    historyFrames[f] = { timeMs: -Infinity, count: 0, entries };
  }
  let historyWriteIdx = 0;
  let historyCount = 0;
  let latestFrameTimeMs = -Infinity;

  // Pre-allocated scratch for GL uniforms
  const glUniformsScratch = {
    physW: Math.round(cssW * dpr),
    physH: Math.round(cssH * dpr),
    dpr,
    centerPxX: cx * dpr,
    centerPxY: Math.round(cssH * dpr) - cy * dpr,
    scalePx: (skyRadius / worldExtent) * dpr
  };

  function getScale() {
    return skyRadius / worldExtent;
  }

  function resize(newCssW, newCssH, newDpr) {
    if (Number.isFinite(newCssW) && newCssW > 0) cssW = newCssW;
    if (Number.isFinite(newCssH) && newCssH > 0) cssH = newCssH;
    if (Number.isFinite(newDpr) && newDpr > 0) {
      dpr = Math.min(Math.max(newDpr, 1), MAX_DPR);
    }
    base = computeBaseFraming(cssW, cssH, worldExtent);
    if (!hasCustomOffset) {
      cx = base.cx;
      cy = base.cy;
      skyRadius = base.skyRadius;
      targetCx = base.cx;
      targetCy = base.cy;
      targetSkyRadius = base.skyRadius;
      tweenActive = false;
    }
  }

  function setWorldExtent(ext) {
    if (Number.isFinite(ext) && ext > 0 && ext !== worldExtent) {
      worldExtent = ext;
      base = computeBaseFraming(cssW, cssH, worldExtent);
    }
  }

  function setReducedMotion(reduced) {
    reducedMotion = Boolean(reduced);
    if (reducedMotion && tweenActive) {
      cx = targetCx;
      cy = targetCy;
      skyRadius = targetSkyRadius;
      tweenActive = false;
    }
  }

  function setStarMassScale(scale) {
    if (Number.isFinite(scale) && scale > 0) {
      starMassScale = scale;
    }
  }

  /**
   * Smoothly recenter sky for Wide Inspector (480ms) or Compact bottom sheet (360ms).
   * Pass null/undefined for targets to return to base resting framing.
   * @param {number|null|undefined} targetCenterCssX
   * @param {number|null|undefined} targetCenterCssY
   * @param {number|null|undefined} targetSkyRadiusCss
   * @param {number} [durationMs=480]
   */
  function setSkyOffset(targetCenterCssX, targetCenterCssY, targetSkyRadiusCss, durationMs = 480) {
    const isReset =
      targetCenterCssX == null &&
      targetCenterCssY == null &&
      targetSkyRadiusCss == null;

    hasCustomOffset = !isReset;
    const nextCx =
      Number.isFinite(targetCenterCssX) ? targetCenterCssX : base.cx;
    const nextCy =
      Number.isFinite(targetCenterCssY) ? targetCenterCssY : base.cy;
    const nextR =
      Number.isFinite(targetSkyRadiusCss) && targetSkyRadiusCss > 0
        ? targetSkyRadiusCss
        : base.skyRadius;

    targetCx = nextCx;
    targetCy = nextCy;
    targetSkyRadius = nextR;

    const durSec = Number.isFinite(durationMs) ? Math.max(0, durationMs) / 1000 : 0.48;
    if (reducedMotion || durSec <= 0) {
      cx = targetCx;
      cy = targetCy;
      skyRadius = targetSkyRadius;
      tweenActive = false;
      tweenElapsed = 0;
      tweenDuration = 0;
      return;
    }

    startCx = cx;
    startCy = cy;
    startSkyRadius = skyRadius;
    tweenElapsed = 0;
    tweenDuration = durSec;
    tweenActive = true;
  }

  /**
   * Advance recentering tween by dtSec (clamped non-negative).
   * @param {number} dtSec
   */
  function update(dtSec) {
    if (!tweenActive) return;
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    tweenElapsed += dt;
    if (tweenElapsed >= tweenDuration || tweenDuration <= 0) {
      cx = targetCx;
      cy = targetCy;
      skyRadius = targetSkyRadius;
      tweenActive = false;
      return;
    }
    const u = easeInOutPendulum(tweenElapsed / tweenDuration);
    cx = startCx + (targetCx - startCx) * u;
    cy = startCy + (targetCy - startCy) * u;
    skyRadius = startSkyRadius + (targetSkyRadius - startSkyRadius) * u;
  }

  /**
   * World (x, y) [+y UP] -> CSS pixels (x, y) [+y DOWN].
   * Strictly DPR-independent (RT-R2).
   */
  function worldToScreen(worldX, worldY) {
    const scale = getScale();
    return {
      x: cx + worldX * scale,
      y: cy - worldY * scale
    };
  }

  /**
   * CSS pixels (x, y) [+y DOWN] -> World (x, y) [+y UP].
   * Exact inverse of worldToScreen, strictly DPR-independent (RT-R2).
   */
  function screenToWorld(cssX, cssY) {
    const scale = getScale();
    return {
      x: (cssX - cx) / scale,
      y: (cy - cssY) / scale
    };
  }

  function getProjection() {
    return {
      cx,
      cy,
      skyRadius,
      scale: getScale(),
      dpr,
      cssW,
      cssH,
      worldExtent,
      isMobilePortrait: base.isMobilePortrait
    };
  }

  function getGlUniforms() {
    const physW = Math.max(1, Math.round(cssW * dpr));
    const physH = Math.max(1, Math.round(cssH * dpr));
    glUniformsScratch.physW = physW;
    glUniformsScratch.physH = physH;
    glUniformsScratch.dpr = dpr;
    glUniformsScratch.centerPxX = cx * dpr;
    glUniformsScratch.centerPxY = physH - cy * dpr;
    glUniformsScratch.scalePx = getScale() * dpr;
    return glUniformsScratch;
  }

  function clearHitHistory() {
    historyWriteIdx = 0;
    historyCount = 0;
    latestFrameTimeMs = -Infinity;
    for (let f = 0; f < HIT_HISTORY_FRAMES; f += 1) {
      historyFrames[f].timeMs = -Infinity;
      historyFrames[f].count = 0;
    }
  }

  /**
   * Record rendered interpolated screen positions for the latest painted frame (zero alloc).
   * @param {Array<object>} bodies
   * @param {Float64Array|Float32Array|Array<number>|null} renderPositions
   * @param {number} nowMs
   */
  function recordFrame(bodies, renderPositions, nowMs, massScale) {
    if (!Array.isArray(bodies)) return;
    const t = Number.isFinite(nowMs) ? nowMs : 0;
    const sScale = Number.isFinite(massScale) ? massScale : starMassScale;
    const slot = historyFrames[historyWriteIdx];
    slot.timeMs = t;

    let starCount = 0;
    const len = Math.min(bodies.length, MAX_BODIES);
    for (let i = 0; i < len; i += 1) {
      if (bodies[i] && bodies[i].isStar) starCount += 1;
    }

    const scale = getScale();
    let count = 0;
    for (let i = 0; i < len; i += 1) {
      const b = bodies[i];
      if (!b) continue;
      const wx =
        renderPositions && renderPositions.length >= (i + 1) * 2
          ? renderPositions[i * 2]
          : b.x;
      const wy =
        renderPositions && renderPositions.length >= (i + 1) * 2
          ? renderPositions[i * 2 + 1]
          : b.y;
      if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;

      const entry = slot.entries[count];
      entry.id = b.id;
      entry.isStar = Boolean(b.isStar);
      entry.x = cx + wx * scale;
      entry.y = cy - wy * scale;
      entry.radiusCss = b.isStar
        ? getStarRadiusCss(skyRadius, starCount, b.starVariant || 0, sScale)
        : getBodyRadiusCss(b.mass, b.archetype || 0, base.isMobilePortrait, b.triadIndex ?? -1, skyRadius);
      count += 1;
    }

    slot.count = count;
    historyWriteIdx = (historyWriteIdx + 1) % HIT_HISTORY_FRAMES;
    if (historyCount < HIT_HISTORY_FRAMES) historyCount += 1;
    latestFrameTimeMs = t;
  }

  /**
   * Swept 150ms capsule hit-test against rendered (interpolated) screen positions (RT-R2, UX_SPEC §7.1, UX_SPEC_V1_2 §3.4).
   * Mouse hit radius: max(R + 8, 16) CSS px.
   * Touch hit radius: max(R + 12, 22) CSS px.
   * Star hit radius: max(1.35 * R_star, 22) CSS px (>= 44x44 tap target; orbiting worlds always take priority over stars).
   *
   * @param {number} cssX
   * @param {number} cssY
   * @param {string} pointerType "mouse" | "touch" | "pen"
   * @param {Array<object>} bodies
   * @param {Float64Array|Float32Array|Array<number>|null} renderPositions
   * @param {number} [nowMs]
   * @param {number} [massScale]
   * @returns {{ bodyId: string | null, isStar: boolean }}
   */
  function hitTestSwept(cssX, cssY, pointerType, bodies, renderPositions, nowMs, massScale) {
    if (!Number.isFinite(cssX) || !Number.isFinite(cssY) || !Array.isArray(bodies) || bodies.length === 0) {
      return { bodyId: null, isStar: false };
    }

    const refTimeMs = Number.isFinite(nowMs)
      ? nowMs
      : Number.isFinite(latestFrameTimeMs)
        ? latestFrameTimeMs
        : 0;
    const minTimeMs = refTimeMs - HIT_HISTORY_WINDOW_MS;
    const isTouch = pointerType === "touch";
    const scale = getScale();
    const sScale = Number.isFinite(massScale) ? massScale : starMassScale;

    let starCount = 0;
    for (let i = 0; i < bodies.length; i += 1) {
      if (bodies[i] && bodies[i].isStar) starCount += 1;
    }

    let bestWorldId = null;
    let bestWorldCurrDist = Infinity;
    let bestStarId = null;
    let bestStarCurrDist = Infinity;

    for (let i = 0; i < bodies.length; i += 1) {
      const b = bodies[i];
      if (!b) continue;

      const wx =
        renderPositions && renderPositions.length >= (i + 1) * 2
          ? renderPositions[i * 2]
          : b.x;
      const wy =
        renderPositions && renderPositions.length >= (i + 1) * 2
          ? renderPositions[i * 2 + 1]
          : b.y;
      if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;

      const currX = cx + wx * scale;
      const currY = cy - wy * scale;
      const isStar = Boolean(b.isStar);
      const rCss = isStar
        ? getStarRadiusCss(skyRadius, starCount, b.starVariant || 0, sScale)
        : getBodyRadiusCss(b.mass, b.archetype || 0, base.isMobilePortrait, b.triadIndex ?? -1, skyRadius);

      const hitRadius = isStar
        ? Math.max(rCss * 1.35, 22)
        : isTouch
          ? Math.max(rCss + 12, 22)
          : Math.max(rCss + 8, 16);

      // Compute minimum distance along swept trajectory over [nowMs - 150, nowMs]
      let minCapsuleDist = Math.hypot(cssX - currX, cssY - currY);
      let prevX = NaN;
      let prevY = NaN;
      let havePrev = false;

      if (historyCount > 0) {
        const startIdx =
          historyCount === HIT_HISTORY_FRAMES ? historyWriteIdx : 0;
        for (let k = 0; k < historyCount; k += 1) {
          const frame = historyFrames[(startIdx + k) % HIT_HISTORY_FRAMES];
          if (frame.timeMs < minTimeMs || frame.timeMs > refTimeMs + 1) continue;

          // Locate body in this recorded frame
          for (let j = 0; j < frame.count; j += 1) {
            const e = frame.entries[j];
            if (e.id === b.id) {
              if (havePrev) {
                const segD = pointToSegmentDistance(cssX, cssY, prevX, prevY, e.x, e.y);
                if (segD < minCapsuleDist) minCapsuleDist = segD;
              } else {
                const ptD = Math.hypot(cssX - e.x, cssY - e.y);
                if (ptD < minCapsuleDist) minCapsuleDist = ptD;
              }
              prevX = e.x;
              prevY = e.y;
              havePrev = true;
              break;
            }
          }
        }
        // Connect last recorded frame point to current rendered position
        if (havePrev) {
          const segD = pointToSegmentDistance(cssX, cssY, prevX, prevY, currX, currY);
          if (segD < minCapsuleDist) minCapsuleDist = segD;
        }
      }

      if (minCapsuleDist <= hitRadius) {
        const currDist = Math.hypot(cssX - currX, cssY - currY);
        if (isStar) {
          if (currDist < bestStarCurrDist) {
            bestStarCurrDist = currDist;
            bestStarId = b.id;
          }
        } else {
          if (currDist < bestWorldCurrDist) {
            bestWorldCurrDist = currDist;
            bestWorldId = b.id;
          }
        }
      }
    }

    if (bestWorldId !== null) {
      return { bodyId: bestWorldId, isStar: false };
    }
    if (bestStarId !== null) {
      return { bodyId: bestStarId, isStar: true };
    }
    return { bodyId: null, isStar: false };
  }

  return {
    resize,
    setWorldExtent,
    setReducedMotion,
    setStarMassScale,
    setSkyOffset,
    update,
    worldToScreen,
    screenToWorld,
    getProjection,
    getGlUniforms,
    recordFrame,
    clearHitHistory,
    hitTestSwept
  };
}
