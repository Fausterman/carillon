/**
 * CARILLON — Unit & Contract Test Suite for src/render/* (Node v22 node:test)
 *
 * Covers:
 * 1. Dual-theme palettes: exact hex/vec3 parity, 0 #8C6422 text glyphs, WCAG 2.2 AA contrast ratios
 * 2. Camera: isotropic projection, DPR<=2 cap, DPR=1 vs DPR=2 parity (< 1e-9),
 *    inspector/sheet recentering tweens (480ms/360ms & instant reducedMotion),
 *    150ms swept capsule hit-test against rendered interpolated positions (RT-R2)
 * 3. Shaders: GLSL ES 3.00 es header, zero optional extensions, zero legacy GLSL1 syntax,
 *    IGN anti-banding dither, Cassini gap [1.73, 1.84], 40% muted trail dim, Figure-8 triad
 * 4. Time precision: u_time wrap modulo 1000.0 (RT-R4) across multi-hour timestamps
 * 5. Flash limiter: strictly <= 3 visual shimmer onsets in any sliding 1000ms window (UX_SPEC §9.3)
 * 6. WebGL2 fallback, forceCanvas2d, and webglcontextlost/webglcontextrestored failover & recovery (RT-R3)
 * 7. Dedicated 1600×1000 Postcard Plate (UX_SPEC §13, DECLO R2, RT-R1, RT-S4):
 *    opaque matte, whole-pixel 2px outer / 1px inner fillRect rules, 4 crop-tick pairs,
 *    4 registration targets, skyRect (80,80,1440,672) + 72 aperture ticks, upright orientation
 *    (+worldY -> screenY < 416) & flipRgbaRowsVertically Y-flip, exact colophon baselines
 *    (804/824/832/860/884/908), ratios <= 520px guard, bidi/control-char sanitization
 * 8. Static bundler & security hygiene scan across src/render/*.js
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DAYLIGHT_PALETTE,
  DAYLIGHT_TEXT_BANNED_HEXES,
  MIDNIGHT_PALETTE,
  PALETTES,
  POSTCARD_PALETTES,
  computeDefaultHarmonicRings,
  contrastRatio,
  getBodyRadiusCss,
  getMiniSkyScale,
  getStarRadiusCss,
  hexToVec3
} from "../src/render/palettes.js";
import {
  computeBaseFraming,
  createCamera,
  easeInOutPendulum,
  easeOutEscapement
} from "../src/render/camera.js";
import { SHADER_SOURCES } from "../src/render/shaders.js";
import {
  POSTCARD_BASELINES,
  POSTCARD_HEIGHT,
  POSTCARD_SKY_RECT,
  POSTCARD_WIDTH,
  computePostcardProjection,
  flipRgbaRowsVertically,
  renderPostcardPlate,
  sanitizePostcardText
} from "../src/render/postcard.js";
import {
  MAX_SHIMMERS_PER_SEC,
  SHADER_TIME_PERIOD_SEC,
  createRenderer,
  createShimmerLimiter,
  wrapShaderTime
} from "../src/render/renderer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RENDER_DIR = path.resolve(__dirname, "../src/render");

// ---------------------------------------------------------------------------
// Mock Canvas 2D & Mock WebGL2 Factories (Zero Browser Globals Needed)
// ---------------------------------------------------------------------------

function createMockCanvas2D(width = 1440, height = 900, opts = {}) {
  const ops = [];
  const stateStack = [];
  let state = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    letterSpacing: "0px"
  };

  const ctx = {
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v) { state.fillStyle = v; },
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v) { state.strokeStyle = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v) { state.lineWidth = v; },
    get font() { return state.font; },
    set font(v) { state.font = v; },
    get textAlign() { return state.textAlign; },
    set textAlign(v) { state.textAlign = v; },
    get textBaseline() { return state.textBaseline; },
    set textBaseline(v) { state.textBaseline = v; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v) { state.globalAlpha = v; },
    get globalCompositeOperation() { return state.globalCompositeOperation; },
    set globalCompositeOperation(v) { state.globalCompositeOperation = v; },
    get letterSpacing() { return state.letterSpacing; },
    set letterSpacing(v) { state.letterSpacing = v; },

    save() {
      stateStack.push({ ...state });
      ops.push({ op: "save" });
    },
    restore() {
      if (stateStack.length > 0) state = stateStack.pop();
      ops.push({ op: "restore" });
    },
    setTransform(a, b, c, d, e, f) {
      ops.push({ op: "setTransform", a, b, c, d, e, f });
    },
    translate(x, y) {
      ops.push({ op: "translate", x, y });
    },
    rotate(a) {
      ops.push({ op: "rotate", a });
    },
    beginPath() {
      ops.push({ op: "beginPath" });
    },
    closePath() {
      ops.push({ op: "closePath" });
    },
    moveTo(x, y) {
      ops.push({ op: "moveTo", x, y });
    },
    lineTo(x, y) {
      ops.push({ op: "lineTo", x, y });
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      ops.push({ op: "quadraticCurveTo", cpx, cpy, x, y });
    },
    rect(x, y, w, h) {
      ops.push({ op: "rect", x, y, w, h });
    },
    clip() {
      ops.push({ op: "clip" });
    },
    arc(x, y, r, s, e) {
      ops.push({ op: "arc", x, y, r, s, e, fillStyle: state.fillStyle, strokeStyle: state.strokeStyle });
    },
    ellipse(x, y, rx, ry, rot, s, e) {
      ops.push({ op: "ellipse", x, y, rx, ry, rot, s, e });
    },
    fill() {
      ops.push({ op: "fill", fillStyle: state.fillStyle, alpha: state.globalAlpha });
    },
    stroke() {
      ops.push({ op: "stroke", strokeStyle: state.strokeStyle, lineWidth: state.lineWidth, alpha: state.globalAlpha });
    },
    fillRect(x, y, w, h) {
      ops.push({
        op: "fillRect",
        x,
        y,
        w,
        h,
        fillStyle: state.fillStyle,
        alpha: state.globalAlpha,
        composite: state.globalCompositeOperation
      });
    },
    fillText(text, x, y, maxWidth) {
      ops.push({
        op: "fillText",
        text,
        x,
        y,
        maxWidth,
        fillStyle: state.fillStyle,
        font: state.font,
        textAlign: state.textAlign,
        textBaseline: state.textBaseline,
        letterSpacing: state.letterSpacing
      });
    },
    measureText(text) {
      const charW = opts.charWidthPx || 11;
      return { width: String(text).length * charW };
    },
    setLineDash(arr) {
      ops.push({ op: "setLineDash", arr: [...arr] });
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createImageData(w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    },
    putImageData() {},
    createPattern() {
      return { __pattern: true };
    },
    drawImage() {
      ops.push({ op: "drawImage" });
    }
  };

  const listeners = new Map();
  const canvas = {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    ops,
    ctx,
    getContext(kind) {
      if (kind === "webgl2") return opts.webgl2 || null;
      if (kind === "2d") return ctx;
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(type, ev = {}) {
      const list = listeners.get(type) || [];
      for (const fn of [...list]) fn(ev);
    },
    toDataURL(mime = "image/png") {
      return `data:${mime};base64,iVBORw0KGgo=`;
    },
    toBlob(cb, mime = "image/png") {
      cb({ type: mime, size: 1600 * 1000 * 4 });
    }
  };

  return canvas;
}

function createMockWebGL2Context() {
  let lost = false;
  let drawCount = 0;
  let lastUniformTime = null;
  let lastThemeMix = null;
  const recordedUniforms = [];
  let nextLocId = 1;

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    ONE_MINUS_SRC_COLOR: 0x0301,
    TRIANGLES: 0x0004,
    TRIANGLE_STRIP: 0x0005,

    setLost(val) { lost = Boolean(val); },
    getDrawCount() { return drawCount; },
    getLastUniformTime() { return lastUniformTime; },
    getLastThemeMix() { return lastThemeMix; },
    getRecordedUniforms() { return recordedUniforms; },
    clearRecordedUniforms() { recordedUniforms.length = 0; },
    isContextLost() { return lost; },

    createShader() { return {}; },
    shaderSource() {},
    compileShader() {},
    getShaderParameter() { return !lost; },
    deleteShader() {},
    createProgram() { return {}; },
    attachShader() {},
    linkProgram() {},
    getProgramParameter() { return !lost; },
    deleteProgram() {},
    getUniformLocation(_prog, name) {
      return { id: nextLocId++, name };
    },
    createVertexArray() { return {}; },
    deleteVertexArray() {},
    bindVertexArray() {},
    createBuffer() { return {}; },
    deleteBuffer() {},
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    disable() {},
    enable() {},
    blendFunc() {},
    viewport() {},
    useProgram() {},
    uniform1f(loc, v) {
      if (!loc) return;
      if (loc.name === "u_time") lastUniformTime = v;
      if (loc.name === "u_themeMix") lastThemeMix = v;
      recordedUniforms.push({ name: loc.name, value: v });
    },
    uniform1i(loc, v) {
      if (loc) recordedUniforms.push({ name: loc.name, value: v });
    },
    uniform2f() {},
    uniform3f() {},
    uniform1fv() {},
    uniform2fv() {},
    uniform4fv() {},
    drawArrays() {
      if (!lost) drawCount += 1;
    }
  };

  return gl;
}

function createSampleSnapshot(overrides = {}) {
  const bodies = [
    {
      id: "star-0",
      index: 0,
      isStar: true,
      starVariant: 0,
      archetype: 0,
      triadIndex: -1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      mass: 1.0,
      hasRings: false,
      seed: 1,
      muted: false,
      solo: false,
      lastChimeAge: 999,
      eccentricity: 0
    },
    {
      id: "b-1",
      index: 1,
      isStar: false,
      starVariant: 0,
      archetype: 0,
      triadIndex: -1,
      x: 0.0,
      y: 1.5, // strictly ABOVE center on 12 o'clock meridian (+y UP!)
      vx: -0.8,
      vy: 0.0,
      mass: 0.0004,
      hasRings: false,
      seed: 11,
      muted: false,
      solo: false,
      lastChimeAge: 0.2,
      eccentricity: 0.05
    },
    {
      id: "b-2",
      index: 2,
      isStar: false,
      starVariant: 0,
      archetype: 2,
      triadIndex: -1,
      x: 2.2,
      y: -0.6,
      vx: 0.2,
      vy: 0.65,
      mass: 0.0005,
      hasRings: true,
      seed: 22,
      muted: true,
      solo: false,
      lastChimeAge: 999,
      eccentricity: 0.08
    },
    {
      id: "b-3",
      index: 3,
      isStar: false,
      starVariant: 0,
      archetype: 4,
      triadIndex: -1,
      x: -1.8,
      y: 0.9,
      vx: -0.3,
      vy: -0.6,
      mass: 0.0002,
      hasRings: false,
      seed: 33,
      muted: false,
      solo: false,
      lastChimeAge: 999,
      eccentricity: 0.65
    }
  ];

  const renderPositions = new Float64Array(bodies.length * 2);
  for (let i = 0; i < bodies.length; i += 1) {
    renderPositions[i * 2] = bodies[i].x;
    renderPositions[i * 2 + 1] = bodies[i].y;
  }

  return {
    presetId: "winter_solstice",
    physicsMode: "clockwork",
    scaleId: "lydian",
    paused: false,
    worldExtent: 4.2,
    bodies,
    renderPositions,
    ...overrides
  };
}

// ---------------------------------------------------------------------------
// 1. Palettes & WCAG 2.2 AA Contrast Tests
// ---------------------------------------------------------------------------

test("palettes: exact Midnight & Daylight tokens, zero #8C6422 text, and WCAG 2.2 AA contrast", () => {
  assert.equal(PALETTES.midnight, MIDNIGHT_PALETTE);
  assert.equal(PALETTES.daylight, DAYLIGHT_PALETTE);

  // Exact key hexes (SHADER_ART_DIRECTION §3.1)
  assert.equal(MIDNIGHT_PALETTE.skyCenter.hex, "#0F1729");
  assert.equal(MIDNIGHT_PALETTE.skyEdge.hex, "#070B14");
  assert.equal(MIDNIGHT_PALETTE.brassPrimary.hex, "#D4AF6A");
  assert.equal(MIDNIGHT_PALETTE.brassStrong.hex, "#E8C987");
  assert.equal(MIDNIGHT_PALETTE.inkPrimary.hex, "#F3ECE0");

  assert.equal(DAYLIGHT_PALETTE.skyCenter.hex, "#F4EFE4");
  assert.equal(DAYLIGHT_PALETTE.skyEdge.hex, "#EBE3D2");
  assert.equal(DAYLIGHT_PALETTE.skyCorner.hex, "#E2D8C3");
  assert.equal(DAYLIGHT_PALETTE.brassStrong.hex, "#6E4D16");
  assert.equal(DAYLIGHT_PALETTE.brassPrimary.hex, "#8C6422");
  assert.equal(DAYLIGHT_PALETTE.inkPrimary.hex, "#1E1A16");

  // sRGB vec3 accuracy
  const [r, g, b] = hexToVec3("#D4AF6A");
  assert.ok(Math.abs(r - 212 / 255) < 1e-6);
  assert.ok(Math.abs(g - 175 / 255) < 1e-6);
  assert.ok(Math.abs(b - 106 / 255) < 1e-6);

  // Banned Daylight text colors MUST NOT appear in any Daylight postcard text token
  const dlPost = POSTCARD_PALETTES.daylight;
  const daylightTextTokens = [dlPost.title, dlPost.epigraph, dlPost.data, dlPost.signature];
  for (const hex of daylightTextTokens) {
    assert.ok(
      !DAYLIGHT_TEXT_BANNED_HEXES.includes(hex.toUpperCase()),
      `Daylight text token must never use banned pale bronze ${hex}`
    );
  }
  assert.equal(dlPost.signature, "#6E4D16");
  assert.equal(dlPost.outerRule, "#6E4D16");
  assert.equal(dlPost.innerRule, "#6E4D16");
  // Non-text aperture ticks use #8C6422 (>= 3.0:1 non-text WCAG bar)
  assert.equal(dlPost.apertureTicks, "#8C6422");

  // WCAG 2.2 AA contrast verification against opaque grounds (UX_SPEC §4.2)
  // Daylight text against matte #EBE3D2 & darkest folio corner #E2D8C3 (must be >= 4.5:1)
  assert.ok(contrastRatio("#6E4D16", "#EBE3D2") >= 6.0, "Daylight #6E4D16 on #EBE3D2 >= 6.0:1");
  assert.ok(contrastRatio("#6E4D16", "#E2D8C3") >= 5.4, "Daylight #6E4D16 on #E2D8C3 >= 5.4:1");
  assert.ok(contrastRatio("#1E1A16", "#EBE3D2") >= 13.5, "Daylight #1E1A16 on #EBE3D2 >= 13.5:1");
  assert.ok(contrastRatio("#5A4F43", "#EBE3D2") >= 6.2, "Daylight #5A4F43 on #EBE3D2 >= 6.2:1");
  assert.ok(contrastRatio("#A6462A", "#F4EFE4") >= 5.1, "Daylight escape #A6462A on #F4EFE4 >= 5.1:1");
  assert.ok(contrastRatio("#A6462A", "#EBE3D2") >= 4.6, "Daylight escape #A6462A on #EBE3D2 >= 4.6:1");
  assert.ok(contrastRatio("#A6462A", "#E2D8C3") >= 4.1, "Daylight non-text escape arc #A6462A on corner #E2D8C3 >= 4.1:1 (>= 3.0 non-text)");
  // Non-text #8C6422 on parchment >= 3.0:1 (fails 4.5:1 text!)
  assert.ok(contrastRatio("#8C6422", "#F4EFE4") >= 4.5);
  assert.ok(contrastRatio("#8C6422", "#E2D8C3") >= 3.7 && contrastRatio("#8C6422", "#E2D8C3") < 4.5);

  // Midnight text against matte #070B14 & skyCenter #0F1729
  assert.ok(contrastRatio("#F3ECE0", "#070B14") >= 16.5);
  assert.ok(contrastRatio("#C9C1B3", "#070B14") >= 11.0);
  assert.ok(contrastRatio("#D4AF6A", "#070B14") >= 9.4);
  assert.ok(contrastRatio("#E8C987", "#0F1729") >= 11.1);
  assert.ok(contrastRatio("#D9825B", "#0F1729") >= 6.0);

  // Sizing bounds & Compact sheet mini-orrery scaling (SF-01 / FG-NH-01)
  assert.ok(getBodyRadiusCss(0.0004, 0, false) >= 8.0 && getBodyRadiusCss(0.0004, 0, false) <= 17.5);
  assert.ok(getBodyRadiusCss(0.0025, 1, false) > getBodyRadiusCss(0.00005, 1, false));
  assert.ok(getBodyRadiusCss(4.0, 0, false, 0) === getBodyRadiusCss(4.0, 2, false, 1));
  assert.ok(getBodyRadiusCss(0.0004, 4, false) >= 3.8 && getBodyRadiusCss(0.0004, 4, false) <= 6.2);
  assert.ok(getStarRadiusCss(357, 1, 0) >= 18 && getStarRadiusCss(357, 1, 0) <= 30);
  // Desktop & full-height mobile (skyRadius >= 150) stay 100% unchanged
  assert.equal(getMiniSkyScale(357), 1.0);
  assert.equal(getMiniSkyScale(175.5), 1.0);
  assert.equal(getMiniSkyScale(150), 1.0);
  assert.equal(getBodyRadiusCss(0.0004, 0, true, -1, 175.5), getBodyRadiusCss(0.0004, 0, true, -1));
  // Compact bottom-sheet mini-orrery (skyRadius < 110) scales smoothly down to clamp [0.48, 1.0]
  assert.ok(Math.abs(getMiniSkyScale(75) - 0.5) < 1e-9);
  assert.equal(getMiniSkyScale(50), 0.48);
  assert.ok(Math.abs(getStarRadiusCss(75, 1, 0) - 9.0) < 1e-6);
  assert.ok(getBodyRadiusCss(0.0004, 0, true, -1, 75) < getBodyRadiusCss(0.0004, 0, true, -1, 175.5));
  assert.equal(computeDefaultHarmonicRings().length, 8);
});

// ---------------------------------------------------------------------------
// 2. Camera Projection, DPR=1 vs DPR=2 Parity, Recentering Tweens & Swept Hit-Test
// ---------------------------------------------------------------------------

test("camera: isotropic framing, DPR<=2 cap, DPR 1 vs DPR 2 parity (< 1e-9), and recentering tweens", () => {
  // Verify exact UX_SPEC §5.2–5.3 safe framing dimensions
  const f1440 = computeBaseFraming(1440, 900);
  assert.equal(f1440.cx, 720);
  assert.equal(f1440.cy, 450);
  assert.ok(Math.abs(f1440.skyRadius - 357.12) < 0.01);

  const f1280 = computeBaseFraming(1280, 800);
  assert.equal(f1280.cx, 640);
  assert.equal(f1280.cy, 400);
  assert.ok(Math.abs(f1280.skyRadius - 309.12) < 0.01);

  const f390 = computeBaseFraming(390, 844);
  assert.equal(f390.isMobilePortrait, true);
  assert.equal(f390.cx, 195);
  assert.ok(Math.abs(f390.cy - 388.24) < 0.01);
  assert.ok(Math.abs(f390.skyRadius - 175.5) < 0.01);

  // DPR=1 vs DPR=2 vs DPR=3 (capped to 2.0) world<->screen parity strictly < 1e-9 (RT-R2)
  const cam1 = createCamera({ cssW: 1440, cssH: 900, dpr: 1 });
  const cam2 = createCamera({ cssW: 1440, cssH: 900, dpr: 2 });
  const cam3 = createCamera({ cssW: 1440, cssH: 900, dpr: 3.5 });
  assert.equal(cam3.getProjection().dpr, 2.0, "DPR must be capped at 2.0");

  // Simulate identical sling drag in CSS px at DPR 1 and DPR 2 -> identical world velocity < 1e-9
  const o1 = cam1.screenToWorld(820, 310);
  const p1 = cam1.screenToWorld(938, 254);
  const o2 = cam2.screenToWorld(820, 310);
  const p2 = cam2.screenToWorld(938, 254);

  assert.ok(Math.abs((p1.x - o1.x) - (p2.x - o2.x)) < 1e-9);
  assert.ok(Math.abs((p1.y - o1.y) - (p2.y - o2.y)) < 1e-9);

  // Exact round-trip inverse
  const rt = cam2.worldToScreen(o2.x, o2.y);
  assert.ok(Math.abs(rt.x - 820) < 1e-9);
  assert.ok(Math.abs(rt.y - 310) < 1e-9);
  // +worldY points UP (smaller CSS y!)
  assert.ok(cam1.worldToScreen(0, 2.0).y < cam1.worldToScreen(0, 0).y);

  // Inspector Wide recentering tween (480ms, cx: 720 -> 548, no overshoot)
  cam1.setSkyOffset(548, null, null, 480);
  cam1.update(0.24); // midpoint
  const midCx = cam1.getProjection().cx;
  assert.ok(midCx > 548 && midCx < 720, `Mid-tween cx (${midCx}) should glide smoothly`);
  cam1.update(0.25); // finished
  assert.equal(cam1.getProjection().cx, 548);

  // Instant recentering under reducedMotion
  cam1.setReducedMotion(true);
  cam1.setSkyOffset(null, null, null, 480);
  assert.equal(cam1.getProjection().cx, 720, "Reduced motion snaps recentering instantly");

  // Easing curves stay strictly inside [0, 1] (zero overshoot!)
  for (let i = 0; i <= 100; i += 1) {
    const t = i / 100;
    const e1 = easeOutEscapement(t);
    const e2 = easeInOutPendulum(t);
    assert.ok(e1 >= 0 && e1 <= 1, "easeOutEscapement has zero overshoot");
    assert.ok(e2 >= 0 && e2 <= 1, "easeInOutPendulum has zero overshoot");
  }
});

test("camera: 150ms swept capsule hit-test against rendered interpolated positions (RT-R2)", () => {
  const cam = createCamera({ cssW: 1440, cssH: 900, dpr: 2 });
  const bodies = [
    { id: "star-0", isStar: true, starVariant: 0, mass: 1.0, x: 0, y: 0 },
    { id: "b-fast", isStar: false, archetype: 0, mass: 0.0004, x: 0, y: 0 } // stale physics pos (0,0) ignored!
  ];

  // Record body moving rapidly across x = +1.0 -> +1.8 -> +2.4 over 120ms using interpolated renderPositions
  const p0 = new Float64Array([0, 0, 1.0, 1.0]);
  const p1 = new Float64Array([0, 0, 1.8, 1.0]);
  const p2 = new Float64Array([0, 0, 2.4, 1.0]);

  cam.recordFrame(bodies, p0, 1000);
  cam.recordFrame(bodies, p1, 1060);
  cam.recordFrame(bodies, p2, 1120);

  // Tap where the moving world WAS 90ms ago (midpoint between 1.0 and 1.8 -> x=1.4, y=1.0)
  const midCss = cam.worldToScreen(1.4, 1.0);
  const hitSwept = cam.hitTestSwept(midCss.x, midCss.y, "touch", bodies, p2, 1120);
  assert.deepEqual(hitSwept, { bodyId: "b-fast", isStar: false });

  // Same position AFTER 150ms window expires (at t = 1350ms, old points >150ms old are ignored)
  const missExpired = cam.hitTestSwept(midCss.x, midCss.y, "touch", bodies, p2, 1350);
  assert.deepEqual(missExpired, { bodyId: null, isStar: false });

  // Minimum touch hit radius >= 22 CSS px vs mouse >= 16 CSS px on a tiny comet
  const cometBodies = [{ id: "comet-1", isStar: false, archetype: 4, mass: 0.0001, x: 2.0, y: 0 }];
  const cometPos = new Float64Array([2.0, 0]);
  const cCss = cam.worldToScreen(2.0, 0);
  // 20 CSS px away: hits touch (>= 22), misses mouse (max(R+8, 16) ~= 16)
  assert.equal(cam.hitTestSwept(cCss.x + 20, cCss.y, "touch", cometBodies, cometPos, 2000).bodyId, "comet-1");
  assert.equal(cam.hitTestSwept(cCss.x + 20, cCss.y, "mouse", cometBodies, cometPos, 2000).bodyId, null);

  // Star hit detection returns isStar: true
  const starCss = cam.worldToScreen(0, 0);
  const hitStar = cam.hitTestSwept(starCss.x, starCss.y, "mouse", bodies, p2, 1120);
  assert.deepEqual(hitStar, { bodyId: "star-0", isStar: true });
});

// ---------------------------------------------------------------------------
// 3. GLSL ES 3.00 es Shader Static Invariants
// ---------------------------------------------------------------------------

test("shaders: core GLSL ES 3.00 es only, zero extensions, IGN dither, Cassini gap & 40% dim", () => {
  const keys = Object.keys(SHADER_SOURCES);
  assert.ok(keys.length >= 10);

  for (const key of keys) {
    const src = SHADER_SOURCES[key];
    assert.ok(src.startsWith("#version 300 es\n"), `${key} must start with #version 300 es`);
    assert.ok(src.includes("precision highp float;"), `${key} must declare precision highp float`);
    assert.ok(!src.includes("#extension"), `${key} must use zero optional WebGL2 extensions`);
    assert.ok(!src.includes("gl_FragColor"), `${key} must use GLSL 300 out fragColor`);
  }

  // Verify mandatory shader art features
  assert.ok(SHADER_SOURCES.SKY_ASTROLABE_MERIDIAN_FRAG.includes("52.9829189"), "IGN dither present");
  assert.ok(SHADER_SOURCES.SKY_ASTROLABE_MERIDIAN_FRAG.includes("u_pulses[8]"), "8-pulse meridian buffer present");
  assert.ok(SHADER_SOURCES.BODY_PLANET_FRAG.includes("2.7475"), "3D anti-solar shadow cylinder cot(20 deg) present");
  assert.ok(SHADER_SOURCES.BODY_PLANET_FRAG.includes("1.72") && SHADER_SOURCES.BODY_PLANET_FRAG.includes("1.85"), "Cassini gap [1.73, 1.84] present");
  assert.ok(SHADER_SOURCES.STAR_CORONA_FRAG.includes("5.2"), "Bounded corona <= 5.2*R_star present");
});

// ---------------------------------------------------------------------------
// 4. u_time Float32 Precision Wrap (RT-R4) & Shimmer Flash Limiter (UX_SPEC §9.3)
// ---------------------------------------------------------------------------

test("u_time wrap (RT-R4): keeps float32 shader time strictly in [0, 1000.0) over multi-hour sessions", () => {
  assert.equal(SHADER_TIME_PERIOD_SEC, 1000.0);
  assert.equal(wrapShaderTime(0), 0);
  assert.equal(wrapShaderTime(999.5), 999.5);
  assert.equal(wrapShaderTime(1000.0), 0);
  // 10 hours = 36,000.25s -> 0.25s
  assert.ok(Math.abs(wrapShaderTime(36000.25) - 0.25) < 1e-9);
  assert.ok(wrapShaderTime(86400.75) >= 0 && wrapShaderTime(86400.75) < 1000.0);
  assert.equal(wrapShaderTime(-12.5), 987.5);
  assert.equal(wrapShaderTime(Number.NaN), 0);
  assert.equal(wrapShaderTime(Number.POSITIVE_INFINITY), 0);
});

test("shimmer flash limiter (UX_SPEC §9.3 / WCAG 2.3.1): strictly <= 3 onsets in ANY 1000ms window", () => {
  const limiter = createShimmerLimiter();
  const acceptedTimes = [];

  // Storm: 24 worlds crossing every 25ms for 5 full seconds (200 triggers)
  for (let t = 0; t <= 5000; t += 25) {
    if (limiter.canStartNewOnset(t)) {
      acceptedTimes.push(t);
    }
  }

  assert.ok(acceptedTimes.length >= 12, "Limiter still allows steady musical shimmers");

  // Sliding window proof: NO closed [w, w + 1000] window contains > 3 onsets
  for (let i = 0; i < acceptedTimes.length; i += 1) {
    const start = acceptedTimes[i];
    const inWindow = acceptedTimes.filter((ts) => ts >= start && ts <= start + 1000);
    assert.ok(
      inWindow.length <= MAX_SHIMMERS_PER_SEC,
      `Window [${start}, ${start + 1000}] had ${inWindow.length} onsets (max 3)`
    );
  }
});

// ---------------------------------------------------------------------------
// 5. WebGL2 Fallback, forceCanvas2d & Context-Loss / Restore Recovery (RT-R3)
// ---------------------------------------------------------------------------

test("renderer: auto-fallback to Canvas 2D, forceCanvas2d, u_time upload, and context-loss recovery (RT-R3)", () => {
  const snap = createSampleSnapshot();

  // Case A: WebGL2 unavailable (getContext('webgl2') -> null) -> Canvas 2D fallback + callback
  const fallbackReasons = [];
  const canvasNoGl = createMockCanvas2D(1440, 900, { webgl2: null });
  const rFallback = createRenderer(canvasNoGl, {
    theme: "midnight",
    reducedMotion: false,
    onContextFallback: (reason) => fallbackReasons.push(reason),
    createOffscreenCanvas: (w, h) => createMockCanvas2D(w, h)
  });

  assert.equal(rFallback.rendererType, "canvas2d");
  assert.deepEqual(fallbackReasons, ["unavailable"]);

  // Render midnight + daylight morph + sling + reticle cleanly with zero throws
  rFallback.setTheme("daylight", false);
  rFallback.triggerMeridianPulse(0, 1.5, 0.9, "b-1", 1000);
  assert.equal(rFallback.triggerMeridianPulse(0, 1.5, 1.0, "b-2", 1050), false, "Rate-limited excess shimmer merges");
  rFallback.triggerMergeRipple(1.0, -0.5, 1080);
  rFallback.render({
    snapshot: snap,
    dtSec: 0.016,
    elapsedSec: 12345.67,
    nowMs: 1100,
    selectedBodyId: "b-2",
    hoveredBodyId: "b-1",
    highlightRingRadius: 1.55,
    anySolo: false,
    preview: {
      points: new Float64Array([1, 0, 1.2, 0.4, 1.3, 0.9]),
      pointCount: 3,
      regime: "bound",
      nearHarmonic: false,
      perihelion: { x: 1, y: 0 },
      aphelion: { x: 1.3, y: 0.9 },
      plungePoint: null
    },
    slingOriginWorld: { x: 1, y: 0 },
    slingPointerWorld: { x: 1.6, y: 0.5 },
    slingCancelArmed: false
  });
  assert.ok(canvasNoGl.ops.length > 20, "Canvas 2D fallback drew full scene");
  rFallback.clearTrails();
  rFallback.dispose();

  // Case B: forceCanvas2d skips WebGL2 even when available
  const mockGl = createMockWebGL2Context();
  const canvasForced = createMockCanvas2D(1440, 900, { webgl2: mockGl });
  const rForced = createRenderer(canvasForced, {
    theme: "daylight",
    reducedMotion: true,
    forceCanvas2d: true,
    createOffscreenCanvas: (w, h) => createMockCanvas2D(w, h)
  });
  assert.equal(rForced.rendererType, "canvas2d");
  assert.equal(mockGl.getDrawCount(), 0);
  rForced.dispose();

  // Case C: WebGL2 active -> webglcontextlost failover -> webglcontextrestored recovery (RT-R3)
  const gl2 = createMockWebGL2Context();
  const canvasGl = createMockCanvas2D(1440, 900, { webgl2: gl2 });
  const events = [];
  const rGl = createRenderer(canvasGl, {
    theme: "midnight",
    reducedMotion: false,
    onContextFallback: (reason) => events.push(`fallback:${reason}`),
    onContextRestored: () => events.push("restored"),
    createOffscreenCanvas: (w, h) => createMockCanvas2D(w, h)
  });

  assert.equal(rGl.rendererType, "webgl2");
  rGl.render({ snapshot: snap, dtSec: 0.016, elapsedSec: 5042.75, nowMs: 5000 });
  assert.ok(gl2.getDrawCount() > 0, "WebGL2 issued draw calls");
  assert.ok(
    Math.abs(gl2.getLastUniformTime() - 42.75) < 1e-5,
    `u_time uploaded wrapped mod 1000 (got ${gl2.getLastUniformTime()})`
  );

  // Trigger webglcontextlost
  let prevented = false;
  gl2.setLost(true);
  canvasGl.dispatchEvent("webglcontextlost", {
    preventDefault() { prevented = true; }
  });
  assert.equal(prevented, true, "webglcontextlost must call event.preventDefault()");
  assert.equal(rGl.rendererType, "canvas2d", "Must seamlessly switch to Canvas 2D during context loss");
  assert.deepEqual(events, ["fallback:context_lost"]);

  // Render during lost context draws on Canvas 2D with zero GL errors
  const prevOps = canvasGl.ops.length;
  rGl.render({ snapshot: snap, dtSec: 0.016, elapsedSec: 5043.0, nowMs: 5250 });
  assert.ok(canvasGl.ops.length > prevOps, "Canvas 2D renders seamlessly while GL context is lost");

  // Trigger webglcontextrestored
  gl2.setLost(false);
  canvasGl.dispatchEvent("webglcontextrestored", {});
  assert.equal(rGl.rendererType, "webgl2", "Must restore WebGL2 cleanly on webglcontextrestored");
  assert.deepEqual(events, ["fallback:context_lost", "restored"]);

  const drawsBefore = gl2.getDrawCount();
  rGl.render({ snapshot: snap, dtSec: 0.016, elapsedSec: 5043.1, nowMs: 5350 });
  assert.ok(gl2.getDrawCount() > drawsBefore, "WebGL2 resumes drawing after restore");
  rGl.dispose();
});

// ---------------------------------------------------------------------------
// 6. Dedicated 1600×1000 Engraved Postcard Plate (UX_SPEC §13, DECLO R2, RT-R1, RT-S4)
// ---------------------------------------------------------------------------

test("postcard: exact 1600×1000 plate geometry, whole-px 2px/1px rules, baselines, upright orientation & bidi sanitization", () => {
  const snap = createSampleSnapshot();

  // Upright orientation proof (RT-R1 / MC-31): body b-1 is at worldY = +1.5 (12 o'clock)
  const proj = computePostcardProjection(snap);
  assert.equal(proj.cx, 800);
  assert.equal(proj.cy, 416);
  assert.equal(proj.skyRadius, 309);
  const aboveMeridian = proj.worldToScreen(0, 1.5);
  const belowMeridian = proj.worldToScreen(0, -1.5);
  assert.ok(aboveMeridian.y < 416, "Body with +worldY MUST render above meridian center (y < 416)");
  assert.ok(belowMeridian.y > 416, "Body with -worldY MUST render below meridian center (y > 416)");

  // WebGL bottom-up readPixels vertical row flip helper proof (MC-31)
  const bottomUp = new Uint8Array([
    10, 20, 30, 255,  40, 50, 60, 255, // bottom row (y=0 in GL)
    200, 210, 220, 255, 230, 240, 250, 255 // top row (y=1 in GL)
  ]);
  const flipped = flipRgbaRowsVertically(bottomUp, 2, 2);
  assert.deepEqual(Array.from(flipped.slice(0, 4)), [200, 210, 220, 255]);
  assert.deepEqual(Array.from(flipped.slice(8, 12)), [10, 20, 30, 255]);

  // Wide-composition auto-fit inside 1440×672 aperture
  const wideSnap = createSampleSnapshot({
    bodies: [
      { id: "star-0", isStar: true, x: 0, y: 0, mass: 1, eccentricity: 0 },
      { id: "b-wide", isStar: false, x: 6.0, y: 0, mass: 0.0004, eccentricity: 0.2 }
    ],
    renderPositions: new Float64Array([0, 0, 6.0, 0])
  });
  const wideProj = computePostcardProjection(wideSnap);
  assert.ok(wideProj.scale < proj.scale, "Bound bodies beyond worldExtent scale down to stay framed");
  assert.ok(wideProj.worldToScreen(6.0, 0).x < POSTCARD_SKY_RECT.x + POSTCARD_SKY_RECT.w);

  // Render Daylight plate WITH ratios line (fits <= 520px) + hostile bidi/control chars in title
  const dlCanvas = createMockCanvas2D(10, 10, { charWidthPx: 10 });
  renderPostcardPlate(dlCanvas, snap, {
    theme: "daylight",
    title: "Kepler’s\u202E\u0000 Chord\u2066",
    epigraph: "Each orbit twice the last. Kepler dreamed in ratios like this.",
    tuningLine: "Tuned in C Lydian",
    ratiosLine: "Orbits in ratio 1 : 2 : 4",
    dateLine: "Struck on 24 December 2026",
    signature: "Composed in CARILLON"
  });

  assert.equal(dlCanvas.width, POSTCARD_WIDTH);
  assert.equal(dlCanvas.height, POSTCARD_HEIGHT);

  const fillRects = dlCanvas.ops.filter((o) => o.op === "fillRect");
  const texts = dlCanvas.ops.filter((o) => o.op === "fillText");
  const clips = dlCanvas.ops.filter((o) => o.op === "rect");

  // 1. First fillRect is full-bleed opaque matte (alpha === 1, source-over, #EBE3D2)
  assert.equal(fillRects[0].x, 0);
  assert.equal(fillRects[0].y, 0);
  assert.equal(fillRects[0].w, 1600);
  assert.equal(fillRects[0].h, 1000);
  assert.equal(fillRects[0].fillStyle, "#EBE3D2");
  assert.equal(fillRects[0].alpha, 1);

  // 2. Whole-pixel 2px outer rule (48,48)->(1552,952) & 1px inner rule (56,56)->(1544,944) (DECLO R2)
  const hasRect = (x, y, w, h, color) =>
    fillRects.some((r) => r.x === x && r.y === y && r.w === w && r.h === h && (!color || r.fillStyle === color));

  assert.ok(hasRect(48, 48, 1504, 2, "#6E4D16"), "Outer top 2px rule");
  assert.ok(hasRect(48, 950, 1504, 2, "#6E4D16"), "Outer bottom 2px rule");
  assert.ok(hasRect(48, 48, 2, 904, "#6E4D16"), "Outer left 2px rule");
  assert.ok(hasRect(1550, 48, 2, 904, "#6E4D16"), "Outer right 2px rule");

  assert.ok(hasRect(56, 56, 1488, 1, "#6E4D16"), "Inner top 1px rule");
  assert.ok(hasRect(56, 943, 1488, 1, "#6E4D16"), "Inner bottom 1px rule");
  assert.ok(hasRect(56, 56, 1, 888, "#6E4D16"), "Inner left 1px rule");
  assert.ok(hasRect(1543, 56, 1, 888, "#6E4D16"), "Inner right 1px rule");

  // 3. 4 corner crop-tick pairs (8 rules)
  assert.ok(hasRect(16, 48, 24, 1, "#6E4D16") && hasRect(48, 16, 1, 24, "#6E4D16"), "TL crop ticks");
  assert.ok(hasRect(1560, 48, 24, 1, "#6E4D16") && hasRect(1551, 16, 1, 24, "#6E4D16"), "TR crop ticks");
  assert.ok(hasRect(16, 951, 24, 1, "#6E4D16") && hasRect(48, 960, 1, 24, "#6E4D16"), "BL crop ticks");
  assert.ok(hasRect(1560, 951, 24, 1, "#6E4D16") && hasRect(1551, 960, 1, 24, "#6E4D16"), "BR crop ticks");

  // 4. 4 registration target crosshairs at (800,24), (800,976), (24,500), (1576,500)
  assert.ok(hasRect(790, 24, 20, 1) && hasRect(800, 14, 1, 20), "Top reg target");
  assert.ok(hasRect(790, 976, 20, 1) && hasRect(800, 966, 1, 20), "Bottom reg target");
  assert.ok(hasRect(14, 500, 20, 1) && hasRect(24, 490, 1, 20), "Left reg target");
  assert.ok(hasRect(1566, 500, 20, 1) && hasRect(1576, 490, 1, 20), "Right reg target");

  // 5. Sky aperture clip rect (80, 80, 1440, 672) + aperture rule + 71*2 = 142 inward ticks
  assert.ok(clips.some((r) => r.x === 80 && r.y === 80 && r.w === 1440 && r.h === 672));
  assert.ok(hasRect(80, 80, 1440, 1) && hasRect(80, 751, 1440, 1), "Aperture top/bottom 1px rules");
  const topTicks = fillRects.filter((r) => r.y === 81 && r.w === 1 && (r.h === 4 || r.h === 8));
  const botTicks = fillRects.filter((r) => r.w === 1 && (r.y === 747 || r.y === 743) && (r.h === 4 || r.h === 8));
  assert.equal(topTicks.length, 71, "71 interior top ticks forming 72 divisions (5 deg each)");
  assert.equal(botTicks.length, 71, "71 interior bottom ticks forming 72 divisions (5 deg each)");

  // 6. Colophon rule at exact row 884
  assert.ok(hasRect(80, POSTCARD_BASELINES.colophonRule, 1440, 1), "Colophon rule at y=884");

  // 7. Exact colophon baselines (804 / 824 / 832 / 860 / 908) + sanitized title + zero #8C6422 text!
  const byBaseline = (y) => texts.filter((t) => t.y === y);
  assert.equal(byBaseline(824)[0].text, "Kepler’s Chord", "Bidi & control chars stripped cleanly from title");
  assert.equal(byBaseline(824)[0].x, 80);
  assert.equal(byBaseline(860).find((t) => t.x === 80).text, "Each orbit twice the last. Kepler dreamed in ratios like this.");
  assert.equal(byBaseline(804)[0].text, "Tuned in C Lydian", "Tuning shifts to baseline 804 when ratios present");
  assert.equal(byBaseline(832)[0].text, "Orbits in ratio 1 : 2 : 4", "Ratios at baseline 832");
  assert.equal(byBaseline(860).find((t) => t.x === 1520).text, "Struck on 24 December 2026");
  assert.equal(byBaseline(908)[0].text, "COMPOSED IN CARILLON");
  assert.equal(byBaseline(908)[0].x, 800);
  assert.equal(byBaseline(908)[0].fillStyle, "#6E4D16");

  // Assert ZERO Daylight text calls ever use #8C6422, #D4AF6A, or #E8C987
  for (const t of texts) {
    assert.ok(!DAYLIGHT_TEXT_BANNED_HEXES.includes(String(t.fillStyle).toUpperCase()));
  }

  // 8. When ratios exceed 520px width, omit ratios and place Tuning at baseline 832!
  const narrowCanvas = createMockCanvas2D(10, 10, { charWidthPx: 20 });
  renderPostcardPlate(narrowCanvas, snap, {
    theme: "midnight",
    title: "Winter Solstice",
    epigraph: "",
    tuningLine: "Tuned in C Lydian",
    ratiosLine: "Orbits in ratio 1 : 2 : 3 : 4 : 5 : 6 : 8 : 9", // 45 * 20 = 900 > 520!
    dateLine: "Struck on 24 December 2026",
    signature: "Composed in CARILLON"
  });
  const mnTexts = narrowCanvas.ops.filter((o) => o.op === "fillText");
  assert.equal(mnTexts.some((t) => t.text.includes("Orbits in ratio")), false, "Wide ratios line omitted");
  assert.equal(mnTexts.find((t) => t.text === "Tuned in C Lydian").y, 832, "Tuning drops to baseline 832 without ratios");
  assert.equal(mnTexts.some((t) => t.x === 80 && t.y === 860), false, "Empty epigraph omitted");

  // 9. Sanitizer caps at 60 code points (handles multi-byte emoji cleanly)
  const huge = "✦".repeat(120) + "\u202E\u0007evil";
  assert.equal(Array.from(sanitizePostcardText(huge, 60)).length, 60);

  // 10. Live rendered Canvas 2D arc coordinate proves upright +y orientation inside skyRect (kills MC-31)
  const singleAboveSnap = createSampleSnapshot({
    bodies: [
      {
        id: "b-north",
        index: 1,
        isStar: false,
        archetype: 0,
        triadIndex: -1,
        x: 0,
        y: 2.0, // strictly NORTH / 12 o'clock
        vx: -0.7,
        vy: 0,
        mass: 0.0004,
        hasRings: false,
        seed: 7,
        muted: false,
        solo: false,
        lastChimeAge: 999,
        eccentricity: 0.0
      }
    ],
    renderPositions: new Float64Array([0, 2.0])
  });
  const orientCanvas = createMockCanvas2D(10, 10);
  renderPostcardPlate(orientCanvas, singleAboveSnap, {
    theme: "midnight",
    title: "North Proof",
    tuningLine: "Tuned in C Lydian",
    dateLine: "Struck on 24 December 2026",
    signature: "Composed in CARILLON"
  });
  const northProj = computePostcardProjection(singleAboveSnap);
  const expectedNorthY = northProj.worldToScreen(0, 2.0).y;
  assert.ok(expectedNorthY < 300, `Expected upright north body y (${expectedNorthY}) strictly above center 416`);
  const planetArcs = orientCanvas.ops.filter(
    (o) => o.op === "arc" && Math.abs(o.x - 800) < 0.5 && Math.abs(o.y - expectedNorthY) < 0.5 && o.r >= 5
  );
  assert.ok(planetArcs.length > 0, "Postcard actually painted north world at upright y < 416 inside skyRect");
});

// ---------------------------------------------------------------------------
// 6b. 480ms Theme Morph, 40% Muted/Soloed Dim, 2.52*R Ringed Reticle,
//     Figure-8 Triad, Binary Hearth & Postcard Export via createRenderer()
// ---------------------------------------------------------------------------

test("renderer: 480ms theme morph, 40% muted/soloed trail dim (R2), 2.52*R ringed reticle (G13), Figure-8/Binary & Postcard API", async () => {
  const gl = createMockWebGL2Context();
  const canvas = createMockCanvas2D(1440, 900, { webgl2: gl });
  const r = createRenderer(canvas, {
    theme: "midnight",
    reducedMotion: false,
    createOffscreenCanvas: (w, h) => createMockCanvas2D(w, h)
  });

  // 1. 480ms dual-theme morph
  const snap = createSampleSnapshot();
  r.setTheme("daylight", false);
  r.render({ snapshot: snap, dtSec: 0.05, elapsedSec: 0.05, nowMs: 50 });
  const earlyMix = gl.getLastThemeMix();
  assert.ok(earlyMix > 0 && earlyMix < 1, `Theme morph in flight (mix=${earlyMix})`);

  // Advance 10 more 50ms steps (> 480ms total) -> completes to 1.0
  for (let i = 1; i <= 10; i += 1) {
    r.render({ snapshot: snap, dtSec: 0.05, elapsedSec: 0.05 * (i + 1), nowMs: 50 * (i + 1) });
  }
  assert.equal(gl.getLastThemeMix(), 1.0, "Theme morph finishes cleanly at 1.0");

  // Instant swap under reducedMotion
  r.setReducedMotion(true);
  r.setTheme("midnight", false);
  r.render({ snapshot: snap, dtSec: 0.016, elapsedSec: 1.0, nowMs: 1000 });
  assert.equal(gl.getLastThemeMix(), 0.0, "Reduced motion snaps theme instantly");
  r.setReducedMotion(false);

  // 2. Trail dim 40% (R2) + Ringed selection reticle 2.52*R (G13)
  // Push >= 2 trail samples per body by shifting b-1 and b-2 across frames
  const snapMove = createSampleSnapshot();
  snapMove.renderPositions[2] += 0.2; // b-1 moved
  snapMove.renderPositions[4] += 0.2; // b-2 (muted & ringed!) moved
  gl.clearRecordedUniforms();
  r.render({
    snapshot: snapMove,
    dtSec: 0.05,
    elapsedSec: 1.05,
    nowMs: 1050,
    selectedBodyId: "b-2", // ringed Saturnian
    anySolo: false
  });
  const uniforms = gl.getRecordedUniforms();
  const dimValues = uniforms.filter((u) => u.name === "u_dimFactor").map((u) => u.value);
  assert.ok(dimValues.some((v) => Math.abs(v - 0.40) < 1e-6), "Muted world trail uploads exact 0.40 dimFactor (R2)");
  assert.ok(dimValues.some((v) => Math.abs(v - 1.0) < 1e-6), "Active world trail uploads 1.0 dimFactor");

  const expectedRingedReticle = getBodyRadiusCss(0.0005, 2, false, -1) * 2.52;
  const reticleRadii = uniforms.filter((u) => u.name === "u_ringRadiusCss").map((u) => u.value);
  assert.ok(
    reticleRadii.some((v) => Math.abs(v - expectedRingedReticle) < 1e-5),
    `Ringed selection reticle uses 2.52*R (${expectedRingedReticle})`
  );

  // 3. Figure-8 Waltz (0 stars, 3 triad bodies) + Binary Hearth (2 stars) + escape/plunge/cancel sling
  const fig8Snap = createSampleSnapshot({
    presetId: "figure8_waltz",
    bodies: [
      { id: "f-1", isStar: false, archetype: 0, triadIndex: 0, x: -0.58, y: -2.33, vx: -0.55, vy: 0.60, mass: 4.0, hasRings: false, seed: 1, muted: false, solo: true, lastChimeAge: 0.1 },
      { id: "f-2", isStar: false, archetype: 1, triadIndex: 1, x: 0.58, y: 2.33, vx: -0.55, vy: 0.60, mass: 4.0, hasRings: false, seed: 2, muted: false, solo: false, lastChimeAge: 999 },
      { id: "f-3", isStar: false, archetype: 2, triadIndex: 2, x: 0, y: 0, vx: 1.11, vy: -1.20, mass: 4.0, hasRings: false, seed: 3, muted: false, solo: false, lastChimeAge: 999 }
    ],
    renderPositions: new Float64Array([-0.58, -2.33, 0.58, 2.33, 0, 0])
  });
  r.render({
    snapshot: fig8Snap,
    dtSec: 0.016,
    elapsedSec: 2.0,
    nowMs: 2000,
    anySolo: true,
    slingOriginWorld: { x: 1, y: 1 },
    slingPointerWorld: { x: 1.05, y: 1.02 },
    slingCancelArmed: true
  });

  const binarySnap = createSampleSnapshot({
    presetId: "binary_hearth",
    bodies: [
      { id: "s-a", isStar: true, starVariant: 0, x: -0.35, y: 0, mass: 0.5, seed: 1 },
      { id: "s-b", isStar: true, starVariant: 1, x: 0.35, y: 0, mass: 0.5, seed: 2 },
      { id: "p-1", isStar: false, archetype: 2, triadIndex: -1, x: 0, y: -2.45, vx: 0.64, vy: 0, mass: 0.0005, hasRings: true, seed: 3, muted: false, solo: false, lastChimeAge: 999 }
    ],
    renderPositions: new Float64Array([-0.35, 0, 0.35, 0, 0, -2.45])
  });
  r.render({
    snapshot: binarySnap,
    dtSec: 0.016,
    elapsedSec: 2.02,
    nowMs: 2020,
    preview: {
      points: new Float64Array([1.5, 0, 0.8, 0.1, 0.25, 0.05]),
      pointCount: 3,
      regime: "plunge",
      nearHarmonic: false,
      perihelion: null,
      aphelion: null,
      plungePoint: { x: 0.25, y: 0.05 }
    },
    slingOriginWorld: { x: 1.5, y: 0 },
    slingPointerWorld: { x: 1.0, y: 0.1 },
    slingCancelArmed: false
  });

  // 4. Postcard DataURL, Canvas & Blob export via createRenderer handle
  const pcCanvas = r.renderPostcardCanvas(snap, {
    title: "Winter Solstice",
    tuningLine: "Tuned in C Lydian",
    dateLine: "Struck on 24 December 2026",
    signature: "Composed in CARILLON"
  });
  assert.equal(pcCanvas.width, 1600);
  assert.equal(pcCanvas.height, 1000);

  const dataUrl = r.renderPostcardDataUrl(snap, { title: "Winter Solstice" });
  assert.ok(dataUrl.startsWith("data:image/png;base64,"));

  const blob = await r.renderPostcardBlob(snap, { title: "Winter Solstice" });
  assert.equal(blob.type, "image/png");

  r.dispose();
});

// ---------------------------------------------------------------------------
// 7. Static Bundler & Security Hygiene Scan on src/render/*.js
// ---------------------------------------------------------------------------

test("hygiene: named exports only, zero innerHTML/eval/external URLs/cross-module imports in src/render/*", () => {
  const files = fs.readdirSync(RENDER_DIR).filter((f) => f.endsWith(".js")).sort();
  assert.deepEqual(files, [
    "camera.js",
    "canvas2d.js",
    "palettes.js",
    "postcard.js",
    "renderer.js",
    "shaders.js",
    "webgl2.js"
  ]);

  const forbiddenPatterns = [
    /\bexport\s+default\b/,
    /\bexport\s+let\b/,
    /\bimport\s*\(/,
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /https?:\/\//i,
    /from\s+["']\.\.\// // strictly zero imports outside src/render/
  ];

  for (const file of files) {
    const src = fs.readFileSync(path.join(RENDER_DIR, file), "utf8");
    for (const re of forbiddenPatterns) {
      assert.equal(
        re.test(src),
        false,
        `Forbidden pattern ${re} matched in src/render/${file}`
      );
    }
  }
});
