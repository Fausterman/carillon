/**
 * CARILLON — Renderer Orchestrator (`createRenderer`)
 *
 * Strictly matches docs/TECH_PLAN_CARILLON.md §2.4 verbatim:
 * - Automatic WebGL2 -> Canvas 2D fallback & `webglcontextlost`/`webglcontextrestored` recovery (RT-R3)
 * - 480ms horological ease-out dual-theme morph (`0ms` under reducedMotion or instant)
 * - `<= 3` visual meridian shimmer onsets/s WCAG 2.3.1 flash limiter (UX_SPEC §9.3)
 * - Pre-allocated 24 × 160 world-coordinate trail ring buffers (`80` under reducedMotion)
 * - Float32 shader precision wrap `u_time = elapsedSec % 1000.0` (RT-R4)
 * - Live inspector/sheet sky recentering & 150ms swept capsule hit-testing (RT-R2)
 * - Dedicated offscreen 1600×1000 DPR-1 Postcard PNG export (RT-R1)
 */

import {
  DEFAULT_WORLD_EXTENT,
  MAX_BODIES,
  computeDefaultHarmonicRings,
  getMiniSkyScale
} from "./palettes.js";
import { createCamera, easeOutEscapement } from "./camera.js";
import { createWebGL2Renderer } from "./webgl2.js";
import { createCanvas2DRenderer } from "./canvas2d.js";
import {
  createPostcardCanvas,
  renderPostcardBlob,
  renderPostcardDataUrl
} from "./postcard.js";
import { clampArmBAngleDeg, getArmDirection } from "../engine/meridian.js";

export const SHADER_TIME_PERIOD_SEC = 1000.0;
export const THEME_MORPH_DURATION_SEC = 0.48;
export const RETICLE_DRAW_DURATION_SEC = 0.36;
export const RETICLE_FADE_DURATION_SEC = 0.15;
export const MAX_SHIMMERS_PER_SEC = 3;
// 334ms * 3 = 1002ms > 1000ms -> mathematically guarantees <= 3 onsets in ANY closed 1000ms window!
export const MIN_SHIMMER_INTERVAL_MS = 334;
export const MAX_TRAIL_POINTS = 160;
export const REDUCED_MOTION_TRAIL_POINTS = 80;

const TWO_PI = Math.PI * 2;
const ARCHETYPE_SPIN_RATES = Object.freeze([0.07, 0.11, 0.09, 0.05, 0.0]);

/**
 * Wrap monotonic elapsed seconds modulo 1000.0 in float64 before float32 GLSL upload (RT-R4).
 * Guaranteed result in [0, 1000.0).
 * @param {number} elapsedSec
 * @returns {number}
 */
export function wrapShaderTime(elapsedSec) {
  if (!Number.isFinite(elapsedSec)) return 0;
  const m = elapsedSec % SHADER_TIME_PERIOD_SEC;
  return m < 0 ? m + SHADER_TIME_PERIOD_SEC : m;
}

/**
 * Create a deterministic WCAG 2.3.1 flash-rate limiter enforcing strictly <= 3 visual shimmer
 * onsets in any sliding 1000ms window (UX_SPEC §9.3, SHADER §4.2.3).
 */
export function createShimmerLimiter() {
  const recentOnsets = []; // timestamps of accepted new onsets (capped <= 3 entries)
  let lastOnsetMs = -Infinity;

  return {
    /**
     * Evaluate whether a crossing at `nowMs` may spawn a new visual shimmer onset.
     * @param {number} nowMs
     * @returns {boolean} true = allow new onset, false = merge into active pulse
     */
    canStartNewOnset(nowMs) {
      const t = Number.isFinite(nowMs) ? nowMs : 0;
      if (t - lastOnsetMs < MIN_SHIMMER_INTERVAL_MS) {
        return false;
      }
      // Drop entries older than 1000ms
      while (recentOnsets.length > 0 && t - recentOnsets[0] > 1000) {
        recentOnsets.shift();
      }
      if (recentOnsets.length >= MAX_SHIMMERS_PER_SEC) {
        return false;
      }
      recentOnsets.push(t);
      lastOnsetMs = t;
      return true;
    },
    reset() {
      recentOnsets.length = 0;
      lastOnsetMs = -Infinity;
    }
  };
}

function setDocumentRendererAttr(type) {
  if (typeof document !== "undefined" && document.documentElement && document.documentElement.dataset) {
    document.documentElement.dataset.renderer = type;
  }
}

/**
 * Create the CARILLON visual renderer bound to `canvas` (TECH_PLAN §2.4).
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{
 *   theme?: "midnight" | "daylight",
 *   reducedMotion?: boolean,
 *   forceCanvas2d?: boolean,
 *   onContextFallback?: (reason: "unavailable" | "context_lost") => void,
 *   onContextRestored?: () => void,
 *   createOffscreenCanvas?: (w: number, h: number) => HTMLCanvasElement
 * }} [options]
 */
export function createRenderer(canvas, options = {}) {
  const opts = options || {};
  let reducedMotion = Boolean(opts.reducedMotion);
  let targetTheme = opts.theme === "daylight" ? "daylight" : "midnight";
  let themeMix = targetTheme === "daylight" ? 1.0 : 0.0;
  let themeStartMix = themeMix;
  let themeTargetMix = themeMix;
  let themeTweenActive = false;
  let themeTweenElapsed = 0;

  const initCssW = (canvas && canvas.clientWidth) || (canvas && canvas.width) || 1440;
  const initCssH = (canvas && canvas.clientHeight) || (canvas && canvas.height) || 900;
  const initDpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio)
    ? window.devicePixelRatio
    : 1;

  const camera = createCamera({
    cssW: initCssW,
    cssH: initCssH,
    dpr: initDpr,
    worldExtent: DEFAULT_WORLD_EXTENT,
    reducedMotion
  });

  // Pre-allocated 8-slot pulse buffer (meridian crossings & merger ripples)
  const pulses = new Array(8);
  for (let i = 0; i < 8; i += 1) {
    pulses[i] = {
      worldX: 0,
      worldY: 0,
      ageSec: -1,
      intensity: 0,
      isMeridian: false,
      arm: "primary",
      bodyId: null
    };
  }
  let pulseCursor = 0;
  let lastMeridianSlotA = -1;
  let lastMeridianSlotB = -1;
  let lastSecondArmAngleDeg = 180;
  const shimmerLimiter = createShimmerLimiter();

  // Pre-allocated 12-slot ring-pluck glint pool (0.55 s normal / 0.36 s reducedMotion, zero per-frame alloc!)
  const shootingStarGlints = new Array(12);
  for (let i = 0; i < 12; i += 1) {
    shootingStarGlints[i] = { worldX: 0, worldY: 0, ageSec: -1 };
  }
  let glintCursor = 0;

  // Pre-allocated 2-slot double-tap launch cue pool (0.26 s normal / 0.15 s reducedMotion)
  const launchCues = new Array(2);
  for (let i = 0; i < 2; i += 1) {
    launchCues[i] = { worldX: 0, worldY: 0, ageSec: -1 };
  }
  let launchCueCursor = 0;

  // Pre-allocated 24-slot orbital trail ring buffers (zero per-frame heap alloc!)
  const trails = new Array(MAX_BODIES);
  for (let i = 0; i < MAX_BODIES; i += 1) {
    trails[i] = {
      bodyId: null,
      points: new Float64Array(MAX_TRAIL_POINTS * 2),
      head: 0,
      count: 0,
      maxCap: MAX_TRAIL_POINTS,
      lastScreenX: NaN,
      lastScreenY: NaN,
      seenStamp: 0
    };
  }
  let trailFrameStamp = 0;

  // Animation accumulators (wrapped cleanly in float64)
  let plasmaTimeSec = 0;
  let sunRotRad = 0;
  let reticleRotRad = 0;
  let cloudShift = 0;
  const spinAngles = new Float32Array(5);

  // Pointer parallax smoothing
  let targetPointerX = 0;
  let targetPointerY = 0;
  let smoothPointerX = 0;
  let smoothPointerY = 0;

  // Selection reticle 360ms draw-on & 150ms fade-out state
  let reticleBodyId = null;
  let reticleDrawProgress = 0;
  let reticleAlpha = 0;
  let reticleFadingOut = false;

  const ringRadii = computeDefaultHarmonicRings();

  // Active backend state (WebGL2 primary, Canvas 2D fallback / context-loss overlay)
  let activeType = "canvas2d";
  let webgl2Backend = null;
  let canvas2dBackend = null;
  let overlayFallbackCanvas = null;
  let disposed = false;

  // Reusable per-frame context object (zero allocation inside render!)
  const renderCtx = {
    snapshot: null,
    camera,
    themeMix,
    activeTheme: targetTheme,
    reducedMotion,
    timeSec: 0,
    plasmaTimeSec: 0,
    sunRotRad: 0,
    reticleRotRad: 0,
    spinAngles,
    cloudShift: 0,
    pointerNdcX: 0,
    pointerNdcY: 0,
    ringRadii,
    highlightRingRadius: 0,
    pulses,
    trails,
    selectedBodyId: null,
    reticleBodyId: null,
    reticleDrawProgress: 0,
    reticleAlpha: 0,
    hoveredBodyId: null,
    anySolo: false,
    preview: null,
    slingOriginWorld: null,
    slingPointerWorld: null,
    slingCancelArmed: false,
    armHandleStateCode: 0,
    armSnappedDetent: null,
    shootingStarGlints,
    launchCues
  };

  function syncCanvasBackingSize(targetCanvas) {
    if (!targetCanvas) return;
    const proj = camera.getProjection();
    const physW = Math.max(1, Math.round(proj.cssW * proj.dpr));
    const physH = Math.max(1, Math.round(proj.cssH * proj.dpr));
    if (targetCanvas.width !== physW) targetCanvas.width = physW;
    if (targetCanvas.height !== physH) targetCanvas.height = physH;
  }

  function ensureCanvas2DFallbackForContextLoss() {
    if (canvas2dBackend) {
      if (overlayFallbackCanvas && overlayFallbackCanvas.style) {
        overlayFallbackCanvas.style.display = "block";
      }
      syncCanvasBackingSize(overlayFallbackCanvas || canvas);
      return true;
    }

    // Try direct 2D context first (succeeds on mock canvases or non-WebGL canvases)
    const direct = createCanvas2DRenderer(canvas, {
      createOffscreenCanvas: opts.createOffscreenCanvas
    });
    if (direct) {
      canvas2dBackend = direct;
      return true;
    }

    // Real HTML5 canvas cannot acquire a 2d context once bound to webgl2:
    // mount a pointer-inert sibling overlay canvas so context loss NEVER leaves a black sky!
    if (typeof document !== "undefined" && canvas && canvas.parentNode) {
      const ov = document.createElement("canvas");
      ov.setAttribute("data-carillon-fallback", "true");
      ov.setAttribute("aria-hidden", "true");
      if (ov.style) {
        ov.style.position = "fixed";
        ov.style.inset = "0";
        ov.style.width = "100%";
        ov.style.height = "100%";
        ov.style.pointerEvents = "none";
        ov.style.zIndex = "0";
      }
      if (canvas.nextSibling) {
        canvas.parentNode.insertBefore(ov, canvas.nextSibling);
      } else {
        canvas.parentNode.appendChild(ov);
      }
      syncCanvasBackingSize(ov);
      const ovBackend = createCanvas2DRenderer(ov, {
        createOffscreenCanvas: opts.createOffscreenCanvas
      });
      if (ovBackend) {
        overlayFallbackCanvas = ov;
        canvas2dBackend = ovBackend;
        return true;
      }
      if (ov.parentNode) ov.parentNode.removeChild(ov);
    }
    return false;
  }

  function hideOverlayFallback() {
    if (overlayFallbackCanvas && overlayFallbackCanvas.style) {
      overlayFallbackCanvas.style.display = "none";
    }
  }

  // Initialize rendering backend
  if (!opts.forceCanvas2d && canvas && typeof canvas.getContext === "function") {
    let gl = null;
    try {
      gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: true,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance"
      });
    } catch {
      gl = null;
    }

    if (gl) {
      const candidate = createWebGL2Renderer(gl);
      if (candidate) {
        webgl2Backend = candidate;
        activeType = "webgl2";
      }
    }
  }

  if (activeType !== "webgl2") {
    canvas2dBackend = createCanvas2DRenderer(canvas, {
      createOffscreenCanvas: opts.createOffscreenCanvas
    });
    activeType = "canvas2d";
    setDocumentRendererAttr("canvas2d");
    if (!opts.forceCanvas2d && typeof opts.onContextFallback === "function") {
      opts.onContextFallback("unavailable");
    }
  } else {
    setDocumentRendererAttr("webgl2");
  }

  // WebGL2 context loss & restoration handlers (RT-R3)
  function onContextLost(event) {
    if (event && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    if (webgl2Backend) {
      webgl2Backend.handleContextLost();
    }
    ensureCanvas2DFallbackForContextLoss();
    activeType = "canvas2d";
    setDocumentRendererAttr("canvas2d");
    if (typeof opts.onContextFallback === "function") {
      opts.onContextFallback("context_lost");
    }
  }

  function onContextRestored() {
    if (disposed || !webgl2Backend) return;
    if (webgl2Backend.restoreContext()) {
      hideOverlayFallback();
      activeType = "webgl2";
      setDocumentRendererAttr("webgl2");
      if (typeof opts.onContextRestored === "function") {
        opts.onContextRestored();
      }
    }
  }

  if (canvas && typeof canvas.addEventListener === "function") {
    canvas.addEventListener("webglcontextlost", onContextLost, false);
    canvas.addEventListener("webglcontextrestored", onContextRestored, false);
  }

  // Initial backing store sizing
  syncCanvasBackingSize(canvas);

  // ---------------- Public Contract Methods (TECH_PLAN §2.4) ----------------

  function resize(cssWidth, cssHeight, dpr) {
    camera.resize(cssWidth, cssHeight, dpr);
    syncCanvasBackingSize(canvas);
    if (overlayFallbackCanvas) {
      syncCanvasBackingSize(overlayFallbackCanvas);
    }
    if (canvas2dBackend && typeof canvas2dBackend.invalidateCache === "function") {
      canvas2dBackend.invalidateCache();
    }
  }

  function setTheme(themeId, instant = false) {
    const next = themeId === "daylight" ? "daylight" : "midnight";
    targetTheme = next;
    const nextMix = next === "daylight" ? 1.0 : 0.0;
    themeTargetMix = nextMix;

    if (reducedMotion || instant) {
      themeMix = nextMix;
      themeStartMix = nextMix;
      themeTweenActive = false;
      themeTweenElapsed = 0;
      return;
    }

    if (Math.abs(themeMix - nextMix) < 1e-4) {
      themeMix = nextMix;
      themeTweenActive = false;
      return;
    }

    themeStartMix = themeMix;
    themeTweenElapsed = 0;
    themeTweenActive = true;
  }

  function setReducedMotion(reduced) {
    reducedMotion = Boolean(reduced);
    camera.setReducedMotion(reducedMotion);
    if (reducedMotion) {
      if (themeTweenActive) {
        themeMix = themeTargetMix;
        themeTweenActive = false;
      }
      smoothPointerX = 0;
      smoothPointerY = 0;
      if (reticleBodyId && !reticleFadingOut) {
        reticleDrawProgress = 1.0;
        reticleAlpha = 1.0;
      }
      // Trim existing trails cleanly to reduced-motion cap (80)
      for (let i = 0; i < MAX_BODIES; i += 1) {
        if (trails[i].count > REDUCED_MOTION_TRAIL_POINTS) {
          trails[i].count = REDUCED_MOTION_TRAIL_POINTS;
        }
      }
    }
  }

  function setSkyOffset(targetCenterCssX, targetCenterCssY, targetSkyRadiusCss, durationMs) {
    camera.setSkyOffset(targetCenterCssX, targetCenterCssY, targetSkyRadiusCss, durationMs);
  }

  function setPointerNdc(nx, ny) {
    targetPointerX = Number.isFinite(nx) ? Math.max(-1, Math.min(1, nx)) : 0;
    targetPointerY = Number.isFinite(ny) ? Math.max(-1, Math.min(1, ny)) : 0;
  }

  function allocatePulseSlot(worldX, worldY, intensity, bodyId, isMeridian, arm = "primary") {
    const slot = pulses[pulseCursor];
    slot.worldX = Number.isFinite(worldX) ? worldX : 0;
    slot.worldY = Number.isFinite(worldY) ? worldY : 0;
    slot.ageSec = 0;
    slot.intensity = Math.max(0.1, Math.min(1.0, Number.isFinite(intensity) ? intensity : 0.85));
    slot.isMeridian = isMeridian;
    slot.arm = arm === "secondary" ? "secondary" : "primary";
    slot.bodyId = bodyId || null;
    const idx = pulseCursor;
    pulseCursor = (pulseCursor + 1) % 8;
    return idx;
  }

  /**
   * Trigger a meridian crossing shimmer & expanding brass ripple for Arm A ("primary"/"A")
   * or Arm B ("secondary"/"B").
   * Enforces UX_SPEC §9.3 WCAG 2.3.1 flash limiter: <= 3 new shimmer onsets per second globally.
   * Split per-arm slot tracking (D-V11-15 / RT-M6): intra-334ms strikes refresh ONLY the matching
   * arm's running pulse via Math.max without clobbering the other arm's ripple!
   * Returns true if a new visual onset started, false if merged into an active pulse.
   */
  function triggerMeridianPulse(worldX, worldY, intensity, bodyId, nowMs, armOrArmId = "primary") {
    const t = Number.isFinite(nowMs)
      ? nowMs
      : typeof performance !== "undefined"
        ? performance.now()
        : Date.now();
    const clampedIntensity = Math.max(0.45, Math.min(1.0, Number.isFinite(intensity) ? intensity : 0.85));
    const arm = armOrArmId === "secondary" || armOrArmId === "B" ? "secondary" : "primary";

    if (!shimmerLimiter.canStartNewOnset(t)) {
      // Refresh matching arm's running pulse via Math.max (never sum above 1.0, never clobber other arm!)
      const slotIdx = arm === "secondary" ? lastMeridianSlotB : lastMeridianSlotA;
      const maxAge = arm === "secondary" ? 1.05 : 1.15;
      if (slotIdx >= 0) {
        const running = pulses[slotIdx];
        if (
          running &&
          running.isMeridian &&
          running.arm === arm &&
          running.ageSec >= 0 &&
          running.ageSec <= maxAge
        ) {
          running.intensity = Math.min(1.0, Math.max(running.intensity, clampedIntensity));
        }
      }
      return false;
    }

    const allocatedIdx = allocatePulseSlot(worldX, worldY, clampedIntensity, bodyId, true, arm);
    if (arm === "secondary") {
      lastMeridianSlotB = allocatedIdx;
    } else {
      lastMeridianSlotA = allocatedIdx;
    }
    return true;
  }

  /**
   * Trigger an off-meridian inelastic merger brass ripple (reuses 1.15s envelope without meridian wire glow).
   */
  function triggerMergeRipple(worldX, worldY, nowMs) {
    void nowMs;
    allocatePulseSlot(worldX, worldY, 0.92, null, false);
  }

  /**
   * Trigger a delicate 0.55 s shooting-star ring-pluck glint flare at (worldX, worldY)
   * into the pre-allocated 12-slot ring buffer (UX_SPEC_V1_2 §4.1).
   * @param {number} worldX
   * @param {number} worldY
   * @param {number} [nowMs]
   */
  function triggerShootingStarGlint(worldX, worldY, nowMs) {
    void nowMs;
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
    const slot = shootingStarGlints[glintCursor];
    slot.worldX = worldX;
    slot.worldY = worldY;
    slot.ageSec = 0;
    glintCursor = (glintCursor + 1) % shootingStarGlints.length;
  }

  /**
   * Trigger a brief 260 ms double-tap empty-sky launch ripple at (worldX, worldY)
   * into the pre-allocated 2-slot cue buffer (UX_SPEC_V1_2 §4.1).
   * @param {number} worldX
   * @param {number} worldY
   * @param {number} [nowMs]
   */
  function triggerShootingStarLaunchCue(worldX, worldY, nowMs) {
    void nowMs;
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
    const slot = launchCues[launchCueCursor];
    slot.worldX = worldX;
    slot.worldY = worldY;
    slot.ageSec = 0;
    launchCueCursor = (launchCueCursor + 1) % launchCues.length;
  }

  /**
   * Atomically clear all orbital trail ring buffers & transient shooting-star glints (preset switch, reset, undo, import).
   */
  function clearTrails() {
    for (let i = 0; i < MAX_BODIES; i += 1) {
      const tb = trails[i];
      tb.bodyId = null;
      tb.head = 0;
      tb.count = 0;
      tb.lastScreenX = NaN;
      tb.lastScreenY = NaN;
      tb.seenStamp = 0;
    }
    for (let i = 0; i < shootingStarGlints.length; i += 1) {
      shootingStarGlints[i].ageSec = -1;
    }
    for (let i = 0; i < launchCues.length; i += 1) {
      launchCues[i].ageSec = -1;
    }
    camera.clearHitHistory();
  }

  function updateTrails(snapshot, proj) {
    if (!snapshot || !Array.isArray(snapshot.bodies)) return;
    const bodies = snapshot.bodies;
    const renderPos = snapshot.renderPositions;
    const paused = Boolean(snapshot.paused);
    const maxPts = reducedMotion ? REDUCED_MOTION_TRAIL_POINTS : MAX_TRAIL_POINTS;
    trailFrameStamp += 1;

    for (let i = 0; i < bodies.length; i += 1) {
      const b = bodies[i];
      if (!b || b.isStar) continue;
      const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
      const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
      if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;

      // Find existing trail slot or claim an empty one
      let slot = null;
      let freeSlot = null;
      for (let t = 0; t < MAX_BODIES; t += 1) {
        if (trails[t].bodyId === b.id) {
          slot = trails[t];
          break;
        }
        if (freeSlot === null && trails[t].bodyId === null) {
          freeSlot = trails[t];
        }
      }
      if (!slot) {
        slot = freeSlot;
        if (!slot) continue;
        slot.bodyId = b.id;
        slot.head = 0;
        slot.count = 0;
        slot.lastScreenX = NaN;
        slot.lastScreenY = NaN;
      }
      slot.seenStamp = trailFrameStamp;

      const sx = proj.cx + wx * proj.scale;
      const sy = proj.cy - wy * proj.scale;

      // Push first sample immediately, or subsequent samples when moved >= 3.0 CSS px (SHADER §4.5.2)
      const shouldPush =
        slot.count === 0 ||
        (!paused && Math.hypot(sx - slot.lastScreenX, sy - slot.lastScreenY) >= 3.0);

      if (shouldPush) {
        const wIdx = slot.head * 2;
        slot.points[wIdx] = wx;
        slot.points[wIdx + 1] = wy;
        slot.head = (slot.head + 1) % slot.maxCap;
        if (slot.count < maxPts) slot.count += 1;
        slot.lastScreenX = sx;
        slot.lastScreenY = sy;
      } else if (slot.count > maxPts) {
        slot.count = maxPts;
      }
    }

    // Release slots whose body was removed or escaped
    for (let t = 0; t < MAX_BODIES; t += 1) {
      if (trails[t].bodyId !== null && trails[t].seenStamp !== trailFrameStamp) {
        trails[t].bodyId = null;
        trails[t].head = 0;
        trails[t].count = 0;
        trails[t].lastScreenX = NaN;
        trails[t].lastScreenY = NaN;
      }
    }
  }

  function render(frameState) {
    if (disposed || !frameState) return;

    const dtSec = Number.isFinite(frameState.dtSec)
      ? Math.max(0, Math.min(0.05, frameState.dtSec))
      : 0;
    const wrappedTime = wrapShaderTime(frameState.elapsedSec || 0);
    const snapshot = frameState.snapshot || null;
    const paused = Boolean(snapshot && snapshot.paused);

    if (snapshot && Number.isFinite(snapshot.worldExtent) && snapshot.worldExtent > 0) {
      camera.setWorldExtent(snapshot.worldExtent);
    }
    const snapStarMassScale =
      snapshot && Number.isFinite(snapshot.starMassScale) ? snapshot.starMassScale : 1.0;
    camera.setStarMassScale(snapStarMassScale);

    // Advance camera inspector/sheet recentering tween
    camera.update(dtSec);

    // Advance 480ms horological ease-out dual-theme morph
    if (themeTweenActive) {
      themeTweenElapsed += dtSec;
      if (themeTweenElapsed >= THEME_MORPH_DURATION_SEC) {
        themeMix = themeTargetMix;
        themeTweenActive = false;
      } else {
        const u = easeOutEscapement(themeTweenElapsed / THEME_MORPH_DURATION_SEC);
        themeMix = themeStartMix + (themeTargetMix - themeStartMix) * u;
      }
    }

    // Advance exponential pointer parallax smoothing (tau = 0.25s)
    if (reducedMotion) {
      smoothPointerX = 0;
      smoothPointerY = 0;
    } else if (dtSec > 0) {
      const k = 1 - Math.exp(-dtSec / 0.25);
      smoothPointerX += (targetPointerX - smoothPointerX) * k;
      smoothPointerY += (targetPointerY - smoothPointerY) * k;
    }

    // Advance paused-state solar plasma (25% drift when paused, frozen under reducedMotion)
    const plasmaRate = paused ? (reducedMotion ? 0 : 0.25) : 1.0;
    plasmaTimeSec = wrapShaderTime(plasmaTimeSec + dtSec * plasmaRate);

    // Wrap periodic trigonometric angles modulo 2*PI in JS float64 (RT-R4)
    if (!reducedMotion) {
      const motionMult = paused ? 0 : 1;
      sunRotRad = (sunRotRad + dtSec * 0.025 * motionMult) % TWO_PI;
      reticleRotRad = (reticleRotRad + dtSec * 0.14) % TWO_PI;
      cloudShift = (cloudShift + dtSec * 0.025 * motionMult) % TWO_PI;
      for (let a = 0; a < 5; a += 1) {
        spinAngles[a] = (spinAngles[a] + dtSec * ARCHETYPE_SPIN_RATES[a] * motionMult) % TWO_PI;
      }
    }

    // Advance selection reticle 360ms draw-on / 150ms fade-out
    const nextSelected = frameState.selectedBodyId || null;
    if (nextSelected) {
      if (nextSelected !== reticleBodyId || reticleFadingOut) {
        reticleBodyId = nextSelected;
        reticleFadingOut = false;
        reticleAlpha = 1.0;
        reticleDrawProgress = reducedMotion ? 1.0 : 0.0;
      }
      if (!reducedMotion && reticleDrawProgress < 1.0) {
        const step = dtSec / RETICLE_DRAW_DURATION_SEC;
        reticleDrawProgress = Math.min(1.0, reticleDrawProgress + step);
      }
    } else if (reticleBodyId) {
      if (reducedMotion) {
        reticleBodyId = null;
        reticleAlpha = 0;
        reticleDrawProgress = 0;
        reticleFadingOut = false;
      } else {
        reticleFadingOut = true;
        reticleAlpha = Math.max(0, reticleAlpha - dtSec / RETICLE_FADE_DURATION_SEC);
        if (reticleAlpha <= 0.001) {
          reticleBodyId = null;
          reticleFadingOut = false;
          reticleDrawProgress = 0;
        }
      }
    }

    // Advance active meridian & merge pulses (hold still when paused per UX_SPEC §8 S3)
    const pulseDt = paused ? 0 : dtSec;
    const maxPulseAge = reducedMotion ? 0.45 : 1.20;
    for (let i = 0; i < 8; i += 1) {
      const p = pulses[i];
      if (p.ageSec >= 0) {
        p.ageSec += pulseDt;
        if (p.ageSec > maxPulseAge) {
          p.ageSec = -1;
          p.intensity = 0;
        }
      }
    }

    // Advance shooting-star ring-pluck glints (0.55 s normal / 0.36 s reduced motion) & launch cues
    const maxGlintAge = reducedMotion ? 0.36 : 0.55;
    for (let i = 0; i < shootingStarGlints.length; i += 1) {
      const g = shootingStarGlints[i];
      if (g.ageSec >= 0) {
        g.ageSec += pulseDt;
        if (g.ageSec > maxGlintAge) {
          g.ageSec = -1;
        }
      }
    }
    const maxCueAge = reducedMotion ? 0.15 : 0.26;
    for (let i = 0; i < launchCues.length; i += 1) {
      const lc = launchCues[i];
      if (lc.ageSec >= 0) {
        lc.ageSec += dtSec;
        if (lc.ageSec > maxCueAge) {
          lc.ageSec = -1;
        }
      }
    }

    const proj = camera.getProjection();
    updateTrails(snapshot, proj);

    // Record rendered interpolated frame into camera for 150ms swept capsule hit-testing (RT-R2)
    if (snapshot && Array.isArray(snapshot.bodies)) {
      const nowMs = Number.isFinite(frameState.nowMs)
        ? frameState.nowMs
        : typeof performance !== "undefined" && typeof performance.now === "function"
          ? performance.now()
          : Number.isFinite(frameState.elapsedSec)
            ? frameState.elapsedSec * 1000
            : 0;
      camera.recordFrame(snapshot.bodies, snapshot.renderPositions, nowMs, snapStarMassScale);
    }

    // Populate zero-alloc renderCtx
    renderCtx.snapshot = snapshot;
    renderCtx.themeMix = themeMix;
    renderCtx.activeTheme = themeMix >= 0.5 ? "daylight" : "midnight";
    renderCtx.reducedMotion = reducedMotion;
    renderCtx.timeSec = wrappedTime;
    renderCtx.plasmaTimeSec = plasmaTimeSec;
    renderCtx.sunRotRad = sunRotRad;
    renderCtx.reticleRotRad = reticleRotRad;
    renderCtx.cloudShift = cloudShift;
    renderCtx.pointerNdcX = smoothPointerX;
    renderCtx.pointerNdcY = smoothPointerY;
    renderCtx.highlightRingRadius = Number.isFinite(frameState.highlightRingRadius)
      ? frameState.highlightRingRadius
      : 0;
    renderCtx.selectedBodyId = nextSelected;
    renderCtx.reticleBodyId = reticleBodyId;
    renderCtx.reticleDrawProgress = easeOutEscapement(reticleDrawProgress);
    renderCtx.reticleAlpha = reticleAlpha;
    renderCtx.hoveredBodyId = frameState.hoveredBodyId || null;
    renderCtx.anySolo = Boolean(frameState.anySolo);
    renderCtx.preview = frameState.preview || null;
    renderCtx.slingOriginWorld = frameState.slingOriginWorld || null;
    renderCtx.slingPointerWorld = frameState.slingPointerWorld || null;
    renderCtx.slingCancelArmed = Boolean(frameState.slingCancelArmed);

    // Sync Arm B state & interactive handle state (D-V11-9, D-V11-10, D-V11-12)
    if (snapshot && snapshot.secondArm) {
      const rawDeg = Number.isFinite(snapshot.secondArm.angleDeg)
        ? snapshot.secondArm.angleDeg
        : snapshot.secondArm.thetaDeg;
      if (Number.isFinite(rawDeg)) {
        lastSecondArmAngleDeg = clampArmBAngleDeg(rawDeg);
      }
    }
    const rawHandleState = frameState.armHandleState || "rest";
    renderCtx.armHandleStateCode =
      rawHandleState === "drag"
        ? 2
        : rawHandleState === "hover"
          ? 1
          : rawHandleState === "focus"
            ? 3
            : 0;
    renderCtx.armSnappedDetent = Number.isFinite(frameState.armSnappedDetent)
      ? frameState.armSnappedDetent
      : null;

    if (activeType === "webgl2" && webgl2Backend) {
      const ok = webgl2Backend.render(renderCtx);
      if (!ok) {
        // Runtime context loss detected mid-render -> seamless Canvas 2D failover
        ensureCanvas2DFallbackForContextLoss();
        activeType = "canvas2d";
        setDocumentRendererAttr("canvas2d");
        if (canvas2dBackend) canvas2dBackend.render(renderCtx);
      }
    } else if (canvas2dBackend) {
      canvas2dBackend.render(renderCtx);
    }
  }

  function screenToWorld(cssX, cssY) {
    return camera.screenToWorld(cssX, cssY);
  }

  function worldToScreen(worldX, worldY) {
    return camera.worldToScreen(worldX, worldY);
  }

  function getProjection() {
    return camera.getProjection();
  }

  function hitTestSwept(cssX, cssY, pointerType, bodies, renderPositions, nowMs) {
    return camera.hitTestSwept(cssX, cssY, pointerType, bodies, renderPositions, nowMs);
  }

  /**
   * Compute Arm B compass ring handle center in CSS px using the live tweened camera
   * and single-source-of-truth `getArmDirection` (D-V11-9, D-V11-10, MC-11-01(b)).
   * @param {number} [angleDeg]
   */
  function getSecondArmHandleScreenPos(angleDeg) {
    const proj = camera.getProjection();
    const miniScale = getMiniSkyScale(proj.skyRadius);
    const rOuterWorld = ringRadii[ringRadii.length - 1] || 3.85;
    const rOuterCss = rOuterWorld * proj.scale;
    const trackRadiusCss = rOuterCss + 12.0 * miniScale;
    const resolvedDeg = Number.isFinite(angleDeg)
      ? clampArmBAngleDeg(angleDeg)
      : lastSecondArmAngleDeg;
    const dir = getArmDirection(resolvedDeg);
    return {
      x: proj.cx + dir.dx * trackRadiusCss,
      y: proj.cy - dir.dy * trackRadiusCss,
      trackRadiusCss,
      miniScale,
      rOuterCss,
      angleDeg: resolvedDeg
    };
  }

  /**
   * Geometry hit-test helper for the Arm B handle (22 CSS px touch/pen, 16 CSS px fine).
   * @param {number} cssX
   * @param {number} cssY
   * @param {string} [pointerType="mouse"]
   * @param {number} [angleDeg]
   */
  function hitTestSecondArmHandle(cssX, cssY, pointerType = "mouse", angleDeg) {
    if (!Number.isFinite(cssX) || !Number.isFinite(cssY)) return false;
    const pos = getSecondArmHandleScreenPos(angleDeg);
    const slopCss = pointerType === "touch" || pointerType === "pen" ? 22.0 : 16.0;
    return Math.hypot(cssX - pos.x, cssY - pos.y) <= slopCss;
  }

  function renderPostcardCanvas(snapshot, copyMeta) {
    const mergedMeta = {
      theme: targetTheme,
      ...(copyMeta || {})
    };
    return createPostcardCanvas(snapshot, mergedMeta, trails, {
      createCanvas: opts.createOffscreenCanvas,
      ringRadii,
      timeSec: renderCtx.timeSec,
      plasmaTimeSec
    });
  }

  function renderPostcardDataUrlForApp(snapshot, copyMeta) {
    const mergedMeta = {
      theme: targetTheme,
      ...(copyMeta || {})
    };
    return renderPostcardDataUrl(snapshot, mergedMeta, trails, {
      createCanvas: opts.createOffscreenCanvas,
      ringRadii,
      timeSec: renderCtx.timeSec,
      plasmaTimeSec
    });
  }

  function renderPostcardBlobForApp(snapshot, copyMeta) {
    const mergedMeta = {
      theme: targetTheme,
      ...(copyMeta || {})
    };
    return renderPostcardBlob(snapshot, mergedMeta, trails, {
      createCanvas: opts.createOffscreenCanvas,
      ringRadii,
      timeSec: renderCtx.timeSec,
      plasmaTimeSec
    });
  }

  function dispose() {
    disposed = true;
    if (canvas && typeof canvas.removeEventListener === "function") {
      canvas.removeEventListener("webglcontextlost", onContextLost, false);
      canvas.removeEventListener("webglcontextrestored", onContextRestored, false);
    }
    if (webgl2Backend) {
      webgl2Backend.dispose();
      webgl2Backend = null;
    }
    if (canvas2dBackend) {
      canvas2dBackend.dispose();
      canvas2dBackend = null;
    }
    if (overlayFallbackCanvas && overlayFallbackCanvas.parentNode) {
      overlayFallbackCanvas.parentNode.removeChild(overlayFallbackCanvas);
    }
    overlayFallbackCanvas = null;
  }

  return {
    get rendererType() {
      return activeType;
    },
    resize,
    setTheme,
    setReducedMotion,
    setSkyOffset,
    setPointerNdc,
    triggerMeridianPulse,
    triggerMergeRipple,
    triggerShootingStarGlint,
    triggerShootingStarLaunchCue,
    clearTrails,
    render,
    screenToWorld,
    worldToScreen,
    getProjection,
    hitTestSwept,
    getSecondArmHandleScreenPos,
    hitTestSecondArmHandle,
    renderPostcardCanvas,
    renderPostcardDataUrl: renderPostcardDataUrlForApp,
    renderPostcardBlob: renderPostcardBlobForApp,
    dispose
  };
}
